import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { isPrSummary, renderPrSummary } from '../../../shared/botPr';
import { TrackerError } from '../TrackerError';
import { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';
import { githubPulls } from './pulls';
import type { GraphPull } from './pulse';

const NOW = new Date('2026-12-17T10:00:00Z');
const scope: GitHubScope = {
  owner: 'acme',
  ownerKind: 'organization',
  board: null,
  repos: async () => [],
};
const repo = { place: 'web', name: 'web' };

const graph = (over: Partial<GraphPull> = {}): GraphPull => ({
  number: 7,
  url: 'https://github.com/acme/web/pull/7',
  state: 'OPEN',
  isDraft: false,
  createdAt: '2026-12-16T10:00:00Z',
  closedAt: null,
  mergedAt: null,
  mergeable: 'MERGEABLE',
  reviewDecision: null,
  latestReviews: { nodes: [] },
  reviewThreads: { nodes: [] },
  commits: { nodes: [] },
  ...over,
});

function make() {
  const rest = vi.fn(async (..._a: unknown[]): Promise<unknown> => []);
  const graphql = vi.fn(
    async (
      _q: string,
      vars?: Record<string, unknown>,
      _o?: unknown,
    ): Promise<unknown> => {
      const data: Record<string, unknown> = {};
      for (const k of Object.keys(vars ?? {}))
        if (k.startsWith('b'))
          data[`r${k.slice(1)}`] = {
            pullRequests: {
              nodes: [graph({ number: Number(k.slice(1)) + 1 })],
            },
          };
      return { data, errors: [] };
    },
  );
  const client = { rest, graphql } as unknown as GitHubClient;
  const pulls = githubPulls(client, scope, async () => 'me');
  return { rest, graphql, pulls };
}

describe('githubPulls', () => {
  describe('pulse', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('gathers three calls of one tick into one query with three aliases', async () => {
      const { graphql, pulls } = make();
      const all = Promise.all(
        ['a', 'b', 'c'].map((b) => pulls.pulse(repo, b, null, NOW)),
      );
      await vi.advanceTimersByTimeAsync(60);
      const got = await all;
      expect(graphql).toHaveBeenCalledTimes(1);
      const [query, vars, opts] = graphql.mock.calls[0];
      expect(vars).toEqual({
        owner: 'acme',
        n0: 'web',
        b0: 'a',
        n1: 'web',
        b1: 'b',
        n2: 'web',
        b2: 'c',
      });
      expect(opts).toEqual({ partial: true });
      expect(query).not.toContain('"a"');
      expect(query.match(/r\d: repository/g)).toHaveLength(3);
      expect(got.map((g) => g.pull?.id)).toEqual([1, 2, 3]);
      expect(got[0].pull).toMatchObject({
        repositoryId: 'web',
        status: 'active',
        url: 'https://github.com/acme/web/pull/7',
      });
    });

    it('makes two queries for 25 calls', async () => {
      const { graphql, pulls } = make();
      const all = Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          pulls.pulse(repo, `b${i}`, null, NOW),
        ),
      );
      await vi.advanceTimersByTimeAsync(60);
      await all;
      expect(graphql).toHaveBeenCalledTimes(2);
      expect(
        Object.keys(graphql.mock.calls[0][1]!).filter((k) => k[0] === 'b'),
      ).toHaveLength(20);
      expect(
        Object.keys(graphql.mock.calls[1][1]!).filter((k) => k[0] === 'b'),
      ).toHaveLength(5);
    });

    it('rejects only the caller whose repository came back null', async () => {
      const { graphql, pulls } = make();
      graphql.mockResolvedValueOnce({
        data: {
          r0: null,
          r1: { pullRequests: { nodes: [] } },
        },
        errors: [{ type: 'NOT_FOUND', message: 'x' }],
      });
      const bad = pulls.pulse(repo, 'a', null, NOW);
      const good = pulls.pulse(repo, 'b', null, NOW);
      const badSeen = bad.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(60);
      const e = await badSeen;
      expect(e).toBeInstanceOf(TrackerError);
      expect((e as TrackerError).kind).toBe('not-found');
      expect((await good).pull).toBeNull();
    });

    it('rejects only its own query when one of two fails', async () => {
      const { graphql, pulls } = make();
      graphql.mockRejectedValueOnce(new TrackerError('http', 'boom'));
      const all = Array.from({ length: 21 }, (_, i) =>
        pulls.pulse(repo, `b${i}`, null, NOW).then(
          () => 'ok',
          () => 'fail',
        ),
      );
      await vi.advanceTimersByTimeAsync(60);
      const got = await Promise.all(all);
      expect(got.filter((g) => g === 'fail')).toHaveLength(20);
      expect(got[20]).toBe('ok');
    });

    it('gives the empty pulse when the branch has no pull request', async () => {
      const { graphql, pulls } = make();
      graphql.mockResolvedValueOnce({
        data: { r0: { pullRequests: { nodes: [] } } },
        errors: [],
      });
      const r = pulls.pulse(repo, 'a', null, NOW);
      await vi.advanceTimersByTimeAsync(60);
      const got = await r;
      expect(got.pull).toBeNull();
      expect(got.pulse.pr).toBeNull();
      expect(got.pulse.review).toBe('none');
    });

    it('prefers an older open pull request over a newer closed one', async () => {
      const { graphql, pulls } = make();
      graphql.mockResolvedValueOnce({
        data: {
          r0: {
            pullRequests: {
              nodes: [
                graph({
                  number: 9,
                  state: 'CLOSED',
                  closedAt: '2026-12-16T00:00:00Z',
                }),
                graph({ number: 5, state: 'OPEN' }),
              ],
            },
          },
        },
        errors: [],
      });
      const r = pulls.pulse(repo, 'a', null, NOW);
      await vi.advanceTimersByTimeAsync(60);
      expect((await r).pull?.id).toBe(5);
      expect(graphql.mock.calls[0][0]).toContain('first: 5');
    });

    it('takes the newest ended closed one since the task was opened', async () => {
      const { graphql, pulls } = make();
      graphql.mockResolvedValueOnce({
        data: {
          r0: {
            pullRequests: {
              nodes: [
                graph({
                  number: 9,
                  state: 'CLOSED',
                  closedAt: '2026-12-01T00:00:00Z',
                }),
                graph({
                  number: 8,
                  state: 'MERGED',
                  mergedAt: '2026-12-14T00:00:00Z',
                }),
                graph({
                  number: 7,
                  state: 'CLOSED',
                  closedAt: '2026-12-12T00:00:00Z',
                }),
              ],
            },
          },
        },
        errors: [],
      });
      const r = pulls.pulse(repo, 'a', '2026-12-10T00:00:00Z', NOW);
      await vi.advanceTimersByTimeAsync(60);
      expect((await r).pull?.id).toBe(8);
    });

    it('ignores a pull request closed before the task was opened', async () => {
      const { graphql, pulls } = make();
      graphql.mockResolvedValueOnce({
        data: {
          r0: {
            pullRequests: {
              nodes: [
                graph({ state: 'MERGED', mergedAt: '2026-12-01T00:00:00Z' }),
              ],
            },
          },
        },
        errors: [],
      });
      const r = pulls.pulse(repo, 'a', '2026-12-10T00:00:00Z', NOW);
      await vi.advanceTimersByTimeAsync(60);
      expect((await r).pull).toBeNull();
    });

    it('remembers the conflict value for an unknown mergeable', async () => {
      const { graphql, pulls } = make();
      const reply = (mergeable: GraphPull['mergeable']) => ({
        data: { r0: { pullRequests: { nodes: [graph({ mergeable })] } } },
        errors: [],
      });
      graphql
        .mockResolvedValueOnce(reply('CONFLICTING'))
        .mockResolvedValueOnce(reply('UNKNOWN'));
      const first = pulls.pulse(repo, 'a', null, NOW);
      await vi.advanceTimersByTimeAsync(60);
      expect((await first).pulse.conflict).toBe(true);
      const second = pulls.pulse(repo, 'a', null, NOW);
      await vi.advanceTimersByTimeAsync(60);
      expect((await second).pulse.conflict).toBe(true);
    });
  });

  describe('REST', () => {
    const rest = (over: object = {}) => ({
      number: 4,
      html_url: 'https://github.com/acme/web/pull/4',
      state: 'open',
      draft: false,
      merged_at: null,
      ...over,
    });

    it('finds the open pull request of a branch', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValueOnce([rest()]);
      expect(await pulls.findOpen(repo, 'feat/x')).toEqual({
        id: 4,
        url: 'https://github.com/acme/web/pull/4',
        repositoryId: 'web',
        status: 'active',
        isDraft: false,
      });
      expect(r).toHaveBeenCalledWith(
        'GET',
        '/repos/acme/web/pulls?head=acme%3Afeat%2Fx&state=open',
      );
      r.mockResolvedValueOnce([]);
      expect(await pulls.findOpen(repo, 'none')).toBeNull();
    });

    const input = {
      source: 'feat',
      target: 'main',
      title: 'T',
      description: 'Body',
      item: { place: 'web', id: 12 },
      isDraft: true,
    };

    it('opens a draft unless told not to, as Azure DevOps does', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValue(rest());
      const { isDraft: _, ...noDraft } = input;
      await pulls.create(repo, noDraft);
      expect(r.mock.calls[0][2]).toMatchObject({ draft: true });
      await pulls.create(repo, { ...input, isDraft: false });
      expect(r.mock.calls[1][2]).toMatchObject({ draft: false });
    });

    it('appends the Closes line once', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValue(rest({ draft: true }));
      await pulls.create(repo, input);
      expect(r.mock.calls[0][2]).toMatchObject({
        head: 'feat',
        base: 'main',
        draft: true,
        body: 'Body\n\nCloses acme/web#12',
      });
      await pulls.create(repo, {
        ...input,
        description: 'Body\n\nCloses acme/web#12',
      });
      expect((r.mock.calls[1][2] as { body: string }).body).toBe(
        'Body\n\nCloses acme/web#12',
      );
      await pulls.create(repo, { ...input, item: null });
      expect((r.mock.calls[2][2] as { body: string }).body).toBe('Body');
    });

    it('rewrites the body of a pull request and keeps its Closes line', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValueOnce({ body: 'Old\n\nCloses acme/web#12' });
      r.mockResolvedValueOnce(rest());
      await pulls.updateDescription(repo, 4, 'New text');
      expect(r.mock.calls[0]).toEqual(['GET', '/repos/acme/web/pulls/4']);
      expect(r.mock.calls[1]).toEqual([
        'PATCH',
        '/repos/acme/web/pulls/4',
        { body: 'New text\n\nCloses acme/web#12' },
      ]);
    });

    it('rewrites a body that has no Closes line as it is', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValueOnce({ body: null });
      r.mockResolvedValueOnce(rest());
      await pulls.updateDescription(repo, 4, 'New text');
      expect(r.mock.calls[1][2]).toEqual({ body: 'New text' });
    });

    it('answers "already exists" with the open pull request', async () => {
      const { rest: r, pulls } = make();
      r.mockRejectedValueOnce(
        new TrackerError(
          'conflict',
          'Validation Failed: A pull request ALREADY EXISTS for acme:feat.',
          422,
        ),
      );
      r.mockResolvedValueOnce([rest({ number: 9 })]);
      expect((await pulls.create(repo, input)).id).toBe(9);
    });

    it('surfaces another 422 as it is, without looking', async () => {
      const { rest: r, pulls } = make();
      r.mockRejectedValueOnce(
        new TrackerError(
          'conflict',
          'Validation Failed: No commits between main and feat',
          422,
        ),
      );
      await expect(pulls.create(repo, input)).rejects.toThrow('No commits');
      expect(r).toHaveBeenCalledTimes(1);
    });

    it('rethrows the original error when the lookup fails', async () => {
      const { rest: r, pulls } = make();
      r.mockRejectedValueOnce(
        new TrackerError('conflict', 'Validation Failed: already exists', 422),
      );
      r.mockRejectedValueOnce(new TrackerError('http', 'lookup failed'));
      await expect(pulls.create(repo, input)).rejects.toThrow('already exists');
    });

    it('rethrows a conflict when no pull request is open', async () => {
      const { rest: r, pulls } = make();
      r.mockRejectedValueOnce(
        new TrackerError('conflict', 'nope: already exists', 422),
      );
      r.mockResolvedValueOnce([]);
      await expect(pulls.create(repo, input)).rejects.toThrow('nope');
    });

    it('maps state and builds links', async () => {
      const { rest: r, pulls } = make();
      r.mockResolvedValueOnce(rest({ state: 'closed', merged_at: 'x' }));
      expect(await pulls.state(repo, { id: 4, repositoryId: 'web' })).toEqual({
        status: 'completed',
        isDraft: false,
      });
      r.mockResolvedValueOnce(rest({ state: 'closed', draft: true }));
      expect(
        (await pulls.state(repo, { id: 4, repositoryId: 'web' })).status,
      ).toBe('abandoned');
      expect(pulls.link(repo, 4)).toBe('https://github.com/acme/web/pull/4');
    });

    it('rejects the bot methods', async () => {
      const { pulls } = make();
      await expect(
        (pulls.versions as unknown as () => Promise<void>)(),
      ).rejects.toBeInstanceOf(TrackerError);
    });
  });
});

