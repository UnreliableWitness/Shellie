import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  writeRepositoryPage,
  type RepositoryRole,
} from '../../shared/projectPages';
import type { Repo } from '../../shared/types';
import {
  matchRepository,
  projectRepositories,
  rewriteBriefHead,
  useBaseRef,
  useRefusal,
  type UseTarget,
} from './useRepository';

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const target = (o: Partial<UseTarget> & { name: string }): UseTarget => ({
  repoId: `id-${o.name}`,
  path: `/data/workspaces/acme/repos/${o.name}`,
  role: 'work',
  ...o,
});

const ready = {
  taskFolder: '/data/workspaces/acme/tasks/t',
  connectionId: 'c1',
  status: 'ready' as const,
};

describe('useRefusal', () => {
  it('refuses a task with no project', () => {
    expect(
      useRefusal(
        { taskFolder: null, connectionId: null, status: 'ready' },
        null,
      ),
    ).toBe('This task has no project, so it cannot use other repositories.');
  });

  it('refuses a task made before task folders', () => {
    expect(
      useRefusal(
        { taskFolder: null, connectionId: 'c1', status: 'ready' },
        null,
      ),
    ).toBe(
      'This task was made before task folders. Add the worktree as its brief says.',
    );
  });

  it('refuses a task that is not ready', () => {
    expect(useRefusal({ ...ready, status: 'setting-up' }, null)).toBe(
      'This task is setting up. Wait until it is ready.',
    );
    expect(useRefusal({ ...ready, status: 'finishing' }, null)).toBe(
      'This task is finishing. Wait until it is ready.',
    );
  });

  it('refuses a reference or sample repository, naming where to read it', () => {
    for (const role of ['reference', 'sample'] as const)
      expect(
        useRefusal(ready, target({ name: 'docs', role, path: '/r/docs' })),
      ).toBe(
        `docs is a ${role} repository: read it at /r/docs, do not change it.`,
      );
  });

  it('refuses a repository that is not on this computer', () => {
    expect(useRefusal(ready, target({ name: 'api', path: '' }))).toBe(
      'api is not on this computer. Fetch it in the Project view.',
    );
  });

  it('allows a work repository and one without a page (no role)', () => {
    expect(useRefusal(ready, target({ name: 'api' }))).toBeNull();
    expect(useRefusal(ready, target({ name: 'api', role: null }))).toBeNull();
    expect(useRefusal(ready, null)).toBeNull();
  });
});

describe('matchRepository', () => {
  const api = target({
    name: 'api',
    path: '/home/me/code/Backend-Api',
  });
  const web = target({ name: 'web' });
  const pages = new Map([[api.repoId, 'acme-api']]);

  it('matches by remote name, folder name and page name, case ignored', () => {
    for (const asked of [
      'api',
      'API',
      'backend-api',
      'Backend-Api',
      'acme-API',
    ])
      expect(matchRepository(asked, [api, web], pages)).toEqual({ repo: api });
  });

  it('answers a name that is no repository with the list', () => {
    expect(matchRepository('mobile', [web, api], pages)).toEqual({
      error:
        'mobile is not a repository of this project. Repositories: api, web.',
    });
  });

  it('lists the repositories a name matches when it matches several', () => {
    const other = target({ repoId: 'x', name: 'shop', path: '/o/api' });
    const r = matchRepository('api', [api, other], pages);
    expect('error' in r && r.error).toBe(
      'api names several repositories: api at /home/me/code/Backend-Api, shop at /o/api. Use the name of its folder.',
    );
  });

  it('only ever compares a path or a flag with the list', () => {
    for (const asked of [
      '../api',
      '-x',
      '--upload-pack=touch /tmp/x',
      '/home/me/code/Backend-Api',
      '',
    ])
      expect('error' in matchRepository(asked, [api, web], pages)).toBe(true);
  });
});

