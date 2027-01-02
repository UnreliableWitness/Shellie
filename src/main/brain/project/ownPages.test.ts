import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  readProjectPage,
  readRepositoryPage,
} from '../../../shared/projectPages';
import { BrainSchema, type Brain } from '../../../shared/brain';
import type { Connection } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import { scaffoldBrain } from '../scaffold';
import { repositoriesStarted } from '../../../shared/repositoriesStarted';
import { addPages, createOwnPages } from './ownPages';
import { readShelliePages } from './pages';

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const git = new GitClient();

const CONNECTION = {
  id: 'c1',
  provider: 'github',
  organizationUrl: 'https://github.com/acme',
  project: 'Kwito',
  github: {
    owner: 'acme',
    ownerKind: 'organization',
    board: null,
    repository: 'kwito',
  },
} as Connection;

async function setup(connection: Connection = CONNECTION) {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-ownpages-')),
  );
  scratch.push(dir);
  const folder = path.join(dir, 'brain');
  await scaffoldBrain(git, folder, 'Kwito');
  let brain: Brain = BrainSchema.parse({
    id: 'b1',
    name: 'Kwito',
    connectionId: 'c1',
    project: 'Kwito',
    path: folder,
    createdAt: '2026-12-31T00:00:00.000Z',
  });
  const github = { down: false, asked: 0 };
  const changed: string[] = [];
  const own = createOwnPages({
    git,
    brains: {
      list: () => [brain],
      patch: async (_id, p) => (brain = { ...brain, ...p }),
    },
    connection: (id) => (id === 'c1' ? connection : null),
    repositories: async (c) => {
      github.asked++;
      if (github.down) throw new Error('unreachable');
      return repositoriesStarted(c).map(({ name, role }) => ({
        name,
        address: `https://github.com/acme/${name}.git`,
        defaultBranch: 'develop',
        role,
      }));
    },
    changed: (id) => changed.push(id),
    now: () => new Date('2026-12-31T10:00:00Z'),
  });
  const commits = async () =>
    (await git.run(folder, ['log', '--format=%s'])).trim().split('\n').length;
  return { own, folder, github, changed, commits, brain: () => brain };
}