describe('githubPulls for bots', () => {
  const pull = (
    repoName: string,
    number: number,
    over: Record<string, unknown> = {},
  ) => ({
    number,
    html_url: `https://github.com/acme/${repoName}/pull/${number}`,
    state: 'open',
    draft: false,
    title: `PR ${number}`,
    body: 'Body',
    user: { login: 'ann' },
    head: { ref: 'feature', sha: `sha${number}` },
    base: { ref: 'main' },
    created_at: '2026-12-16T10:00:00Z',
    updated_at: '2026-12-16T11:00:00Z',
    closed_at: null,
    merged_at: null,
    merge_commit_sha: null,
    ...over,
  });

  function bots(
    rest: Record<string, FakeAnswer>,
    graphql?: (q: string, v: Record<string, unknown>) => FakeAnswer,
  ) {
    const gh = fakeGithub(rest, graphql);
    const client = new GitHubClient(async () => 't', gh.fetch);
    const pulls = githubPulls(
      client,
      { ...scope, repos: async () => ['web', 'api'] },
      async () => 'me',
    );
    return { pulls, calls: gh.calls };
  }

  const commits = (
    totalCount: number,
    oids: string[],
    o: { pushes?: number; head?: string } = {},
  ): FakeAnswer => ({
    body: {
      data: {
        repository: {
          pullRequest: {
            createdAt: '2026-12-16T10:00:00Z',
            baseRefOid: 'base0',
            headRefOid: o.head ?? oids.at(-1),
            pushes: { totalCount: o.pushes ?? 0 },
            commits: {
              totalCount,
              nodes: oids.map((oid, i) => ({
                commit: {
                  oid,
                  committedDate:
                    i === 0
                      ? '2026-12-01T00:00:00Z'
                      : `2026-12-16T1${i}:00:00Z`,
                },
              })),
            },
          },
        },
      },
    },
  });

  it('lists open pull requests of every repository, newest first, drafts left out', async () => {
    const { pulls } = bots({
      'GET /repos/acme/web/pulls': {
        body: [
          pull('web', 3, { created_at: '2026-12-16T12:00:00Z' }),
          pull('web', 2, { draft: true }),
        ],
      },
      'GET /repos/acme/api/pulls': { body: [pull('api', 3)] },
    });
    const open = await pulls.open('S');
    expect(open.map((p) => `${p.keyRepo}#${p.id}`)).toEqual(['web#3', 'api#3']);
    expect(open[1]).toEqual({
      id: 3,
      repo: 'api',
      repoId: 'api',
      keyRepo: 'api',
      title: 'PR 3',
      description: 'Body',
      author: 'ann',
      source: 'feature',
      target: 'main',
      isDraft: false,
      createdAt: '2026-12-16T10:00:00Z',
      head: 'sha3',
      url: 'https://github.com/acme/api/pull/3',
    });
  });

  it('lists pull requests closed since a time, merged with their commit', async () => {
    const { pulls, calls } = bots({
      'GET /repos/acme/web/pulls': {
        body: [
          pull('web', 5, {
            state: 'closed',
            closed_at: '2026-12-16T09:00:00Z',
            merged_at: '2026-12-16T09:00:00Z',
            merge_commit_sha: 'm5',
          }),
          pull('web', 4, {
            state: 'closed',
            closed_at: '2026-12-15T12:00:00Z',
          }),
          // Changed since, closed before.
          pull('web', 1, {
            state: 'closed',
            closed_at: '2026-12-01T00:00:00Z',
          }),
        ],
      },
      'GET /repos/acme/api/pulls': { body: [] },
    });
    const closed = await pulls.closed('S', '2026-12-15T00:00:00Z');
    expect(closed.map((p) => [p.id, p.closedAt, p.merged ?? null])).toEqual([
      [5, '2026-12-16T09:00:00Z', { commit: 'm5', onto: null }],
      [4, '2026-12-15T12:00:00Z', null],
    ]);
    // A short page ends the reading.
    expect(calls.map((c) => c.path)).toEqual([
      '/repos/acme/web/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1',
      '/repos/acme/api/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1',
    ]);
  });

  it('a repository with many closed pull requests does not push out another’s', async () => {
    const { pulls } = bots({
      'GET /repos/acme/web/pulls': {
        body: Array.from({ length: 60 }, (_, i) =>
          pull('web', 100 + i, {
            state: 'closed',
            closed_at: '2026-12-16T09:00:00Z',
          }),
        ),
      },
      'GET /repos/acme/api/pulls': {
        body: [
          pull('api', 3, {
            state: 'closed',
            closed_at: '2026-12-15T09:00:00Z',
          }),
        ],
      },
    });
    const closed = await pulls.closed('S', '2026-12-15T00:00:00Z');
    expect(closed).toHaveLength(51);
    expect(closed.at(-1)).toMatchObject({ repo: 'api', id: 3 });
  });

  it('leaves merged pull requests from forks out, in the list and by number', async () => {
    const fork = pull('web', 8, {
      state: 'closed',
      closed_at: '2026-12-16T09:00:00Z',
      merged_at: '2026-12-16T09:00:00Z',
      merge_commit_sha: 'm8',
      commits: 1,
      head: { ref: 'main', sha: 's', repo: { full_name: 'eve/web' } },
      base: { ref: 'main', repo: { full_name: 'acme/web' } },
    });
    const own = {
      ...fork,
      number: 7,
      head: { ref: 'f', sha: 's', repo: { full_name: 'acme/web' } },
    };
    const gone = {
      ...fork,
      number: 6,
      head: { ref: 'f', sha: 's', repo: null },
    };
    const { pulls } = bots({
      'GET /repos/acme/web/pulls': { body: [fork, own, gone] },
      'GET /repos/acme/api/pulls': { body: [] },
      'GET /repos/acme/web/pulls/8': { body: fork },
      'GET /repos/acme/web/pulls/7': { body: own },
    });
    const closed = await pulls.closed('S', '2026-12-15T00:00:00Z');
    expect(closed.map((p) => p.id)).toEqual([7]);
    expect(await pulls.forBot('S', 8, 'web')).toBeNull();
    // One commit: nothing more to ask.
    expect((await pulls.forBot('S', 7, 'web'))?.merged).toEqual({
      commit: 'm8',
      onto: null,
    });
  });

  it('gives where a rebased pull request began, and says when that is not certain', async () => {
    const commit = (oid: string, parent: string, message: string) => ({
      oid,
      message,
      authoredDate: `2026-12-01T00:00:00Z`,
      committedDate: '2026-12-16T09:00:00Z',
      committedViaWeb: false,
      author: { email: 'ann@x' },
      parents: { totalCount: 1, nodes: [{ oid: parent }] },
    });
    let own = [commit('a', 'old', 'one'), commit('b', 'a', 'two')];
    const landed = [commit('m2', 'm1', 'two'), commit('m1', 'tip', 'one')];
    const { pulls } = bots(
      {
        'GET /repos/acme/web/pulls/5': {
          body: pull('web', 5, {
            state: 'closed',
            merged_at: '2026-12-16T09:00:00Z',
            merge_commit_sha: 'm2',
            commits: 2,
          }),
        },
      },
      () => ({
        body: {
          data: {
            repository: {
              pullRequest: {
                commits: {
                  totalCount: 2,
                  nodes: own.map((c) => ({ commit: c })),
                },
                mergeCommit: { ...landed[0], history: { nodes: landed } },
              },
            },
          },
        },
      }),
    );
    expect((await pulls.forBot('S', 5, 'web'))?.merged).toEqual({
      commit: 'm2',
      onto: 'tip',
    });
    own = [commit('x', 'old', 'else'), commit('y', 'x', 'else two')];
    expect((await pulls.forBot('S', 5, 'web'))?.merged).toEqual({
      commit: 'm2',
      onto: null,
      unsure: true,
    });
  });

  it('reads one pull request in its repository, null when gone or outside the project', async () => {
    const { pulls, calls } = bots({
      'GET /repos/acme/web/pulls/3': { body: pull('web', 3) },
    });
    expect((await pulls.forBot('S', 3, 'web'))?.keyRepo).toBe('web');
    expect(await pulls.forBot('S', 4, 'web')).toBe(null);
    expect(await pulls.forBot('S', 3, null)).toBe(null);
    expect(await pulls.forBot('S', 3, 'elsewhere')).toBe(null);
    expect(calls.map((c) => c.path)).toEqual([
      '/repos/acme/web/pulls/3',
      '/repos/acme/web/pulls/4',
    ]);
    expect(await pulls.get('S', 'web', 3)).toEqual({
      pullRequestId: 3,
      status: 'active',
      isDraft: false,
    });
  });

  it('numbers the versions from the first commit', async () => {
    const { pulls } = bots({}, () => commits(102, ['c3', 'c4']));
    expect(await pulls.versions('S', 'web', 7)).toEqual([
      // Made before the pull request was opened: counted from its opening.
      { id: 101, createdAt: '2026-12-16T10:00:00Z', head: 'c3', base: 'base0' },
      { id: 102, createdAt: '2026-12-16T11:00:00Z', head: 'c4', base: 'base0' },
    ]);
  });

  it('puts the head last, whatever its date', async () => {
    const { pulls } = bots({}, () =>
      commits(3, ['c1', 'head', 'c3'], { head: 'head' }),
    );
    expect(
      (await pulls.versions('S', 'web', 7)).map((v) => [v.id, v.head]),
    ).toEqual([
      [1, 'c1'],
      [2, 'c3'],
      [3, 'head'],
    ]);
  });

  it('never gives a rebased head the number of the head before it', async () => {
    // Three commits, reviewed at version 3; then a rebase onto main: three new commits and one force push.
    let answer = commits(3, ['a1', 'a2', 'a3']);
    const { pulls } = bots({}, () => answer);
    const before = await pulls.versions('S', 'web', 7);
    const summary = renderPrSummary(
      { summary: 'Looks fine.', findings: 0 },
      { name: 'Reviewer', person: 'Ann', version: before.at(-1)!.id },
    );
    answer = commits(3, ['b1', 'b2', 'b3'], { pushes: 1 });
    const after = await pulls.versions('S', 'web', 7);
    expect(after.map((v) => [v.id, v.head])).toEqual([
      [1001, 'b1'],
      [1002, 'b2'],
      [1003, 'b3'],
    ]);
    const used = new Set(before.map((v) => v.id));
    expect(after.some((v) => used.has(v.id))).toBe(false);
    // The newest is the rebased head, and the old summary is not taken for its review.
    expect(Math.max(...after.map((v) => v.id))).toBe(1003);
    expect(isPrSummary(summary, 'Reviewer', 1003)).toBe(false);
    expect(isPrSummary(summary, 'Reviewer', 3)).toBe(true);
    // A squash to one commit is no earlier number either.
    answer = commits(1, ['c1'], { pushes: 2 });
    expect((await pulls.versions('S', 'web', 7)).map((v) => v.id)).toEqual([
      2001,
    ]);
  });

  it('leaves out pull requests from forks', async () => {
    const same = { full_name: 'acme/web' };
    const { pulls } = bots({
      'GET /repos/acme/web/pulls': {
        body: [
          pull('web', 3, {
            head: { ref: 'f', repo: same },
            base: { ref: 'main', repo: same },
          }),
          pull('web', 4, {
            head: { ref: 'f', repo: { full_name: 'someone/web' } },
            base: { ref: 'main', repo: same },
          }),
          // Its fork was deleted.
          pull('web', 5, {
            head: { ref: 'f', repo: null },
            base: { ref: 'main', repo: same },
          }),
        ],
      },
      'GET /repos/acme/api/pulls': { body: [] },
    });
    expect((await pulls.open('S')).map((p) => p.id)).toEqual([3]);
  });

  it('gives the linked issues of the owner, with their repository', async () => {
    const { pulls } = bots({}, (_q, v) => {
      expect(v).toEqual({ owner: 'acme', name: 'web', n: 7 });
      return {
        body: {
          data: {
            repository: {
              pullRequest: {
                closingIssuesReferences: {
                  nodes: [
                    {
                      number: 3,
                      repository: { name: 'api', owner: { login: 'acme' } },
                    },
                    {
                      number: 9,
                      repository: { name: 'x', owner: { login: 'other' } },
                    },
                  ],
                },
              },
            },
          },
        },
      };
    });
    expect(await pulls.workItems('S', 'web', 7)).toEqual([
      { repo: 'api', id: 3 },
    ]);
  });

  it('reads review comments that start a thread and the conversation', async () => {
    const { pulls } = bots({
      'GET /repos/acme/web/pulls/7/comments': {
        body: [
          { id: 1, body: 'On a line', path: 'src/a.ts', line: 4 },
          {
            id: 2,
            body: 'A reply',
            path: 'src/a.ts',
            line: 4,
            in_reply_to_id: 1,
          },
          {
            id: 3,
            body: 'Outdated',
            path: 'src/b.ts',
            line: null,
            original_line: 8,
          },
        ],
      },
      'GET /repos/acme/web/issues/7/comments': {
        body: [{ id: 10, body: 'Summary' }],
      },
    });
    expect(await pulls.threadTexts('S', 'web', 7)).toEqual([
      { id: 1, text: 'On a line', file: 'src/a.ts', line: 4 },
      { id: 3, text: 'Outdated', file: 'src/b.ts', line: 8 },
      { id: 10, text: 'Summary', file: null, line: null },
    ]);
  });

  it('comments on the pull request, and on a line of the version read', async () => {
    const bodies: unknown[] = [];
    let lineRefused = false;
    const gh = fakeGithub(
      {},
      () => commits(3, ['c1', 'c2', 'c3']),
      (method, path, body) => {
        if (method !== 'POST') return undefined;
        bodies.push({ path, body });
        if (
          path === '/repos/acme/web/pulls/7/comments' &&
          (body as { line?: number }).line === 99
        ) {
          lineRefused = true;
          return {
            status: 422,
            body: {
              message: 'Validation Failed',
              errors: [{ message: 'line must be part of the diff' }],
            },
          };
        }
        return { status: 201, body: { id: bodies.length } };
      },
    );
    const pulls = githubPulls(
      new GitHubClient(async () => 't', gh.fetch),
      { ...scope, repos: async () => ['web'] },
      async () => 'me',
    );
    expect(
      await pulls.addThread('S', 'web', 7, { content: 'Hi', closed: true }),
    ).toBe(1);
    expect(
      await pulls.addThread('S', 'web', 7, {
        content: 'Here',
        closed: false,
        at: { file: '/src/a.ts', line: 4, version: 2 },
      }),
    ).toBe(2);
    await pulls.addThread('S', 'web', 7, {
      content: 'Off the diff',
      closed: false,
      at: { file: 'src/a.ts', line: 99, version: 2 },
    });
    expect(lineRefused).toBe(true);
    expect(bodies).toEqual([
      { path: '/repos/acme/web/issues/7/comments', body: { body: 'Hi' } },
      {
        path: '/repos/acme/web/pulls/7/comments',
        body: {
          body: 'Here',
          commit_id: 'c2',
          path: 'src/a.ts',
          line: 4,
          side: 'RIGHT',
        },
      },
      {
        path: '/repos/acme/web/pulls/7/comments',
        body: {
          body: 'Off the diff',
          commit_id: 'c2',
          path: 'src/a.ts',
          line: 99,
          side: 'RIGHT',
        },
      },
      {
        path: '/repos/acme/web/pulls/7/comments',
        body: {
          body: 'Off the diff',
          commit_id: 'c2',
          path: 'src/a.ts',
          subject_type: 'file',
        },
      },
    ]);
    await expect(
      pulls.addThread('S', 'web', 7, {
        content: 'Gone',
        closed: false,
        at: { file: 'a', line: 1, version: 9 },
      }),
    ).rejects.toThrow('Pull request 7 has no version 9 any more.');
  });

  it('opens a draft pull request that closes the issue', async () => {
    let sent: unknown;
    const gh = fakeGithub({}, undefined, (method, path, body) => {
      if (method === 'POST' && path === '/repos/acme/web/pulls') {
        sent = body;
        return { status: 201, body: pull('web', 12, { draft: true }) };
      }
      return undefined;
    });
    const pulls = githubPulls(
      new GitHubClient(async () => 't', gh.fetch),
      scope,
      async () => 'me',
    );
    expect(
      await pulls.createForBot('S', 'web', {
        source: 'shellie/fix',
        target: 'main',
        title: 'Fix',
        description: 'Why',
        workItemId: 4,
      }),
    ).toEqual({ pullRequestId: 12, status: 'active', isDraft: true });
    expect(sent).toEqual({
      title: 'Fix',
      head: 'shellie/fix',
      base: 'main',
      body: 'Why\n\nCloses acme/web#4',
      draft: true,
    });
  });
});

