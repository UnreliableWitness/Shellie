import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BotWikiPage } from '../../../shared/botTracker';
import { isGitAuthFailure } from '../../../shared/gitAuth';
import { pathExists, removeTree } from '../../fsRetry';
import { extraHeaderEnv } from '../../services/gitAuth';
import {
  GitError,
  GitTimeoutError,
  type GitClient,
} from '../../services/GitClient';
import type { TrackerWiki, WikiPart } from '../Tracker';
import {
  TrackerError,
  TrackerNoWikiPages,
  TrackerRateLimited,
} from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';
import { BOT_TAGGER_EMAIL } from './refs';

/**
 * The wiki part for GitHub. A GitHub wiki has no API: it is a git repository beside the repository it belongs to
 * (`<repo>.wiki.git`). Shellie keeps a clone of each under its data folder, brings it to the remote's state before
 * it reads or saves, and saves by commit and push. A push the remote rejects is a conflict, as an old ETag is.
 * A wiki's id is its repository's name.
 *
 * The clone has no checked out files: pages are read from git's objects, and a save makes its commit from objects
 * too. So a page is what the remote has, byte for byte, and a name Windows cannot hold (`What-is-this?.md`) never
 * becomes a file name.
 */

/** Where the clones are and how git signs in. */
export type WikiClones = {
  git: Pick<GitClient, 'run'>;
  /** The folder the clones go in: `<dir>/<owner>/<repo>`. */
  dir: string;
  token: () => Promise<string>;
  /** For tests: the wiki's remote, by repository name. */
  remoteUrl?: (repo: string) => string;
  now?: () => number;
};

/**
 * Reads this soon after a fetch use what it brought: a run reads every page in one go, a request each. A save, and
 * the `fresh` read it is made on, always fetch first.
 */
const FRESH_MS = 10_000;
/** A hung network ends here; a wiki is small. */
const REMOTE_TIMEOUT_MS = 120_000;

/** A page's file in the clone. */
type PageFile = { path: string; file: string; blob: string };
/**
 * The wiki as the remote had it at the last fetch: its pages by `keyOf` their path, and their texts by blob once a
 * read asked for one.
 */
type Fetched = {
  at: number;
  head: string;
  pages: Map<string, PageFile>;
  texts: Map<string, string>;
  /** The wiki's text is too much for one git answer: `texts` holds only the pages read on their own. */
  big?: boolean;
};

const EXT = /\.(?:md|markdown)$/i;

/** `Folder/My-Page.md` → `/Folder/My Page`: GitHub shows a name's hyphens as spaces. Folders stay as they are. */
export function pagePathOf(file: string): string {
  const { dir, base } = path.posix.parse(file);
  const name = base.replace(EXT, '').replaceAll('-', ' ');
  return dir ? `/${dir}/${name}` : `/${name}`;
}

/** The file a new page goes in: `/Folder/My Page` → `Folder/My-Page.md`. */
export function pageFileOf(pagePath: string): string {
  const { dir, base } = path.posix.parse(pagePath.replace(/^\/+/, ''));
  const file = `${base.replaceAll(' ', '-')}.md`;
  return dir ? `${dir}/${file}` : file;
}

/**
 * Whether a new page's path gives a plain file name: no empty part, `.` or `..`, nothing git keeps for itself (also
 * in the spellings Windows reads as `.git`), no control character. Git would skip such a name without a word.
 */
const isPlainPath = (pagePath: string): boolean =>
  pagePath
    .replace(/^\//, '')
    .split('/')
    .every(
      (part) =>
        !/^\.{0,2}$/.test(part) &&
        !/^(?:\.git|git~1)[ .]*$/i.test(part) &&
        // eslint-disable-next-line no-control-regex
        !/[\\\u0000-\u001f\u007f]/.test(part),
    );

/**
 * What makes two page paths the same page: GitHub does not tell a space from a hyphen, and names that differ in
 * case or Unicode form alone are one file in a colleague's clone on Windows and macOS.
 */
const keyOf = (pagePath: string): string =>
  pageFileOf(pagePath).normalize('NFC').toLowerCase();

/** One clone, for every tracker that uses it: its queue, and what its last fetch brought. */
type Clone = { tail: Promise<unknown>; fetched: Fetched | null };
const clones = new Map<string, Clone>();

/** Runs `fn` after every earlier call on the same clone has settled: a save and a fetch never meet in one folder. */
function inTurn<T>(dir: string, fn: (clone: Clone) => Promise<T>): Promise<T> {
  const key = path.resolve(dir).toLowerCase();
  let clone = clones.get(key);
  if (!clone) {
    clone = { tail: Promise.resolve(), fetched: null };
    clones.set(key, clone);
  }
  const mine = clone;
  const run = mine.tail.then(() => fn(mine));
  mine.tail = run.catch(() => undefined);
  return run;
}

/** The last wording is git's on Windows for a folder that is not there (a remote on disk, as in the tests). */
const NOT_FOUND =
  /repository not found|repository '[^']*' (?:not found|does not exist)|does not appear to be a git repository/i;
