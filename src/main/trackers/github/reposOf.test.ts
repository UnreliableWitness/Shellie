import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Repo } from '../../../shared/types';
import { githubRepoName } from './repoNames';
import { createGithubReposOf } from './reposOf';

const repo = (id: string, connectionId: string | null): Repo =>
  ({ id, name: id, path: `/p/${id}`, connectionId }) as Repo;

const setup = (remotes: Record<string, string | Error | null>) => {
  const remoteUrl = vi.fn(async (path: string) => {
    const r = remotes[path];
    if (r instanceof Error) throw r;
    return r ?? null;
  });
  const reposWithIds = createGithubReposOf({
    repos: () => [
      repo('a', 'g1'),
      repo('b', 'g1'),
      repo('c', 'g2'),
      repo('d', null),
    ],
    connection: (id) =>
      id === 'g1' || id === 'g2'
        ? ({ github: { owner: 'Acme' } } as never)
        : undefined,
    remoteUrl,
  });
  const reposOf = async (id: string) =>
    (await reposWithIds(id)).map((r) => r.name);
  return { reposOf, remoteUrl };
};

describe('createGithubReposOf', () => {
  it('names the linked repositories whose remote is of the owner, any casing', async () => {
    const { reposOf } = setup({
      '/p/a': 'git@github.com:acme/web.git',
      '/p/b': 'https://github.com/Other/api',
      '/p/c': 'https://github.com/Acme/not-linked',
    });
    expect(await reposOf('g1')).toEqual(['web']);
  });

  it('is empty for an unknown connection', async () => {
    const { reposOf } = setup({});
    expect(await reposOf('nope')).toEqual([]);
  });

  it('does not remember a repository without origin', async () => {
    const { reposOf, remoteUrl } = setup({ '/p/a': null });
    await reposOf('g1');
    await reposOf('g1');
    expect(remoteUrl.mock.calls.filter(([p]) => p === '/p/a')).toHaveLength(2);
  });

  it('reads each path once, and again after a failed read', async () => {
    const { reposOf, remoteUrl } = setup({
      '/p/a': 'https://github.com/Acme/web',
      '/p/b': new Error('git'),
    });
    expect(await reposOf('g1')).toEqual(['web']);
    expect(await reposOf('g1')).toEqual(['web']);
    expect(remoteUrl.mock.calls.filter(([p]) => p === '/p/a')).toHaveLength(1);
    expect(remoteUrl.mock.calls.filter(([p]) => p === '/p/b')).toHaveLength(2);
  });

  it('keeps the GitHub name of each repository it read, for the ledger', async () => {
    const { reposOf } = setup({
      '/p/a': 'git@github.com:acme/web-app.git',
      '/p/b': 'https://github.com/Other/api',
    });
    await reposOf('g1');
    expect(githubRepoName('/p/a')).toBe('web-app');
    expect(githubRepoName('/p/b')).toBe('api');
    expect(githubRepoName('/p/never')).toBeUndefined();
  });

  it('gives the repository id with each name', async () => {
    const reposOf = createGithubReposOf({
      repos: () => [repo('a', 'g1'), repo('b', 'g1')],
      connection: () => ({ github: { owner: 'Acme' } }) as never,
      remoteUrl: async (p) =>
        p === '/p/a' ? 'https://github.com/Acme/web' : null,
    });
    expect(await reposOf('g1')).toEqual([{ repoId: 'a', name: 'web' }]);
  });

  describe('a remote read that never settles', () => {
    afterEach(() => vi.useRealTimers());
    it('gives up after 10 seconds, like a failed read, and is tried again next time', async () => {
      vi.useFakeTimers();
      let stuck = true;
      const remoteUrl = vi.fn((p: string) =>
        p === '/p/a' && stuck
          ? new Promise<string | null>(() => {})
          : Promise.resolve(
              p === '/p/a' ? 'https://github.com/Acme/web' : null,
            ),
      );
      const reposOf = createGithubReposOf({
        repos: () => [repo('a', 'g1')],
        connection: () => ({ github: { owner: 'Acme' } }) as never,
        remoteUrl,
      });
      const first = reposOf('g1');
      await vi.advanceTimersByTimeAsync(9_999);
      let settled = false;
      void first.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toEqual([]);
      stuck = false;
      expect(await reposOf('g1')).toEqual([{ repoId: 'a', name: 'web' }]);
      expect(remoteUrl).toHaveBeenCalledTimes(2);
    });
  });
});
