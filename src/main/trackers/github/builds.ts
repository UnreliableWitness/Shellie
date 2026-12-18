import type { BotBuild, BotBuildStep } from '../../../shared/botTracker';
import type { BuildsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';

type RestRun = {
  id: number;
  name?: string | null;
  run_number: number;
  workflow_id: number;
  event: string;
  status?: string | null;
  conclusion?: string | null;
  head_branch?: string | null;
  head_sha: string;
  html_url: string;
  updated_at: string;
  pull_requests?: { number: number }[] | null;
  repository: { name: string; full_name: string };
  head_repository?: { full_name: string } | null;
  actor?: { login: string } | null;
};

type RestJob = {
  id: number;
  name: string;
  conclusion?: string | null;
  started_at?: string | null;
  steps?: { name: string; number: number; conclusion?: string | null }[];
};

/** Failed builds a look reads, as on Azure DevOps (`$top=50`). */
const FAILED_MAX = 50;
/** Failed runs read per repository in one look: one page. */
const RUNS_PAGE = 100;
/** Runs this part remembers the repository of, so a run named by its id alone is not looked for again. */
const KNOWN_MAX = 2000;
/** Failure messages GitHub kept for a job that the fixer reads. */
const ANNOTATIONS_MAX = 20;

/**
 * The events whose runs are builds. A pull request's (`pull_request`; the team rule applies to its author) or a
 * branch's, started by what the repository's own people do. Every other event is left out: an issue, a comment or
 * another workflow can start a run on the main branch whose log an outsider wrote, a `schedule` run is mostly a
 * sweep over outsiders' issues (stale, triage) that echoes them into its log, and `pull_request_target` runs the
 * base branch's code, not the pull request's.
 */
const PR_EVENTS = new Set(['pull_request']);
const BRANCH_EVENTS = new Set(['push', 'workflow_dispatch', 'merge_group']);

const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** What a run is known by after it was read once: where it is, and what it ran. */
type Known = {
  repo: string;
  workflowId: number;
  branch: string;
  event: string;
  prId: number | null;
};

/**
 * The builds part for GitHub: builds are GitHub Actions workflow runs in the project's repositories. A run's id is
 * GitHub's own, so a run is found by its id alone; this part remembers which repository each run it read is in and
 * otherwise asks each of the project's repositories. A pipeline is a workflow, a step's log is its job's log.
 */
export function githubBuilds(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
): BuildsPart {
  const { owner } = scope;
  const known = new Map<number, Known>();
  const workflows = new Map<number, string>();

  const remember = (run: RestRun) => {
    const prId = PR_EVENTS.has(run.event)
      ? (run.pull_requests?.[0]?.number ?? null)
      : null;
    known.delete(run.id);
    known.set(run.id, {
      repo: run.repository.name,
      workflowId: run.workflow_id,
      branch: run.head_branch ?? '',
      event: run.event,
      prId,
    });
    workflows.set(run.workflow_id, run.repository.name);
    // The oldest go first.
    for (const id of known.keys()) {
      if (known.size <= KNOWN_MAX) break;
      known.delete(id);
    }
  };

  /** Reads `path` in each of the project's repositories until one has it; null when none does. */
  const inSomeRepo = async <T>(
    path: (repo: string) => string,
  ): Promise<{ repo: string; found: T } | null> => {
    for (const repo of await scope.repos()) {
      try {
        return { repo, found: await client.rest<T>('GET', path(repo)) };
      } catch (e) {
        if (e instanceof TrackerError && e.kind === 'not-found') continue;
        throw e;
      }
    }
    return null;
  };

  /** Where a run is; a run in none of the project's repositories is not the project's. */
  const runOf = async (id: number): Promise<Known> => {
    const k = known.get(id);
    if (k) return k;
    const hit = await inSomeRepo<RestRun>(
      (repo) => `${repoPath(owner, repo)}/actions/runs/${id}`,
    );
    if (!hit)
      throw new TrackerError(
        'not-found',
        `GitHub has no run ${id} in the project’s repositories.`,
      );
    remember(hit.found);
    return known.get(id) as Known;
  };

  /** The open pull request a run was for, with its author; null when it is over or cannot be read. */
  const openPr = async (
    repo: string,
    n: number,
  ): Promise<{ author: string | null } | null> => {
    try {
      const pr = await client.rest<{
        state: string;
        user?: { login: string } | null;
      }>('GET', `${repoPath(owner, repo)}/pulls/${n}`);
      return pr.state === 'open' ? { author: pr.user?.login ?? null } : null;
    } catch (e) {
      if (e instanceof TrackerError && e.kind === 'not-found') return null;
      throw e;
    }
  };

  const failedRuns = async (repo: string): Promise<RestRun[]> =>
    (
      await client.rest<{ workflow_runs?: RestRun[] }>(
        'GET',
        `${repoPath(owner, repo)}/actions/runs?status=failure&per_page=${RUNS_PAGE}`,
      )
    ).workflow_runs ?? [];

  return {
    /**
     * Each repository's newest failed runs (one page), finished since `since`, newest first, the newest of a
     * workflow on a branch (or of a pull request) only. A pull request's run carries the pull request's author; it
     * is left out when the pull request is over or comes from a fork, whose branch is not in the repository.
     */
    async failedBuilds(_place, since) {
      const from = Date.parse(since);
      const runs: RestRun[] = [];
      for (const repo of await scope.repos())
        runs.push(...(await failedRuns(repo)));
      runs.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      const out: BotBuild[] = [];
      const seen = new Set<string>();
      for (const run of runs) {
        if (out.length >= FAILED_MAX) break;
        if (
          run.conclusion !== 'failure' ||
          !(Date.parse(run.updated_at) >= from)
        )
          continue;
        remember(run);
        const isPr = PR_EVENTS.has(run.event);
        if (!isPr && !BRANCH_EVENTS.has(run.event)) continue;
        const prId = isPr ? (run.pull_requests?.[0]?.number ?? null) : null;
        // A fork's pull request names no pull request here, and its branch is not in this repository.
        if (isPr && prId === null) continue;
        if (
          run.head_repository &&
          run.head_repository.full_name !== run.repository.full_name
        )
          continue;
        if (!run.head_branch) continue;
        const where = `${run.repository.name} ${run.workflow_id} ${
          prId === null ? `heads/${run.head_branch}` : `pull/${prId}`
        }`;
        // An older failed run of the same workflow there is never the one to fix.
        if (seen.has(where)) continue;
        seen.add(where);
        let author: string | null = run.actor?.login ?? null;
        if (prId !== null) {
          const pr = await openPr(run.repository.name, prId);
          if (!pr) continue;
          author = pr.author;
        }
        out.push({
          id: run.id,
          number: `#${run.run_number}`,
          pipelineId: run.workflow_id,
          pipeline: run.name ?? '',
          repo: run.repository.name,
          repoId: run.repository.name,
          branch: run.head_branch,
          commit: run.head_sha,
          prId,
          prAuthorId: author,
          finishedAt: run.updated_at,
          url: run.html_url,
        });
      }
      return out;
    },

    /** Whether no run of the workflow finished after this one there: on its branch, or for its pull request. */
    async isNewestBuild(_place, o) {
      const run = await runOf(o.buildId);
      const pr = /^refs\/pull\/(\d+)\/merge$/.exec(o.ref);
      const branch = pr ? run.branch : o.ref.replace(/^refs\/heads\//, '');
      const page = await client.rest<{ workflow_runs?: RestRun[] }>(
        'GET',
        `${repoPath(owner, run.repo)}/actions/workflows/${o.pipelineId}/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=20`,
      );
      // A branch's runs and a pull request's runs from that branch are told apart by their event.
      const newest = (page.workflow_runs ?? []).find((r) =>
        pr
          ? PR_EVENTS.has(r.event) &&
            r.pull_requests?.some((p) => p.number === Number(pr[1]))
          : BRANCH_EVENTS.has(r.event),
      );
      return newest?.id === o.buildId;
    },

    /**
     * The failed steps of the run's failed jobs, in the order they ran. A step's log is its job's (GitHub keeps one
     * per job); the failure messages GitHub kept for a job go with its first failed step.
     */
    async failedBuildSteps(_place, buildId) {
      const run = await runOf(buildId);
      const path = repoPath(owner, run.repo);
      // One page: a run has at most 100 jobs worth reading.
      const jobs =
        (
          await client.rest<{ jobs?: RestJob[] }>(
            'GET',
            `${path}/actions/runs/${buildId}/jobs?filter=latest&per_page=100`,
          )
        ).jobs ?? [];
      const failed = jobs
        .filter((j) => j.conclusion === 'failure')
        .sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''));
      const out: BotBuildStep[] = [];
      for (const job of failed) {
        let issues: string[] = [];
        try {
          const notes = await client.rest<
            { message?: string | null; annotation_level?: string }[]
          >(
            'GET',
            `${path}/check-runs/${job.id}/annotations?per_page=${ANNOTATIONS_MAX}`,
          );
          issues = notes.flatMap((n) =>
            n.annotation_level === 'failure' && n.message ? [n.message] : [],
          );
        } catch {
          // Without them the log still says what went wrong.
        }
        const steps = (job.steps ?? [])
          .filter((s) => s.conclusion === 'failure')
          .sort((a, b) => a.number - b.number);
        const names =
          steps.length > 0
            ? steps.map((s) => `${job.name}: ${s.name}`)
            : [job.name];
        // The job's log once, with its first failed step: the others are in it.
        names.forEach((name, i) =>
          out.push({
            name,
            logId: i === 0 ? job.id : null,
            issues: i === 0 ? issues : [],
          }),
        );
      }
      return out;
    },

    /** A job's log, a line each. */
    async buildLog(_place, buildId, logId) {
      const run = await runOf(buildId);
      const text = await client.download(
        `${repoPath(owner, run.repo)}/actions/jobs/${logId}/logs`,
      );
      const lines = text.split(/\r?\n/);
      if (lines.at(-1) === '') lines.pop();
      return lines;
    },

    /** The workflow's file (`.github/workflows/ci.yml`). */
    async pipelineFile(_place, pipelineId) {
      const at = (repo: string) =>
        `${repoPath(owner, repo)}/actions/workflows/${pipelineId}`;
      const repo = workflows.get(pipelineId);
      const hit = repo
        ? {
            repo,
            found: await client.rest<{ path?: string | null }>('GET', at(repo)),
          }
        : await inSomeRepo<{ path?: string | null }>(at);
      return hit?.found.path || null;
    },

    /**
     * Runs by their ids (at most 100), looked for among each repository's newest failed runs (marks are made on
     * failed runs): one read a repository. A run read before that is not among them is asked for in its repository;
     * the others are left out.
     */
    async buildsByIds(_place, ids) {
      const wanted = new Set(
        ids.filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100),
      );
      if (wanted.size === 0) return [];
      const runs = new Map<number, RestRun>();
      for (const repo of await scope.repos())
        for (const r of await failedRuns(repo)) {
          remember(r);
          if (wanted.has(r.id)) runs.set(r.id, r);
        }
      for (const id of wanted) {
        const k = known.get(id);
        if (runs.has(id) || !k) continue;
        try {
          runs.set(
            id,
            await client.rest<RestRun>(
              'GET',
              `${repoPath(owner, k.repo)}/actions/runs/${id}`,
            ),
          );
        } catch (e) {
          if (!(e instanceof TrackerError && e.kind === 'not-found')) throw e;
        }
      }
      return [...wanted].flatMap((id) => {
        const r = runs.get(id);
        return r
          ? [
              {
                id,
                number: `#${r.run_number}`,
                pipeline: r.name ?? '',
                finishedAt: r.updated_at,
                url: r.html_url,
              },
            ]
          : [];
      });
    },
  };
}
