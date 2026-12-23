import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient, GitError } from '../../../services/GitClient';
import { JOIN_MESSAGE } from '../../brainCommits';
import { readMembers } from '../files';
import { NoConnectionError } from '../join';
import { OldGitError } from './checks';
import { joinBrainFromFolder } from './joinFromFolder';
import { syncFolder } from './exchange';
import { CHANGES_DIR, MARKER, readMarker } from './layout';
import { MarkerReads } from './markers';
import { shareBrainToFolder } from './shareFolder';
import {
  filesUnder,
  git,
  head,
  machineIn,
  now,
  type Machine,
} from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let tmp: string;
let folder: string;
let anna: Machine;
let bert: Machine;
let annaDir: string;

const join = (d = bert.deps) => joinBrainFromFolder(d, { folder });
const marker = () => path.join(folder, CHANGES_DIR, MARKER);
/** Nothing recorded, and no folder left of it. */
const nothing = async () => {
  expect(bert.brains.list()).toEqual([]);
  for (const at of ['brains', 'brain-work'])
    expect(
      await fs.readdir(path.join(bert.userData, at)).catch(() => []),
    ).toEqual([]);
};

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-join-folder-'));
  const parent = path.join(tmp, 'OneDrive');
  await fs.mkdir(parent);
  anna = await machineIn(tmp, 'Anna', 'a1a1a1aa-1111');
  bert = await machineIn(tmp, 'Bert', 'b2b2b2bb-2222');
  annaDir = await anna.addBrain();
  const r = await shareBrainToFolder(anna.deps, { brainId: 'a', parent });
  if (r.status !== 'shared') throw new Error(r.status);
  folder = r.folder;
});
afterEach(() =>
  fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

describe('joinBrainFromFolder', () => {
  it('keeps whether something syncs the folder', async () => {
    const b = await join({ ...bert.deps, synced: async (p) => p !== folder });
    expect(b.sharing?.folder?.synced).toBe(false);
  });

  it('gives a second machine the same files, its own identity and a members line', async () => {
    const there = await filesUnder(folder);
    const b = await join();
    expect(b.path).toBe(path.join(bert.userData, 'brains', b.id));
    const tree = async (dir: string) =>
      (await git.run(dir, ['ls-tree', '-r', 'HEAD']))
        .split('\n')
        .filter((l) => !l.endsWith('brain/members.json'));
    expect(await tree(b.path)).toEqual(await tree(annaDir));
    expect((await git.run(b.path, ['config', 'user.email'])).trim()).toBe(
      'b2b2b2bb-2222@install.shellie',
    );
    expect(
      (await git.run(b.path, ['log', '-1', '--format=%s|%an|%ae'])).trim(),
    ).toBe(`${JOIN_MESSAGE}|Bert|b2b2b2bb-2222@install.shellie`);
    expect((await readMembers(b.path))?.members.map((m) => m.name)).toEqual([
      'Anna',
      'Bert',
    ]);
    expect(bert.brains.get(b.id)).toEqual(b);
    expect(b).toMatchObject({
      name: 'Webshop',
      connectionId: bert.connection.id,
      project: 'Webshop',
      templatesVersion: 7,
      sharing: {
        home: 'folder',
        status: 'pending',
        joinedAt: now.toISOString(),
        folder: {
          path: folder,
          id: anna.brains.get('a')?.sharing?.folder?.id,
          installDir: 'bert-b2b2b2',
        },
      },
    });
    expect(bert.read).toEqual(['0/1', '1/1']);
    // the first sync sends the join; the join itself writes nothing there
    expect(await filesUnder(folder)).toEqual(there);
  });

  it('takes a Confluence choice along', async () => {
    const space = {
      kind: 'confluence' as const,
      siteUrl: 'https://acme.atlassian.net',
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    };
    const parent = path.join(tmp, 'OneDrive', 'second');
    await fs.mkdir(parent);
    const carl = await machineIn(tmp, 'Carl', 'c3c3c3cc-3333');
    await carl.addBrain();
    await carl.brains.patch('a', { confluence: space });
    const r = await shareBrainToFolder(carl.deps, { brainId: 'a', parent });
    if (r.status !== 'shared') throw new Error(r.status);
    const b = await joinBrainFromFolder(bert.deps, { folder: r.folder });
    expect(b).toMatchObject({ wiki: null, confluence: space });
  });

  it('both go on from there: the first syncs bring the new member to the one who shared', async () => {
    const b = await join();
    const sync = async (m: Machine, id: string) => {
      const { path: dir, sharing } = m.brains.get(id)!;
      await syncFolder(
        {
          git,
          dir,
          folder,
          work: m.deps.workDir(id),
          installDir: sharing!.folder!.installDir,
          root: (await readMarker(folder))!.root,
        },
        {
          me: { installId: await m.deps.installId(), keeper: false },
          now,
          mayStillSend: async () => true,
        },
      );
      return head(dir);
    };
    const line = await sync(bert, b.id);
    expect(await sync(anna, 'a')).toBe(line);
    expect((await readMembers(annaDir))?.members).toHaveLength(2);
  });

  it('refuses a folder without a brain, with two brain files, or with a file it cannot use', async () => {
    const text = await fs.readFile(marker(), 'utf8');
    const copy = path.join(folder, CHANGES_DIR, 'brain-LAPTOP-1.json');
    await fs.writeFile(copy, text);
    await expect(join()).rejects.toThrow(
      'This folder has two brain files. Ask the person who shared it to remove the copy.',
    );
    await fs.rm(copy);
    await fs.writeFile(marker(), '{"format":2}');
    await expect(join()).rejects.toThrow('update Shellie');
    await fs.writeFile(marker(), '{ nope');
    await expect(join()).rejects.toThrow(
      "This folder's brain file is damaged.",
    );
    await fs.rm(marker());
    await expect(join()).rejects.toThrow('This folder holds no shared brain.');
    await nothing();
  });

  it('needs the project in Shellie, and no brain for it yet', async () => {
    const without = {
      ...bert.deps,
      connections: {
        ...bert.deps.connections,
        list: () => [{ ...bert.connection, project: 'Other' }],
      },
    };
    await expect(join(without)).rejects.toBeInstanceOf(NoConnectionError);
    await nothing();
    await bert.addBrain();
    await expect(join()).rejects.toThrow(
      'You already have a brain for this project',
    );
    expect(bert.brains.list()).toHaveLength(1);
    await bert.brains.patch('a', { archived: true });
    await join();
    expect(bert.brains.list()).toHaveLength(2);
  });

  it('joins the brain of a GitHub project, of that owner only', async () => {
    const carl = await machineIn(tmp, 'Carl', 'c3c3c3cc-3333');
    carl.connection.organizationUrl = 'https://github.com/Acme';
    await carl.addBrain();
    const parent = path.join(tmp, 'GitHub channel');
    await fs.mkdir(parent);
    const r = await shareBrainToFolder(carl.deps, { brainId: 'a', parent });
    if (r.status !== 'shared') throw new Error(r.status);
    folder = r.folder;
    bert.connection.organizationUrl = 'https://github.com/other';
    await expect(join()).rejects.toBeInstanceOf(NoConnectionError);
    bert.connection.organizationUrl = 'https://github.com/acme';
    expect((await join()).connectionId).toBe(bert.connection.id);
  });

  it('a brain file or folder that cannot be read now has not arrived, and is not damaged', async () => {
    const fail = () =>
      Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
    await expect(
      join({ ...bert.deps, markers: new MarkerReads(fail) }),
    ).rejects.toThrow('OneDrive has not brought the files');
    const real = fs.readdir as (p: unknown, o?: unknown) => Promise<never>;
    const readdir = vi
      .spyOn(fs, 'readdir')
      .mockImplementation((p: unknown, o?: unknown) =>
        String(p) === path.join(folder, CHANGES_DIR) ? fail() : real(p, o),
      );
    await expect(join()).rejects.toThrow('OneDrive has not brought the files');
    readdir.mockRestore();
    await nothing();
  });

  it('joins a project once at a time', async () => {
    const both = await Promise.allSettled([join(), join()]);
    expect(
      both.map((r) =>
        r.status === 'rejected' ? (r.reason as Error).message : r.status,
      ),
    ).toEqual(
      expect.arrayContaining([
        'fulfilled',
        'This brain is being joined already',
      ]),
    );
    expect(bert.brains.list()).toHaveLength(1);
  });

  it('passes on that the files have not arrived, and leaves nothing', async () => {
    const [bundle] = (await filesUnder(folder)).filter((f) =>
      f.endsWith('.bundle'),
    );
    await fs.rm(path.join(folder, bundle));
    await expect(join()).rejects.toThrow(
      "The brain's files have not arrived in this folder yet",
    );
    await nothing();
  });

  it('refuses an old git before anything is written', async () => {
    const old = new GitClient();
    vi.spyOn(old, 'run').mockResolvedValue('git version 2.30.1\n');
    await expect(join({ ...bert.deps, git: old })).rejects.toBeInstanceOf(
      OldGitError,
    );
    await nothing();
  });

  it('a failure after the files came in leaves no folder', async () => {
    const add = vi
      .spyOn(bert.brains, 'add')
      .mockRejectedValueOnce(new Error('the disk is full'));
    await expect(join()).rejects.toThrow('the disk is full');
    add.mockRestore();
    await nothing();
    await join();
    expect(bert.brains.list()).toHaveLength(1);
  });

  const HERE =
    'The brain could not be made on this computer. Check that there is room on the disk, then try again.';

  it.each([
    ['before it', '--version'],
    ['inside joinFolder', 'init'],
    ['after it', 'commit'],
  ])('git trouble %s is said in plain words', async (_, bad) => {
    const g = new GitClient();
    const real = g.run.bind(g);
    const trouble = new GitError([bad], `fatal: '${bert.userData}'`, 128);
    vi.spyOn(g, 'run').mockImplementation((cwd, args, o) =>
      args[0] === bad ? Promise.reject(trouble) : real(cwd, args, o),
    );
    const e = (await join({ ...bert.deps, git: g }).catch((x) => x)) as Error;
    expect([e.message, e.cause]).toEqual([HERE, trouble]);
    await nothing();
  });

  it("a system error inside joinFolder is this computer's, or the Teams folder's", async () => {
    const full = Object.assign(new Error(`ENOSPC: '${bert.userData}'`), {
      code: 'ENOSPC',
      path: bert.userData,
    });
    const mkdir = vi.spyOn(fs, 'mkdir').mockRejectedValueOnce(full);
    const e = (await join().catch((x) => x)) as Error;
    mkdir.mockRestore();
    expect([e.message, e.cause]).toEqual([HERE, full]);

    const at = path.join(folder, CHANGES_DIR, 'anna-a1a1a1');
    const away = Object.assign(new Error(`EIO: '${at}'`), {
      code: 'EIO',
      path: at,
    });
    const real = fs.readdir as (p: unknown, o?: unknown) => Promise<never>;
    const readdir = vi
      .spyOn(fs, 'readdir')
      .mockImplementation((p: unknown, o?: unknown) =>
        String(p) === at ? Promise.reject(away) : real(p, o),
      );
    const late = (await join().catch((x) => x)) as Error;
    readdir.mockRestore();
    expect(late.message).toContain('OneDrive has not brought the files');
    expect(late.cause).toBe(away);
    await nothing();
  });

  it('gives up on a brain file that does not come down', async () => {
    const markers = new MarkerReads(() => new Promise(() => undefined));
    await expect(join({ ...bert.deps, markers, markerMs: 50 })).rejects.toThrow(
      'OneDrive has not brought the files',
    );
    await nothing();
  });
});
