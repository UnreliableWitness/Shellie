import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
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
