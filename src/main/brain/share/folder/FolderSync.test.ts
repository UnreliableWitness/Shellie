/** FolderSync: a sync and the status it leaves. The shared setup is in folderSyncHarness.ts. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { GitClient, GitError } from '../../../services/GitClient';
import { acquireLock, releaseLock } from '../../state';
import { unsentSecretFile } from '../secretScan';
import { LOOK_MS, WAIT_SAY_MS } from './FolderSync';
import { MARKER } from './layout';
import { MarkerReads } from './markers';
import { beginScrub } from './scrubMarker';
import { scrubWithUnsent } from './scrubUnsent';
import {
  commit,
  git as plainGit,
  head,
  read,
  withHungLooks,
  write,
} from './testHelpers';
import { describe, expect, it, vi } from 'vitest';
import {
  HOUR,
  IDLE,
  type Laptop,
  MIN,
  ORIGIN,
  TOKEN,
  changeFile,
  clock,
  exchange,
  exchanges,
  files,
  inShared,
  joiner,
  laptop,
  lastAsked,
  later,
  markSent,
  outcomes,
  sends,
  shared,
  starter,
  tmp,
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

describe('a sync', () => {
  it('pull and push are one thing: outside edits, then one sync for two calls at once', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await write(a.b, 'wiki/x.md', 'by hand\n');
    await Promise.all([a.sync.pull('x'), a.sync.push('x')]);
    expect(a.outside).toHaveBeenCalledTimes(1);
    expect(outcomes(a)).toEqual(['sent']);
    expect(exchanges(a)).toBe(1);

    await write(a.b, 'wiki/x.md', 'by hand again\n');
    await a.sync.push('x', { byHand: true });
    expect(outcomes(a)).toEqual(['sent', 'sent']);
    expect(exchanges(a)).toBe(2);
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
    // what it had is sent; a commit comes in at the end of the exchange
    exchange.mockImplementationOnce(async (b, o) => {
      const r = await sends(b, o);
      await commit(a.b, 'wiki/late.md', 'late\n');
      return r;
    });
    exchange.mockImplementation(sends);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('pending');
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(exchanges(a)).toBe(2);
  });

  it('is left out while a job runs or another process holds the brain, unless the job asks', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await commit(a.b, 'wiki/a.md', 'a\n');
    a.jobs.state.busy = true;
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(0);
    await a.sync.pull('x', { lockHeld: true });
    expect(exchanges(a)).toBe(1);
    // the job committed the outside edits itself
    expect(a.outside).not.toHaveBeenCalled();

    a.jobs.state.busy = false;
    await commit(a.b, 'wiki/b.md', 'b\n');
    await acquireLock(a.b.dir, process.pid, () => clock);
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(1);
    await releaseLock(a.b.dir);
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(2);
  });
});

describe('the status', () => {
  it('OneDrive not running: says so, and still writes and reads', async () => {
    const a = await laptop(await starter());
    a.oneDrive.running = false;
    await commit(a.b, 'wiki/a.md', 'a\n');
    // it sent its commit and read a colleague's
    exchange.mockImplementationOnce(async (b) => {
      await markSent(b);
      return { ...IDLE, sent: 1, read: 1 };
    });
    await a.sync.pull('x');
    expect(a.sharing()).toMatchObject({
      status: 'noOneDrive',
      lastPushAt: clock.toISOString(),
      lastPullAt: clock.toISOString(),
    });
    expect(outcomes(a)).toEqual(['noOneDrive']);
    expect(exchanges(a)).toBe(1);
    // nothing else changed: the status follows without git
    a.oneDrive.running = true;
    a.run.mockClear();
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(a.run).not.toHaveBeenCalled();
    // not known is no reason to say it is off
    a.oneDrive.running = null;
    exchange.mockResolvedValueOnce(IDLE);
    await a.sync.pull('x', { byHand: true });
    expect(exchanges(a)).toBe(2);
    expect(a.sharing().status).toBe('ok');
  });

  it('a folder that is gone is not touched, nor looked at again until it changes or the person asks', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
    await commit(a.b, 'wiki/a.md', 'a\n');
    const away = path.join(tmp, 'away');
    await fs.rename(inShared(), away);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('noFolder');
    expect(await fs.readdir(shared)).toEqual([]);
    expect(exchanges(a)).toBe(0);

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

    expect(exchanges(a)).toBe(0);

    await fs.rename(away, inShared());
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(exchanges(a)).toBe(1);
  });

  it('a folder that moved is chosen again, also by its channel: stored, then synced', async () => {
    const a = await laptop(await starter());
    exchange.mockImplementation(sends);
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

    expect(exchanges(a)).toBe(0);

    await a.sync.relink('x', channel);
    expect(a.folder().path).toBe(moved);
    expect(a.sharing().status).toBe('ok');
    expect(exchanges(a)).toBe(1);
    expect(exchange.mock.calls[0][0].folder).toBe(moved);
  });

  it('a folder chosen again is looked at again for whether something syncs it', async () => {
    const a = await laptop(await starter());
    exchange.mockResolvedValue(IDLE);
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
    expect(exchanges(a)).toBe(0);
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
    exchange.mockResolvedValue(IDLE);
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
    // only the sync before the folder was emptied
    expect(exchanges(a)).toBe(1);
  });

  it('a fill that fails says so in plain words, with the original as cause', async () => {
    const a = await laptop(await starter());
    exchange.mockResolvedValue(IDLE);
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
    expect(exchanges(a)).toBe(0);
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
    exchange.mockResolvedValue(IDLE);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    expect(exchanges(a)).toBe(1);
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
      exchange.mockImplementation(sends);
      const sent = () => outcomes(a).filter((o) => o === 'sent').length;
      await a.sync.pull('x');
      expect(a.sharing().status).toBe('ok');
      // Shellie died right after it began: nothing else changed
      await beginScrub(plainGit, a.b.dir, [VALUE], true);
      await a.sync.pull('x');
      expect(a.sharing()).toMatchObject(held);
      await commit(a.b, 'wiki/p.md', `${VALUE}\n`);
      await a.sync.pull('x');
      expect(sent()).toBe(0);
      await scrub(a);
      await a.sync.pull('x');
      expect(a.sharing().status).toBe('ok');
      expect(sent()).toBe(1);

      await fs.writeFile(markerFile(a), '{ half');
      await commit(a.b, 'wiki/q.md', 'q\n');
      await a.sync.pull('x');
      expect(a.sharing()).toMatchObject(held);
      expect(sent()).toBe(1);
    });

    it('leaves no note when nothing was waiting to be sent', async () => {
      const a = await laptop(await starter());
      exchange.mockImplementation(sends);
      await commit(a.b, 'wiki/p.md', `${VALUE}\n`);
      await a.sync.pull('x');
      expect(outcomes(a)).toEqual(['sent']);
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
    // a colleague's page could not be put in place over the person's
    const dirty = {
      ...IDLE,
      outcome: 'dirty' as const,
      read: 1,
      line: 'b'.repeat(40),
      dirtyFile: 'wiki/x.md',
    };
    exchange.mockResolvedValue(dirty);
    const since = clock.toISOString();
    await a.sync.pull('x');
    expect(a.folder()).toMatchObject({
      dirtySince: since,
      dirtyFile: 'wiki/x.md',
    });
    later(20 * MIN);
    await a.sync.pull('x');
    expect(a.folder().dirtySince).toBe(since);
    // out of the way: the move is made
    exchange.mockResolvedValue({ ...IDLE, read: 1, moved: true });
    later(LOOK_MS);
    await a.sync.pull('x');
    expect(a.folder()).toMatchObject({ dirtySince: null, dirtyFile: null });
    expect(outcomes(a)).toEqual(['dirty', 'read']);
    expect(exchanges(a)).toBe(3);
  });

  it('names whose file has been waited for over an hour', async () => {
    const a = await laptop(await starter());
    const since = clock.toISOString();
    // a file of Anna's that cannot be read yet, as the exchange says each time
    exchange.mockResolvedValue({
      ...IDLE,
      waiting: [{ file: changeFile('anna-77b01e'), since }],
    });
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
    exchange.mockImplementation(sends);
    await a.sync.pull('x');
    expect(a.sharing().status).toBe('ok');
    await commit(a.b, 'wiki/a.md', 'a\n');
    exchange.mockRejectedValueOnce(new Error('broken'));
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
    expect(exchanges(a)).toBe(3);
    expect(a.sharing().status).toBe('ok');
    expect(a.folder().failedSince).toBeNull();
  });

  it("a keeper's starting point that failed is said, and tried again by itself", async () => {
    const a = await laptop(await starter({ 'brain/origin.json': ORIGIN }));
    exchange.mockResolvedValue(IDLE);
    await a.sync.pull('x');
    // the exchange worked, but the starting point it was due to write did not
    exchange.mockResolvedValue({ ...IDLE, wholeError: 'the disk is full' });
    await a.sync.pull('x', { byHand: true });
    expect(lastAsked(a).me).toEqual({
      installId: a.b.installDir,
      keeper: true,
    });
    expect(a.sharing().status).toBe('ok');
    expect(a.folder().wholeError).toContain('the disk is full');
    exchange.mockResolvedValue(IDLE);
    // nothing else changed: it is tried again by itself
    later(15 * MIN);
    await a.sync.pull('x');
    expect(exchanges(a)).toBe(3);
    expect(a.folder().wholeError).toBeNull();
  });
});
