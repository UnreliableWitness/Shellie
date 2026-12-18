import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrainSchema,
  type BrainJob,
  type BrainJobKind,
} from '../../../../shared/brain';
import type { OneDriveState } from '../../../platform/Platform';
import {
  GitClient,
  GitError,
  GitTimeoutError,
} from '../../../services/GitClient';
import { REDONE_MESSAGE } from '../../brainCommits';
import { commitJobOutput, OUTSIDE_EDIT_MESSAGE } from '../../brainHandlers';
import { BrainStore } from '../../BrainStore';
import { onBrainGitIdle, withBrainGit } from '../../gitMutex';
import type { RunInput } from '../../runRecorder';
import { acquireLock, releaseLock } from '../../state';
import { RAN_AGAIN, type SyncRunner } from '../BrainSync';
import { unsentSecretFile } from '../secretScan';
import type { FolderBrain } from './changeFiles';
import { MAX_FILE_BYTES } from './checks';
import { FolderSync, LOOK_MS, WAIT_SAY_MS } from './FolderSync';
import { CHANGES_DIR, listChangeFiles, MARKER, readMarker } from './layout';
import { jobKey, openLosses } from './losses';
import { MarkerReads, NotHereYetError } from './markers';
import { readRecord, writeRecord } from './record';
import { beginScrub } from './scrubMarker';
import { scrubWithUnsent } from './scrubUnsent';
import {
  commit,
  git as plainGit,
  head,
  info,
  joinerIn,
  read,
  starterIn,
  T0,
  withHungLooks,
  write,
} from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// the real scan, which one test makes fail
vi.mock('../secretScan', async (original) => {
  const real = await original<typeof import('../secretScan')>();
  return { ...real, unsentSecretFile: vi.fn(real.unsentSecretFile) };
});

const MIN = 60_000;
const HOUR = 60 * MIN;
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
const CAPTURE = 'Brain: capture sources/notes/a.md';
const SOURCE = 'sources/notes/a.md';
const KEY = `capture:${SOURCE}`;
/** The source the lost jobs are about: one whose file is gone is not run again. */
const SOURCES = { [SOURCE]: 'a note\n' };

let tmp: string;
let shared: string;
let clock: Date;
let offs: (() => void | Promise<void>)[];

const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const inShared = (...rel: string[]) => path.join(shared, CHANGES_DIR, ...rel);
const files = async () => (await listChangeFiles(shared)).map((f) => f.rel);

/** A runner that records what is queued and failed, never running anything. */
function fakeRunner() {
  const list: BrainJob[] = [];
  const queued: [BrainJobKind, string | null, unknown][] = [];
  const failed: [string, string][] = [];
  const state = { busy: false };
  let made = 0;
  const add = (
    kind: BrainJobKind,
    source: string | null,
    status: BrainJob['status'],
  ): BrainJob => {
    const job = {
      id: `j${++made}`,
      brainId: 'x',
      kind,
      source,
      status,
      replays: 0,
    } as BrainJob;
    list.unshift(job);
    return job;
  };
  const runner: SyncRunner = {
    enqueue: (_id, kind, source = null, opts) => {
      queued.push([kind, source, opts ?? {}]);
      return add(kind, source, 'queued');
    },
    jobs: () => [...list],
    running: () => state.busy,
    fail: (_id, jobId, error) => {
      failed.push([jobId, error]);
      return true;
    },
    release: () => undefined,
  };
  const forget = () => list.splice(0);
  return { runner, queued, failed, add, forget, state };
}

/** The brain's own record of who keeps it: install `a`. */
const ORIGIN = JSON.stringify({
  format: 1,
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Webshop',
  name: 'Webshop',
  keeper: { installId: 'a', name: 'Anna' },
  sharedAt: '2026-12-10T10:00:00.000Z',
});

type Over = Partial<ConstructorParameters<typeof FolderSync>[0]>;

/** A laptop: its brain in a store of its own, and everything the syncer is given. */
async function laptop(b: FolderBrain, over: Over = {}) {
  const brains = new BrainStore(
    path.join(tmp, `${path.basename(b.dir)}-brains.json`),
  );
  await brains.load();
  await brains.add(
    BrainSchema.parse({
      id: 'x',
      name: 'Webshop',
      connectionId: 'c',
      project: 'p',
      path: b.dir,
      createdAt: '2026-12-10T09:00:00.000Z',
      sharing: {
        home: 'folder',
        remoteUrl: '',
        repositoryId: '',
        homeOrganizationUrl: '',
        homeProject: '',
        joinedAt: '2026-12-10T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'pending',
        heldFile: null,
        folder: { path: b.folder, id: info.id, installDir: b.installDir },
      },
    }),
  );
  const git = new GitClient();
  const run = vi.spyOn(git, 'run');
  const jobs = fakeRunner();
  const oneDrive: OneDriveState = {
    installed: true,
    running: true,
    accounts: [],
    libraries: [],
  };
  const changed: string[] = [];
  const events: unknown[] = [];
  const runs: RunInput[] = [];
  const outside = vi.fn((id: string) =>
    commitJobOutput(
      git,
      brains.get(id)?.path ?? '',
      OUTSIDE_EDIT_MESSAGE,
      'Webshop',
    ),
  );
  const make = (more: Over = {}) => {
    const s = new FolderSync({
      brains,
      git,
      runner: () => jobs.runner,
      changed: (id) => changed.push(id),
      commitOutsideEdits: outside,
      installId: b.installDir,
      personName: () => b.installDir,
      event: (name, props) => events.push([name, props]),
      runs: { record: (r) => runs.push(r) },
      now: () => clock,
      oneDrive: async () => oneDrive,
      workDir: () => b.work,
      markers: new MarkerReads(),
      ...over,
      ...more,
    });
    // a stop, so nothing that was to follow runs after the test, and the end of what is under way
    offs.push(async () => {
      s.start()();
      await s.pull('x');
    });
    return s;
  };
  return {
    b,
    brains,
    sync: make(),
    make,
    git,
    run,
    jobs,
    oneDrive,
    changed,
    events,
    runs,
    outside,
    sharing: () => brains.get('x')!.sharing!,
    folder: () => brains.get('x')!.sharing!.folder!,
  };
}
type Laptop = Awaited<ReturnType<typeof laptop>>;

const outcomes = (l: Laptop) =>
  l.events.map((e) => (e as [string, { outcome: string }])[1].outcome);

/** How often git looked into the change file `name`. */
const opened = (l: Laptop, name: string) =>
  l.run.mock.calls.filter(
    ([, args]) =>
      args.includes('verify') && args[args.length - 1].endsWith(name),
  ).length;

/** How many exchanges ran: each looks once for commits a move had to step over. */
const exchanges = (l: Laptop) =>
  l.run.mock.calls.filter(([, args]) => args.includes('refs/shellie/kept/'))
    .length;

