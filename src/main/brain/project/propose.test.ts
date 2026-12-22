import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROJECT_PAGE,
  repositoryPageName,
  writeProjectPage,
  writeRepositoryPage,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import { GitClient } from '../../services/GitClient';
import { scaffoldBrain } from '../scaffold';
import { gitRemoteUrl, REMOTE_READS_AT_ONCE } from '../../projects/remotes';
import {
  projectViewWithFolders,
  type LocalRepo,
  type ProposeDeps,
} from './propose';

const projectView = async (d: ProposeDeps) =>
  (await projectViewWithFolders(d)).view;

/** The page a repository identity gets in a brain with no other repository pages. */
const pageOf = (identity: string) => repositoryPageName(identity, new Map());

const git = new GitClient();
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-propose-'));
  await scaffoldBrain(git, dir, 'Acme');
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};

const repo = (over: Partial<LocalRepo> & { name: string }): LocalRepo => ({
  id: `id-${over.name}`,
  path: `/code/${over.name}`,
  baseBranch: 'main',
  discovered: false,
  ...over,
});

const REMOTES: Record<string, string | null> = {
  '/code/api': 'https://someone:s3cret@github.com/acme/api.git',
  '/code/web': 'git@github.com:acme/web.git',
  '/code/local': null,
};

const deps = (over: Partial<ProposeDeps> = {}): ProposeDeps => ({
  dir,
  brain: { project: 'Shop', templatesVersion: 20 },
  connection: {
    organizationUrl: 'https://github.com/acme',
    provider: 'github',
    github: { owner: 'acme', board: { number: 3 } },
  },
  repos: [
    repo({ name: 'api' }),
    repo({ name: 'web', discovered: true, baseBranch: 'develop' }),
    repo({ name: 'local' }),
  ],
  bots: [{ id: 'triage', name: 'Triage' }],
  remoteUrl: async (p) => REMOTES[p] ?? null,
  ...over,
});

const facts = (over: Partial<RepositoryFacts> = {}): RepositoryFacts => ({
  address: 'git@github.com:acme/api.git',
  role: 'reference',
  defaultBranch: 'main',
  needs: [],
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
  settings: null,
  ...over,
});

