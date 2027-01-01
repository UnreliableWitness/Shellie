import { mkdirSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain } from '../../../../shared/brain';
import { GitClient, GitError } from '../../../services/GitClient';
import { GIT_MISSING } from '../../../services/gitBinary';
import { LEAVE_MESSAGE, SHARE_MESSAGE } from '../../brainCommits';
import { acquireLock, readState, releaseLock, writeState } from '../../state';
import { readMembers, readOrigin, readShared, writeOrigin } from '../files';
import { leaveBrain, stopSharing } from '../share';
import { CHANGES_DIR, MARKER, readMarker, writeMarker } from './layout';
import { MarkerReads } from './markers';
import { restoreMarker, shareBrainToFolder } from './shareFolder';
import { joinBrainFromFolder } from './joinFromFolder';
import {
  commit,
  filesUnder,
  git,
  head,
  machineIn,
  now,
  ORG,
  withHungLooks,
  type Machine,
} from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
const ANNA = 'anna-a1a1a1';

let tmp: string;
let parent: string;
let target: string;
let anna: Machine;
let dir: string;

const share = (d = anna.deps, brainId = 'a') =>
  shareBrainToFolder(d, { brainId, parent });
const refs = async (at = dir) =>
  (await git.run(at, ['for-each-ref', '--format=%(refname)', 'refs/shellie']))
    .split('\n')
    .filter(Boolean);
const put = async (rel: string, text = 'x') => {
  await fs.mkdir(path.dirname(path.join(target, rel)), { recursive: true });
  await fs.writeFile(path.join(target, rel), text);
};
const oldMarker = (over = {}) => ({
  format: 1 as const,
  id: 'theirs',
  name: 'Webshop',
  organizationUrl: ORG,
  project: 'Webshop',
  root: 'a'.repeat(40),
  sharedBy: 'Bert',
  sharedAt: now.toISOString(),
  ...over,
});
const OWN_ONLY =
  "The brain's own folder on this computer could not be read or changed. Check that it is still there and that there is room on the disk, then try again.";
const OWN = `${OWN_ONLY} Nothing was shared.`;
const TEAMS =
  'The brain could not be written to this folder. Check that there is room on the disk and that OneDrive is running, then try again.';
/** A file-system error as Node gives it. */
const fsError = (code: string) =>
  Object.assign(new Error(`${code}: no, '${target}'`), { code });
