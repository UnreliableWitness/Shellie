import type { PullInfo, RepoRef } from '../../../shared/tracker';
import {
  type AdoClient,
  type RawHomePr,
  type RawPolicyEvaluation,
  type RawPrComment,
  type RawPrStatus,
  type RawPrThread,
} from '../../services/AdoClient';
import { prWebUrl } from '../../services/azureRepos';
import type { HomePrRow, PrVote, PullsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import { askedIn, PUSHED_WITHIN_MS, whoMayPush } from '../pullAsks';
import { askedRounds, reviewedOf, unlessStands } from '../changeAsked';
import { pickPr, toPrPulse } from './prPulse';

/** Asks once and keeps the answer; a failed ask is dropped, so the next call asks again. */
function remembered<T>(ask: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    if (!p) {
      const asked = ask();
      p = asked;
      asked.catch(() => {
        if (p === asked) p = null;
      });
    }
    return p;
  };
}

/** A vote of Azure DevOps (10, 5, 0, -5, -10); no vote, or one it does not name, is still waiting. */
function voteOf(v: number | undefined = 0): PrVote {
  if (v >= 10) return 'approved';
  if (v >= 5) return 'approved-with-suggestions';
  if (v === -5) return 'changes-asked';
  if (v === -10) return 'rejected';
  return 'waiting';
}

/** An active pull request as Home lists it, or null when Azure DevOps left out the id or the repository. */
export function adoHomeRow(
  raw: RawHomePr,
  organizationUrl: string,
  project: string,
): HomePrRow | null {
  const id = raw.pullRequestId;
  const repo = raw.repository?.name;
  if (typeof id !== 'number' || !repo) return null;
  return {
    id,
    title: raw.title ?? '',
    createdAt: raw.creationDate ?? '',
    isDraft: raw.isDraft === true,
    conflicts: raw.mergeStatus === 'conflicts',
    repo,
    author: {
      id: raw.createdBy?.id ?? '',
      name: raw.createdBy?.displayName ?? '',
    },
    reviewers: (raw.reviewers ?? []).map((r) => ({
      id: r.id ?? '',
      vote: voteOf(r.vote),
    })),
    url: prWebUrl(organizationUrl, project, repo, id),
  };
}

/**
 * The pulls part for Azure DevOps. The place of a repository is its project. Repository ids and who is signed in
 * are asked once per tracker, so until the connection changes.
 */
