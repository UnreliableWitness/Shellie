/** FolderSync: when there is nothing to do, states that last, a marker that hangs, start and stop. The shared setup is in folderSyncHarness.ts. */
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { onBrainGitIdle, withBrainGit } from '../../gitMutex';
import { unsentSecretFile } from '../secretScan';
import type { FolderBrain } from './changeFiles';
import { MAX_FILE_BYTES } from './checks';
import { LOOK_MS } from './FolderSync';
import { MARKER, readMarker } from './layout';
import { MarkerReads, NotHereYetError } from './markers';
import { readRecord, writeRecord } from './record';
import { commit, git as plainGit, head, T0, write } from './testHelpers';
import { describe, expect, it, vi } from 'vitest';
import {
  HOUR,
  IDLE,
  type Laptop,
  MIN,
  ORIGIN,
  TOKEN,
  broken,
  changeFile,
  clash,
  clock,
  exchange,
  exchanges,
  files,
  inShared,
  joiner,
  laptop,
  later,
  offs,
  outcomes,
  sends,
  settled,
  starter,
} from './folderSyncHarness';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// the real scan, which one test makes fail
vi.mock('../secretScan', async (original) => {
  const real = await original<typeof import('../secretScan')>();
  return { ...real, unsentSecretFile: vi.fn(real.unsentSecretFile) };
});

// the real exchange, which most tests replace with a result of their own (folderSyncHarness.ts)
vi.mock('./exchange', async (original) => {
  const real = await original<typeof import('./exchange')>();
  return { ...real, syncFolder: vi.fn(real.syncFolder) };
});