describe('projectView', () => {
  it('reads the remotes while the bot pages are still being read, not after them', async () => {
    const remoteReads: string[] = [];
    let botsRead!: (bots: { id: string; name: string }[]) => void;
    const view = projectView(
      deps({
        bots: new Promise((r) => (botsRead = r)),
        remoteUrl: async (p) => {
          remoteReads.push(p);
          return REMOTES[p] ?? null;
        },
      }),
    );
    // Before, the caller read the bot pages first and only then asked for the view.
    await vi.waitFor(() => expect(remoteReads).toHaveLength(3));
    botsRead([{ id: 'triage', name: 'Triage' }]);
    expect((await view).project.facts?.bots).toEqual(['triage']);
  });

  it('proposes the project and each repository with a readable remote on a scaffolded brain', async () => {
    const v = await projectView(deps());
    expect(v.ready).toBe(true);
    expect(v.project).toEqual({
      state: 'proposed',
      path: PROJECT_PAGE,
      problems: [],
      boardTitle: null,
      facts: {
        name: 'Shop',
        tracker: { kind: 'github', owner: 'acme', board: 3 },
        signIns: ['GitHub acme'],
        bots: ['triage'],
      },
    });
    expect(v.repositories).toEqual([
      {
        name: 'api',
        path: pageOf('github.com/acme/api'),
        state: 'proposed',
        // The credentials of the remote never reach the proposal.
        facts: facts({
          address: 'https://github.com/acme/api.git',
          role: 'work',
        }),
        identity: 'github.com/acme/api',
        summary: '',
        here: 'added',
        repoId: 'id-api',
        problems: [],
      },
      {
        name: 'web',
        path: pageOf('github.com/acme/web'),
        state: 'proposed',
        facts: facts({
          address: 'git@github.com:acme/web.git',
          role: null,
          defaultBranch: 'develop',
        }),
        identity: 'github.com/acme/web',
        summary: '',
        here: 'discovered',
        repoId: 'id-web',
        problems: [],
      },
    ]);
    expect(v.notProposed).toEqual([
      { folder: '/code/local', reason: 'This folder has no git address.' },
    ]);
  });

  it('proposes nothing for a repository that has a page under another form of its address', async () => {
    await write(
      'wiki/shellie-repo-api.md',
      writeRepositoryPage('api', facts(), {
        summary: 'The API.',
        body: '# api\n',
        today: '2026-12-20',
      }),
    );
    const v = await projectView(deps());
    const api = v.repositories.filter((r) => r.facts?.address.includes('api'));
    expect(api).toEqual([
      {
        name: 'api',
        path: 'wiki/shellie-repo-api.md',
        state: 'there',
        facts: facts(),
        identity: 'github.com/acme/api',
        summary: 'The API.',
        here: 'added',
        repoId: 'id-api',
        problems: [],
      },
    ]);
  });

  it('names a repository that is only in the brain as not here, and a page that does not fit as broken', async () => {
    await write(
      'wiki/shellie-repo-docs.md',
      writeRepositoryPage(
        'docs',
        facts({ address: 'https://github.com/acme/docs' }),
        { summary: 'Docs.', body: '', today: '2026-12-20' },
      ),
    );
    await write(
      'wiki/shellie-repo-web.md',
      '---\ntype: shellieRepository\ntitle: web\naddress: git@github.com:acme/web.git\n---\n',
    );
    const v = await projectView(deps());
    const by = Object.fromEntries(v.repositories.map((r) => [r.path, r]));
    expect(by['wiki/shellie-repo-docs.md']).toMatchObject({
      name: 'docs',
      state: 'there',
      here: 'not-here',
    });
    // Broken, but its address is read: web is not proposed a second time.
    expect(by['wiki/shellie-repo-web.md']).toMatchObject({
      name: 'A repository page that cannot be read (web)',
      state: 'broken',
      facts: null,
      here: 'discovered',
    });
    expect(
      by['wiki/shellie-repo-web.md'].problems.map((p) => p.field),
    ).toContain('role');
    expect(v.repositories).toHaveLength(3);
  });

  it('says on both pages for one repository from the start that another page is for it', async () => {
    for (const rel of [
      pageOf('github.com/acme/api'),
      'wiki/shellie-repo-api-copy.md',
    ])
      await write(
        rel,
        writeRepositoryPage(
          'api',
          facts({ address: 'https://github.com/acme/api' }),
          {
            summary: '',
            body: '',
            today: '2026-12-20',
          },
        ),
      );
    const v = await projectView(deps());
    const api = v.repositories.filter((r) => r.state === 'there');
    expect(api).toHaveLength(2);
    for (const r of api)
      expect(r.problems.map((p) => p.message)).toEqual([
        'Another page is for this repository. Keep one of them first.',
      ]);
  });

  it('gives the board’s title when the page names the board the connection is bound to', async () => {
    const v = await projectView(
      deps({
        connection: {
          organizationUrl: 'https://github.com/acme',
          provider: 'github',
          github: {
            owner: 'acme',
            board: { number: 3, title: 'Shellie Test' },
          },
        },
      }),
    );
    expect(v.project.boardTitle).toBe('Shellie Test');
  });

  it('shows a page broken by hand at a clone’s name as that clone’s page, and does not propose the clone again', async () => {
    const API_PAGE = pageOf('github.com/acme/api');
    await write(
      API_PAGE,
      '---\ntype: shellieRepository\ntitle: api\naddress: not an address\n---\n',
    );
    const v = await projectView(deps());
    // One card: the broken page, named for what it is, on this computer; never the clone proposed again.
    expect(
      v.repositories.filter((r) => r.state === 'proposed').map((r) => r.name),
    ).toEqual(['web']);
    const api = v.repositories.filter((r) => r.path.includes('api'));
    expect(api).toEqual([
      expect.objectContaining({
        name: 'A repository page that cannot be read',
        path: API_PAGE,
        state: 'broken',
        here: 'added',
      }),
    ]);
  });

  it('names a repository by its whole identity: another owner’s repository of the same name keeps its own page', async () => {
    await write(
      pageOf('github.com/other/api'),
      writeRepositoryPage(
        'api',
        facts({ address: 'https://github.com/other/api' }),
        { summary: '', body: '', today: '2026-12-20' },
      ),
    );
    const v = await projectView(deps());
    const proposed = v.repositories.find(
      (r) => r.state === 'proposed' && r.name === 'api',
    );
    expect(proposed?.path).toBe(pageOf('github.com/acme/api'));
    expect(proposed?.path).not.toBe(pageOf('github.com/other/api'));
  });

  it('reads at most eight remotes at once, and kills a read that took too long', async () => {
    let running = 0;
    let most = 0;
    const aborted: string[] = [];
    const repos = Array.from({ length: 20 }, (_, i) => repo({ name: `r${i}` }));
    const v = await projectView(
      deps({
        repos: [...repos, repo({ name: 'hangs' })],
        timeoutMs: 50,
        remoteUrl: async (p, signal) => {
          if (p === '/code/hangs') {
            signal.addEventListener('abort', () => aborted.push(p));
            return new Promise(() => undefined);
          }
          running++;
          most = Math.max(most, running);
          await new Promise((r) => setTimeout(r, 5));
          running--;
          return `https://github.com/acme/${p.slice('/code/'.length)}`;
        },
      }),
    );
    expect(most).toBeLessThanOrEqual(REMOTE_READS_AT_ONCE);
    expect(REMOTE_READS_AT_ONCE).toBe(8);
    expect(v.repositories).toHaveLength(20);
    expect(aborted).toEqual(['/code/hangs']);
    expect(v.notProposed).toEqual([
      {
        folder: '/code/hangs',
        reason: 'Its remote could not be read in time.',
      },
    ]);
  });

  it('reads a remote through git: none for a folder without origin, unreadable for a folder that is gone', async () => {
    const remoteUrl = gitRemoteUrl(git);
    const signal = new AbortController().signal;
    expect(await remoteUrl(dir, signal)).toBeNull();
    await git.run(dir, [
      'remote',
      'add',
      'origin',
      'https://github.com/acme/brain.git',
    ]);
    expect(await remoteUrl(dir, signal)).toBe(
      'https://github.com/acme/brain.git',
    );
    await expect(remoteUrl(path.join(dir, 'gone'), signal)).rejects.toThrow();
    const v = await projectView(
      deps({
        repos: [repo({ name: 'gone', path: path.join(dir, 'gone') })],
        remoteUrl,
      }),
    );
    expect(v.notProposed).toEqual([
      {
        folder: path.join(dir, 'gone'),
        reason: 'Its remote could not be read.',
      },
    ]);
  });

  it('says a remote could not be read when the read fails', async () => {
    const v = await projectView(
      deps({
        repos: [repo({ name: 'gone' })],
        remoteUrl: () => Promise.reject(new Error('no such folder')),
      }),
    );
    expect(v.notProposed).toEqual([
      { folder: '/code/gone', reason: 'Its remote could not be read.' },
    ]);
  });

  it('lists the brain’s bots by name for the project card, in the order of their names', async () => {
    const v = await projectView(
      deps({
        bots: [
          { id: 'triage', name: 'Triage' },
          { id: 'ci-fixer', name: 'CI fixer' },
        ],
      }),
    );
    expect(v.bots).toEqual([
      { id: 'ci-fixer', name: 'CI fixer' },
      { id: 'triage', name: 'Triage' },
    ]);
    expect(v.project.facts?.bots).toEqual(['ci-fixer', 'triage']);
  });

  it('proposes the Azure DevOps tracker from the connection and the brain’s project', async () => {
    const v = await projectView(
      deps({
        connection: {
          organizationUrl: 'https://dev.azure.com/contoso',
          provider: 'azure-devops',
        },
        repos: [],
        bots: [],
      }),
    );
    expect(v.project.facts).toEqual({
      name: 'Shop',
      tracker: {
        kind: 'azure-devops',
        organization: 'contoso',
        project: 'Shop',
      },
      signIns: ['Azure DevOps contoso'],
      bots: [],
    });
  });

  it('reads the project page when there is one, and says so when it does not fit', async () => {
    const page = writeProjectPage(
      {
        name: 'Shop',
        tracker: { kind: 'github', owner: 'acme', board: null },
        signIns: [],
        bots: [],
      },
      { summary: 'S', body: '', today: '2026-12-20' },
    );
    await write(PROJECT_PAGE, page);
    expect((await projectView(deps())).project).toMatchObject({
      state: 'there',
      facts: { name: 'Shop', bots: [] },
    });
    await write(PROJECT_PAGE, page.replace('name: Shop\n', ''));
    const broken = (await projectView(deps())).project;
    expect(broken.state).toBe('broken');
    expect(broken.facts).toBeNull();
    expect(broken.problems.map((p) => p.field)).toEqual(['name']);
  });

  it('gives up on a remote that takes too long, and says why a remote is not proposed', async () => {
    const v = await projectView(
      deps({
        repos: [
          repo({ name: 'slow' }),
          repo({ name: 'folder' }),
          repo({ name: 'token' }),
          repo({ name: 'api' }),
        ],
        remoteUrl: (p) =>
          p === '/code/slow'
            ? new Promise(() => undefined)
            : Promise.resolve(
                {
                  '/code/folder': '/srv/git/folder.git',
                  '/code/token':
                    'https://github.com/acme/ghp_abcdefghijklmnopqrstuvwxyz0123456789',
                }[p] ?? REMOTES[p],
              ),
        timeoutMs: 20,
      }),
    );
    expect(v.repositories.map((r) => r.name)).toEqual(['api']);
    expect(v.notProposed).toEqual([
      {
        folder: '/code/folder',
        reason: 'Its remote is a folder or an address Shellie cannot read.',
      },
      {
        folder: '/code/slow',
        reason: 'Its remote could not be read in time.',
      },
      {
        folder: '/code/token',
        reason:
          "Its remote's address has a part that looks like a token; write the address without it.",
      },
    ]);
  });

  it('says the project cannot be proposed without its connection, and that the feature waits for an older brain', async () => {
    const v = await projectView(
      deps({
        connection: null,
        brain: { project: 'Shop', templatesVersion: 19 },
      }),
    );
    expect(v.ready).toBe(false);
    expect(v.project.state).toBe('proposed');
    expect(v.project.facts).toBeNull();
    expect(v.project.problems).toEqual([
      {
        field: 'tracker',
        message: "The project's connection is not on this computer.",
      },
    ]);
  });
});