/** A git that fails the calls `bad` picks while `on()`. */
const failing = (l: Laptop, bad: (args: string[]) => boolean) => {
  const real = plainGit.run.bind(plainGit);
  const state = { on: false };
  l.run.mockImplementation((cwd, args, o) =>
    state.on && bad(args)
      ? Promise.reject(new Error('git is in trouble'))
      : real(cwd, args, o),
  );
  return state;
};

const starter = (files?: Record<string, string>) =>
  starterIn(tmp, shared, {
    files: { '.gitignore': 'brain/lock\n', ...files },
  });
const joiner = (name: string) => joinerIn(tmp, name, shared);

/** A change file nobody can read, from `who`. */
const broken = async (who: string, name = '000001-aaaaaaaaaaaa.bundle') => {
  await fs.mkdir(inShared(who), { recursive: true });
  // a whole first line: git reads it byte by byte, and would look for its end through a file of any size
  await fs.writeFile(inShared(who, name), 'not a bundle\n');
  return name;
};

/** A and B changed the same page in a job at once; A's is the older, so it wins. B's lost commit. */
const clash = async (
  a: FolderBrain,
  b: FolderBrain,
  at = T0,
  subject = CAPTURE,
) => {
  await commit(a, 'wiki/x.md', `a wins ${at}\n`, { subject: CAPTURE, at });
  return commit(b, 'wiki/x.md', `b loses ${at}\n`, {
    subject,
    at: at + 60,
  });
};

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-folder-sync-')),
  );
  shared = path.join(tmp, 'Shellie brain - Webshop');
  await fs.mkdir(shared);
  // a Thursday
  clock = new Date(2026, 11, 17, 10, 0);
  offs = [];
});
afterEach(async () => {
  for (const off of offs) await off();
  await fs.rm(tmp, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

describe('a sync', () => {
  it('pull and push are one thing: outside edits, then one sync for two calls at once', async () => {
    const a = await laptop(await starter());
    await write(a.b, 'wiki/x.md', 'by hand\n');
    await Promise.all([a.sync.pull('x'), a.sync.push('x')]);
    expect(a.outside).toHaveBeenCalledTimes(1);
    expect(outcomes(a)).toEqual(['sent']);
    expect(await files()).toHaveLength(2);

    await write(a.b, 'wiki/x.md', 'by hand again\n');
    await a.sync.push('x', { byHand: true });
    expect(outcomes(a)).toEqual(['sent', 'sent']);
    expect(await files()).toHaveLength(3);
    expect(await a.sync.squashUnsent('x')).toBe(false);
  });

  it('says ok with nothing unsent, and when it sent and read, telling the windows once', async () => {
    const a = await laptop(await starter());
    const b = await laptop(await joiner('b'));
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({
      status: 'ok',
      lastPushAt: clock.toISOString(),
      lastPullAt: null,
    });
    expect(a.changed).toEqual(['x']);
    await b.sync.pull('x');
    expect(b.sharing()).toMatchObject({
      status: 'ok',
      lastPushAt: null,
      lastPullAt: clock.toISOString(),
    });
    expect(b.changed).toEqual(['x']);
    expect(await read(b.b, 'wiki/a.md')).toBe('a\n');
    expect(a.runs).toMatchObject([
      { channel: 'team', outcome: 'changed', counts: { sent: 1 } },
    ]);
    expect(b.runs).toMatchObject([
      { channel: 'team', outcome: 'changed', counts: { received: 1 } },
    ]);
  });

  it('says pending when a commit was made meanwhile, and sends it at the next look', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    let once = true;
    const real = plainGit.run.bind(plainGit);
    a.run.mockImplementation(async (cwd, args, o) => {
      // the losses are read last, after the move
      if (once && args.includes('--fixed-strings')) {
        once = false;
        await commit(a.b, 'wiki/late.md', 'late\n');
      }
      return real(cwd, args, o);
    });
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('pending');
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(await files()).toHaveLength(3);
  });

  it('is left out while a job runs or another process holds the brain, unless the job asks', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    a.jobs.state.busy = true;
    await a.sync.pull('x');
    expect(await files()).toHaveLength(1);
    await a.sync.pull('x', { lockHeld: true });
    expect(await files()).toHaveLength(2);
    // the job committed the outside edits itself
    expect(a.outside).not.toHaveBeenCalled();

    a.jobs.state.busy = false;
    await commit(a.b, 'wiki/b.md', 'b\n');
    await acquireLock(a.b.dir, process.pid, () => clock);
    await a.sync.pull('x');
    expect(await files()).toHaveLength(2);
    await releaseLock(a.b.dir);
    await a.sync.pull('x');
    expect(await files()).toHaveLength(3);
  });
});

describe('the status', () => {
  it('OneDrive not running: says so, and still writes and reads', async () => {
    const a = await laptop(await starter());
    const b = await laptop(await joiner('b'));
    await commit(b.b, 'wiki/b.md', 'b\n');
    await b.sync.pull('x');
    a.oneDrive.running = false;
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noOneDrive');
    expect(outcomes(a)).toEqual(['noOneDrive']);
    expect(await files()).toHaveLength(3);
    expect(await read(a.b, 'wiki/b.md')).toBe('b\n');
    // nothing else changed: the status follows without git
    a.oneDrive.running = true;
    a.run.mockClear();
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(a.run).not.toHaveBeenCalled();
    // not known is no reason to say it is off
    a.oneDrive.running = null;
    await a.sync.pull('x', { byHand: true });
    expect(a.sharing().status).toBe('ok');
  });

  it('a folder that is gone is not touched, nor looked at again until it changes or the person asks', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    const away = path.join(tmp, 'away');
    await fs.rename(inShared(), away);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noFolder');
    expect(await fs.readdir(shared)).toEqual([]);

    a.run.mockClear();
    later(HOUR);
    await a.sync.pull('x');
    expect(a.run).not.toHaveBeenCalled();
    await a.sync.pull('x', { byHand: true });
    expect(a.run).toHaveBeenCalled();
    expect(a.sharing().status).toBe('noFolder');
    expect(await fs.readdir(shared)).toEqual([]);
    // once a day, however often it is asked
    expect(outcomes(a)).toEqual(['noFolder']);
    expect(a.runs).toHaveLength(1);
    expect(a.runs[0]).toMatchObject({ channel: 'team', outcome: 'failed' });

    await fs.rename(away, inShared());
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(await files()).toHaveLength(2);
  });

  it('a folder that moved is chosen again, also by its channel: stored, then synced', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    const channel = path.join(tmp, 'Webshop - General');
    const moved = path.join(channel, path.basename(shared));
    await fs.mkdir(channel);
    await fs.rename(shared, moved);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noFolder');

    await fs.mkdir(path.join(tmp, 'empty'));
    await expect(a.sync.relink('x', path.join(tmp, 'empty'))).rejects.toThrow(
      'There is no shared brain in this folder.',
    );
    expect(a.folder().path).toBe(shared);
    expect(a.sharing().status).toBe('noFolder');

    await a.sync.relink('x', channel);
    expect(a.folder().path).toBe(moved);
    expect(a.sharing().status).toBe('ok');
    expect(await listChangeFiles(moved)).toHaveLength(2);
  });

  it('a folder chosen again is looked at again for whether something syncs it', async () => {
    const a = await laptop(await starter());
    expect(a.folder().synced).toBe(true);
    const to = (synced: boolean) =>
      a.make({ synced: async () => synced }).relink('x', shared);
    await to(false);
    expect(a.folder().synced).toBe(false);
    await to(true);
    expect(a.folder().synced).toBe(true);
  });

  it('lost jobs the person saw are forgotten, one counted meanwhile is not', async () => {
    const a = await laptop(await starter());
    const set = (left: number) => {
      const sharing = a.sharing();
      return a.brains.patch('x', {
        sharing: { ...sharing, folder: { ...sharing.folder!, left } },
      });
    };
    let give: (m: null) => void = () => {};
    const gate = new Promise<null>((r) => (give = r));
    const s = a.make({ markers: new MarkerReads(() => gate) });
    await set(2);
    // the syncer is busy when the person presses
    const busy = s.relink('x', shared).catch(() => undefined);
    const dismissed = s.dismissLeft('x');
    await set(3);
    give(null);
    await Promise.all([busy, dismissed]);
    expect(a.folder().left).toBe(1);
    await s.dismissLeft('x');
    expect(a.folder().left).toBe(0);
    expect(a.run).not.toHaveBeenCalled();
  });

  it('a folder of another brain gets nothing', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    const marker = JSON.parse(await fs.readFile(inShared(MARKER), 'utf8'));
    await fs.writeFile(
      inShared(MARKER),
      JSON.stringify({ ...marker, id: 'another' }),
    );
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noFolder');
    expect(await files()).toHaveLength(1);
  });

  it('an emptied folder is filled only when the person asks', async () => {
    const a = await laptop(await starter());
    const b = await laptop(await joiner('b'));
    await a.sync.pull('x');
    for (const f of await files()) await fs.rm(inShared(f));
    await b.sync.pull('x');
    expect(b.folder().missing).toBe(1);
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x', { byHand: true });
    expect(await files()).toEqual([]);
    // it is there, so nothing says that it cannot be found: its files are gone
    expect(a.sharing().status).toBe('pending');
    expect(a.folder().missing).toBe(1);
    // nothing syncs, but the status follows OneDrive
    a.oneDrive.running = false;
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noOneDrive');
    a.oneDrive.running = true;
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('pending');

    await a.sync.fillAgain('x');
    // the whole brain, and the commit that waited
    expect(await files()).toHaveLength(2);
    expect(a.sharing().status).toBe('ok');
    expect(a.folder().missing).toBe(0);
    // a colleague misses nothing either once the new file is read
    await b.sync.pull('x');
    expect(b.sharing().status).toBe('ok');
    expect(b.folder().missing).toBe(0);
    expect(await head((await joiner('d')).dir)).toBe(await head(a.b.dir));
  });

  it('an emptied folder does not hide a hold, and is not filled during one', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    for (const f of await files()) await fs.rm(inShared(f));
    const VALUE = 'the cellar door opens with bluebird';
    const finish = await beginScrub(plainGit, a.b.dir, [VALUE], true);
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({
      status: 'held',
      heldReason: 'scrub',
      folder: { missing: 1 },
    });
    await expect(a.sync.fillAgain('x')).rejects.toThrow(
      'Nothing is sent until you remove the secret again.',
    );
    expect(await files()).toEqual([]);

    // done: seen by the next look, though the folder is as it was
    await finish();
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({ status: 'pending', heldReason: null });

    await commit(a.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({
      status: 'held',
      heldReason: 'secret',
      heldFile: 'wiki/s.md',
    });
    await expect(a.sync.fillAgain('x')).rejects.toThrow(
      'Held: possible secret in wiki/s.md.',
    );
    expect(await files()).toEqual([]);
    await scrubWithUnsent(plainGit, a.b.dir, [TOKEN], { folder: true });
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({ status: 'pending', heldFile: null });
  });

  it('a fill that fails says so in plain words, with the original as cause', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    for (const f of await files()) await fs.rm(inShared(f));
    const said = async () => {
      const e = (await a.sync.fillAgain('x').catch((x) => x)) as Error;
      return [e.message, e.cause];
    };
    const full = Object.assign(new Error(`ENOSPC: '${shared}'`), {
      code: 'ENOSPC',
    });
    const copy = vi.spyOn(fs, 'copyFile').mockRejectedValueOnce(full);
    expect(await said()).toEqual([
      'The brain could not be written to this folder. Check that there is room on the disk and that OneDrive is running, then try again.',
      full,
    ]);
    copy.mockRestore();

    const own =
      "The brain's own folder on this computer could not be read or changed. Check that it is still there and that there is room on the disk, then try again.";
    const locked = Object.assign(new Error('EACCES'), {
      code: 'EACCES',
      path: path.join(a.b.dir, '.git', 'x'),
    });
    for (const trouble of [
      new GitError(['bundle'], `fatal: '${a.b.dir}'`, 128),
      locked,
    ]) {
      a.run.mockImplementation((cwd, args, o) =>
        args[0] === 'bundle'
          ? Promise.reject(trouble)
          : plainGit.run(cwd, args, o),
      );
      expect(await said()).toEqual([own, trouble]);
    }
  });

  it('a folder of a newer Shellie says so', async () => {
    const a = await laptop(await starter());
    const marker = JSON.parse(await fs.readFile(inShared(MARKER), 'utf8'));
    await fs.writeFile(
      inShared(MARKER),
      JSON.stringify({ ...marker, format: 2 }),
    );
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('newer');
    expect(outcomes(a)).toEqual(['newer']);
  });

  it('held for a possible secret, or a check that could not run', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({
      status: 'held',
      heldFile: 'wiki/s.md',
      heldReason: 'secret',
    });
    expect(await files()).toHaveLength(1);
    expect(outcomes(a)).toEqual(['held']);

    const b = await laptop(await joiner('b'));
    await commit(b.b, 'wiki/b.md', 'b\n');
    vi.mocked(unsentSecretFile).mockRejectedValueOnce(new Error('no git'));
    await b.sync.pull('x');
    expect(b.sharing()).toMatchObject({
      status: 'held',
      heldFile: null,
      heldReason: 'unchecked',
    });
    // a check that could not run is tried again by itself
    later(LOOK_MS);
    await b.sync.pull('x');
    expect(b.sharing()).toMatchObject({
      status: 'ok',
      heldFile: null,
      heldReason: null,
    });
  });

  it('syncs while the looks of a guide hang', async () => {
    const a = await laptop(await starter(), {
      markers: withHungLooks(),
      markerMs: 5000,
    });
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
  });

  describe('a scrub that did not finish', () => {
    // no check knows this for a secret
    const VALUE = 'the cellar door opens with bluebird';
    const OTHER = 'ask for marmalade at the desk';
    const scrub = (a: Laptop, value = VALUE, g = plainGit) =>
      scrubWithUnsent(g, a.b.dir, [value], { folder: true });
    /** The scrub, with a git that cannot make commits again. */
    const broken = (a: Laptop, value = VALUE) => {
      const g = new GitClient();
      const real = g.run.bind(g);
      vi.spyOn(g, 'run').mockImplementation((cwd, args, o) =>
        args.includes('commit-tree')
          ? Promise.reject(new Error('git is in trouble'))
          : real(cwd, args, o),
      );
      return expect(scrub(a, value, g)).rejects.toThrow('git is in trouble');
    };
    const held = {
      status: 'held',
      heldFile: null,
      heldReason: 'scrub',
    };
    const markerFile = (a: Laptop) =>
      path.join(a.b.dir, '.git', 'shellie-scrub.json');

    it('holds the brain, also after a restart, until the same value is scrubbed', async () => {
      const a = await laptop(await starter());
      await commit(a.b, 'wiki/p.md', `${VALUE}\n${OTHER}\n`);
      await broken(a);
      await a.sync.pull('x');
      expect(a.sharing()).toMatchObject(held);
      expect(await files()).toHaveLength(1);

      const again = a.make();
      await again.pull('x');
      await again.pull('x', { byHand: true });
      expect(a.sharing()).toMatchObject(held);
      expect(await files()).toHaveLength(1);

      // another value's scrub ends nothing but its own
      await scrub(a, OTHER);
      await again.pull('x');
      expect(a.sharing()).toMatchObject(held);
      expect(await files()).toHaveLength(1);

      await scrub(a, ` ${VALUE} `);
      await again.pull('x');
      expect(a.sharing()).toMatchObject({ status: 'ok', heldReason: null });
      expect(await files()).toHaveLength(2);
      const b = await joiner('b');
      const all = await plainGit.run(b.dir, ['log', '-p', 'HEAD']);
      expect(all).not.toContain(VALUE);
      expect(all).not.toContain(OTHER);
    });

    it('the note it leaves never holds the value, and has each value once', async () => {
      const a = await laptop(await starter());
      await commit(a.b, 'wiki/p.md', `${VALUE}\n${OTHER}\n`);
      await broken(a);
      await broken(a);
      await broken(a, OTHER);
      const text = await fs.readFile(markerFile(a), 'utf8');
      for (const v of [VALUE, OTHER])
        for (const form of [
          v,
          encodeURIComponent(v),
          Buffer.from(v).toString('base64'),
          Buffer.from(v).toString('hex'),
        ])
          expect(text).not.toContain(form);
      const { values } = JSON.parse(text) as { values: { salt: string }[] };
      expect(new Set(values.map((v) => v.salt)).size).toBe(2);
      expect(values).toHaveLength(2);
    });

    it('a crash in the middle, or a note that cannot be read, holds it too', async () => {
      const a = await laptop(await starter());
      await a.sync.pull('x');
      expect(a.sharing().status).toBe('ok');
      // Shellie died right after it began: nothing else changed
      await beginScrub(plainGit, a.b.dir, [VALUE], true);
      await a.sync.pull('x');
      expect(a.sharing()).toMatchObject(held);
      await commit(a.b, 'wiki/p.md', `${VALUE}\n`);
      await a.sync.pull('x');
      expect(await files()).toHaveLength(1);
      await scrub(a);
      await a.sync.pull('x');
      expect(a.sharing().status).toBe('ok');
      expect(await files()).toHaveLength(2);

      await fs.writeFile(markerFile(a), '{ half');
      await commit(a.b, 'wiki/q.md', 'q\n');
      await a.sync.pull('x');
      expect(a.sharing()).toMatchObject(held);
      expect(await files()).toHaveLength(2);
    });

    it('leaves no note when nothing was waiting to be sent', async () => {
      const a = await laptop(await starter());
      await commit(a.b, 'wiki/p.md', `${VALUE}\n`);
      await a.sync.pull('x');
      const g = new GitClient();
      const real = g.run.bind(g);
      vi.spyOn(g, 'run').mockImplementation((cwd, args, o) =>
        args.includes('commit')
          ? Promise.reject(new Error('git is in trouble'))
          : real(cwd, args, o),
      );
      await expect(scrub(a, VALUE, g)).rejects.toThrow();
      await expect(fs.readFile(markerFile(a))).rejects.toThrow('ENOENT');
    });
  });

  it("a person's file in the way: since when and which, until it is out of the way", async () => {
    const a = await laptop(await starter(), {
      commitOutsideEdits: async () => undefined,
    });
    const b = await joiner('b');
    await commit(b, 'wiki/x.md', 'from b\n');
    await (await laptop(b)).sync.pull('x');
    await write(a.b, 'wiki/x.md', 'mine\n');
    const since = clock.toISOString();
    await a.sync.pull('x');
    expect(a.folder()).toMatchObject({
      dirtySince: since,
      dirtyFile: 'wiki/x.md',
    });
    later(20 * MIN);
    await a.sync.pull('x');
    expect(a.folder().dirtySince).toBe(since);
    await plainGit.run(a.b.dir, ['checkout', '--', 'wiki/x.md']);
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(a.folder()).toMatchObject({ dirtySince: null, dirtyFile: null });
    expect(await read(a.b, 'wiki/x.md')).toBe('from b\n');
    expect(outcomes(a)).toEqual(['dirty', 'read']);
  });

  it('names whose file has been waited for over an hour', async () => {
    const a = await laptop(await starter());
    await broken('anna-77b01e');
    const since = clock.toISOString();
    await a.sync.pull('x');
    expect(a.folder().waiting).toEqual([]);
    expect(a.events).toEqual([
      ['brain.sync', { home: 'folder', outcome: 'idle', waiting: 1 }],
    ]);
    later(WAIT_SAY_MS);
    await a.sync.pull('x');
    expect(a.folder().waiting).toEqual([]);
    later(1);
    await a.sync.pull('x');
    expect(a.folder().waiting).toEqual([{ from: 'anna', since }]);
  });

  it('a sync that fails is not called up to date, and is tried again later', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    await commit(a.b, 'wiki/a.md', 'a\n');
    a.run.mockRejectedValueOnce(new Error('broken'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await a.sync.pull('x');
    log.mockRestore();
    expect(a.sharing().status).toBe('pending');
    expect(a.folder().failedSince).toBe(clock.toISOString());
    expect(outcomes(a)).toEqual(['idle', 'failed']);
    a.run.mockClear();
    await a.sync.pull('x');
    expect(a.run).not.toHaveBeenCalled();
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(a.folder().failedSince).toBeNull();
  });

  it("a keeper's starting point that failed is said, and tried again by itself", async () => {
    const a = await laptop(await starter({ 'brain/origin.json': ORIGIN }));
    await a.sync.pull('x');
    // as if 300 files had come since the last one
    await writeRecord(plainGit, a.b.dir, {
      ...(await readRecord(plainGit, a.b.dir)),
      filesAtLastWhole: -300,
    });
    const real = plainGit.run.bind(plainGit);
    let full = true;
    a.run.mockImplementation((cwd, args, o) =>
      full && args[0] === 'bundle' && args[1] === 'create'
        ? Promise.reject(new Error('the disk is full'))
        : real(cwd, args, o),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await a.sync.pull('x', { byHand: true });
    log.mockRestore();
    expect(a.sharing().status).toBe('ok');
    expect(a.folder().wholeError).toContain('the disk is full');
    full = false;
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.folder().wholeError).toBeNull();
    expect(await files()).toHaveLength(2);
  });
});