describe('when there is nothing to do', () => {
  it('a look makes no git call, until a file, a commit or the person asks for a sync', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await a.sync.pull('x');
    const quiet = async () => {
      a.run.mockClear();
      await a.sync.pull('x');
      expect(a.run).not.toHaveBeenCalled();
    };
    await quiet();

    // a colleague's file
    await broken('bert-222222');
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(2);
    await quiet();

    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(3);
    expect(outcomes(a)).toEqual(['idle', 'idle', 'sent']);
    await quiet();

    a.run.mockClear();
    await a.sync.pull('x', { byHand: true });
    expect(a.run).toHaveBeenCalled();
    expect(exchanges(a)).toBe(4);
    await quiet();
    expect(exchanges(a)).toBe(4);
  });

  it('a page edited by hand is found by a look every 15 minutes', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await a.sync.pull('x');
    await write(a.b, 'wiki/x.md', 'by hand\n');
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(a.outside).not.toHaveBeenCalled();
    expect(exchanges(a)).toBe(1);
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.outside).toHaveBeenCalledTimes(1);
    expect(exchanges(a)).toBe(2);
    // a look that finds nothing is no sync
    later(15 * MIN);
    await a.sync.pull('x');
    expect(outcomes(a)).toEqual(['idle', 'sent']);
  });

  it('a file that runs out of time is tried again after 5 minutes, then 10, up to 6 hours', async () => {
    const a = await laptop(await starter());
    const name = await broken('anna-77b01e');
    const file = changeFile('anna-77b01e');
    const rel = `anna-77b01e/${name}`;
    expect(file.rel).toBe(rel);
    // the exchange opens the file unless FolderSync says to skip it; it runs out of time each time
    let opens = 0;
    exchange.mockImplementation(async (_b, o) => {
      const since = '2026-12-17T09:00:00.000Z';
      if (await o.skip?.(file)) return { ...IDLE, waiting: [{ file, since }] };
      opens++;
      return { ...IDLE, waiting: [{ file, since }], timedOut: [file] };
    });
    await a.sync.pull('x');
    expect(opens).toBe(1);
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
      expect(opens).toBe(times);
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
    expect(opens).toBe(4);
    later(1);
    await again.pull('x');
    expect(opens).toBe(5);
    await again.pull('x', { byHand: true });
    expect(opens).toBe(6);
  });

  it('the packs that files which ran out of time leave are cleared after the sync', async () => {
    const a = await laptop(await starter());
    exchange.mockResolvedValue(IDLE);
    await a.sync.pull('x');
    const p = path.join(a.b.dir, '.git/objects/pack/tmp_pack_1');
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, 'half');
    const old = new Date(clock.getTime() - 2 * HOUR);
    await fs.utimes(p, old, old);
    await a.sync.pull('x', { byHand: true });
    await fs.access(p);
    const file = changeFile('anna-77b01e');
    exchange.mockResolvedValue({
      ...IDLE,
      waiting: [{ file, since: clock.toISOString() }],
      timedOut: [file],
    });
    await a.sync.pull('x', { byHand: true });
    await expect(fs.access(p)).rejects.toThrow();
  });

  it('a file over the size limit is read only when the person asks', async () => {
    const a = await laptop(await starter());
    const name = await broken('anna-77b01e');
    await fs.truncate(inShared('anna-77b01e', name), MAX_FILE_BYTES + 1);
    const file = changeFile('anna-77b01e');
    expect(file.rel).toBe(`anna-77b01e/${name}`);
    // the exchange opens the file unless FolderSync says to skip it
    let opens = 0;
    exchange.mockImplementation(async (_b, o) => {
      if (!(await o.skip?.(file))) opens++;
      return { ...IDLE, waiting: [{ file, since: clock.toISOString() }] };
    });
    await a.sync.pull('x');
    later(HOUR);
    await a.sync.pull('x');
    expect(opens).toBe(0);
    await a.sync.pull('x', { byHand: true });
    expect(opens).toBe(1);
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
    // the fake works under the brain's git, as the real one: its end is an `afterGit`
    const fake = exchange.getMockImplementation()!;
    exchange.mockImplementation((b, o) =>
      withBrainGit(b.dir, async () => fake(b, o)),
    );
    offs.push(onBrainGitIdle((dir) => l.sync.afterGit(dir)));
    l.run.mockClear();
    exchange.mockClear();
    await l.sync.pull('x', { byHand: true });
    await settled(l);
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
    // a colleague's page could not be put in place over the person's
    exchange.mockResolvedValue({
      ...IDLE,
      outcome: 'dirty',
      read: 1,
      line: 'b'.repeat(40),
      dirtyFile: 'wiki/x.md',
    });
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
    exchange.mockResolvedValue({
      ...IDLE,
      outcome: 'dirty',
      read: 1,
      line: 'b'.repeat(40),
      dirtyFile: 'wiki/x.md',
    });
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
    exchange.mockImplementation(sends);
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
    // the real exchange, so a holds a loss of b's
    await clash(a.b, b.b);
    await a.sync.pull('x');
    await b.sync.pull('x');
    await a.sync.pull('x');
    exchange.mockImplementation(sends);
    // the keeper's wait is long over
    later(7 * 24 * HOUR);
    await commit(a.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await settles(a);
    expect(a.sharing().status).toBe('held');
    expect(a.jobs.queued).toEqual([]);
  });

  it('a marker that could not be read once does not stop the sending', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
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
    expect(outcomes(a)).toEqual(['idle', 'failed', 'sent']);
    expect(exchanges(a)).toBe(2);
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
    exchange.mockImplementation(sends);
    const job = a.sync.pull('x', { lockHeld: true });
    // the brain's git is free meanwhile
    await inTime(withBrainGit(a.b.dir, async () => undefined));
    await inTime(job);
    expect(a.sharing().status).toBe('pending');
    expect(outcomes(a)).toEqual(['failed']);
    expect(exchanges(a)).toBe(0);
    // the next job does not wait for it again
    await inTime(a.sync.pull('x', { lockHeld: true }));
    expect(exchanges(a)).toBe(0);
    expect(await inTime(a.sync.fillAgain('x'))).toBeInstanceOf(NotHereYetError);
    expect(await files()).toHaveLength(1);

    await arrives();
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(outcomes(a)).toEqual(['failed', 'sent']);
    expect(exchanges(a)).toBe(1);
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

describe('start and stop', () => {
  it('looks at once and at every tick, and clears old packs once', async () => {
    await starter();
    const b = await laptop(await joiner('b'), { lookMs: 50 });
    exchange.mockResolvedValue(IDLE);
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
    expect(exchanges(b)).toBe(1);
    const next = await pack('tmp_pack_2');
    // a colleague's file comes: seen at a tick
    await broken('anna-77b01e');
    await vi.waitFor(() => expect(exchanges(b)).toBe(2), 20_000);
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
    // the real exchange: its own check of the stop (exchange.ts) has no test of its own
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
    // under the brain's git, as the real one: its end is an `afterGit`
    exchange.mockImplementation((b, o) =>
      withBrainGit(b.dir, async () => sends(b, o)),
    );
    offs.push(onBrainGitIdle((dir) => a.sync.afterGit(dir)));
    await withBrainGit(a.b.dir, async () => {
      await commit(a.b, 'wiki/a.md', 'a\n');
    });
    expect(exchanges(a)).toBe(0);
    await vi.waitFor(() => expect(outcomes(a)).toEqual(['sent']), {
      timeout: 20_000,
      interval: 100,
    });
    await settled(a);
    expect(exchanges(a)).toBeLessThanOrEqual(2);
    expect(outcomes(a).filter((o) => o === 'sent')).toHaveLength(1);
  });
});

describe('what others see of a folder brain', () => {
  it('gives the brain to the exchange, and nothing for another home', async () => {
    const a = await laptop(await starter());
    exchange.mockResolvedValue(IDLE);
    await a.sync.pull('x');
    expect(exchange.mock.calls[0][0]).toEqual({ ...a.b, git: a.git });
    expect(a.sync.folderBrain('x')).toEqual({ ...a.b, git: a.git });
    expect(a.sync.folderBrain('nope')).toBeNull();
  });

  it('telemetry names no folder, person or page', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await commit(a.b, 'wiki/a.md', 'a\n');
    await a.sync.pull('x');
    expect(a.events).toEqual([
      ['brain.sync', { home: 'folder', outcome: 'sent', waiting: 0 }],
    ]);
  });
});