/** A git whose calls `bad` picks fail. */
const failing = (
  bad: (args: string[]) => boolean,
  after?: () => Promise<void>,
) => {
  const g = new GitClient();
  const real = g.run.bind(g);
  vi.spyOn(g, 'run').mockImplementation(async (cwd, args, o) => {
    if (!bad(args)) return real(cwd, args, o);
    await after?.();
    throw new Error('git is in trouble');
  });
  return g;
};
const untouched = async (before: { head: string; files: string[] }) => {
  expect(anna.brains.get('a')?.sharing).toBeNull();
  expect(await head(dir)).toBe(before.head);
  expect(await filesUnder(path.join(dir, 'brain'))).toEqual(before.files);
  expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  expect(await refs()).toEqual([]);
};
const asItWas = async () => ({
  head: await head(dir),
  files: await filesUnder(path.join(dir, 'brain')),
});

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-share-folder-'));
  parent = path.join(tmp, 'OneDrive', 'Webshop - General');
  target = path.join(parent, 'Shellie brain - Webshop');
  await fs.mkdir(parent, { recursive: true });
  anna = await machineIn(tmp, 'Anna', 'a1a1a1aa-1111');
  dir = await anna.addBrain();
});
afterEach(() =>
  fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

describe('shareBrainToFolder', () => {
  it('starts the folder with one fresh commit, records it and says what to paste', async () => {
    const before = await head(dir);
    const r = await share();
    expect(r).toEqual({
      status: 'shared',
      folder: target,
      text: `We keep the Webshop brain in this channel now.
1. Update Shellie, and add the Webshop project if it is not there yet.
2. In Shellie: turn on Settings › Appearance › Try sharing a brain through Teams.
3. In Teams: open this channel's Files and choose "Add shortcut to OneDrive".
4. In Shellie: Settings › Webshop › Brains › Join a shared brain › Through Teams.`,
      synced: true,
    });
    expect(anna.steps).toEqual(['checking', 'creating', 'uploading']);
    const root = await head(dir);
    expect(root).not.toBe(before);
    expect((await git.run(dir, ['log', '--format=%s|%ae|%an'])).trim()).toBe(
      `${SHARE_MESSAGE}|a1a1a1aa-1111@install.shellie|Anna`,
    );
    expect(await filesUnder(target)).toEqual([
      `Shellie/${ANNA}/000001-${root.slice(0, 12)}-all.bundle`,
      'Shellie/brain.json',
    ]);
    const marker = await readMarker(target);
    expect(marker).toEqual({
      ...oldMarker({ id: marker?.id, root, sharedBy: 'Anna' }),
    });
    expect(anna.brains.get('a')?.sharing).toMatchObject({
      home: 'folder',
      remoteUrl: '',
      repositoryId: '',
      status: 'pending',
      lastPushAt: now.toISOString(),
      folder: { path: target, id: marker?.id, installDir: ANNA },
    });
    const id = anna.brains.get('a')?.projectId;
    expect(id).toEqual(expect.any(String));
    expect((await readOrigin(dir))?.projectId).toBe(id);
    expect((await readOrigin(dir))?.keeper).toEqual({
      installId: 'a1a1a1aa-1111',
      name: 'Anna',
    });
    expect((await readMembers(dir))?.members.map((m) => m.name)).toEqual([
      'Anna',
    ]);
    expect((await readShared(dir))?.templatesVersion).toBe(7);
    expect((await readState(dir)).state?.lastSyncCommit).toBeNull();
    // the history from before the share is let go, as the git way does once it is shared
    expect(await refs()).toEqual([`refs/shellie/heads/${root}`]);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('writes no board for a GitHub project: a folder home is as it was', async () => {
    const connections: typeof anna.deps.connections = {
      ...anna.deps.connections,
      get: (id) => ({
        ...anna.deps.connections.get(id),
        provider: 'github' as const,
      }),
    };
    const deps = {
      ...anna.deps,
      connections,
      github: () => ({
        board: 3,
        create: () => Promise.reject(new Error('no repo for a folder')),
      }),
    };
    await expect(share(deps)).resolves.toMatchObject({ status: 'shared' });
    expect(await readOrigin(dir)).not.toHaveProperty('board');
  });

  it('keeps and says that nothing syncs the folder', async () => {
    const asked: string[] = [];
    const r = await share({
      ...anna.deps,
      synced: async (p) => {
        asked.push(p);
        return false;
      },
    });
    expect(r).toMatchObject({ status: 'shared', synced: false });
    expect(anna.brains.get('a')?.sharing?.folder?.synced).toBe(false);
    expect(asked).toEqual([parent]);
  });

  it('offers the brain this project has there already', async () => {
    await writeMarker(
      target,
      oldMarker({
        name: 'Their brain',
        organizationUrl: 'https://customer.visualstudio.com/',
        project: 'webshop',
      }),
    );
    const before = await asItWas();
    expect(await share()).toEqual({
      status: 'hasBrain',
      brain: {
        path: target,
        name: 'Their brain',
        project: 'webshop',
        connectionId: anna.connection.id,
        alreadyHave: true,
        ready: true,
      },
    });
    await untouched(before);
    expect(await filesUnder(target)).toEqual(['Shellie/brain.json']);
  });

  it('knows a GitHub project by its owner and board', async () => {
    anna.connection.organizationUrl = 'https://github.com/Acme';
    await writeMarker(
      target,
      oldMarker({ organizationUrl: 'https://github.com/acme/' }),
    );
    expect(await share()).toMatchObject({
      status: 'hasBrain',
      brain: { connectionId: anna.connection.id },
    });
    // the same board name at another owner is another project
    anna.connection.organizationUrl = 'https://github.com/other';
    await expect(share()).rejects.toThrow(
      'This folder already has a shared brain.',
    );
  });

  it('a file that cannot be read now is not a folder that is taken', async () => {
    await writeMarker(target, oldMarker());
    const markers = new MarkerReads(() => Promise.reject(fsError('EIO')));
    await expect(share({ ...anna.deps, markers })).rejects.toThrow(
      'This folder could not be read now.',
    );
  });

  it.each([
    ['in the start', () => failing((a) => a[0] === 'bundle'), false],
    ['after it', () => git, true],
  ])(
    'a share that fails %s leaves the git settings as they were',
    async (_, g, late) => {
      const config = () => git.run(dir, ['config', '--local', '--list']);
      await git.run(dir, ['config', 'core.longpaths', 'false']);
      const before = await config();
      const patch = vi.spyOn(anna.brains, 'patch');
      if (late) patch.mockRejectedValueOnce(new Error('the disk is full'));
      await expect(share({ ...anna.deps, git: g() })).rejects.toThrow();
      patch.mockRestore();
      expect(await config()).toBe(before);
    },
  );

  it("says a git failure in plain words, without git's own", async () => {
    const g = failing((a) => a[0] === 'bundle');
    const run = vi.mocked(g.run).getMockImplementation()!;
    vi.mocked(g.run).mockImplementation((cwd, args, o) =>
      run(cwd, args, o).catch((e: unknown) => {
        throw args[0] === 'bundle'
          ? new GitError(args, `fatal: cannot create '${target}'`, 128)
          : e;
      }),
    );
    const e = (await share({ ...anna.deps, git: g }).catch((x) => x)) as Error;
    expect(e.message).toBe(OWN);
    expect(e.cause).toBeInstanceOf(GitError);
  });

  it('a system error while the folder is written is said of the Teams folder', async () => {
    const full = fsError('ENOSPC');
    vi.spyOn(fs, 'copyFile').mockRejectedValueOnce(full);
    const e = (await share().catch((x) => x)) as Error;
    expect([e.message, e.cause]).toEqual([
      `${TEAMS} Nothing was shared.`,
      full,
    ]);
  });

  /** A git of which the calls `bad` picks fail in git's own words. */
  const gitFails = (bad: (args: string[]) => boolean) => {
    const g = new GitClient();
    const real = g.run.bind(g);
    vi.spyOn(g, 'run').mockImplementation((cwd, args, o) =>
      bad(args)
        ? Promise.reject(new GitError(args, `fatal: '${dir}'`, 128))
        : real(cwd, args, o),
    );
    return g;
  };

  it.each([
    ['the version', (a: string[]) => a[0] === '--version'],
    ['the git dir', (a: string[]) => a.includes('--git-dir')],
    ['the head', (a: string[]) => a.join(' ') === 'rev-parse HEAD'],
    ['the fresh commit', (a: string[]) => a[0] === 'commit-tree'],
  ])(
    "git trouble in the brain's own folder (%s) is plain, and not the Teams folder's",
    async (_, bad) => {
      const e = (await share({ ...anna.deps, git: gitFails(bad) }).catch(
        (x) => x,
      )) as Error;
      expect(e.message).toBe(OWN);
      expect(e.cause).toBeInstanceOf(GitError);
      expect(anna.brains.get('a')?.sharing).toBeNull();
    },
  );

  it('a system error before the lock, or with the record, is plain too', async () => {
    const trouble = fsError('EACCES');
    const installId = () => Promise.reject(trouble);
    const e = (await share({ ...anna.deps, installId }).catch(
      (x) => x,
    )) as Error;
    expect([e.message, e.cause]).toEqual([OWN, trouble]);
    vi.spyOn(anna.brains, 'patch').mockRejectedValueOnce(trouble);
    const late = (await share().catch((x) => x)) as Error;
    expect([late.message, late.cause]).toEqual([OWN, trouble]);
  });

  it('a share, a join and a marker written again go on while the looks of a guide hang', async () => {
    const markers = withHungLooks();
    const markerMs = 5000;
    expect((await share({ ...anna.deps, markers, markerMs })).status).toBe(
      'shared',
    );
    const bert = await machineIn(tmp, 'Bert', 'b2b2b2bb-2222');
    await joinBrainFromFolder(
      { ...bert.deps, markers, markerMs },
      { folder: target },
    );
    await restoreMarker({ git, markers, markerMs }, anna.brains.get('a')!);
  });

  it('a git that is not there is said as it is', async () => {
    const g = new GitClient();
    vi.spyOn(g, 'run').mockRejectedValue(
      new GitError(['--version'], GIT_MISSING, null),
    );
    const e = (await share({ ...anna.deps, git: g }).catch((x) => x)) as Error;
    expect(e.message).toBe(`${GIT_MISSING} Nothing was shared.`);
  });

  it('a change file that stays locked leaves no folder that looks shared', async () => {
    vi.spyOn(anna.brains, 'patch').mockRejectedValueOnce(new Error('full'));
    const real = fs.unlink;
    const unlink = vi.spyOn(fs, 'unlink').mockImplementation(async (p) => {
      if (String(p).endsWith('.bundle')) throw fsError('EBUSY');
      return real(p);
    });
    await expect(share()).rejects.toThrow('Nothing was shared.');
    unlink.mockRestore();
    expect(await filesUnder(target)).toEqual([
      expect.stringMatching(/\.bundle$/),
    ]);
  });

  it('stops when the brain got shared another way during the checks', async () => {
    const g = new GitClient();
    const real = g.run.bind(g);
    const other: Brain['sharing'] = {
      home: 'company',
      remoteUrl: 'https://dev.azure.com/o/p/_git/r',
      repositoryId: 'r',
      homeOrganizationUrl: 'https://dev.azure.com/o',
      homeProject: 'p',
      joinedAt: now.toISOString(),
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok',
      heldFile: null,
    };
    vi.spyOn(g, 'run').mockImplementation(async (cwd, args, o) => {
      const out = await real(cwd, args, o);
      if (args.join(' ') === 'rev-parse HEAD' && !anna.brains.get('a')?.sharing)
        await anna.brains.patch('a', { sharing: other });
      return out;
    });
    const before = await head(dir);
    await expect(share({ ...anna.deps, git: g })).rejects.toThrow(
      'shared another way',
    );
    expect(anna.brains.get('a')?.sharing?.home).toBe('company');
    expect(await head(dir)).toBe(before);
    expect(await fs.readdir(parent)).toEqual([]);
  });

  it("does not adopt the folder of this computer's other brain that lost its file", async () => {
    await share();
    await anna.brains.patch('a', { archived: true });
    await fs.rm(path.join(target, CHANGES_DIR, MARKER));
    const there = await filesUnder(target);
    await anna.addBrain({ id: 'b' });
    await expect(share(anna.deps, 'b')).rejects.toThrow(
      'Another brain on this computer is shared in this folder.',
    );
    expect(await filesUnder(target)).toEqual(there);
  });

  it("refuses a brain's own folder as the channel's", async () => {
    const inside = /Choose the channel's folder/;
    const into = () =>
      shareBrainToFolder(anna.deps, { brainId: 'a', parent: target });
    await put('Shellie/bert-b2b2b2/000001-bbbbbbbbbbbb-all.bundle');
    await expect(into()).rejects.toThrow(inside);
    await fs.rm(path.join(target, CHANGES_DIR), { recursive: true });
    await writeMarker(target, oldMarker());
    await expect(into()).rejects.toThrow(inside);
    expect(await filesUnder(target)).toEqual(['Shellie/brain.json']);
    // a folder that happens to hold one named Shellie is fine
    await fs.rm(path.join(target, CHANGES_DIR), { recursive: true });
    await put('Shellie/src/main.ts');
    expect((await into()).status).toBe('shared');
  });

  it.each([
    ['another project', JSON.stringify(oldMarker({ project: 'Other' }))],
    ['a newer Shellie', JSON.stringify({ ...oldMarker(), format: 2 })],
    ['a damaged file', '{ nope'],
  ])(
    'refuses a folder with a brain of %s, and writes nothing',
    async (_, text) => {
      await put(`Shellie/${MARKER}`, text);
      const before = await asItWas();
      await expect(share()).rejects.toThrow(
        'This folder already has a shared brain.',
      );
      await untouched(before);
      expect(await filesUnder(target)).toEqual(['Shellie/brain.json']);
    },
  );

  it("refuses a folder a colleague's start or a copied file is in, and leaves this install's files there", async () => {
    const mine = `Shellie/${ANNA}/000001-aaaaaaaaaaaa-all.bundle`;
    await put(mine);
    await put('Shellie/bert-b2b2b2/000001-bbbbbbbbbbbb-all.bundle');
    await expect(share()).rejects.toThrow(
      'This folder already has a shared brain.',
    );
    expect(await filesUnder(target)).toContain(mine);
    await fs.rm(path.join(target, 'Shellie/bert-b2b2b2'), { recursive: true });
    await put('Shellie/brain-LAPTOP.json', '{}');
    await expect(share()).rejects.toThrow(
      'This folder already has a shared brain.',
    );
    expect(await filesUnder(target)).toContain(mine);
  });

  it('adopts a start of its own that died, removing only its change files', async () => {
    await put(`Shellie/${ANNA}/000007-aaaaaaaaaaaa-all.bundle`);
    await put(`Shellie/${ANNA}/000001-aaaaaaaaaaaa-Anna.bundle`);
    await put('Shellie/notes.txt');
    await put('mine.docx');
    expect((await share()).status).toBe('shared');
    expect(await filesUnder(target)).toEqual(
      [
        `Shellie/${ANNA}/000001-${(await head(dir)).slice(0, 12)}-all.bundle`,
        `Shellie/${ANNA}/000001-aaaaaaaaaaaa-Anna.bundle`,
        'Shellie/brain.json',
        'Shellie/notes.txt',
        'mine.docx',
      ].sort(),
    );
  });

  it('refuses an old git before anything is written', async () => {
    const before = await asItWas();
    const old = new GitClient();
    const real = old.run.bind(old);
    vi.spyOn(old, 'run').mockImplementation(async (cwd, args, o) =>
      args[0] === '--version' ? 'git version 2.30.1\n' : real(cwd, args, o),
    );
    expect(await share({ ...anna.deps, git: old })).toEqual({
      status: 'oldGit',
      version: '2.30.1',
    });
    await untouched(before);
    expect(await filesUnder(parent)).toEqual([]);
  });

  it('asks for a /sync first, once, and names files with a possible secret; the folder stays empty', async () => {
    await fs.writeFile(path.join(dir, 'wiki/mine.md'), '# Mine\n');
    expect(await share()).toEqual({ status: 'syncing' });
    expect(await share()).toEqual({ status: 'syncing' });
    expect(anna.jobs.map((j) => j.kind)).toEqual(['sync']);
    await fs.writeFile(path.join(dir, 'wiki/x.md'), `# X\n\n${TOKEN}\n`);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: sync']);
    const at = await head(dir);
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: at }));
    await git.run(dir, ['commit', '-qam', 'Brain: sync']);
    expect(await share()).toEqual({ status: 'secrets', files: ['wiki/x.md'] });
    expect(await fs.readdir(parent)).toEqual([]);
    expect(anna.brains.get('a')?.sharing).toBeNull();
  });

  it('asked after the sync, a brain that needs another is changed, and nothing is queued', async () => {
    await fs.writeFile(path.join(dir, 'wiki/mine.md'), '# Mine\n');
    expect(
      await shareBrainToFolder(anna.deps, {
        brainId: 'a',
        parent,
        afterSync: true,
      }),
    ).toEqual({ status: 'changed' });
    expect(anna.jobs).toEqual([]);
    expect(await fs.readdir(parent)).toEqual([]);
  });

  it('refuses a brain that is shared, unknown or busy, and a folder that is gone', async () => {
    await expect(share(anna.deps, 'nope')).rejects.toThrow('Unknown brain');
    await expect(
      share({
        ...anna.deps,
        runner: { ...anna.deps.runner, running: () => true },
      }),
    ).rejects.toThrow('A brain job is running; try again later');
    await expect(
      shareBrainToFolder(anna.deps, {
        brainId: 'a',
        parent: path.join(tmp, 'gone'),
      }),
    ).rejects.toThrow("Can't find that folder");
    // another process' job holds the brain
    await acquireLock(dir, process.pid, () => now);
    await expect(share()).rejects.toThrow('Nothing was shared.');
    await releaseLock(dir);
    expect(await fs.readdir(parent)).toEqual([]);
    expect((await share()).status).toBe('shared');
    await expect(share()).rejects.toThrow('Already shared');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a folder the person cannot write in',
    async () => {
      await fs.chmod(parent, 0o555);
      await expect(share()).rejects.toThrow(
        "You can't add files to that folder",
      );
      await fs.chmod(parent, 0o755);
    },
  );

  it('is shared once when it is asked twice', async () => {
    const both = await Promise.allSettled([share(), share()]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      (await filesUnder(target)).filter((f) => f.endsWith('.bundle')),
    ).toHaveLength(1);
  });

  it('a share that fails leaves the brain as it was and takes its folder away', async () => {
    const before = await asItWas();
    const bundle = failing((a) => a[0] === 'bundle');
    await expect(share({ ...anna.deps, git: bundle })).rejects.toThrow(
      'git is in trouble. Nothing was shared.',
    );
    await untouched(before);
    expect(await fs.readdir(parent)).toEqual([]);
    expect(
      await git.run(dir, ['config', '--local', '--get', 'user.name']),
    ).toBe('Shellie\n');
  });

  it('one that fails at the very end takes back its own files only', async () => {
    const before = await asItWas();
    const patch = vi
      .spyOn(anna.brains, 'patch')
      .mockImplementationOnce(async () => {
        await put('from a colleague.docx');
        throw new Error('the disk is full');
      });
    await expect(share()).rejects.toThrow(
      'the disk is full. Nothing was shared.',
    );
    patch.mockRestore();
    await untouched(before);
    // the folder stays for what somebody else put there
    expect(await filesUnder(target)).toEqual(['from a colleague.docx']);
    expect(await fs.readdir(target)).toEqual(['from a colleague.docx']);
    expect((await share()).status).toBe('shared');
  });

  it('a folder that was there stays when the share fails', async () => {
    await put('plan.docx');
    const bundle = failing((a) => a[0] === 'bundle');
    await expect(share({ ...anna.deps, git: bundle })).rejects.toThrow();
    expect(await filesUnder(target)).toEqual(['plan.docx']);
  });

  it("refuses a colleague's start that arrived during the checks, and touches nothing of it", async () => {
    const mine = `Shellie/${ANNA}/000001-aaaaaaaaaaaa-all.bundle`;
    await put(mine);
    const before = await asItWas();
    const progress = (_: string, step: string) => {
      if (step !== 'creating') return;
      mkdirSync(path.join(target, 'Shellie/bert-b2b2b2'));
      writeFileSync(path.join(target, 'Shellie', MARKER), '{}');
    };
    await expect(share({ ...anna.deps, progress })).rejects.toThrow(
      'This folder already has a shared brain. Nothing was shared.',
    );
    await untouched(before);
    expect(await filesUnder(target)).toEqual([mine, 'Shellie/brain.json']);
  });

  it('checks a commit made during the checks, before anything is written', async () => {
    const g = new GitClient();
    const real = g.run.bind(g);
    let heads = 0;
    vi.spyOn(g, 'run').mockImplementation(async (cwd, args, o) => {
      const out = await real(cwd, args, o);
      if (args.join(' ') === 'rev-parse HEAD' && ++heads === 1) {
        await fs.writeFile(path.join(dir, 'wiki/late.md'), `${TOKEN}\n`);
        await real(dir, ['add', '-A']);
        await real(dir, ['commit', '-q', '-m', 'late']);
      }
      return out;
    });
    await expect(share({ ...anna.deps, git: g })).rejects.toThrow(
      'The brain changed while it was being shared; share again',
    );
    expect(await fs.readdir(parent)).toEqual([]);
  });

  it('a brain file that does not come down is said, outside any lock', async () => {
    await writeMarker(target, oldMarker());
    let locked = true;
    const markers = new MarkerReads(async () => {
      locked = await fs.access(path.join(dir, 'brain/lock')).then(
        () => true,
        () => false,
      );
      return new Promise(() => undefined);
    });
    await expect(
      share({ ...anna.deps, markers, markerMs: 50 }),
    ).rejects.toThrow('This folder could not be read now.');
    expect(locked).toBe(false);
  });
});

describe('a brain in a Teams folder that stops', () => {
  it('stop sharing forgets the folder here and leaves its files', async () => {
    await share();
    // a remote of the person's own has nothing to do with it
    await git.run(dir, ['remote', 'add', 'origin', 'https://example.com/x/y']);
    await git.run(dir, [
      'update-ref',
      `refs/shellie/kept/${await head(dir)}`,
      'HEAD',
    ]);
    const there = await filesUnder(target);
    await stopSharing(anna.deps, 'a');
    expect(anna.brains.get('a')?.sharing).toBeNull();
    expect(await refs()).toEqual([]);
    expect(await filesUnder(path.join(dir, '.git'))).not.toContain(
      'shellie-folder.json',
    );
    expect(await git.remotes(dir)).toEqual(['origin']);
    expect(await filesUnder(target)).toEqual(there);
  });

  it('keeps a commit that was never sent, and lets go of one that was', async () => {
    await share();
    const b = {
      git,
      dir,
      folder: target,
      work: tmp,
      installDir: ANNA,
      root: '',
    };
    const at = await head(dir);
    const stray = async (text: string) => {
      const c = await commit(b, 'wiki/x.md', text);
      await git.run(dir, ['reset', '-q', '--hard', at]);
      await git.run(dir, ['update-ref', `refs/shellie/kept/${c}`, c]);
      return c;
    };
    const mine = await stray('never sent\n');
    const sent = await stray('sent\n');
    await git.run(dir, ['update-ref', `refs/shellie/heads/${sent}`, sent]);
    await stopSharing(anna.deps, 'a');
    expect(await refs()).toEqual([`refs/shellie/aside/${mine}`]);
    expect(await git.run(dir, ['show', `${mine}:wiki/x.md`])).toContain(
      'never sent',
    );
  });

  it('waits for a sync that holds the brain', async () => {
    await share();
    await acquireLock(dir);
    let stopped = false;
    const stopping = stopSharing(anna.deps, 'a').then(() => (stopped = true));
    await new Promise((r) => setTimeout(r, 400));
    expect(stopped).toBe(false);
    await releaseLock(dir);
    await stopping;
    expect(anna.brains.get('a')?.sharing).toBeNull();
  });

  it('leaving commits the line out, syncs once, then stops; the keeper cannot', async () => {
    await share();
    await expect(leaveBrain(anna.deps, 'a')).rejects.toThrow('hand over first');
    const bert = await machineIn(tmp, 'Bert', 'b2b2b2bb-2222');
    const b = await joinBrainFromFolder(bert.deps, { folder: target });
    const pushed: string[] = [];
    await leaveBrain(
      {
        ...bert.deps,
        sync: {
          push: async (id) => {
            const last = await git.run(b.path, ['log', '-1', '--format=%s']);
            expect(bert.brains.get(id)?.sharing?.home).toBe('folder');
            pushed.push(last.trim());
          },
        },
      },
      b.id,
    );
    expect(pushed).toEqual([LEAVE_MESSAGE]);
    expect((await readMembers(b.path))?.members.map((m) => m.name)).toEqual([
      'Anna',
    ]);
    expect(bert.brains.get(b.id)?.sharing).toBeNull();
    expect(await refs(b.path)).toEqual([]);
  });
});

describe('restoreMarker', () => {
  const brain = () => anna.brains.get('a')!;
  const file = () => path.join(target, CHANGES_DIR, MARKER);

  it('writes the marker again from the brain itself', async () => {
    await share();
    const was = await readMarker(target);
    await commit(
      { git, dir, folder: target, work: tmp, installDir: ANNA, root: '' },
      'wiki/y.md',
      'later\n',
    );
    await fs.rm(target, { recursive: true });
    await restoreMarker(anna.deps, brain());
    expect(await readMarker(target)).toEqual(was);
    // there already: left alone
    const text = await fs.readFile(file(), 'utf8');
    await restoreMarker(anna.deps, brain());
    expect(await fs.readFile(file(), 'utf8')).toBe(text);
  });

  it("refuses another brain's, and a place that is gone", async () => {
    await share();
    await fs.rm(file());
    await writeMarker(target, oldMarker());
    await expect(restoreMarker(anna.deps, brain())).rejects.toThrow(
      'another shared brain',
    );
    expect((await readMarker(target))?.id).toBe('theirs');
    // OneDrive signed out: no folders are made where it was
    await fs.rm(parent, { recursive: true });
    await expect(restoreMarker(anna.deps, brain())).rejects.toThrow(
      "Can't find the Teams folder",
    );
    await expect(fs.access(parent)).rejects.toThrow();
  });

  it('says trouble in plain words, with the original as cause', async () => {
    await share();
    await fs.rm(file());
    const said = async (d = anna.deps) => {
      const e = (await restoreMarker(d, brain()).catch((x) => x)) as Error;
      return [e.message, e.cause];
    };
    const g = new GitClient();
    const bad = new GitError(['rev-list'], `fatal: '${dir}'`, 128);
    vi.spyOn(g, 'run').mockRejectedValue(bad);
    expect(await said({ ...anna.deps, git: g })).toEqual([OWN_ONLY, bad]);

    const full = fsError('ENOSPC');
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(full);
    expect(await said()).toEqual([TEAMS, full]);
    rename.mockRestore();

    await fs.writeFile(file(), '{ half');
    expect((await said())[0]).toBe(
      "This folder's brain file is damaged. Ask the person who shared it.",
    );
  });

  it('needs to know where the brain came from', async () => {
    await share();
    await fs.rm(file());
    await fs.rm(path.join(dir, 'brain/origin.json'));
    await expect(restoreMarker(anna.deps, brain())).rejects.toThrow();
    await writeOrigin(dir, {
      format: 1,
      organizationUrl: ORG,
      project: 'Webshop',
      name: 'Webshop',
      keeper: { installId: 'a', name: 'Anna' },
      sharedAt: now.toISOString(),
    });
    await restoreMarker(anna.deps, brain());
    expect((await readMarker(target))?.project).toBe('Webshop');
  });
});