describe('projectRepositories', () => {
  const page = (address: string, role: RepositoryRole, branch = 'main') =>
    writeRepositoryPage(
      'x',
      {
        address,
        role,
        defaultBranch: branch,
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      { summary: 'A repository.', body: '', today: '2026-12-21' },
    );
  const brain = (files: Record<string, string>) => {
    const dir = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-use-')),
    );
    scratch.push(dir);
    mkdirSync(path.join(dir, 'wiki'));
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(dir, 'wiki', name), text);
    return dir;
  };
  const repo = (id: string, p: string, connectionId = 'c1'): Repo =>
    ({ id, name: path.basename(p), path: p, connectionId }) as Repo;

  it('gives folders their page role and branch, a folder without a page no role, and a page with no folder no path', async () => {
    const here = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-use-repos-')),
    );
    scratch.push(here);
    const folders = ['api', 'docs', 'tool', 'elsewhere'].map((n) => {
      mkdirSync(path.join(here, n));
      return path.join(here, n);
    });
    const remotes: Record<string, string> = {
      [folders[0]]: 'https://github.com/acme/api.git',
      [folders[1]]: 'https://github.com/acme/docs.git',
      [folders[2]]: 'https://github.com/acme/tool.git',
      [folders[3]]: 'https://github.com/acme/api.git',
    };
    const r = await projectRepositories({
      repos: [
        repo('r-api', folders[0]),
        repo('r-docs', folders[1]),
        repo('r-tool', folders[2]),
        repo('r-other', folders[3], 'c2'),
      ],
      connectionId: 'c1',
      pagesDir: brain({
        'shellie-repo-acme-api.md': page(
          'https://github.com/acme/api',
          'work',
          'develop',
        ),
        'shellie-repo-acme-docs.md': page(
          'https://github.com/acme/docs',
          'reference',
        ),
        'shellie-repo-acme-web.md': page('https://github.com/acme/web', 'work'),
      }),
      remotes: { remoteUrl: async (p) => remotes[p] ?? null },
    });
    expect(r.targets).toEqual([
      { repoId: 'r-api', name: 'api', path: folders[0], role: 'work' },
      { repoId: 'r-docs', name: 'docs', path: folders[1], role: 'reference' },
      { repoId: 'r-tool', name: 'tool', path: folders[2], role: null },
      {
        repoId: 'page:github.com/acme/web',
        name: 'web',
        path: '',
        role: 'work',
      },
    ]);
    expect(r.defaultBranch.get('r-api')).toBe('develop');
    expect(r.pageNames.get('r-api')).toBe('acme-api');
  });

  it('lists a registered folder that is gone once, with no path and its page, so a use matches it', async () => {
    const r = await projectRepositories({
      repos: [repo('r-gone', '/nowhere/shellie-test/Gone')],
      connectionId: 'c1',
      pagesDir: brain({
        'shellie-repo-acme-gone.md': page(
          'https://github.com/acme/gone',
          'work',
          'develop',
        ),
      }),
      remotes: {
        remoteUrl: async () => {
          throw new Error('not read for a gone folder');
        },
      },
    });
    expect(r.targets).toEqual([
      { repoId: 'r-gone', name: 'gone', path: '', role: 'work' },
    ]);
    expect(r.defaultBranch.get('r-gone')).toBe('develop');
    expect(matchRepository('gone', r.targets, r.pageNames)).toEqual({
      repo: r.targets[0],
    });
  });

  it('keeps one folder per repository, the one the task already uses first', async () => {
    const here = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-use-repos-')),
    );
    scratch.push(here);
    const a = path.join(here, 'a');
    const b = path.join(here, 'b');
    mkdirSync(a);
    mkdirSync(b);
    const r = await projectRepositories({
      repos: [repo('r-a', a), repo('r-b', b)],
      connectionId: 'c1',
      pagesDir: null,
      remotes: { remoteUrl: async () => 'https://github.com/acme/api.git' },
      prefer: new Set(['r-b']),
    });
    expect(r.targets.map((t) => t.repoId)).toEqual(['r-b']);
  });
});

describe('useBaseRef and rewriteBriefHead', () => {
  it('starts from origin when the folder has one', () => {
    expect(useBaseRef('main', true)).toBe('origin/main');
    expect(useBaseRef('main', false)).toBe('main');
  });

  it("replaces task.md's head and keeps what follows Shellie's note", () => {
    const note = 'NOTE.';
    expect(
      rewriteBriefHead(
        '# old\nNOTE.\n\n## Context: x\nmine',
        '# new\nNOTE.\n',
        [note],
      ),
    ).toBe('# new\nNOTE.\n\n## Context: x\nmine');
    // A task that got its repository since: its old head ends at the other note.
    expect(
      rewriteBriefHead('# no repo\nOLD.\nmine', '# repo\nNOTE.\n', [
        note,
        'OLD.',
      ]),
    ).toBe('# repo\nNOTE.\nmine');
    expect(
      rewriteBriefHead('a file a person rewrote', '# new\nNOTE.', [note]),
    ).toBeNull();
  });
});