/** GitHub knows who asks and says no: no write access, an archived repository. */
const REFUSED =
  /permission to .* denied|write access .* not granted|returned error: 403\b/i;
/** The one 403 a person mends at the sign-in: the organization wants the token authorised. */
const SSO = /saml/i;
/** Too many requests: the same for every repository, and over by itself. */
const RATE = /returned error: 429\b|rate limit/i;
const NETWORK =
  /could not resolve|unable to access 'https?:|connection (?:timed out|refused|reset)|failed to connect|early eof|rpc failed|hung up unexpectedly/i;
/** The remote moved since the fetch. Not `[remote rejected]`: a push the remote never takes is no conflict. */
const PUSH_LOST =
  /! \[rejected\]|non-fast-forward|fetch first|cannot lock ref|incorrect old value/i;

/** Whether git failed because of the remote, or could not run at all: a new clone would not help. */
const isOutside = (e: unknown): boolean =>
  e instanceof GitTimeoutError ||
  (e instanceof GitError &&
    (e.code === null ||
      isGitAuthFailure(e.stderr) ||
      [RATE, NOT_FOUND, REFUSED, NETWORK].some((re) => re.test(e.stderr))));

export function githubWiki(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
  me: () => Promise<string>,
  clonesAt: WikiClones,
): WikiPart {
  const { owner } = scope;
  const now = clonesAt.now ?? Date.now;
  const remoteUrl =
    clonesAt.remoteUrl ??
    ((repo: string) => `https://github.com/${owner}/${repo}.wiki.git`);

  const repoOf = (repo: string) =>
    client.rest<{
      has_wiki?: boolean;
      archived?: boolean;
      permissions?: { push?: boolean };
    }>(
      'GET',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    );

  const pageUrl = (repo: string, file: string): string =>
    `https://github.com/${owner}/${repo}/wiki/${encodeURIComponent(
      path.posix.basename(file).replace(EXT, '').replaceAll(' ', '-'),
    )}`;

  /** A wiki's clone folder; a name that is no repository's never becomes a path. */
  const dirOf = (repo: string): string => {
    if (!/^[\w.-]+$/.test(repo) || /^\.+$/.test(repo))
      throw new TrackerError('not-found', 'GitHub has no such wiki.');
    return path.join(clonesAt.dir, owner, repo);
  };

  /** GitHub answers for a wiki without pages as for one that is not there: the API tells them apart. */
  const missing = async (repo: string): Promise<TrackerError> =>
    (await repoOf(repo)).has_wiki === true
      ? new TrackerNoWikiPages("This repository's wiki has no pages yet.")
      : new TrackerNoWikiPages("This repository's wiki is switched off.");

  /** A failed git command as the tracker says it. */
  const explain = async (repo: string, e: unknown): Promise<unknown> => {
    if (e instanceof GitTimeoutError)
      return new TrackerError(
        'unreachable',
        'GitHub did not answer in time. Try again.',
      );
    if (!(e instanceof GitError)) return e;
    if (RATE.test(e.stderr))
      return new TrackerRateLimited(
        "GitHub's request limit is reached. Try again later.",
        429,
      );
    if (NOT_FOUND.test(e.stderr)) return missing(repo);
    if (REFUSED.test(e.stderr)) {
      if (SSO.test(e.stderr))
        return new TrackerError(
          'unauthorized',
          "Authorise this token for the organization in GitHub's token settings.",
          403,
          'sso',
        );
      // Not a bad token: the connection keeps its status, as for a 403 from the API.
      const why = [...e.stderr.matchAll(/^remote: *(.+?)\s*$/gm)]
        .map((m) => m[1])
        .join(' ');
      return new TrackerError(
        'http',
        `${
          e.args.includes('push')
            ? "The repository's wiki could not be written."
            : "The repository's wiki could not be read."
        } ${why ? `GitHub said: ${why}` : 'GitHub refused it.'}`,
        403,
      );
    }
    if (isGitAuthFailure(e.stderr))
      return new TrackerError(
        'unauthorized',
        'GitHub rejected the token. Sign in again.',
      );
    if (NETWORK.test(e.stderr))
      return new TrackerError(
        'unreachable',
        'Could not reach GitHub. Check your connection and try again.',
      );
    return new TrackerError(
      'http',
      `Git could not use the repository's wiki: ${e.stderr.trim()}`,
    );
  };

  /**
   * Git in the clone itself. Its folder is named, so a broken clone never leads git to a repository around it. Git
   * for Windows refuses names Windows cannot hold even in an index; nothing is checked out here, so it need not.
   */
  const inClone = (
    dir: string,
    args: string[],
    o: {
      input?: string;
      env?: Record<string, string>;
      encoding?: 'latin1';
    } = {},
  ) =>
    clonesAt.git.run(dir, ['-c', 'core.protectNTFS=false', ...args], {
      ...(o.input !== undefined && { input: o.input }),
      ...(o.encoding && { encoding: o.encoding }),
      env: { ...o.env, LC_ALL: 'C', GIT_DIR: path.join(dir, '.git') },
    });

  /** Git that talks to the remote: with the connection's token and no other sign-in, and never a question. */
  const remote = async (
    cwd: string,
    args: string[],
    env: Record<string, string> = {},
  ) =>
    clonesAt.git.run(cwd, ['-c', 'credential.helper=', ...args], {
      timeoutMs: REMOTE_TIMEOUT_MS,
      env: {
        ...extraHeaderEnv(
          `https://github.com/${owner}/`,
          await clonesAt.token(),
          undefined,
          'x-access-token',
        ),
        ...env,
        LC_ALL: 'C',
        GCM_INTERACTIVE: 'never',
      },
    });
  const remoteInClone = (dir: string, args: string[]) =>
    remote(dir, args, { GIT_DIR: path.join(dir, '.git') });

  const HEAD = 'refs/remotes/origin/HEAD';

  const readPages = async (
    dir: string,
    head: string,
  ): Promise<Fetched['pages']> => {
    const out = await inClone(dir, ['ls-tree', '-r', '-z', head]);
    const pages: Fetched['pages'] = new Map();
    for (const line of out.split('\0')) {
      // A link or a submodule is no page.
      const m = /^100\d{3} blob ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
      if (!m || !EXT.test(m[2])) continue;
      const pagePath = pagePathOf(m[2]);
      const key = keyOf(pagePath);
      // Two files GitHub shows as one page: the first is the page, for a read and a save alike.
      if (!pages.has(key))
        pages.set(key, { path: pagePath, file: m[2], blob: m[1] });
    }
    return pages;
  };

  const headOf = async (dir: string) =>
    (
      await inClone(dir, [
        'rev-parse',
        '--verify',
        '--quiet',
        `${HEAD}^{commit}`,
      ])
    ).trim();

  /** Brings the clone to what the remote has, whatever state it was in; makes it when there is none. */
  const sync = async (
    clone: Clone,
    repo: string,
    dir: string,
  ): Promise<Fetched> => {
    clone.fetched = null;
    const at = now();
    if (await pathExists(path.join(dir, '.git'))) {
      try {
        await remoteInClone(dir, ['fetch', '--quiet', '--prune', 'origin']);
        const head = await headOf(dir);
        return (clone.fetched = {
          at,
          head,
          pages: await readPages(dir, head),
          texts: new Map(),
        });
      } catch (e) {
        if (!(e instanceof GitError) || isOutside(e))
          throw await explain(repo, e);
        // The clone is broken: it holds nothing of its own, so it is made again.
      }
    }
    await removeTree(dir);
    const parent = path.dirname(dir);
    await fs.mkdir(parent, { recursive: true });
    try {
      await remote(parent, [
        'clone',
        '--quiet',
        '--no-checkout',
        // Whatever name the person's git config gives a clone's remote.
        '--origin',
        'origin',
        '-c',
        'core.longpaths=true',
        remoteUrl(repo),
        dir,
      ]);
    } catch (e) {
      throw await explain(repo, e);
    }
    // A remote without a single commit can be cloned; it has no pages either.
    const head = await headOf(dir).catch(() => null);
    if (head === null) throw await missing(repo);
    return (clone.fetched = {
      at,
      head,
      pages: await readPages(dir, head),
      texts: new Map(),
    });
  };

  /**
   * Every page's text in the fetch, read with one git process the first time a page is asked for: a run's pages then
   * come out of memory, all from the same fetch. A blob is its text, so they hold until the next fetch replaces them.
   */
  const textsOf = async (dir: string, f: Fetched) => {
    if (f.texts.size > 0) return f.texts;
    const blobs = [...new Set([...f.pages.values()].map((p) => p.blob))];
    let batch: string;
    try {
      batch = await inClone(dir, ['cat-file', '--batch'], {
        input: `${blobs.join('\n')}\n`,
        encoding: 'latin1',
      });
    } catch {
      // More text than one git answer may hold: the pages are read one by one as they are asked for.
      f.big = true;
      return f.texts;
    }
    const out = Buffer.from(batch, 'latin1');
    const texts = new Map<string, string>();
    let at = 0;
    for (const blob of blobs) {
      const end = out.indexOf(0x0a, at);
      const m = /^([0-9a-f]+) blob (\d+)$/.exec(
        out.toString('latin1', at, end < 0 ? out.length : end),
      );
      // `<blob> missing`: the text is not in the clone though its tree is.
      if (end < 0 || !m || m[1] !== blob)
        throw new Error(`The wiki's clone has no text for ${blob}.`);
      const start = end + 1;
      at = start + Number(m[2]) + 1;
      texts.set(blob, out.toString('utf8', start, at - 1));
    }
    f.texts = texts;
    return texts;
  };

  /** One page's text: from the fetch's texts, else (a wiki too big for one git answer) read on its own. */
  const textOf = async (dir: string, f: Fetched, blob: string) => {
    if (!f.big) {
      const all = await textsOf(dir, f);
      if (!f.big) return all.get(blob)!;
    }
    const own = f.texts.get(blob);
    if (own !== undefined) return own;
    const text = await inClone(dir, ['cat-file', 'blob', blob]);
    f.texts.set(blob, text);
    return text;
  };

  /** The wiki for a read: as the last fetch left it when that was just now, else fetched. */
  const fetchedNow = async (clone: Clone, repo: string, dir: string) => {
    const f = clone.fetched;
    const age = f ? now() - f.at : Infinity;
    return f && age >= 0 && age < FRESH_MS ? f : sync(clone, repo, dir);
  };

  return {
    async wikis() {
      const found = await Promise.all(
        (await scope.repos()).map(async (repo): Promise<TrackerWiki | null> => {
          let unusable: string | null = null;
          try {
            const r = await repoOf(repo);
            if (r.has_wiki !== true) return null;
            if (r.archived === true)
              unusable =
                'This repository is archived, so its wiki cannot change.';
            else if (r.permissions?.push === false)
              unusable =
                "Your GitHub sign-in may not change this repository's wiki.";
          } catch (e) {
            // The sign-in, the network or the request limit: the same for every repository.
            if (
              !(e instanceof TrackerError) ||
              e instanceof TrackerRateLimited ||
              e.kind === 'unauthorized' ||
              e.kind === 'unreachable'
            )
              throw e;
            // One that is gone, or that GitHub will not show, takes no other's wiki away.
            if (e.kind === 'not-found') return null;
            unusable = e.message;
          }
          return {
            id: repo,
            name: `${repo} wiki`,
            type: 'codeWiki',
            repositoryId: repo,
            version: 'master',
            mappedPath: '/',
            gitUrl: remoteUrl(repo),
            ...(unusable !== null && { unusable }),
          };
        }),
      );
      return found.filter((w) => w !== null);
    },

    async wikiPages(_place, repo) {
      const dir = dirOf(repo);
      const { pages } = await inTurn(dir, (c) => fetchedNow(c, repo, dir));
      // GitHub also takes AsciiDoc, MediaWiki and others. Without this, such a wiki would look empty to a bot.
      if (pages.size === 0)
        throw new TrackerNoWikiPages(
          "This repository's wiki has no Markdown pages.",
        );
      return [...pages.values()].map((p) => ({
        path: p.path,
        gitItemPath: `/${p.file}`,
        isParent: false,
      }));
    },

    async wikiPage(_place, repo, pagePath, o): Promise<BotWikiPage | null> {
      const dir = dirOf(repo);
      return inTurn(dir, async (clone) => {
        const read = async (f: Fetched): Promise<BotWikiPage | null> => {
          const page = f.pages.get(keyOf(pagePath));
          if (!page) return null;
          return {
            path: page.path,
            content: await textOf(dir, f, page.blob),
            etag: page.blob,
            url: pageUrl(repo, page.file),
          };
        };
        const f = o?.fresh
          ? await sync(clone, repo, dir)
          : await fetchedNow(clone, repo, dir);
        try {
          return await read(f);
        } catch {
          // The text is not in the clone though its tree is: a damaged clone, which a fetch does not mend.
          await removeTree(dir);
          const again = await sync(clone, repo, dir);
          return read(again).catch(async (e: unknown) => {
            throw await explain(repo, e);
          });
        }
      });
    },

    async saveWikiPage(_place, repo, pagePath, content, o) {
      const dir = dirOf(repo);
      const person = await me();
      return inTurn(dir, async (clone) => {
        const { head, pages } = await sync(clone, repo, dir);
        const there = pages.get(keyOf(pagePath));
        if ((there?.blob ?? null) !== o.etag) return { saved: false };
        if (!there && !isPlainPath(pagePath))
          throw new TrackerError(
            'http',
            `The wiki cannot have a page named ${JSON.stringify(pagePath)}.`,
          );
        const file = there?.file ?? pageFileOf(pagePath);
        const url = pageUrl(repo, file);
        // An index of this save's own, so one that was cut short leaves no lock behind for the next.
        const index = path.join(dir, '.git', `shellie-index-${randomUUID()}`);
        const inIndex = { env: { GIT_INDEX_FILE: index } };
        try {
          const blob = (
            await inClone(dir, ['hash-object', '-w', '--stdin'], {
              input: content,
            })
          ).trim();
          // The page says this already: there is nothing to commit.
          if (blob === there?.blob) return { saved: true, url };
          // Its text was read with characters lost: a save would write the loss over the whole page.
          if (
            there &&
            !isUtf8(
              Buffer.from(
                await inClone(dir, ['cat-file', 'blob', there.blob], {
                  encoding: 'latin1',
                }),
                'latin1',
              ),
            )
          )
            throw new TrackerError(
              'http',
              `The page ${there.path} is not UTF-8 text, so Shellie does not change it.`,
            );
          await inClone(dir, ['read-tree', head], inIndex);
          // The name goes in on stdin, where no platform changes its spelling.
          await inClone(dir, ['update-index', '-z', '--index-info'], {
            ...inIndex,
            input: `100644 ${blob}\t${file}\0`,
          });
          const tree = (await inClone(dir, ['write-tree'], inIndex)).trim();
          // Git skips a name it will not have, and drops a file that stands where a folder is wanted, without an
          // error: what goes out is this one page and nothing else.
          const changed = await inClone(dir, [
            'diff-tree',
            '-r',
            '-z',
            '--no-renames',
            '--name-only',
            head,
            tree,
          ]);
          if (changed !== `${file}\0`)
            throw new TrackerError(
              'http',
              `The wiki cannot have a page at ${pagePath} without changing another one.`,
            );
          const commit = (
            await inClone(
              dir,
              ['commit-tree', tree, '-p', head, '-m', o.comment],
              {
                env: {
                  GIT_AUTHOR_NAME: person,
                  GIT_AUTHOR_EMAIL: BOT_TAGGER_EMAIL,
                  GIT_COMMITTER_NAME: person,
                  GIT_COMMITTER_EMAIL: BOT_TAGGER_EMAIL,
                },
              },
            )
          ).trim();
          const branch = (await inClone(dir, ['symbolic-ref', HEAD]))
            .trim()
            .replace(/^refs\/remotes\/origin\//, '');
          await remoteInClone(dir, [
            'push',
            '--quiet',
            '--no-verify',
            // Only onto the commit this save was made on: without it, a wiki someone just put back to an older
            // commit would get the removed ones again.
            `--force-with-lease=refs/heads/${branch}:${head}`,
            'origin',
            `${commit}:refs/heads/${branch}`,
          ]);
        } catch (e) {
          if (e instanceof GitError && PUSH_LOST.test(e.stderr)) {
            await sync(clone, repo, dir);
            return { saved: false };
          }
          // Git failed in the clone itself: the next call makes it again.
          if (e instanceof GitError && !isOutside(e))
            await removeTree(dir).catch(() => undefined);
          throw await explain(repo, e);
        } finally {
          await fs.rm(index, { force: true }).catch(() => undefined);
          // The next read fetches: it sees the save, and what others saved around it.
          clone.fetched = null;
        }
        return { saved: true, url };
      });
    },
  };
}
