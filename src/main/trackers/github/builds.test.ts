import { describe, expect, it } from 'vitest';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { githubBuilds } from './builds';
import { GitHubClient } from './GitHubClient';

const run = (id: number, repo: string, over: Record<string, unknown> = {}) => ({
  id,
  name: 'CI',
  run_number: id - 1000,
  workflow_id: 77,
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  head_branch: 'main',
  head_sha: `sha${id}`,
  html_url: `https://github.com/acme/${repo}/actions/runs/${id}`,
  updated_at: '2026-12-16T10:00:00Z',
  pull_requests: [],
  repository: { name: repo, full_name: `acme/${repo}` },
  head_repository: { full_name: `acme/${repo}` },
  actor: { login: 'dries' },
  ...over,
});

const FAILED = (repo: string) =>
  `GET /repos/acme/${repo}/actions/runs?status=failure&per_page=100`;

/** The log store GitHub redirects to: another host, reached without the token. */
const LOGS_HOST = 'https://pipelines.actions.githubusercontent.example';

function make(rest: Record<string, FakeAnswer>, repos = ['web', 'api']) {
  const gh = fakeGithub(rest);
  const elsewhere: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    if (input.startsWith(LOGS_HOST)) {
      elsewhere.push({
        url: input,
        auth:
          (init?.headers as Record<string, string> | undefined)
            ?.Authorization ?? null,
      });
      return new Response('2026-12-16T10:00:00Z step 1\r\nError: boom\n', {
        status: 200,
      });
    }
    return gh.fetch(input, init);
  }) as unknown as typeof fetch;
  const client = new GitHubClient(async () => 't', fetchImpl);
  const builds = githubBuilds(client, {
    owner: 'acme',
    repos: async () => repos,
  });
  return { builds, calls: gh.calls, elsewhere };
}