describe('githubPulls.active', () => {
  const found = (n: number, repo: string, createdAt: string) => ({
    number: n,
    title: `PR ${n}`,
    url: `https://github.com/acme/${repo}/pull/${n}`,
    createdAt,
    repository: { name: repo },
    author: { login: 'anna' },
  });
  function setup(repos: string[], answer: (q: string) => unknown[]) {
    const queries: string[] = [];
    const gh = fakeGithub({}, (_query, v) => {
      queries.push(String(v.q));
      return { body: { data: { search: { nodes: answer(String(v.q)) } } } };
    });
    const pulls = githubPulls(
      new GitHubClient(async () => 't', gh.fetch),
      { ...scope, repos: async () => repos },
      async () => 'me',
    );
    return { pulls, queries };
  }

  it('searches the project’s repositories, ten to a search, newest first', async () => {
    const repos = Array.from({ length: 12 }, (_, i) => `r${i}`);
    const { pulls, queries } = setup(repos, (q) =>
      q.includes('repo:acme/r10')
        ? [found(3, 'r10', '2026-12-16T00:00:00Z'), {}]
        : [
            found(3, 'r0', '2026-12-15T00:00:00Z'),
            found(4, 'r1', '2026-12-17T00:00:00Z'),
          ],
    );
    const rows = await pulls.active('', { reviewerId: 'me' });
    expect(rows.map((r) => `${r.repo}#${r.id}`)).toEqual([
      'r1#4',
      'r10#3',
      'r0#3',
    ]);
    expect(queries).toEqual([
      `is:pr is:open user-review-requested:me ${repos
        .slice(0, 10)
        .map((r) => `repo:acme/${r}`)
        .join(' ')}`,
      'is:pr is:open user-review-requested:me repo:acme/r10 repo:acme/r11',
    ]);
  });

  it('asks by author, and a team by its org/slug', async () => {
    const { pulls, queries } = setup(['web'], () => []);
    await pulls.active('', { creatorId: 'me' });
    await pulls.active('', { reviewerId: 'acme/web-team' });
    expect(queries).toEqual([
      'is:pr is:open author:me repo:acme/web',
      'is:pr is:open team-review-requested:acme/web-team repo:acme/web',
    ]);
  });

  it('with no repositories in the project asks nothing', async () => {
    const { pulls, queries } = setup([], () => []);
    expect(await pulls.active('', { reviewerId: 'me' })).toEqual([]);
    expect(queries).toEqual([]);
  });
});