describe('when there is nothing to do', () => {
  it('a look makes no git call, until a file, a commit or the person asks for a sync', async () => {
    const a = await laptop(await starter());
    const b = await laptop(await joiner('b'));
    await a.sync.pull('x');
    const quiet = async () => {
      a.run.mockClear();
      await a.sync.pull('x');
      expect(a.run).not.toHaveBeenCalled();
    };
    await quiet();

    await commit(b.b, 'wiki/b.md', 'b\n');
    await b.sync.pull('x');
    await a.sync.pull('x');
    expect(await read(a.b, 'wiki/b.md')).toBe('b\n');
    await quiet();

    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(await files()).toHaveLength(3);
    await quiet();

    a.run.mockClear();
    await a.sync.pull('x', { byHand: true });
    expect(a.run).toHaveBeenCalled();
    await quiet();
  });

  it('a page edited by hand is found by a look every 15 minutes', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    await write(a.b, 'wiki/x.md', 'by hand\n');
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(await files()).toHaveLength(1);
    later(15 * MIN);
    await a.sync.pull('x');
    expect(await files()).toHaveLength(2);
    // a look that finds nothing is no sync
    later(15 * MIN);
    await a.sync.pull('x');
    expect(outcomes(a)).toEqual(['idle', 'sent']);
  });

  it('a file that runs out of time is tried again after 5 minutes, then 10, up to 6 hours', async () => {
    const a = await laptop(await starter());
    const name = await broken('anna-77b01e');
    const real = plainGit.run.bind(plainGit);
    a.run.mockImplementation((cwd, args, o) =>
      args.includes('verify')
        ? Promise.reject(new GitTimeoutError('git bundle timed out'))
        : real(cwd, args, o),
    );
    const rel = `anna-77b01e/${name}`;
    await a.sync.pull('x');
    expect(opened(a, name)).toBe(1);
    const steps: [number, number][] = [
      [5 * MIN - 1, 1],
      [1, 2],
      [10 * MIN - 1, 2],
      [1, 3],
      [20 * MIN, 4],
    ];
    for (const [ms, times] of steps) {
      later(ms);
      await a.sync.pull('x');
      expect(opened(a, name)).toBe(times);
    }
    const record = await readRecord(plainGit, a.b.dir);
    expect(record.timedOut[rel]).toEqual({ tries: 4, at: clock.toISOString() });
    await writeRecord(plainGit, a.b.dir, {
      ...record,
      timedOut: { [rel]: { tries: 60, at: clock.toISOString() } },
    });
    const again = a.make();
    await again.pull('x');
    later(6 * HOUR - 1);
    await again.pull('x');
    expect(opened(a, name)).toBe(4);
    later(1);
    await again.pull('x');
    expect(opened(a, name)).toBe(5);
    await again.pull('x', { byHand: true });
    expect(opened(a, name)).toBe(6);
  });

  it('the packs that files which ran out of time leave are cleared after the sync', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    const p = path.join(a.b.dir, '.git/objects/pack/tmp_pack_1');
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, 'half');
    const old = new Date(clock.getTime() - 2 * HOUR);
    await fs.utimes(p, old, old);
    await a.sync.pull('x', { byHand: true });
    await fs.access(p);
    await broken('anna-77b01e');
    const real = plainGit.run.bind(plainGit);
    a.run.mockImplementation((cwd, args, o) =>
      args.includes('verify')
        ? Promise.reject(new GitTimeoutError('git bundle timed out'))
        : real(cwd, args, o),
    );
    await a.sync.pull('x');
    await expect(fs.access(p)).rejects.toThrow();
  });

  it('a file over the size limit is read only when the person asks', async () => {
    const a = await laptop(await starter());
    const name = await broken('anna-77b01e');
    await fs.truncate(inShared('anna-77b01e', name), MAX_FILE_BYTES + 1);
    await a.sync.pull('x');
    later(HOUR);
    await a.sync.pull('x');
    expect(opened(a, name)).toBe(0);
    await a.sync.pull('x', { byHand: true });
    expect(opened(a, name)).toBe(1);
  });

  it('two installs that write index.md differently do not answer each other', async () => {
    const own = (b: FolderBrain) => ({
      commitOutsideEdits: async () => {
        await commit(b, 'index.md', `as ${b.installDir} writes it\n`, {
          subject: 'Brain: index',
        });
      },
    });
    const ab = await starter({ 'index.md': '# Webshop\n' });
    const bb = await joiner('b');
    const a = await laptop(ab, own(ab));
    const b = await laptop(bb, own(bb));
    await commit(ab, 'wiki/a.md', 'a\n', { at: T0 });
    await commit(bb, 'wiki/b.md', 'b\n', { at: T0 + 60 });
    await a.sync.pull('x');
    await b.sync.pull('x');
    await a.sync.pull('x');
    const at = await head(ab.dir);
    const sent = await files();
    for (let i = 0; i < 5; i++)
      for (const l of [a, b]) {
        later(15 * MIN);
        await l.sync.pull('x', { byHand: true });
      }
    expect(await head(ab.dir)).toBe(at);
    expect(await head(bb.dir)).toBe(at);
    expect(await files()).toEqual(sent);
    expect(
      await plainGit.run(ab.dir, ['log', '--format=%s', '--', 'index.md']),
    ).not.toContain('Brain: index');
  });
});