describe('the pages of a project made from its repository', () => {
  it('writes the project and its repository in one commit', async () => {
    const t = await setup();
    const before = await t.commits();
    await t.own.created(t.brain());
    expect(await t.commits()).toBe(before + 1);
    const pages = await readShelliePages(t.folder);
    const project = readProjectPage(pages.project!);
    expect(project.ok && project.facts.name).toBe('Kwito');
    expect(project.ok && project.facts.tracker).toEqual({
      kind: 'github',
      owner: 'acme',
      board: null,
      repository: 'kwito',
    });
    expect([...pages.repositories.keys()]).toEqual([
      'wiki/shellie-repo-acme-kwito.md',
    ]);
    const repo = readRepositoryPage([...pages.repositories.values()][0]);
    expect(repo.ok && repo.facts).toMatchObject({
      address: 'https://github.com/acme/kwito.git',
      role: 'work',
      defaultBranch: 'develop',
      settings: null,
    });
    expect(t.changed).toEqual(['b1']);
    expect(t.brain().ownPagesWait).toBeUndefined();
  });

  it('writes every repository it started with in that commit, with what each is for', async () => {
    const t = await setup({
      ...CONNECTION,
      github: {
        ...CONNECTION.github!,
        startsWith: [
          { name: 'kwito', role: 'work' },
          { name: 'web', role: 'work' },
          { name: 'docs', role: 'reference' },
        ],
      },
    });
    const before = await t.commits();
    t.github.down = true;
    await t.own.created(t.brain());
    expect((await readShelliePages(t.folder)).repositories.size).toBe(0);
    t.github.down = false;
    await t.own.retry();
    expect(await t.commits()).toBe(before + 1);
    const { repositories } = await readShelliePages(t.folder);
    const roles = [...repositories].map(([rel, text]) => {
      const p = readRepositoryPage(text);
      return [rel, p.ok && p.facts.role];
    });
    expect(roles).toEqual([
      ['wiki/shellie-repo-acme-docs.md', 'reference'],
      ['wiki/shellie-repo-acme-kwito.md', 'work'],
      ['wiki/shellie-repo-acme-web.md', 'work'],
    ]);
  });

  it('writes what is still missing when one repository got its page meanwhile', async () => {
    const t = await setup({
      ...CONNECTION,
      github: {
        ...CONNECTION.github!,
        startsWith: [
          { name: 'kwito', role: 'work' },
          { name: 'docs', role: 'reference' },
        ],
      },
    });
    t.github.down = true;
    await t.own.created(t.brain());
    await addPages({ git, now: new Date('2026-12-31T10:00:00Z') }, t.brain(), [
      {
        name: 'kwito',
        address: 'https://github.com/acme/kwito.git',
        defaultBranch: 'mine',
        role: 'work',
      },
    ]);
    t.github.down = false;
    await t.own.retry();
    const pages = await readShelliePages(t.folder);
    expect(pages.project).not.toBeNull();
    expect([...pages.repositories.keys()].sort()).toEqual([
      'wiki/shellie-repo-acme-docs.md',
      'wiki/shellie-repo-acme-kwito.md',
    ]);
    const kwito = readRepositoryPage(
      pages.repositories.get('wiki/shellie-repo-acme-kwito.md')!,
    );
    expect(kwito.ok && kwito.facts.defaultBranch).toBe('mine');
    expect(t.brain().ownPagesWait).toBeUndefined();
  });

  it('waits when GitHub cannot be reached and writes them the next time', async () => {
    const t = await setup();
    t.github.down = true;
    await t.own.created(t.brain());
    expect((await readShelliePages(t.folder)).project).toBeNull();
    expect(t.brain().ownPagesWait).toBe(true);
    await t.own.retry();
    expect(t.brain().ownPagesWait).toBe(true);
    t.github.down = false;
    await t.own.retry('another');
    expect((await readShelliePages(t.folder)).project).toBeNull();
    await t.own.retry('c1');
    expect((await readShelliePages(t.folder)).repositories.size).toBe(1);
    expect(t.brain().ownPagesWait).toBeUndefined();
  });

  it('writes nothing into a brain that does not wait for it (a joined one)', async () => {
    const t = await setup();
    await t.own.retry();
    expect(t.github.asked).toBe(0);
    expect((await readShelliePages(t.folder)).project).toBeNull();
  });

  it('writes nothing for a project without a repository', async () => {
    const t = await setup({
      ...CONNECTION,
      github: { owner: 'acme', ownerKind: 'user', board: null },
    });
    await t.own.created(t.brain());
    expect(t.github.asked).toBe(0);
    expect(t.brain().ownPagesWait).toBeUndefined();
  });
});

describe('addPages', () => {
  const web = {
    name: 'web',
    address: 'https://github.com/acme/web.git',
    defaultBranch: 'main',
    role: 'work' as const,
  };

  it('writes only the pages that are missing, in one commit', async () => {
    const t = await setup();
    await t.own.created(t.brain());
    const before = await t.commits();
    const was = (await readShelliePages(t.folder)).repositories.get(
      'wiki/shellie-repo-acme-kwito.md',
    );
    const now = new Date('2027-01-01T10:00:00Z');
    const kwito = { ...web, name: 'kwito', role: 'reference' as const };
    kwito.address = 'https://github.com/acme/kwito';
    expect(await addPages({ git, now }, t.brain(), [kwito, web])).toBe(true);
    const { repositories } = await readShelliePages(t.folder);
    expect(repositories.get('wiki/shellie-repo-acme-kwito.md')).toBe(was);
    const page = readRepositoryPage(
      repositories.get('wiki/shellie-repo-acme-web.md')!,
    );
    expect(page.ok && page.facts.role).toBe('work');
    expect(await t.commits()).toBe(before + 1);
    // All there: nothing to write.
    expect(await addPages({ git, now }, t.brain(), [kwito, web])).toBe(false);
    expect(await t.commits()).toBe(before + 1);
  });
});
