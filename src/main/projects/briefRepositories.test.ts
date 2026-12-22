import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type RepositoryFacts,
  writeRepositoryPage,
} from '../../shared/projectPages';
import type { Repo, Task } from '../../shared/types';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { briefRepositories, newRepoCommits } from './briefRepositories';

afterAll(() => cleanupTempRepos());

const page = (
  address: string,
  role: RepositoryFacts['role'],
  summary: string,
  rel: Partial<RepositoryFacts> = {},
) =>
  writeRepositoryPage(
    'x',
    {
      address,
      role,
      defaultBranch: 'main',
      needs: [],
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      settings: null,
      ...rel,
    },
    { summary, body: '', today: '2026-12-21' },
  );

function project() {
  const web = makeRepo('web');
  const api = makeRepo('api');
  const docs = makeRepo('docs');
  const address: Record<string, string> = {
    [web]: 'https://github.com/acme/web.git',
    [api]: 'https://github.com/acme/api.git',
    [docs]: 'https://github.com/acme/docs.git',
  };
  const repos = [
    { id: 'r-web', name: 'web', path: web, connectionId: 'c1' },
    { id: 'r-api', name: 'api', path: api, connectionId: 'c1' },
    { id: 'r-docs', name: 'docs', path: docs, connectionId: 'c1' },
    { id: 'r-x', name: 'x', path: '/elsewhere/x', connectionId: 'c2' },
  ] as Repo[];
  const brain = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-brief-')),
  );
  mkdirSync(path.join(brain, 'wiki'));
  const pages: Record<string, string> = {
    'shellie-repo-acme-web.md': page(
      'https://github.com/acme/web',
      'work',
      'The shop.',
      { callsRepository: ['wiki/shellie-repo-acme-api.md'] },
    ),
    'shellie-repo-acme-api.md': page(
      'https://github.com/acme/api',
      'work',
      'The orders API.',
    ),
    'shellie-repo-acme-docs.md': page(
      'https://github.com/acme/docs',
      'reference',
      'How to use the API.',
      { showsHowToUseRepository: ['wiki/shellie-repo-acme-api.md'] },
    ),
    'shellie-repo-acme-gone.md': page(
      'https://github.com/acme/gone',
      'sample',
      'An old sample.',
    ),
  };
  for (const [n, t] of Object.entries(pages))
    writeFileSync(path.join(brain, 'wiki', n), t);
  const task = {
    repoId: 'r-web',
    worktreePath: '/data/tasks/t/web',
    branch: 'feature/t',
    baseRef: 'origin/main',
    baseSha: null,
    summary: null,
    pullRequest: null,
    reopen: null,
    homeDropped: false,
    extraWorkspaces: [],
    taskFolder: '/data/tasks/t',
    repoCommits: {},
  } as unknown as Task;
  const deps = {
    repos,
    pagesDir: brain,
    remotes: { remoteUrl: async (p: string) => address[p] ?? null },
    head: async (dir: string) => git(dir, 'rev-parse', 'HEAD').trim(),
  };
  return { web, api, docs, task, deps, brain };
}

describe('briefRepositories', () => {
  it("lists the project's repositories with role, line, relations, read folder, worktree and commit", async () => {
    const { web, api, docs, task, deps } = project();
    const head = (d: string) => git(d, 'rev-parse', 'HEAD').trim();
    expect(await briefRepositories('c1', task, deps)).toEqual([
      {
        repoId: 'r-web',
        name: 'web',
        role: 'work',
        line: 'The shop.',
        relations: ['Calls api'],
        readAt: web,
        worktree: '/data/tasks/t/web',
        commit: head(web),
      },
      {
        repoId: 'r-api',
        name: 'api',
        role: 'work',
        line: 'The orders API.',
        relations: [],
        readAt: api,
        worktree: null,
        commit: head(api),
      },
      {
        repoId: 'r-docs',
        name: 'docs',
        role: 'reference',
        line: 'How to use the API.',
        relations: ['Shows how to use api'],
        readAt: docs,
        worktree: null,
        commit: head(docs),
      },
      {
        repoId: 'page:github.com/acme/gone',
        name: 'gone',
        role: 'sample',
        line: 'An old sample.',
        relations: [],
        readAt: '',
        worktree: null,
        commit: null,
      },
    ]);
  });

  it('lists a registered folder that is gone once, as not on this computer', async () => {
    const { task, deps } = project();
    const repos = [
      ...deps.repos,
      { id: 'r-gone', name: 'gone', path: '/nowhere/gone', connectionId: 'c1' },
    ] as Repo[];
    const listed = await briefRepositories('c1', task, { ...deps, repos });
    expect(listed.filter((r) => r.name === 'gone')).toEqual([
      {
        repoId: 'r-gone',
        name: 'gone',
        role: 'sample',
        line: 'An old sample.',
        relations: [],
        readAt: '',
        worktree: null,
        commit: null,
      },
    ]);
  });

  it('keeps the commit the task was first given when the clone moved on', async () => {
    const { api, task, deps } = project();
    const first = git(api, 'rev-parse', 'HEAD').trim();
    const once = await briefRepositories('c1', task, deps);
    const stored = newRepoCommits(task, once)!;
    expect(stored['r-api']).toBe(first);
    expect(stored['page:github.com/acme/gone']).toBeUndefined();
    commitFile(api, 'later.txt', 'l\n');
    expect(git(api, 'rev-parse', 'HEAD').trim()).not.toBe(first);
    const again = await briefRepositories(
      'c1',
      { ...task, repoCommits: stored },
      deps,
    );
    expect(again.find((r) => r.repoId === 'r-api')?.commit).toBe(first);
    // Nothing new to store.
    expect(newRepoCommits({ ...task, repoCommits: stored }, again)).toBeNull();
  });

  it("lists the connection's repositories by name only when the project has no pages", async () => {
    const { web, api, docs, task, deps } = project();
    const r = await briefRepositories('c1', task, { ...deps, pagesDir: null });
    expect(
      r.map((x) => [x.name, x.role, x.line, x.relations, x.readAt]),
    ).toEqual([
      ['web', null, null, [], web],
      ['api', null, null, [], api],
      ['docs', null, null, [], docs],
    ]);
    expect(r.every((x) => /^[0-9a-f]{40}$/.test(x.commit ?? ''))).toBe(true);
  });

  it('gives no commit for a folder whose HEAD cannot be read', async () => {
    const { task, deps } = project();
    const r = await briefRepositories('c1', task, {
      ...deps,
      head: async () => {
        throw new Error('not a git repository');
      },
    });
    expect(r.every((x) => x.commit === null)).toBe(true);
  });
});