export function azurePulls(
  client: AdoClient,
  organizationUrl: string,
): PullsPart {
  const repoIds = new Map<string, Promise<string>>();
  /**
   * Runs `use` with the repository's id, looked up once. A failed lookup is not kept. A not-found from `use`
   * drops the id too (the repository may be gone or made again), and the same error goes on unchanged.
   */
  const withRepositoryId = async <T>(
    repo: RepoRef,
    use: (id: string) => Promise<T>,
  ): Promise<T> => {
    const key = JSON.stringify([repo.place, repo.name]);
    let asked = repoIds.get(key);
    if (!asked) {
      const p = client.repositoryId(repo.place, repo.name);
      asked = p;
      repoIds.set(key, p);
      p.catch(() => {
        if (repoIds.get(key) === p) repoIds.delete(key);
      });
    }
    const id = await asked;
    try {
      return await use(id);
    } catch (e) {
      if (
        e instanceof TrackerError &&
        e.kind === 'not-found' &&
        repoIds.get(key) === asked
      )
        repoIds.delete(key);
      throw e;
    }
  };
  const me = remembered(() => client.me());
  const link = (repo: RepoRef, id: number) =>
    prWebUrl(organizationUrl, repo.place, repo.name, id);
  const info = (
    repo: RepoRef,
    repoId: string,
    raw: Pick<PullInfo, 'status' | 'isDraft'> & { pullRequestId: number },
  ): PullInfo => ({
    id: raw.pullRequestId,
    url: link(repo, raw.pullRequestId),
    repositoryId: repoId,
    status: raw.status,
    isDraft: raw.isDraft,
  });

  /** The comments that count for `ended` and `reviewed`: by others than the author (or them too), never a bot's or a service's. */
  const countedOf = <T extends RawPrComment>(
    comments: T[],
    counts: (authorId: string) => boolean,
  ) =>
    comments
      .filter((c) => !c.byShellie && !c.isService && counts(c.authorId))
      .map((c) => ({ ...c, at: c.publishedAt }));
  const counting =
    (pr: { createdById: string | null }, authorCounts: boolean) =>
    (id: string | null) =>
      authorCounts || id !== pr.createdById;

  return {
    findOpen: (repo, branch) =>
      withRepositoryId(repo, async (id) => {
        const raw = await client.findActivePullRequest(repo.place, id, branch);
        return raw ? info(repo, id, raw) : null;
      }),
    create: (repo, input) =>
      withRepositoryId(repo, async (id) =>
        info(
          repo,
          id,
          await client.createPullRequest(repo.place, id, {
            source: input.source,
            target: input.target,
            title: input.title,
            description: input.description,
            workItemId: input.item?.id ?? null,
            isDraft: input.isDraft,
          }),
        ),
      ),
    updateDescription: (repo, id, description) =>
      withRepositoryId(repo, (repoId) =>
        client.updatePullRequestDescription(
          repo.place,
          repoId,
          id,
          description,
        ),
      ),
    state: async (repo, pull) => {
      const raw = await client.pullRequest(
        repo.place,
        pull.repositoryId,
        pull.id,
      );
      return { status: raw.status, isDraft: raw.isDraft };
    },
    ended: async (repo, pull, { authorCounts = false } = {}) => {
      const at = [repo.place, pull.repositoryId, pull.id] as const;
      const pr = await client.pullRequestDetail(...at);
      if (pr.status !== 'completed') return { status: pr.status };
      const counts = counting(pr, authorCounts);
      // A group's vote repeats the vote of a member, who is a reviewer too.
      const stands = pr.reviewers.some(
        (r) =>
          !r.isContainer &&
          !r.isService &&
          counts(r.id) &&
          ['changes-asked', 'rejected'].includes(voteOf(r.vote)),
      );
      const rounds = await client
        .pullRequestComments(...at)
        .then((comments) =>
          askedRounds(countedOf(comments, counts), () =>
            client.pullRequestVersions(...at),
          ),
        )
        .catch(unlessStands(stands));
      return {
        status: 'completed',
        asked: stands || rounds !== 0,
        rounds,
        mergedAt: pr.closedDate ?? '',
        byPerson:
          pr.closedByPerson === true ||
          pr.reviewers.some(
            (r) => !r.isContainer && !r.isService && r.vote > 0,
          ),
      };
    },
    reviewed: async (repo, pull, { authorCounts = false } = {}) => {
      const at = [repo.place, pull.repositoryId, pull.id] as const;
      const pr = await client.pullRequestDetail(...at);
      if (pr.status === 'active') return [];
      return reviewedOf(
        countedOf(
          await client.pullRequestCommentTexts(...at),
          counting(pr, authorCounts),
        ).map((c) => ({
          ...c,
          // Azure DevOps starts a path in the repository with a slash.
          file: c.file?.replace(/^\//, '') ?? null,
        })),
        pr.status === 'completed',
        () => client.pullRequestVersions(...at),
      );
    },
    pulse: async (repo, branch, openedAt, now) => {
      const who = me();
      who.catch(() => undefined);
      const { id, found, evaluations, statuses, threads } =
        await withRepositoryId(repo, async (id) => {
          const found = pickPr(
            await client.pullRequestsForBranch(repo.place, id, branch),
            openedAt,
          );
          let evaluations: RawPolicyEvaluation[] = [];
          let statuses: RawPrStatus[] = [];
          let threads: RawPrThread[] = [];
          // The task list reads CI, review and comments only for active PRs.
          if (found?.status === 'active') {
            [evaluations, statuses, threads] = await Promise.all([
              client.policyEvaluations(
                repo.place,
                found.projectId,
                found.pullRequestId,
              ),
              client.pullRequestStatuses(repo.place, id, found.pullRequestId),
              client.pullRequestThreads(repo.place, id, found.pullRequestId),
            ]);
          }
          return { id, found, evaluations, statuses, threads };
        });
      const { workspaceId: _w, ...pulse } = toPrPulse({
        workspaceId: '',
        pr: found,
        evaluations,
        statuses,
        threads,
        me: await who,
        now,
      });
      return {
        // Azure DevOps gives the web link of a found pull request itself.
        pull: found
          ? {
              id: found.pullRequestId,
              url: found.webUrl,
              repositoryId: id,
              status: found.status,
              isDraft: found.isDraft,
            }
          : null,
        pulse,
      };
    },
    link,
    get: (...a) => client.pullRequest(...a),
    open: (...a) => client.openPullRequests(...a),
    closed: (...a) => client.closedPullRequests(...a),
    forBot: (place, prId) => client.botPullRequest(place, prId),
    createForBot: (...a) => client.createPullRequest(...a),
    versions: (...a) => client.pullRequestVersions(...a),
    workItems: async (...a) =>
      (await client.pullRequestWorkItems(...a)).map((id) => ({
        repo: null,
        id,
      })),
    threadTexts: (...a) => client.prThreadTexts(...a),
    addThread: (...a) => client.addPrThread(...a),
    asks: async (place, repositoryId, prId) => {
      const { status } = await client.pullRequest(place, repositoryId, prId);
      if (status !== 'active') return { status, asks: [] };
      const threads = await client.openPrThreads(place, repositoryId, prId);
      // By default somebody who can only read may comment here. What they may do cannot be asked with a token that has
      // code access only, so it is told by what they did.
      const since = new Date(Date.now() - PUSHED_WITHIN_MS).toISOString();
      const mayPush = await whoMayPush(
        threads.flatMap((t) =>
          t.comments.flatMap((c) => (c.isService ? [] : [c.authorId])),
        ),
        (id) => client.pushedSince(place, repositoryId, id, since),
      );
      return {
        status,
        asks: askedIn(
          threads.map((t) => ({
            thread: t.id,
            // Azure DevOps starts a path in the repository with a slash.
            file: t.file?.replace(/^\//, '') ?? null,
            line: t.line,
            said: t.comments
              .filter((c) => !c.isService && mayPush.has(c.authorId))
              .map((c) => ({
                id: `${t.id}-${c.id}`,
                at: c.publishedAt,
                text: c.text,
                byBot: c.byShellie,
              })),
          })),
        ),
      };
    },
    answer: async (place, repositoryId, prId, thread, content) => {
      if (thread === null)
        await client.addPrThread(place, repositoryId, prId, {
          content,
          closed: true,
        });
      else
        await client.answerPrThread(place, repositoryId, prId, thread, content);
    },
    active: async (place, criteria) =>
      (await client.activePullRequests(place, criteria)).flatMap((r) => {
        const row = adoHomeRow(r, organizationUrl, place);
        return row ? [row] : [];
      }),
  };
}