describe('a state that lasts', () => {
  /** With the app's own wiring and a clock that stands still: one sync, at most one after it, then quiet. */
  const settles = async (l: Laptop) => {
    offs.push(onBrainGitIdle((dir) => l.sync.afterGit(dir)));
    l.run.mockClear();
    await l.sync.pull('x', { byHand: true });
    await new Promise((r) => setTimeout(r, 8000));
    expect(exchanges(l)).toBeGreaterThanOrEqual(1);
    expect(exchanges(l)).toBeLessThanOrEqual(2);
    // and a commit is not kept waiting
    const before = exchanges(l);
    await withBrainGit(l.b.dir, async () => {
      await commit(l.b, 'wiki/new.md', 'new\n');
    });
    await vi.waitFor(() => expect(exchanges(l)).toBeGreaterThan(before), {
      timeout: 20_000,
      interval: 100,
    });
    // nor is a file
    await l.sync.pull('x');
    const quiet = exchanges(l);
    await broken('zed-111111');
    await l.sync.pull('x');
    expect(exchanges(l)).toBe(quiet + 1);
  };

  it("a person's file in the way does not make syncs follow each other", async () => {
    const a = await laptop(await starter(), {
      commitOutsideEdits: async () => undefined,
    });
    const b = await laptop(await joiner('b'));
    await commit(b.b, 'wiki/x.md', 'from b\n');
    await b.sync.pull('x');
    await write(a.b, 'wiki/x.md', 'mine\n');
    await settles(a);
    expect(a.folder().dirtyFile).toBe('wiki/x.md');
  });

  it('the two minutes count from the end of a sync that took longer', async () => {
    let slow = true;
    const a = await laptop(await starter(), {
      commitOutsideEdits: async () => undefined,
      oneDrive: async () => {
        if (slow) later(5 * MIN);
        return { installed: true, running: true, accounts: [] };
      },
    });
    const b = await laptop(await joiner('b'));
    await commit(b.b, 'wiki/x.md', 'from b\n');
    await b.sync.pull('x');
    await write(a.b, 'wiki/x.md', 'mine\n');
    await a.sync.pull('x');
    slow = false;
    expect(exchanges(a)).toBe(1);
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(1);
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(2);
  });

  it('a secrets check that cannot run does not either', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    const scan = vi.mocked(unsentSecretFile);
    const real = scan.getMockImplementation()!;
    scan.mockRejectedValue(new Error('no git'));
    try {
      await settles(a);
      expect(a.sharing().heldReason).toBe('unchecked');
    } finally {
      scan.mockImplementation(real);
    }
  });

  it('a held brain whose keeper owes a loss does not either', async () => {
    const a = await laptop(await starter({ 'brain/origin.json': ORIGIN }));
    const b = await laptop(await joiner('b'));
    await clash(a.b, b.b);
    await a.sync.pull('x');
    await b.sync.pull('x');
    await a.sync.pull('x');
    // the keeper's wait is long over
    later(7 * 24 * HOUR);
    await commit(a.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await settles(a);
    expect(a.sharing().status).toBe('held');
    expect(a.jobs.queued).toEqual([]);
  });

  it('a marker that could not be read once does not stop the sending', async () => {
    const a = await laptop(await starter());
    const at = new Date('2026-12-17T08:00:00Z');
    const text = await fs.readFile(inShared(MARKER), 'utf8');
    await fs.utimes(inShared(MARKER), at, at);
    await a.sync.pull('x');
    // as long and as old as before, so nothing in the listing tells
    await fs.writeFile(inShared(MARKER), '?'.repeat(Buffer.byteLength(text)));
    await fs.utimes(inShared(MARKER), at, at);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await a.sync.pull('x', { byHand: true });
    log.mockRestore();
    expect(a.sharing().status).toBe('pending');
    await fs.writeFile(inShared(MARKER), text);
    await fs.utimes(inShared(MARKER), at, at);
    await commit(a.b, 'wiki/a.md', 'a\n');
    later(15 * MIN);
    await a.sync.pull('x');
    expect(await files()).toHaveLength(2);
    expect(a.sharing().status).toBe('ok');
  });
});