describe('githubPulls.ended', () => {
  const at = (hour: number) => `2026-12-16T${hour}:00:00Z`;
  const by = (login: string, type = 'User') => ({ user: { login, type } });
  const PULL = '/repos/acme/web/pulls/7';
  type Row = Record<string, unknown>;

  /** Pull request 7 of ann, opened at 10 and merged at 20, with a commit at each of `pushes`. */
  function setup(o: {
    pull?: Row;
    reviews?: Row[];
    inline?: Row[];
    talk?: Row[];
    pushes?: number[];
  }) {
    const gh = fakeGithub(
      {
        [`GET ${PULL}`]: {
          body: {
            number: 7,
            state: 'closed',
            merged_at: at(20),
            ...by('ann'),
            ...o.pull,
          },
        },
        [`GET ${PULL}/reviews`]: { body: o.reviews ?? [] },
        [`GET ${PULL}/comments`]: { body: o.inline ?? [] },
        'GET /repos/acme/web/issues/7/comments': { body: o.talk ?? [] },
      },
      () =>
        o.pushes
          ? {
              body: {
                data: {
                  repository: {
                    pullRequest: {
                      createdAt: at(10),
                      baseRefOid: 'base0',
                      headRefOid: 'none',
                      pushes: { totalCount: 0 },
                      commits: {
                        totalCount: o.pushes.length,
                        nodes: o.pushes.map((h) => ({
                          commit: { oid: `c${h}`, committedDate: at(h) },
                        })),
                      },
                    },
                  },
                },
              },
            }
          : { status: 500 },
    );
    const pulls = githubPulls(
      new GitHubClient(async () => 't', gh.fetch),
      scope,
      async () => 'me',
    );
    return {
      ended: (opts?: { authorCounts?: boolean }) =>
        pulls.ended(repo, { id: 7, repositoryId: 'web' }, opts),
      reviewed: (opts?: { authorCounts?: boolean }) =>
        pulls.reviewed(repo, { id: 7, repositoryId: 'web' }, opts),
      calls: gh.calls,
    };
  }
  const review = (state: string, over: Row = {}) => ({
    id: 1,
    state,
    body: '',
    submitted_at: at(12),
    ...by('bob'),
    ...over,
  });
  const comment = (over: Row = {}) => ({
    id: 5,
    body: 'Made-up words',
    created_at: at(12),
    ...by('bob'),
    ...over,
  });

  it.each([
    ['active', { state: 'open', merged_at: null }],
    ['abandoned', { merged_at: null }],
  ])('gives %s without reading comments', async (status, pull) => {
    const { ended, calls } = setup({ pull });
    expect(await ended()).toEqual({ status });
    expect(calls).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof setup>[0], boolean]>([
    ['no comments', { pushes: [11, 13] }, false],
    [
      'a colleague’s comment, then a push',
      { talk: [comment()], pushes: [11, 13] },
      true,
    ],
    [
      'a colleague’s comment on a line, then a push',
      { inline: [comment()], pushes: [11, 13] },
      true,
    ],
    [
      'a colleague’s comment and no push after',
      { talk: [comment()], pushes: [11, 12] },
      false,
    ],
    [
      'the author’s own comment, then a push',
      { talk: [comment(by('ann'))], pushes: [11, 13] },
      false,
    ],
    [
      'a Shellie bot’s comment, then a push',
      {
        talk: [comment({ body: 'Looks fine\n\nReviewer, by Shellie' })],
        pushes: [11, 13],
      },
      false,
    ],
    [
      'a GitHub app’s comment, then a push',
      { talk: [comment(by('ci[bot]', 'Bot'))], pushes: [11, 13] },
      false,
    ],
    [
      'a review that says something, then a push',
      {
        reviews: [review('COMMENTED', { body: 'Made-up words' })],
        pushes: [11, 13],
      },
      true,
    ],
    [
      'a review without words, then a push',
      { reviews: [review('COMMENTED')], pushes: [11, 13] },
      false,
    ],
    [
      'an approval that says something, then a push',
      {
        reviews: [review('APPROVED', { body: 'Made-up words' })],
        pushes: [11, 13],
      },
      false,
    ],
    [
      'a line comment written before a push and sent with its review after it',
      {
        reviews: [review('COMMENTED', { submitted_at: at(14) })],
        inline: [comment({ pull_request_review_id: 1 })],
        pushes: [11, 13],
      },
      false,
    ],
    [
      'changes requested, a push, then approved',
      {
        reviews: [
          review('CHANGES_REQUESTED'),
          review('APPROVED', { id: 2, submitted_at: at(14) }),
        ],
        pushes: [11, 13],
      },
      true,
    ],
    [
      'changes requested, then approved without a push',
      {
        reviews: [
          review('CHANGES_REQUESTED'),
          review('APPROVED', { id: 2, submitted_at: at(14) }),
        ],
        pushes: [11],
      },
      false,
    ],
    [
      'changes requested that still stand, also after a later comment',
      {
        reviews: [
          review('CHANGES_REQUESTED'),
          review('COMMENTED', { id: 2, submitted_at: at(14) }),
        ],
        pushes: [11],
      },
      true,
    ],
    [
      'changes requested only after the merge',
      {
        reviews: [review('CHANGES_REQUESTED', { submitted_at: at(21) })],
        pushes: [11],
      },
      false,
    ],
  ])('merged with %s', async (_name, o, asked) => {
    expect(await setup(o).ended()).toMatchObject({
      status: 'completed',
      asked,
      mergedAt: at(20),
    });
  });

  it.each<[string, Parameters<typeof setup>[0], number]>([
    ['nothing was asked', { pushes: [11, 13] }, 0],
    [
      'two comments came before one push',
      {
        talk: [comment(), comment({ created_at: at(11) })],
        pushes: [11, 13, 14],
      },
      1,
    ],
    [
      'every push had its own comment',
      {
        talk: [comment(), comment({ created_at: at(14) })],
        reviews: [review('CHANGES_REQUESTED', { submitted_at: at(16) })],
        pushes: [11, 13, 15, 17],
      },
      3,
    ],
  ])('counts the rounds when %s', async (_name, o, rounds) => {
    expect(await setup(o).ended()).toMatchObject({ rounds });
  });

  const own = by('ann');
  it.each<[string, Parameters<typeof setup>[0], boolean]>([
    ['their comment', { talk: [comment(own)] }, true],
    ['their comment on a line', { inline: [comment(own)] }, true],
    [
      'their review that says something',
      { reviews: [review('COMMENTED', { body: 'Made-up words', ...own })] },
      true,
    ],
    [
      'their review that asks for changes',
      { reviews: [review('CHANGES_REQUESTED', own)] },
      true,
    ],
    [
      'a comment signed by a Shellie bot',
      {
        talk: [comment({ body: 'Looks fine\n\nReviewer, by Shellie', ...own })],
      },
      false,
    ],
    [
      'a comment of an author that is a GitHub app',
      { pull: by('ci[bot]', 'Bot'), talk: [comment(by('ci[bot]', 'Bot'))] },
      false,
    ],
  ])(
    'when the author counts, merged with %s, then a push',
    async (_name, o, asked) => {
      const { ended } = setup({ ...o, pushes: [11, 13] });
      expect(await ended({ authorCounts: true })).toMatchObject({
        status: 'completed',
        asked,
      });
    },
  );

  describe('reviewed', () => {
    const line = (over: Row = {}) =>
      comment({ path: 'src/made-up.ts', ...over });
    const words = (text: string, file: string | null = null) => ({
      text,
      file,
    });

    it('gives the comments a push followed, oldest first, a line’s with its file', async () => {
      const { reviewed } = setup({
        reviews: [
          review('CHANGES_REQUESTED', {
            body: ' Whole review ',
            submitted_at: at(14),
          }),
        ],
        inline: [line({ body: 'On a line', created_at: at(11) })],
        talk: [
          comment({ body: 'In the talk' }),
          comment({ body: 'Too late', created_at: at(16) }),
          comment({ body: '   ' }),
        ],
        pushes: [11, 15],
      });
      expect(await reviewed()).toEqual([
        words('On a line', 'src/made-up.ts'),
        words('In the talk'),
        words('Whole review'),
      ]);
    });

    it('leaves out a comment no push followed, unless it was closed without merging', async () => {
      const o = { talk: [comment()], pushes: [11] };
      expect(await setup(o).reviewed()).toEqual([]);
      const closed = setup({ talk: [comment()], pull: { merged_at: null } });
      expect(await closed.reviewed()).toEqual([words('Made-up words')]);
    });

    it('gives a review asking for changes that stood at the merge, and its lines, without a push', async () => {
      const { reviewed, ended } = setup({
        reviews: [review('CHANGES_REQUESTED', { body: 'Whole review' })],
        inline: [line({ body: 'On a line', pull_request_review_id: 1 })],
        talk: [comment({ body: 'In the talk' })],
        pushes: [11],
      });
      expect(await ended()).toMatchObject({
        status: 'completed',
        asked: true,
        rounds: 0,
      });
      expect(await reviewed()).toEqual([
        words('Whole review'),
        words('On a line', 'src/made-up.ts'),
      ]);
    });

    it('leaves out changes asked for that were approved later without a push', async () => {
      const { reviewed } = setup({
        reviews: [
          review('CHANGES_REQUESTED', { body: 'Whole review' }),
          review('APPROVED', { id: 2, submitted_at: at(14) }),
        ],
        pushes: [11],
      });
      expect(await reviewed()).toEqual([]);
    });

    it('gives nothing of an open pull request, without reading comments', async () => {
      const { reviewed, calls } = setup({
        pull: { state: 'open', merged_at: null },
      });
      expect(await reviewed()).toEqual([]);
      expect(calls).toHaveLength(1);
    });

    it('never gives a bot’s words, nor those of a review ended does not count', async () => {
      const { reviewed } = setup({
        pull: { merged_at: null },
        reviews: [review('APPROVED', { body: 'Fine' })],
        talk: [
          comment({ body: 'Looks fine\n\nReviewer, by Shellie' }),
          comment(by('ci[bot]', 'Bot')),
        ],
      });
      expect(await reviewed({ authorCounts: true })).toEqual([]);
    });

    it('gives the author’s words only when they count', async () => {
      const { reviewed } = setup({
        talk: [comment(by('ann'))],
        pushes: [11, 13],
      });
      expect(await reviewed()).toEqual([]);
      expect(await reviewed({ authorCounts: true })).toEqual([
        words('Made-up words'),
      ]);
    });

    it('gives at most 30, each cut at 1,000 characters', async () => {
      const { reviewed } = setup({
        pull: { merged_at: null },
        talk: [
          comment({ body: 'x'.repeat(1200), created_at: at(11) }),
          ...Array.from({ length: 30 }, () => comment()),
        ],
      });
      const got = await reviewed();
      expect(got).toHaveLength(30);
      expect(got[0].text).toBe('x'.repeat(1000));
    });
  });

  it('knows how it ended when a request for changes stands, though the push times fail', async () => {
    expect(
      await setup({ reviews: [review('CHANGES_REQUESTED')] }).ended(),
    ).toEqual({
      status: 'completed',
      asked: true,
      rounds: null,
      mergedAt: at(20),
      byPerson: false,
    });
  });

  it.each([
    ['a person who merged it', { pull: { merged_by: by('ann').user } }, true],
    [
      'an app that merged it',
      { pull: { merged_by: by('made-up[bot]', 'Bot').user } },
      false,
    ],
    ['a person who approved', { reviews: [review('APPROVED')] }, true],
    [
      'an app that approved',
      { reviews: [review('APPROVED', by('made-up[bot]', 'Bot'))] },
      false,
    ],
    ['a person who only commented', { reviews: [review('COMMENTED')] }, false],
  ])('says whether a person let it in: %s', async (_name, o, is) => {
    expect(await setup(o).ended()).toMatchObject({ byPerson: is });
  });

  it('needs the push times only when a comment counts', async () => {
    expect(await setup({}).ended()).toEqual({
      status: 'completed',
      asked: false,
      rounds: 0,
      mergedAt: at(20),
      byPerson: false,
    });
    await expect(setup({ talk: [comment()] }).ended()).rejects.toThrow(
      TrackerError,
    );
  });
});
