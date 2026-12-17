import type { PullInfo, RepoRef } from '../../../shared/tracker';
import {
  type AdoClient,
  type RawPolicyEvaluation,
  type RawPrStatus,
  type RawPrThread,
} from '../../services/AdoClient';
import { prWebUrl } from '../../services/azureRepos';
import type { PullsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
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
    state: async (repo, pull) => {
      const raw = await client.pullRequest(
        repo.place,
        pull.repositoryId,
        pull.id,
      );
      return { status: raw.status, isDraft: raw.isDraft };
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
    active: (...a) => client.activePullRequests(...a),
  };
}