describe('a marker OneDrive cannot bring', () => {
  const LIMIT = 500;
  /** A laptop whose marker hangs when it is opened, until `arrives`. */
  const hanging = async () => {
    const b = await starter();
    const file = inShared(MARKER);
    const text = await fs.readFile(file, 'utf8');
    let arrives = async () => undefined as void;
    let markers = new MarkerReads();
    if (process.platform === 'win32') {
      const waits: (() => void)[] = [];
      let there = false;
      markers = new MarkerReads(async (folder) => {
        if (!there) await new Promise<void>((r) => waits.push(r));
        return readMarker(folder);
      });
      arrives = async () => {
        there = true;
        for (const w of waits.splice(0)) w();
      };
    } else {
      await fs.rm(file);
      execFileSync('mkfifo', [file]);
      let there = false;
      arrives = async () => {
        if (there) return;
        there = true;
        // whoever still opens it gets the text; then the file is a plain one
        const pipe = await fs
          .open(file, constants.O_WRONLY | constants.O_NONBLOCK)
          .catch(() => null);
        await pipe?.write(text);
        await pipe?.close();
        await fs.rm(file);
        await fs.writeFile(file, text);
      };
    }
    // first, so that nothing hangs when the syncer is stopped
    offs.push(() => arrives());
    const a = await laptop(b, { markers, markerMs: LIMIT });
    await commit(a.b, 'wiki/a.md', 'a\n');
    return { a, arrives: () => arrives() };
  };
  const inTime = async <T>(p: Promise<T>) => {
    const r = await Promise.race([
      p.then(
        () => 'ended',
        (e: unknown) => e,
      ),
      new Promise((r) => setTimeout(r, LIMIT + 4500, 'hangs')),
    ]);
    expect(r).not.toBe('hangs');
    return r;
  };

  it('lets the job go on, and is tried again after 15 minutes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    offs.push(() => log.mockRestore());
    const { a, arrives } = await hanging();
    const job = a.sync.pull('x', { lockHeld: true });
    // the brain's git is free meanwhile
    await inTime(withBrainGit(a.b.dir, async () => undefined));
    await inTime(job);
    expect(a.sharing().status).toBe('pending');
    expect(outcomes(a)).toEqual(['failed']);
    expect(await files()).toHaveLength(1);
    // the next job does not wait for it again
    a.run.mockClear();
    await inTime(a.sync.pull('x', { lockHeld: true }));
    expect(exchanges(a)).toBe(0);
    expect(await inTime(a.sync.fillAgain('x'))).toBeInstanceOf(NotHereYetError);
    expect(await files()).toHaveLength(1);

    await arrives();
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(await files()).toHaveLength(2);
  });

  it('the stop waits for nothing, and nothing is written after it', async () => {
    const { a } = await hanging();
    const stop = a.sync.start();
    await vi.waitFor(() =>
      expect(a.run.mock.calls.some(([, x]) => x.includes('config'))).toBe(true),
    );
    const before = { ...a.sharing() };
    stop();
    await inTime(a.sync.pull('x'));
    expect(a.sharing()).toEqual(before);
    expect(a.events).toEqual([]);
    expect(await files()).toHaveLength(1);
  });
});

