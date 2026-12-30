/**
 * What the FolderSync tests share (FolderSync.*.test.ts): laptops with a real brain in a shared folder, a runner
 * that records, a clock that stands still. Importing it gives each test a fresh folder and stops every syncer after it.
 *
 * Each test file mocks `./exchange` so `syncFolder` is a spy that runs the real exchange unless a test gives it a
 * result: most tests are about FolderSync's own decisions (when it syncs, what it says of a result), and a real
 * exchange costs dozens of git processes. The exchange has its own tests (exchange.test.ts, simulation.test.ts).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import {
  BrainSchema,
  type BrainJob,
  type BrainJobKind,
} from '../../../../shared/brain';
import type { OneDriveState } from '../../../platform/Platform';
import { GitClient } from '../../../services/GitClient';
import { commitJobOutput } from '../../jobOutput';
import { OUTSIDE_EDIT_MESSAGE } from '../../brainCommits';
import { BrainStore } from '../../BrainStore';
import type { RunInput } from '../../runRecorder';
import type { SyncRunner } from '../BrainSync';
import { HEADS, unsentOf, type FolderBrain } from './changeFiles';
import { syncFolder, type SyncOptions, type SyncResult } from './exchange';
import { FolderSync } from './FolderSync';
import { CHANGES_DIR, listChangeFiles, type ChangeFile } from './layout';
import { MarkerReads } from './markers';
import {
  commit,
  git as plainGit,
  head,
  info,
  joinerIn,
  starterIn,
  T0,
} from './testHelpers';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
export const CAPTURE = 'Brain: capture sources/notes/a.md';
export const SOURCE = 'sources/notes/a.md';
export const KEY = `capture:${SOURCE}`;
/** The source the lost jobs are about: one whose file is gone is not run again. */
export const SOURCES = { [SOURCE]: 'a note\n' };

export let tmp: string;
export let shared: string;
export let clock: Date;
export let offs: (() => void | Promise<void>)[];

/** Sets the clock the syncers read. */
export const setClock = (at: Date) => {
  clock = at;
};
export const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
export const inShared = (...rel: string[]) =>
  path.join(shared, CHANGES_DIR, ...rel);
export const files = async () =>
  (await listChangeFiles(shared)).map((f) => f.rel);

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
export const ORIGIN = JSON.stringify({
  format: 1,
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Webshop',
  name: 'Webshop',
  keeper: { installId: 'a', name: 'Anna' },
  sharedAt: '2026-12-10T10:00:00.000Z',
});

export type Over = Partial<ConstructorParameters<typeof FolderSync>[0]>;

/** A laptop: its brain in a store of its own, and everything the syncer is given. */
export async function laptop(b: FolderBrain, over: Over = {}) {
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
export type Laptop = Awaited<ReturnType<typeof laptop>>;

export const outcomes = (l: Laptop) =>
  l.events.map((e) => (e as [string, { outcome: string }])[1].outcome);

/** The exchange as the test files mock it: the real one, unless a test gives it what to return. */
export const exchange = vi.mocked(syncFolder);
/** How many exchanges `l` ran. */
export const exchanges = (l: Laptop) =>
  exchange.mock.calls.filter(([b]) => b.dir === l.b.dir).length;

/** The options of the last exchange `l` ran. */
export const lastAsked = (l: Laptop): SyncOptions => {
  const calls = exchange.mock.calls.filter(([b]) => b.dir === l.b.dir);
  return calls[calls.length - 1][1];
};

/** What an exchange that found nothing to do returns. */
export const IDLE: SyncResult = {
  outcome: 'ok',
  sent: 0,
  read: 0,
  moved: false,
  line: null,
  waiting: [],
  timedOut: [],
  missing: 0,
  losses: [],
};

/** A change file of somebody else's, as the exchange names it in a result. */
export const changeFile = (installDir: string, seq = 1): ChangeFile => ({
  rel: `${installDir}/${String(seq).padStart(6, '0')}-aaaaaaaaaaaa.bundle`,
  installDir,
  seq,
  tip: 'aaaaaaaaaaaa',
  whole: false,
});

/** Marks HEAD as sent, as the exchange does once it wrote its change file: nothing is unsent after it. */
export const markSent = async (b: FolderBrain) => {
  const at = await head(b.dir);
  await plainGit.run(b.dir, ['update-ref', `${HEADS}${at}`, at]);
};

/**
 * An exchange that sends what is unsent when FolderSync lets it (`mayStillSend`), and reads nothing: held
 * otherwise, as the real one.
 */
export const sends = async (
  b: FolderBrain,
  o: SyncOptions,
): Promise<SyncResult> => {
  const unsent = await unsentOf(b);
  if (!unsent.length) return IDLE;
  if (!(await o.mayStillSend(await head(b.dir))))
    return { ...IDLE, outcome: 'held' };
  await markSent(b);
  return { ...IDLE, sent: unsent.length };
};

/**
 * Waits until the syncer has nothing waiting to be sent and its git has been still for a second, at most 20 s: what
 * a fixed wait of several seconds used to cover. A sync that follows itself never settles.
 */
export const settled = async (l: Laptop) => {
  const waiting = (l.sync as unknown as { timers: Map<string, unknown> })
    .timers;
  const end = Date.now() + 20_000;
  let calls = -1;
  let since = Date.now();
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 100));
    if (l.run.mock.calls.length !== calls) {
      calls = l.run.mock.calls.length;
      since = Date.now();
    } else if (waiting.size === 0 && Date.now() - since >= 1000) return;
  }
};

/** A git that fails the calls `bad` picks while `on()`. */
export const failing = (l: Laptop, bad: (args: string[]) => boolean) => {
  const real = plainGit.run.bind(plainGit);
  const state = { on: false };
  l.run.mockImplementation((cwd, args, o) =>
    state.on && bad(args)
      ? Promise.reject(new Error('git is in trouble'))
      : real(cwd, args, o),
  );
  return state;
};

export const starter = (files?: Record<string, string>) =>
  starterIn(tmp, shared, {
    files: { '.gitignore': 'brain/lock\n', ...files },
  });
export const joiner = (name: string) => joinerIn(tmp, name, shared);

/** A change file nobody can read, from `who`. */
export const broken = async (
  who: string,
  name = '000001-aaaaaaaaaaaa.bundle',
) => {
  await fs.mkdir(inShared(who), { recursive: true });
  // a whole first line: git reads it byte by byte, and would look for its end through a file of any size
  await fs.writeFile(inShared(who, name), 'not a bundle\n');
  return name;
};

/** A and B changed the same page in a job at once; A's is the older, so it wins. B's lost commit. */
export const clash = async (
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
  // back to the real exchange, with no calls counted
  if (vi.isMockFunction(syncFolder)) exchange.mockReset();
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
