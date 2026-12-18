import {
  isPrFree,
  PR_FAILURES,
  PR_GENRE,
  prState,
} from '../../../shared/botPr';
import type { BotPrMark } from '../../../shared/botTracker';
import type { MarksPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import { prCommits, type PrCommit } from './pulls';
import {
  createTaggedRef,
  deleteRefAt,
  refsStartingWith,
  taggerOf,
} from './refs';

/**
 * The bots' pull request lock on GitHub. Commit statuses cannot be deleted and a status write is not conditional,
 * so a claim is a git ref, which GitHub makes atomically (of two creates at once, one gets 422), and the marks are
 * commit statuses on the version's commit, context `shellie-bot/<bot>`:
 *
 *   refs/shellie/bots/<bot>/pr-<repo>-<n>-<sha12>[-<k>]   a claim; at a tag whose tagger is the person's computer
 *                                                          and whose date is the claim's time; half an hour
 *   success  checked · <person>’s computer                 the bot's mark: this version is done
 *   error    failed <count> · <person>’s computer          failed runs; after three the version is left alone
 *   error    given back                                    the failures were given back: read it once more
 *
 * GitHub gives the newest status of a context per commit, so a failed run counts on from the one before it. A claim
 * that went stale is taken over with the next `-<k>`, so taking over is atomic too. A claim's handle is its ref and
 * its tag (`<ref>@<tag sha>`): a release deletes the ref only while it is still that tag.
 */

const contextOf = (botId: string) => `${PR_GENRE}/${botId}`;
/** GitHub cuts a status's description at 140 characters. */
const DESCRIPTION_MAX = 140;
const SHA_SHOWN = 12;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "failed 2 · Anna Peeters’s computer" gives "Anna Peeters". */
const personOf = (description: string): string | null => {
  const m = /·\s*(.+?)[’']s computer\s*$/.exec(description);
  return m ? m[1].trim() : null;
};

/** `<what> · <person>’s computer`, the person cut so it fits GitHub's description. */
function described(what: string, person: string): string {
  const tail = '’s computer';
  const room = DESCRIPTION_MAX - what.length - ' · '.length - tail.length;
  return `${what} · ${person.slice(0, Math.max(0, room)).trim()}${tail}`;
}

/** A tagger's name: one line, none of the characters git keeps for the address. */
const taggerName = (person: string) =>
  person.replace(/[<>\n\r]/g, ' ').trim() || 'Someone';

type Claim = {
  botId: string;
  sha12: string;
  /** The round of claims on this commit: 1 for the first, 2 for the one that took over a stale first, ... */
  k: number;
  ref: string;
  tag: string;
  person: string | null;
  at: string;
};

const handleOf = (c: Pick<Claim, 'ref' | 'tag'>) => `${c.ref}@${c.tag}`;

/** The bots' statuses on a pull request's commits as marks, `botId`'s or every bot's, oldest commit first. */
export function prStatusMarks(
  commits: PrCommit[],
  botId: string | null,
): BotPrMark[] {
  return commits.flatMap((c) =>
    c.statuses.flatMap((s): BotPrMark[] => {
      if (!s.context.startsWith(`${PR_GENRE}/`)) return [];
      const id = s.context.slice(PR_GENRE.length + 1);
      if (botId !== null && id !== botId) return [];
      const description = s.description ?? '';
      const mark = (state: BotPrMark['state']): BotPrMark => ({
        botId: id,
        version: c.version,
        state,
        person: personOf(description),
        at: s.createdAt,
        claim: null,
      });
      const state = s.state.toLowerCase();
      if (state === 'success') return [mark('checked')];
      if (state === 'error' && description.startsWith('failed')) {
        const count = Number(/^failed (\d+)/.exec(description)?.[1] ?? 1);
        return Array.from({ length: Math.max(1, count) }, () => mark('failed'));
      }
      return [];
    }),
  );
}

/** The lock's members of the marks part, over GitHub's refs and commit statuses. */
export function githubPrLock(
  client: GitHubClient,
  owner: string,
): Pick<
  MarksPart,
  'prMarks' | 'prClaim' | 'prRelease' | 'prMark' | 'prForgive'
> {
  const claimBase = (botId: string, repo: string, prId: number) =>
    `refs/shellie/bots/${botId}/pr-${repo}-${prId}-`;
  const claimRef = (
    botId: string,
    repo: string,
    prId: number,
    sha: string,
    k: number,
  ) =>
    `${claimBase(botId, repo, prId)}${sha.slice(0, SHA_SHOWN)}${k === 1 ? '' : `-${k}`}`;

  /** The claims on the pull request: `botId`'s or every bot's, with who made each and when. */
  async function claimsOf(
    repo: string,
    prId: number,
    botId: string | null,
  ): Promise<Claim[]> {
    const shape = new RegExp(
      `^refs/shellie/bots/(${botId === null ? '[^/]+' : escape(botId)})/pr-${escape(repo)}-${prId}-([0-9a-f]{${SHA_SHOWN}})(?:-(\\d+))?$`,
    );
    const refs = await refsStartingWith(
      client,
      owner,
      repo,
      botId === null ? 'refs/shellie/bots/' : claimBase(botId, repo, prId),
    );
    const found = refs.flatMap((r) => {
      const m = shape.exec(r.ref);
      return m
        ? [
            {
              botId: m[1],
              sha12: m[2],
              k: m[3] ? Number(m[3]) : 1,
              ref: r.ref,
              tag: r.sha,
            },
          ]
        : [];
    });
    return Promise.all(
      found.map(async (c) => {
        const t = await taggerOf(client, owner, repo, c.tag);
        // Without a readable time a claim is taken as fresh: better to wait than to run twice.
        return { ...c, person: t?.name ?? null, at: t?.date ?? '' };
      }),
    );
  }

  /** The claims and the marks, the claims in the order they rank: the earlier round first. */
  function marksOf(
    commits: PrCommit[],
    claims: Claim[],
    botId: string | null,
  ): BotPrMark[] {
    const versionOf = (sha12: string) =>
      commits.find((c) => c.sha.startsWith(sha12))?.version ?? null;
    return [
      ...prStatusMarks(commits, botId),
      ...[...claims]
        .sort((a, b) => a.k - b.k)
        .map((c): BotPrMark => ({
          botId: c.botId,
          version: versionOf(c.sha12),
          state: 'checking',
          person: c.person,
          at: c.at,
          claim: handleOf(c),
        })),
    ];
  }

  async function read(repo: string, prId: number, botId: string | null) {
    const [{ commits }, claims] = await Promise.all([
      prCommits(client, owner, repo, prId, { statuses: true }),
      claimsOf(repo, prId, botId),
    ]);
    return { commits, claims };
  }

  const shaOf = (commits: PrCommit[], version: number, head: string | null) =>
    head ?? commits.find((c) => c.version === version)?.sha ?? null;

  async function release(repo: string, handle: string): Promise<void> {
    const at = handle.lastIndexOf('@');
    if (at < 0) return;
    await deleteRefAt(
      client,
      owner,
      repo,
      handle.slice(0, at),
      handle.slice(at + 1),
    );
  }

  const post = (
    repo: string,
    sha: string,
    botId: string,
    state: 'success' | 'error',
    description: string,
  ) =>
    client.rest(
      'POST',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/statuses/${encodeURIComponent(sha)}`,
      { state, context: contextOf(botId), description },
    );

  return {
    async prMarks(_place, repo, prId, botId) {
      const { commits, claims } = await read(repo, prId, botId);
      return marksOf(commits, claims, botId);
    },

    async prClaim(_place, repo, prId, c) {
      const w = { botId: c.botId, version: c.version };
      const { commits, claims } = await read(repo, prId, c.botId);
      if (
        !isPrFree(prState(marksOf(commits, claims, c.botId), w, c.staleBefore))
      )
        return null;
      const sha = shaOf(commits, c.version, c.head);
      if (!sha) return null;
      const sha12 = sha.slice(0, SHA_SHOWN);
      const earlier = claims.filter((x) => x.sha12 === sha12);
      // Every claim on this commit is stale, or there is none: the next round's ref. Two computers that saw the same
      // claims make the same name, and GitHub gives it to one.
      const k = Math.max(0, ...earlier.map((x) => x.k)) + 1;
      const ref = claimRef(c.botId, repo, prId, sha, k);
      const tag = await createTaggedRef(client, owner, repo, {
        ref,
        commit: sha,
        who: taggerName(c.person),
        message: `checking ${c.token} · ${c.person}’s computer`,
      });
      if (tag === null) return null;
      const mine: Claim = {
        botId: c.botId,
        sha12,
        k,
        ref,
        tag,
        person: c.person,
        at: new Date().toISOString(),
      };
      const handle = handleOf(mine);
      const letGo = () => release(repo, handle).catch(() => undefined);
      let after;
      try {
        after = await read(repo, prId, c.botId);
      } catch (e) {
        // Who holds it cannot be told: this computer lets go rather than run beside another.
        await letGo();
        throw e;
      }
      // A ref just made may not be listed yet; it is there all the same.
      const claimsNow = after.claims.some((x) => handleOf(x) === handle)
        ? after.claims
        : [...after.claims, mine];
      const st = prState(
        marksOf(after.commits, claimsNow, c.botId),
        w,
        c.staleBefore,
      );
      if (!st.done && st.failures < PR_FAILURES && st.claim?.claim === handle) {
        // The stale claims this one took over are nobody's: they go.
        for (const x of earlier)
          await deleteRefAt(client, owner, repo, x.ref, x.tag).catch(
            () => false,
          );
        return handle;
      }
      await letGo();
      return null;
    },

    prRelease: (_place, repo, _prId, claim) => release(repo, claim),

    async prMark(_place, repo, prId, m) {
      const sha =
        m.head ??
        shaOf(
          (await prCommits(client, owner, repo, prId)).commits,
          m.version,
          null,
        );
      if (!sha)
        throw new TrackerError(
          'not-found',
          `Pull request ${prId} has no version ${m.version} any more.`,
        );
      if (m.state === 'checked') {
        await post(
          repo,
          sha,
          m.botId,
          'success',
          described('checked', m.person),
        );
        return;
      }
      // The count goes on from the newest status, which a checked mark ends.
      const now = await client.rest<{
        statuses?: {
          context: string;
          state: string;
          description: string | null;
        }[];
      }>(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}/status?per_page=100`,
      );
      const last = (now.statuses ?? []).find(
        (s) => s.context === contextOf(m.botId),
      );
      if (last?.state === 'success') return;
      const before =
        last?.state === 'error' && (last.description ?? '').startsWith('failed')
          ? Number(/^failed (\d+)/.exec(last.description ?? '')?.[1] ?? 1)
          : 0;
      await post(
        repo,
        sha,
        m.botId,
        'error',
        described(`failed ${before + 1}`, m.person),
      );
    },

    // A status cannot be taken off: a newer one, given back, ends the count. It stays an error, not pending: a
    // pending check would hang on the commit until the bot runs, or for good when it never does.
    async prForgive(_place, repo, prId, botId, version) {
      const { commits } = await prCommits(client, owner, repo, prId, {
        statuses: true,
      });
      const commit = commits.find((c) => c.version === version);
      const last = commit?.statuses.find((s) => s.context === contextOf(botId));
      if (
        !commit ||
        last?.state.toLowerCase() !== 'error' ||
        !(last.description ?? '').startsWith('failed')
      )
        return;
      await post(repo, commit.sha, botId, 'error', 'given back');
    },
  };
}