describe('a job that lost a clash', () => {
  const lost = async (subject = CAPTURE, files: object = SOURCES) => {
    const a = await laptop(await starter({ ...files }));
    const b = await laptop(await joiner('b'));
    const loss = await clash(a.b, b.b, T0, subject);
    await a.sync.pull('x');
    return { a, b, loss };
  };
  const open = (b: FolderBrain) => openLosses(plainGit, b.dir, 'HEAD');

  it('runs again once at the front; when it ends well the loss is closed and sent', async () => {
    const { b, loss } = await lost();
    const last = b.jobs.add('capture', SOURCE, 'done');
    last.byHand = true;
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([
      ['capture', SOURCE, { front: true, replays: 1, byHand: true }],
    ]);
    expect((await open(b.b)).map((l) => l.commit)).toEqual([loss]);
    await b.sync.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(1);

    const before = await files();
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    await b.sync.jobEnded(job);
    expect(await open(b.b)).toEqual([]);
    expect(
      (await plainGit.run(b.b.dir, ['log', '-1', '--format=%s'])).trim(),
    ).toBe(REDONE_MESSAGE);
    await vi.waitFor(
      async () => expect((await files()).length).toBe(before.length + 1),
      { timeout: 20_000, interval: 100 },
    );
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('is not queued twice: the run that waits makes up for the loss', async () => {
    const { b } = await lost();
    const waiting = b.jobs.add('capture', SOURCE, 'queued');
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    waiting.status = 'done';
    await b.sync.jobEnded(waiting);
    expect(await open(b.b)).toEqual([]);
  });

  it('one that fails starts again, twice at most; then the loss is closed as left', async () => {
    const { b, loss } = await lost();
    for (const n of [1, 2]) {
      await b.sync.pull('x');
      expect(b.jobs.queued).toHaveLength(n);
      const job = b.jobs.runner.jobs('x')[0];
      job.status = 'failed';
      await b.sync.jobEnded(job);
      const r = await readRecord(plainGit, b.b.dir);
      expect(r.started).not.toContain(loss);
      expect(r.redone).toEqual({ [KEY]: n });
      later(15 * MIN);
    }
    const last = b.jobs.runner.jobs('x')[0];
    expect(b.folder().left).toBe(0);
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect(b.jobs.failed).toEqual([[last.id, RAN_AGAIN]]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
    // and stays so
    later(HOUR);
    await b.sync.pull('x');
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect(b.folder().left).toBe(1);
  });

  it('a job already run again twice is not run, also when no run of it is listed', async () => {
    const { b } = await lost();
    await writeRecord(plainGit, b.b.dir, {
      ...(await readRecord(plainGit, b.b.dir)),
      redone: { [KEY]: 2 },
    });
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    expect(b.jobs.failed).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
  });

  it('after a restart a run that never began is queued again, and one that did counts', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    b.jobs.runner.jobs('x')[0].status = 'stopped';
    const second = b.make();
    await second.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({});
    // it begins: the job asks for a sync before its agent starts
    b.jobs.runner.jobs('x')[0].status = 'running';
    await second.pull('x', { lockHeld: true });
    await second.pull('x', { lockHeld: true });
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('a waiting run that was dropped, or never came, starts again', async () => {
    const { b, loss } = await lost();
    await b.sync.pull('x');
    // the runner forgot it without a word
    b.jobs.forget();
    await b.sync.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({});

    // noted as started by an exchange, then the sync broke off
    // (a new syncer takes the waiting job as it finds it)
    const other = b.make();
    await other.pull('x');
    b.jobs.forget();
    await writeRecord(plainGit, b.b.dir, {
      ...(await readRecord(plainGit, b.b.dir)),
      started: [loss],
    });
    await other.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(3);
  });

  it('an end that could not be written down is written at the next sync', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) => args.includes('shellie-folder.json'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'failed';
    trouble.on = true;
    await b.sync.jobEnded(job);
    trouble.on = false;
    log.mockRestore();
    later(15 * MIN);
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('a redo that worked is not paid again when only its closing failed', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) => args[0] === 'commit-tree');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    trouble.on = true;
    await b.sync.jobEnded(job);
    expect(await open(b.b)).toHaveLength(1);
    await b.sync.pull('x', { byHand: true });
    trouble.on = false;
    log.mockRestore();
    expect(b.jobs.queued).toHaveLength(1);
    later(15 * MIN);
    await b.sync.pull('x');
    expect(await open(b.b)).toEqual([]);
    expect(b.jobs.queued).toHaveLength(1);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it.each([
    ['while it waited', null, {}],
    ['while it ran', '2026-12-17T10:00:00.000Z', { [KEY]: 1 }],
  ])(
    'one a person stopped %s is left, not started again',
    async (_, startedAt, redone) => {
      const { b } = await lost();
      await b.sync.pull('x');
      const job = b.jobs.runner.jobs('x')[0];
      Object.assign(job, { status: 'stopped', startedAt });
      await b.sync.jobEnded(job);
      expect(await open(b.b)).toEqual([]);
      expect(b.folder().left).toBe(1);
      expect((await readRecord(plainGit, b.b.dir)).redone).toEqual(redone);
      later(HOUR);
      await b.sync.pull('x', { byHand: true });
      expect(b.jobs.queued).toHaveLength(1);
      expect(b.folder().left).toBe(1);
    },
  );

  it('one whose source is gone from the brain is left, not run', async () => {
    const { b } = await lost(CAPTURE, {});
    const last = b.jobs.add('capture', SOURCE, 'done');
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
    // the run before did its work: it is not called failed for this
    expect(b.jobs.failed).toEqual([]);
    expect(last.status).toBe('done');
  });

  it.each([
    [
      'a retract, whose source is removed before it runs',
      'Brain: retract sources/gone.md',
    ],
    ['a sync, which has none', 'Brain: sync'],
    ['a long read', 'Brain: write reads/r.md'],
  ])('%s runs again without a source file', async (_, subject) => {
    const { b } = await lost(subject, {});
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(1);
    expect(b.folder().left).toBe(0);
  });

  it('the end of a job counts though the runner no longer lists it, and a sync is under way', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'stopped';
    // more than the runner keeps were waiting
    b.jobs.forget();
    const under = b.sync.pull('x', { byHand: true });
    await b.sync.jobEnded(job);
    await under;
    expect(await open(b.b)).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(b.jobs.queued).toHaveLength(1);
  });

  it('a start that cannot be counted reads as a sync that failed', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    await b.sync.pull('x');
    expect(b.sharing().status).toBe('ok');
    b.jobs.runner.jobs('x')[0].status = 'running';
    const trouble = failing(b, (args) => args.includes('shellie-folder.json'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    trouble.on = true;
    await b.sync.pull('x', { lockHeld: true });
    trouble.on = false;
    log.mockRestore();
    expect(b.sharing().status).toBe('pending');
    expect(outcomes(b)).toContain('failed');
  });

  it('a close still owed is tried again after 15 minutes while the brain is held', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) =>
      args.some((x) => x.startsWith(REDONE_MESSAGE)),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    trouble.on = true;
    await b.sync.jobEnded(job);
    await commit(b.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await b.sync.pull('x');
    trouble.on = false;
    log.mockRestore();
    expect(b.sharing().status).toBe('held');
    expect(await open(b.b)).toHaveLength(1);
    later(15 * MIN);
    await b.sync.pull('x');
    expect(await open(b.b)).toEqual([]);
    expect(b.jobs.queued).toHaveLength(1);
  });

  it("the keeper runs another machine's after a working day, the machine itself at once", async () => {
    const a = await laptop(
      await starter({ ...SOURCES, 'brain/origin.json': ORIGIN }),
    );
    const b = await laptop(await joiner('b'));
    await clash(a.b, b.b);
    await a.sync.pull('x');
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(1);

    // Friday 15:00
    clock = new Date(2026, 11, 18, 15, 0);
    await a.sync.pull('x');
    expect(await open(a.b)).toHaveLength(1);
    clock = new Date(2026, 11, 21, 14, 59);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([]);
    // nothing in the folder changed: the time alone is enough
    clock = new Date(2026, 11, 21, 15, 0);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([
      ['capture', SOURCE, { front: true, replays: 1 }],
    ]);
  });

  it('jobs are counted by what the runner takes as the same job', () => {
    expect(jobKey({ kind: 'write', source: null, target: 'reads/r.md' })).toBe(
      'write:reads/r.md',
    );
    expect(jobKey({ kind: 'sync', source: null, target: null })).toBe('sync:');
  });
});

describe('a note a merge kept', () => {
  it.each(['a', 'b'])(
    'is captured only where the lost edit was made, whoever merges first (%s)',
    async (first) => {
      const a = await laptop(await starter());
      const b = await laptop(await joiner('b'));
      await commit(a.b, 'wiki/x.md', 'a wins\n', { at: T0 });
      await commit(b.b, 'wiki/x.md', 'b by hand\n', { at: T0 + 60 });
      const [one, two] = first === 'a' ? [b, a] : [a, b];
      await one.sync.pull('x');
      await two.sync.pull('x');
      await one.sync.pull('x');
      expect(await head(a.b.dir)).toBe(await head(b.b.dir));
      const [note] = await fs.readdir(path.join(b.b.dir, 'sources/notes'));
      expect(b.jobs.queued).toEqual([['capture', `sources/notes/${note}`, {}]]);
      expect(a.jobs.queued).toEqual([]);
      await b.sync.pull('x', { byHand: true });
      expect(b.jobs.queued).toHaveLength(1);
    },
  );
});

it('a kept note is captured also when the record cannot be read after the exchange', async () => {
  const a = await laptop(await starter());
  const b = await laptop(await joiner('b'));
  await commit(a.b, 'wiki/x.md', 'a wins\n', { at: T0 });
  await commit(b.b, 'wiki/x.md', 'b by hand\n', { at: T0 + 60 });
  await a.sync.pull('x');
  const real = plainGit.run.bind(plainGit);
  let records = -1;
  b.run.mockImplementation((cwd, args, o) => {
    // the exchange reads its losses last, then reads and writes the record once
    if (args.includes('--fixed-strings')) records = 0;
    if (records >= 0 && args.includes('shellie-folder.json') && ++records > 2)
      return Promise.reject(new Error('git is in trouble'));
    return real(cwd, args, o);
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await b.sync.pull('x');
  log.mockRestore();
  b.run.mockImplementation(real);
  expect(records).toBeGreaterThan(2);
  const [note] = await fs.readdir(path.join(b.b.dir, 'sources/notes'));
  expect(b.jobs.queued).toEqual([['capture', `sources/notes/${note}`, {}]]);
});

describe("a colleague's source left uncaptured", () => {
  it('is captured by the keeper an hour after it was first seen, however old its commit', async () => {
    const a = await laptop(
      await starter({
        'brain/origin.json': ORIGIN,
        'brain/state.json': '{}',
      }),
    );
    const b = await laptop(await joiner('b'));
    await commit(b.b, SOURCE, 'a note\n', { at: T0 });
    await b.sync.pull('x');
    await a.sync.pull('x');
    later(HOUR);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([]);
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([['capture', SOURCE, { background: true }]]);
    later(HOUR);
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
  });
});

describe('start and stop', () => {
  it('looks at once and at every tick, and clears old packs once', async () => {
    const a = await laptop(await starter());
    const b = await laptop(await joiner('b'), { lookMs: 50 });
    const pack = async (name: string) => {
      const p = path.join(b.b.dir, '.git/objects/pack', name);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, 'half');
      const old = new Date(clock.getTime() - 2 * HOUR);
      await fs.utimes(p, old, old);
      return p;
    };
    const old = await pack('tmp_pack_1');
    offs.push(b.sync.start());
    await vi.waitFor(() => expect(b.sharing().status).toBe('ok'), 20_000);
    await expect(fs.access(old)).rejects.toThrow();
    const next = await pack('tmp_pack_2');
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    await vi.waitFor(
      async () => expect(await read(b.b, 'wiki/a.md')).toBe('a\n'),
      20_000,
    );
    await fs.access(next);
  });

  it.skipIf(process.platform === 'win32')(
    'the stop ends a read in flight and leaves no git',
    async () => {
      const a = await laptop(await starter());
      await fs.mkdir(inShared('anna-77b01e'));
      const hang = inShared('anna-77b01e', '000001-aaaaaaaaaaaa.bundle');
      execFileSync('mkfifo', [hang]);
      const running = () =>
        execFileSync('ps', ['-ax', '-o', 'command'], { encoding: 'utf8' })
          .split('\n')
          .filter((l) => l.includes(hang));
      const stop = a.sync.start();
      await vi.waitFor(() => expect(running()).not.toEqual([]), 20_000);
      const before = { ...a.sharing() };
      stop();
      await vi.waitFor(() => expect(running()).toEqual([]), 2000);
      // the sync that was stopped ends, and says nothing of it
      await a.sync.pull('x');
      expect(a.sharing()).toEqual(before);
      expect(a.events).toEqual([]);
    },
  );

  it('a sync under way sends nothing after the stop', async () => {
    let stop = () => undefined as void;
    const a = await laptop(await starter(), {
      commitOutsideEdits: async () => stop(),
    });
    stop = a.sync.start();
    stop();
    stop = a.sync.start();
    await a.sync.pull('x');
    const before = a.sharing().status;
    await commit(a.b, 'wiki/a.md', 'a\n');
    await write(a.b, 'wiki/x.md', 'by hand\n');
    await a.sync.pull('x');
    expect(await files()).toHaveLength(1);
    expect(a.sharing().status).toBe(before);
  });

  it('a commit is sent after a moment, and the sync does not follow itself', async () => {
    const a = await laptop(await starter());
    offs.push(onBrainGitIdle((dir) => a.sync.afterGit(dir)));
    await withBrainGit(a.b.dir, async () => {
      await commit(a.b, 'wiki/a.md', 'a\n');
    });
    expect(await files()).toHaveLength(1);
    await vi.waitFor(async () => expect(await files()).toHaveLength(2), {
      timeout: 20_000,
      interval: 100,
    });
    await new Promise((r) => setTimeout(r, 5000));
    expect(outcomes(a).length).toBeLessThanOrEqual(2);
    expect(await files()).toHaveLength(2);
  });
});

describe('what others see of a folder brain', () => {
  it('gives the brain to the exchange, and nothing for another home', async () => {
    const a = await laptop(await starter());
    await a.sync.pull('x');
    expect(a.sync.folderBrain('x')).toEqual({ ...a.b, git: a.git });
    expect(a.sync.folderBrain('nope')).toBeNull();
  });

  it('telemetry names no folder, person or page', async () => {
    const a = await laptop(await starter());
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(a.events).toEqual([
      ['brain.sync', { home: 'folder', outcome: 'sent', waiting: 0 }],
    ]);
  });
});