describe('githubBuilds.failedBuilds', () => {
  it('reads every repository, newest first, the newest of a workflow on a branch only', async () => {
    const { builds } = make({
      [FAILED('web')]: {
        body: {
          workflow_runs: [
            run(1003, 'web', { updated_at: '2026-12-16T12:00:00Z' }),
            // Older failure of the same workflow on main: left out.
            run(1001, 'web', { updated_at: '2026-12-15T12:00:00Z' }),
            // Before `since`.
            run(1000, 'web', {
              workflow_id: 78,
              updated_at: '2026-12-01T12:00:00Z',
            }),
          ],
        },
      },
      [FAILED('api')]: {
        body: {
          workflow_runs: [
            run(1002, 'api', {
              updated_at: '2026-12-16T11:00:00Z',
              name: 'Build',
              head_branch: 'feature/x',
            }),
          ],
        },
      },
    });
    const got = await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(got.map((b) => b.id)).toEqual([1003, 1002]);
    expect(got[0]).toEqual({
      id: 1003,
      number: '#3',
      pipelineId: 77,
      pipeline: 'CI',
      repo: 'web',
      repoId: 'web',
      branch: 'main',
      commit: 'sha1003',
      prId: null,
      prAuthorId: 'dries',
      finishedAt: '2026-12-16T12:00:00Z',
      url: 'https://github.com/acme/web/actions/runs/1003',
    });
    expect(got[1]).toMatchObject({
      repo: 'api',
      pipeline: 'Build',
      branch: 'feature/x',
    });
  });

  it('gives a pull request’s run its author, and leaves closed and fork pull requests out', async () => {
    const pr = (id: number, n: number, over: Record<string, unknown> = {}) =>
      run(id, 'web', {
        event: 'pull_request',
        head_branch: `topic-${n}`,
        pull_requests: [{ number: n }],
        actor: { login: 'pusher' },
        ...over,
      });
    const { builds } = make(
      {
        [FAILED('web')]: {
          body: {
            workflow_runs: [
              pr(1010, 5),
              pr(1011, 6),
              // A fork's run names no pull request.
              pr(1012, 7, {
                pull_requests: [],
                head_repository: { full_name: 'stranger/web' },
              }),
            ],
          },
        },
        'GET /repos/acme/web/pulls/5': {
          body: { state: 'open', user: { login: 'Ann' } },
        },
        'GET /repos/acme/web/pulls/6': {
          body: { state: 'closed', user: { login: 'Bo' } },
        },
      },
      ['web'],
    );
    const got = await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      id: 1010,
      prId: 5,
      prAuthorId: 'Ann',
      branch: 'topic-5',
      commit: 'sha1010',
    });
  });

  it('takes a branch’s runs of push, dispatch and merge queue only, a pull request’s of pull_request only', async () => {
    const on = (
      id: number,
      event: string,
      over: Record<string, unknown> = {},
    ) => run(id, 'web', { event, workflow_id: id, ...over });
    const { builds } = make(
      {
        [FAILED('web')]: {
          body: {
            workflow_runs: [
              on(2001, 'push'),
              on(2003, 'workflow_dispatch'),
              on(2004, 'merge_group'),
              // A scheduled sweep (stale issues, triage) reads outsiders' issue titles and bodies into its log.
              on(2002, 'schedule'),
              // Started by an outsider's issue or comment, or by another workflow, on the main branch.
              on(2005, 'issues', { actor: { login: 'stranger' } }),
              on(2006, 'issue_comment', { actor: { login: 'stranger' } }),
              on(2007, 'workflow_run'),
              on(2008, 'pull_request_review'),
              on(2009, 'release'),
              // Runs the base branch's code for a pull request.
              on(2010, 'pull_request_target', {
                pull_requests: [{ number: 5 }],
              }),
            ],
          },
        },
        'GET /repos/acme/web/pulls/5': {
          body: { state: 'open', user: { login: 'Ann' } },
        },
      },
      ['web'],
    );
    expect(
      (await builds.failedBuilds('S', '2026-12-10T00:00:00Z')).map((b) => b.id),
    ).toEqual([2001, 2003, 2004]);
  });

  it('asks nothing without repositories', async () => {
    const { builds, calls } = make({}, []);
    expect(await builds.failedBuilds('S', '2026-12-10T00:00:00Z')).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('githubBuilds reads of one run', () => {
  const listed = {
    [FAILED('web')]: { body: { workflow_runs: [run(1003, 'web')] } },
    [FAILED('api')]: { body: { workflow_runs: [] } },
  };

  it('isNewestBuild compares the newest completed run of the workflow on the branch, not a pull request’s', async () => {
    const { builds, calls } = make({
      ...listed,
      'GET /repos/acme/web/actions/workflows/77/runs': {
        body: {
          workflow_runs: [
            run(1005, 'web', {
              event: 'pull_request',
              pull_requests: [{ number: 9 }],
            }),
            run(1003, 'web'),
          ],
        },
      },
    });
    await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(
      await builds.isNewestBuild('S', {
        pipelineId: 77,
        ref: 'refs/heads/main',
        buildId: 1003,
      }),
    ).toBe(true);
    expect(calls.at(-1)?.path).toBe(
      '/repos/acme/web/actions/workflows/77/runs?branch=main&status=completed&per_page=20',
    );
    // A newer run of pull request 9 says the pull request's run 1005 is the newest there; 1003 is not.
    expect(
      await builds.isNewestBuild('S', {
        pipelineId: 77,
        ref: 'refs/pull/9/merge',
        buildId: 1003,
      }),
    ).toBe(false);
  });

  it('finds a run it has not read in the project’s repositories', async () => {
    const { builds, calls } = make({
      'GET /repos/acme/api/actions/runs/1003': { body: run(1003, 'api') },
      'GET /repos/acme/api/actions/workflows/77/runs': {
        body: { workflow_runs: [run(1004, 'api')] },
      },
    });
    expect(
      await builds.isNewestBuild('S', {
        pipelineId: 77,
        ref: 'refs/heads/main',
        buildId: 1003,
      }),
    ).toBe(false);
    expect(calls.map((c) => c.path).slice(0, 2)).toEqual([
      '/repos/acme/web/actions/runs/1003',
      '/repos/acme/api/actions/runs/1003',
    ]);
    // Remembered: not looked for again.
    await builds.isNewestBuild('S', {
      pipelineId: 77,
      ref: 'refs/heads/main',
      buildId: 1003,
    });
    expect(
      calls.filter((c) => c.path.endsWith('/actions/runs/1003')),
    ).toHaveLength(2);
  });

  it('a run in none of the repositories is not found', async () => {
    const { builds } = make({});
    await expect(builds.failedBuildSteps('S', 42)).rejects.toThrow(
      'GitHub has no run 42 in the project’s repositories.',
    );
  });

  it('failedBuildSteps gives the failed steps of the failed jobs in the order they ran, the log being the job’s', async () => {
    const { builds } = make({
      ...listed,
      'GET /repos/acme/web/actions/runs/1003/jobs': {
        body: {
          jobs: [
            {
              id: 502,
              name: 'test',
              conclusion: 'failure',
              started_at: '2026-12-16T10:05:00Z',
              steps: [
                { name: 'Unit', number: 4, conclusion: 'failure' },
                { name: 'Lint', number: 3, conclusion: 'failure' },
                { name: 'Setup', number: 1, conclusion: 'success' },
              ],
            },
            {
              id: 501,
              name: 'build',
              conclusion: 'failure',
              started_at: '2026-12-16T10:01:00Z',
              steps: [],
            },
            { id: 503, name: 'docs', conclusion: 'success', steps: [] },
          ],
        },
      },
      'GET /repos/acme/web/check-runs/502/annotations': {
        body: [
          {
            message: 'Process completed with exit code 1.',
            annotation_level: 'failure',
          },
          { message: 'Node 16 is old', annotation_level: 'warning' },
        ],
      },
      'GET /repos/acme/web/check-runs/501/annotations': {
        status: 403,
        body: { message: 'Forbidden' },
      },
    });
    await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(await builds.failedBuildSteps('S', 1003)).toEqual([
      { name: 'build', logId: 501, issues: [] },
      {
        name: 'test: Lint',
        logId: 502,
        issues: ['Process completed with exit code 1.'],
      },
      // The job's log is read once.
      { name: 'test: Unit', logId: null, issues: [] },
    ]);
  });

  it('buildLog follows the redirect without the token and splits the lines', async () => {
    const { builds, calls, elsewhere } = make({
      ...listed,
      'GET /repos/acme/web/actions/jobs/502/logs': {
        status: 302,
        headers: { location: `${LOGS_HOST}/logs/502?sig=x` },
      },
    });
    await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(await builds.buildLog('S', 1003, 502)).toEqual([
      '2026-12-16T10:00:00Z step 1',
      'Error: boom',
    ]);
    expect(calls.at(-1)?.path).toBe('/repos/acme/web/actions/jobs/502/logs');
    expect(elsewhere).toEqual([
      { url: `${LOGS_HOST}/logs/502?sig=x`, auth: null },
    ]);
  });

  it('pipelineFile is the workflow’s path, in the repository its run was in', async () => {
    const { builds, calls } = make({
      ...listed,
      'GET /repos/acme/web/actions/workflows/77': {
        body: { id: 77, path: '.github/workflows/ci.yml' },
      },
    });
    await builds.failedBuilds('S', '2026-12-10T00:00:00Z');
    expect(await builds.pipelineFile('S', 77)).toBe('.github/workflows/ci.yml');
    expect(calls.at(-1)?.path).toBe('/repos/acme/web/actions/workflows/77');
  });

  it('pipelineFile looks for a workflow it has not seen in each repository', async () => {
    const { builds } = make({
      'GET /repos/acme/api/actions/workflows/88': {
        body: { id: 88, path: '.github/workflows/release.yml' },
      },
    });
    expect(await builds.pipelineFile('S', 88)).toBe(
      '.github/workflows/release.yml',
    );
    expect(await builds.pipelineFile('S', 99)).toBeNull();
  });
});

describe('githubBuilds.buildsByIds', () => {
  it('finds runs among the newest failed ones, asks a remembered one in its repository, and leaves the rest out', async () => {
    const { builds, calls } = make({
      [FAILED('web')]: {
        body: { workflow_runs: [run(1003, 'web'), run(1004, 'web')] },
      },
      [FAILED('api')]: { body: { workflow_runs: [run(1006, 'api')] } },
      'GET /repos/acme/web/actions/runs/1007': { body: run(1007, 'web') },
    });
    expect(await builds.buildsByIds('S', [1006, 1003, 1999, -1, 1.5])).toEqual([
      {
        id: 1006,
        number: '#6',
        pipeline: 'CI',
        finishedAt: '2026-12-16T10:00:00Z',
        url: 'https://github.com/acme/api/actions/runs/1006',
      },
      {
        id: 1003,
        number: '#3',
        pipeline: 'CI',
        finishedAt: '2026-12-16T10:00:00Z',
        url: 'https://github.com/acme/web/actions/runs/1003',
      },
    ]);
    // One read a repository, and a run known from before that is not among them is asked for in its repository.
    await builds.failedBuildSteps('S', 1007).catch(() => undefined);
    const before = calls.length;
    expect(
      (await builds.buildsByIds('S', [1004, 1007])).map((b) => b.id),
    ).toEqual([1004, 1007]);
    expect(calls.slice(before).map((c) => c.path)).toEqual([
      '/repos/acme/web/actions/runs?status=failure&per_page=100',
      '/repos/acme/api/actions/runs?status=failure&per_page=100',
      '/repos/acme/web/actions/runs/1007',
    ]);
  });

  it('asks nothing for no ids', async () => {
    const { builds, calls } = make({});
    expect(await builds.buildsByIds('S', [0, -3])).toEqual([]);
    expect(calls).toEqual([]);
  });
});
