/**
 * Keeps a brain in step with its Teams folder (the Teams-folder spec; `BrainSync` is the git way): looks at the folder
 * every two minutes, before each job and after each brain commit, and runs the exchange (`syncFolder`) only when there
 * is something to do. Then it runs lost jobs again, captures notes, and says how the brain is doing.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Brain, BrainJob, BrainSharing } from '../../../../shared/brain';
import { isFolderHome } from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import { samePath } from '../../../paths';
import type { OneDriveState } from '../../../platform/Platform';
import { JOB_OUTPUT } from '../../paths';
import { TICK_MS } from '../../scheduler';
import { withBrainLock } from '../../state';
import type { BrainSyncDeps } from '../BrainSync';
import { headOf } from '../gitUtil';
import { isAutomatic, setCommitIdentity } from '../keeper';
import { unsentOf, type FolderBrain } from './changeFiles';
import {
  clearOldPacks,
  MAX_FILE_BYTES,
  mayStillSendOf,
  OWN_FOLDER,
  plainError,
  whoseTrouble,
} from './checks';
import { fillAgain, mayBeSent, syncFolder, type SyncResult } from './exchange';
import {
  CHANGES_DIR,
  NewerFormatError,
  type ChangeFile,
  type SharedFolderInfo,
} from './layout';
import { MARKER_MS, NotHereYetError, type MarkerReads } from './markers';
import { FollowUp } from './followUp';
import {
  hasFiles,
  headOnDisk,
  listingOf,
  sameListing,
  settled,
  type Listing,
} from './listing';
import { readRecord, writeRecord } from './record';
import { Redo } from './redo';
import { Telling, type Begun, type Folder } from './telling';
import {
  countTimeouts,
  LOOK_MS,
  longWaits,
  nextTry,
  pausedUntil,
} from './waits';
import { gitDirOf, refuseHeld, scrubUnfinished } from './scrubMarker';
import { folderOfBrain } from './teams';
import { afterWorkingDay } from './workingDay';

export { MAX_REDO } from './redo';
export { LOOK_MS, WAIT_SAY_MS } from './waits';
const SEND_DELAY_MS = 2000;

export type FolderSyncDeps = Omit<
  BrainSyncDeps,
  'signInEnded' | 'scanUnsent' | 'pushDelayMs'
> & {
  oneDrive: () => Promise<Pick<OneDriveState, 'running'>>;
  /** Whether OneDrive syncs a folder (`syncedBy`); absent in tests: it does. */
  synced?: (folder: string) => Promise<boolean>;
  /** The app's one reader of markers: a read that hangs is not started again by somebody else. */
  markers: MarkerReads;
  markerMs?: number;
  /** The brain's scratch folder, outside the brain and the shared folder. */
  workDir: (brainId: string) => string;
  /** The person's name on the brain's commits. */
  personName: (brainId: string) => string;
  lookMs?: number;
};

/** What the last sync of a brain left: a look compares with it, and asks git nothing when all is the same. */
type Last = {
  listing: Listing | null;
  head: string | null;
  /** No sync until the folder changes: it is gone, another brain's or a newer Shellie's (`head` null), or emptied. */
  stuck: boolean;
  /** The status as it is when OneDrive runs; null: OneDrive has no say in it. */
  status: 'ok' | 'pending' | null;
  waiting: SyncResult['waiting'];
  /** When (milliseconds) a sync is worth it though nothing changed. */
  again: number;
  /** Whether a scrub was unfinished then. */
  scrub: boolean;
  /** When outside edits were last looked for. */
  lookedAt: number;
};

/** The folder is there but somebody emptied it: how many files are gone, and whether the brain is held besides. */
type Emptied = {
  missing: number;
  head: string;
  held: BrainSharing['heldReason'];
  heldFile: string | null;
};

type Asked = { lockHeld?: boolean; byHand?: boolean };

export class FolderSync {
  private readonly now: () => Date;
  /** One sync at a time per brain. */
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly last = new Map<string, Last>();
  /** Per brain its git dir, and the one its worktrees share; known once it was made ready in this run of the app. */
  private readonly gitDirs = new Map<string, { own: string; common: string }>();
  private readonly roots = new Map<string, string>();
  private readonly scannedClean = new Map<string, Set<string>>();
  private readonly redo: Redo;
  private readonly follow: FollowUp;
  private readonly tell: Telling;
  private stopping = new AbortController();

  constructor(private readonly d: FolderSyncDeps) {
    this.now = d.now ?? (() => new Date());
    this.redo = new Redo(d.git, d.runner);
    this.follow = new FollowUp(d, this.redo, this.now);
    this.tell = new Telling(d, this.now);
  }

  /** The brain when it is shared through a Teams folder and live. */
  private shared(id: string): { dir: string; folder: Folder; b: Brain } | null {
    const b = this.d.brains.get(id);
    const folder = b?.sharing?.folder;
    if (!b || b.archived || !isFolderHome(b.sharing) || !folder) return null;
    return { dir: b.path, folder, b };
  }

  /**
   * The brain as the exchange takes it; null when it is not in a Teams folder. `root` is empty until a sync read the
   * folder's marker, and the exchange then refuses to sync.
   */
  folderBrain(id: string): FolderBrain | null {
    const s = this.shared(id);
    return (
      s && {
        git: this.d.git,
        dir: s.dir,
        folder: s.folder.path,
        work: this.d.workDir(id),
        installDir: s.folder.installDir,
        root: this.roots.get(id) ?? '',
      }
    );
  }

  private serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.chains.get(id) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(id, tail);
    void tail.then(() => {
      if (this.chains.get(id) === tail) this.chains.delete(id);
    });
    return run;
  }

  /**
   * Syncs when there is something to do. Skipped while a job holds the brain, unless the caller is that job
   * (`lockHeld`). `byHand`: the person's Sync now, which syncs always and tries the files that are left alone
   * otherwise. Never throws.
   */
  pull(id: string, o: Asked = {}): Promise<void> {
    return this.serial(id, () => this.turn(id, o)).catch((e: unknown) =>
      console.error('[brain] folder sync', errorMessage(e)),
    );
  }

  /** The same as `pull`: a sync sends and reads. */
  push(id: string, o: { byHand?: boolean } = {}): Promise<void> {
    return this.pull(id, o);
  }

  /** A folder brain has no fold: what was sent cannot be taken back, and what was not is the scrub's. */
  squashUnsent(_id: string): Promise<boolean> {
    return Promise.resolve(false);
  }

  /** After git writes to a brain folder: a folder brain syncs once the writes have been quiet for a moment. */
  afterGit(dir: string): void {
    const b = this.d.brains
      .list()
      .find((x) => samePath(x.path, dir) && this.shared(x.id));
    if (b) this.soon(b.id);
  }

  private soon(id: string) {
    clearTimeout(this.timers.get(id));
    if (this.stopping.signal.aborted) return;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.push(id);
      }, SEND_DELAY_MS),
    );
  }

  /** Looks at every folder brain now, one after another, then every `lookMs`. The stop also ends a read in flight. */
  start(): () => void {
    if (this.stopping.signal.aborted) this.stopping = new AbortController();
    let busy = false;
    const all = async () => {
      if (busy) return;
      busy = true;
      for (const b of this.d.brains.list())
        if (this.shared(b.id)) await this.pull(b.id);
      busy = false;
    };
    void all();
    const timer = setInterval(() => void all(), this.d.lookMs ?? LOOK_MS);
    return () => {
      clearInterval(timer);
      for (const t of this.timers.values()) clearTimeout(t);
      this.timers.clear();
      this.stopping.abort();
    };
  }

  /** Puts the whole brain in its folder again after somebody emptied it, then syncs. Only when the person asks. */
  fillAgain(id: string): Promise<void> {
    return this.serial(id, async () => {
      const s = this.shared(id);
      if (!s)
        throw new Error('This brain is not shared through a Teams folder');
      await refuseHeld(this.d.git, s.b);
      const found = await this.marker(id, s.folder);
      if (found === 'newer')
        throw new Error("A colleague's Shellie is newer: update Shellie.");
      const b = this.folderBrain(id);
      if (found === 'noFolder' || !b)
        throw new Error("Can't find the Teams folder of this brain.");
      await fillAgain(b, found).catch((e: unknown) => {
        console.error('[brain] fill again', errorMessage(e));
        throw plainError(e, whoseTrouble(e, s.dir));
      });
      await this.tell.patch(id, {}, { missing: 0 }).catch((e: unknown) => {
        throw plainError(e, OWN_FOLDER);
      });
      await this.turn(id, { byHand: true });
    });
  }

  /**
   * The person says where the brain's folder is now (it, or the channel's folder it is in): stored when it is this
   * brain's, then synced. Rejects with why not, and nothing changed.
   */
  relink(id: string, picked: string): Promise<void> {
    return this.serial(id, async () => {
      const s = this.shared(id);
      if (!s)
        throw new Error('This brain is not shared through a Teams folder');
      const at = await folderOfBrain(
        this.d.markers,
        picked,
        s.folder.id,
        this.d.markerMs ?? MARKER_MS,
      );
      const synced = (await this.d.synced?.(at)) ?? true;
      // what was seen of the old place says nothing of this one
      this.last.delete(id);
      await this.tell
        .patch(
          id,
          // a job may keep the sync below from running: it is found, whatever comes
          this.d.brains.get(id)?.sharing?.status === 'noFolder'
            ? { status: 'pending' }
            : {},
          { path: at, synced },
        )
        .catch((e: unknown) => {
          throw plainError(e, OWN_FOLDER);
        });
      await this.turn(id, { byHand: true });
    });
  }

  /** The person saw the lost jobs that were not run again: those are forgotten, one counted meanwhile is not. */
  dismissLeft(id: string): Promise<void> {
    const seen = this.shared(id)?.folder.left ?? 0;
    return this.serial(id, async () => {
      const left = this.shared(id)?.folder.left ?? 0;
      await this.tell
        .patch(id, {}, { left: Math.max(0, left - seen) })
        .catch((e: unknown) => {
          throw plainError(e, OWN_FOLDER);
        });
    });
  }

  /**
   * A job of the runner ended: when it made up for a loss, that loss is closed, or started again later. Call it
   * synchronously from the runner's `afterJob`, with that very job, for every one that is done, failed or stopped: how
   * it ended is read before this returns, so a sync already waiting knows it too. Never throws.
   */
  async jobEnded(job: BrainJob): Promise<void> {
    const id = job.brainId;
    if (!this.redo.note(job)) return;
    await this.serial(id, async () => {
      const s = this.shared(id);
      if (!s) return;
      const r = await this.redo.ended(s.dir, job.id);
      if (r === 'left') await this.addLeft(id, 1);
      if (r === 'closed' || r === 'left') this.soon(id);
      const last = this.last.get(id);
      // not at once: what made it fail is likely still so
      if ((r === 'again' || r === 'later') && last)
        last.again = Math.min(last.again, this.now().getTime() + TICK_MS);
    }).catch((e: unknown) =>
      console.error('[brain] end of a lost job', errorMessage(e)),
    );
  }

  /** One look, and a sync when it is worth one. */
  private async turn(id: string, o: Asked): Promise<void> {
    const s = this.shared(id);
    if (!s || this.stopping.signal.aborted) return;
    const asked = {
      startedAt: this.now().toISOString(),
      byHand: o.byHand ?? false,
    };
    const failed = (e: unknown) => this.fail(id, s.dir, e, asked);
    if (o.lockHeld)
      try {
        await this.redo.begun(id, s.dir);
      } catch (e) {
        return failed(e);
      }
    // A job of this runner holds the brain (even past the lock's stale hour): it syncs itself before it starts.
    else if (this.d.runner().running(id)) return;

    const last = this.last.get(id);
    const todo =
      last && !o.byHand ? await this.worth(id, s.folder, last) : 'sync';
    if (todo === 'nothing') return;
    if (todo === 'look' && o.lockHeld) return;
    const work = async () => {
      await this.prepare(id, s.dir);
      // A job committed them itself, before it asked.
      if (!o.lockHeld) await this.commitOutside(id, s.dir);
      if (todo === 'look' && last) {
        last.lookedAt = this.now().getTime();
        await this.follow.pickUp(id, s.dir);
        if ((await this.headNow(id, s.dir)) === last.head) return;
      }
      await this.sync(id, s.folder, o);
    };
    const run = () => work().catch(failed);
    // Another process' job holds the brain when the lock is taken: the next look tries again.
    if (o.lockHeld) await run();
    else
      await withBrainLock(s.dir, run, { now: this.now, busy: () => undefined });
  }

  /**
   * Whether a sync has something to do, without git: `look` when only edits made by hand may wait to be committed
   * (every 15 minutes). Meanwhile the status follows OneDrive and the waiting files.
   */
  private async worth(
    id: string,
    folder: Folder,
    last: Last,
  ): Promise<'sync' | 'look' | 'nothing'> {
    if (!sameListing(await listingOf(folder.path), last.listing)) return 'sync';
    const dir = this.d.brains.get(id)?.path ?? '';
    if (last.stuck) {
      // emptied: whether the brain is held besides can change
      if (
        last.head !== null &&
        ((await this.headNow(id, dir)) !== last.head ||
          (await this.scrubOpen(id)) !== last.scrub ||
          this.now().getTime() >= last.again)
      )
        return 'sync';
      if (last.status)
        await this.tell.patch(id, {
          status: await this.tell.statusOf(last.status),
        });
      return 'nothing';
    }
    const now = this.now();
    if (
      (await this.headNow(id, dir)) !== last.head ||
      (await this.scrubOpen(id)) !== last.scrub ||
      now.getTime() >= last.again
    )
      return 'sync';
    await this.tell.patch(
      id,
      last.status ? { status: await this.tell.statusOf(last.status) } : {},
      { waiting: longWaits(last.waiting, now) },
    );
    return now.getTime() - last.lookedAt >= TICK_MS ? 'look' : 'nothing';
  }

  /** Whether a scrub of the brain broke off: then nothing is sent. Known once the brain was made ready. */
  private async scrubOpen(id: string): Promise<boolean> {
    const gitDir = this.gitDirs.get(id)?.own;
    return !!gitDir && (await scrubUnfinished(gitDir));
  }

  private async headNow(id: string, dir: string): Promise<string | null> {
    const gitDir = this.gitDirs.get(id)?.own;
    return (
      (gitDir && (await headOnDisk(gitDir))) ||
      (await headOf(this.d.git, dir).catch(() => null))
    );
  }

  /**
   * Commits edits made outside a job, only when a file that is committed this way changed: committing rebuilds index.md,
   * and two laptops that write it differently (another version, a page one of them ignores) would otherwise answer each
   * other for ever over a file nobody commits.
   */
  private async commitOutside(id: string, dir: string): Promise<void> {
    const changed = await this.d.git.run(dir, [
      '--no-optional-locks',
      'status',
      '--porcelain',
      '--',
      ...JOB_OUTPUT,
    ]);
    if (changed.trim()) await this.d.commitOutsideEdits(id);
  }

  /** Once per run of the app and brain: what an earlier run left half-done, and who commits here. */
  private async prepare(id: string, dir: string): Promise<void> {
    if (this.gitDirs.has(id)) return;
    const common = path.resolve(
      dir,
      (await this.d.git.run(dir, ['rev-parse', '--git-common-dir'])).trim(),
    );
    const own = await gitDirOf(this.d.git, dir);
    await clearOldPacks(common, this.now());
    // a loss is redone on the machine whose commits carry its id
    if (this.d.installId)
      await setCommitIdentity(
        this.d.git,
        dir,
        this.d.installId,
        this.d.personName(id),
      );
    this.gitDirs.set(id, { own, common });
  }

  /**
   * The folder's marker when it is there and this brain's; remembers the root it names. A marker that is there but
   * cannot be read now, or not in time, throws: that passes, and is no reason to say the folder is gone.
   */
  private async marker(
    id: string,
    folder: Folder,
  ): Promise<SharedFolderInfo | 'noFolder' | 'newer'> {
    try {
      const m = await this.d.markers.read(
        folder.path,
        this.d.markerMs ?? MARKER_MS,
        { first: true },
      );
      if (m?.id !== folder.id) return 'noFolder';
      this.roots.set(id, m.root);
      return m;
    } catch (e) {
      if (e instanceof NewerFormatError) return 'newer';
      throw e;
    }
  }

  private async sync(id: string, folder: Folder, o: Asked): Promise<void> {
    const startedAt = this.now().toISOString();
    const byHand = o.byHand ?? false;
    const before = await listingOf(folder.path);
    const found = await this.marker(id, folder);
    const b = this.folderBrain(id);
    if (!b) return;
    const { git, dir } = b;
    if (typeof found === 'string')
      return this.stuck(id, found, before, { startedAt, byHand });
    const given = await this.redo.tidy(id, dir);
    if (given) await this.addLeft(id, given);
    const record = await readRecord(git, dir);
    const now = this.now();
    const from = await headOf(git, dir);
    const tooBig = new Set<string>();
    const clean = this.scannedClean.get(id) ?? new Set<string>();
    this.scannedClean.set(id, clean);
    let hit: string | null = null;
    let scrub = await this.scrubOpen(id);
    const scan = mayStillSendOf(dir, clean, (file) => (hit = file));
    const why = () => (scrub ? 'scrub' : hit === null ? 'unchecked' : 'secret');
    // Somebody emptied it: never written to until the person asks to fill it again.
    if (before && !hasFiles(before)) {
      const held = scrub || !(await mayBeSent(b, scan));
      return this.stuck(
        id,
        'noFolder',
        before,
        { startedAt, byHand },
        {
          missing: Math.max(1, record.read.length),
          head: from,
          held: held ? why() : null,
          heldFile: held ? hit : null,
        },
      );
    }
    const r = await syncFolder(b, {
      me: { installId: this.d.installId ?? '', keeper: this.isKeeper(id) },
      now,
      marker: found,
      // asked each time: a scrub can have begun since
      mayStillSend: async (range) => {
        scrub ||= await this.scrubOpen(id);
        return !scrub && (await scan(range));
      },
      signal: this.stopping.signal,
      skip: async (f: ChangeFile) => {
        if (byHand) return false;
        if (now.getTime() < pausedUntil(record.timedOut[f.rel], now))
          return true;
        const file = path.join(b.folder, CHANGES_DIR, f.rel);
        const size = (await fs.stat(file).catch(() => null))?.size ?? 0;
        if (size <= MAX_FILE_BYTES) return false;
        tooBig.add(f.rel);
        return true;
      },
    });
    // git leaves half a pack for each file it was stopped in
    const gitDir = this.gitDirs.get(id);
    if (r.timedOut.length && gitDir)
      await clearOldPacks(gitDir.common, this.now());
    // What was scanned has been sent: it is never unsent again.
    if (r.outcome !== 'held') this.scannedClean.delete(id);
    const follow =
      r.outcome === 'ok'
        ? await this.follow.run(id, b, from, r)
        : { left: 0, ok: true };
    // the commit that closed their losses goes out too
    if (follow.left) {
      await this.addLeft(id, follow.left);
      this.soon(id);
    }
    // after what follows: trouble with the record must not cost a note its capture
    const timedOut = countTimeouts(record.timedOut, r, now);
    const after = await readRecord(git, dir);
    await writeRecord(git, dir, { ...after, timedOut });

    // also with nothing to send now: what comes next is held
    const held = r.outcome === 'held' || scrub;
    const unsent = held ? 0 : (await unsentOf(b)).length;
    const status = unsent ? 'pending' : 'ok';
    const shown = held ? 'held' : await this.tell.statusOf(status);
    const at = now.toISOString();
    const listing = settled(before, await listingOf(b.folder), b.installDir);
    this.last.set(id, {
      listing,
      // a commit made since is not in it: the next look syncs
      head: r.outcome === 'ok' && r.line ? r.line : from,
      stuck: false,
      status: held ? null : status,
      waiting: r.waiting,
      again: nextTry(r, {
        now: this.now(),
        retry: !follow.ok || !!r.wholeError || this.redo.owes(id),
        unchecked: held && !scrub && hit === null,
        timedOut,
        tooBig,
        // asked again: a hand-over can have come in with this sync
        dueAt: this.isKeeper(id)
          ? Object.entries(after.seenLosses)
              .filter(([c]) => !after.started.includes(c))
              .map(([, seen]) => afterWorkingDay(new Date(seen)).getTime())
          : [],
      }),
      scrub,
      lookedAt: now.getTime(),
    });
    await this.tell.patch(
      id,
      {
        status: shown,
        heldFile: held ? hit : null,
        heldReason: held ? why() : null,
        ...(r.sent > 0 && { lastPushAt: at }),
        ...(r.read > 0 && { lastPullAt: at }),
      },
      {
        waiting: longWaits(r.waiting, now),
        dirtySince: r.outcome === 'dirty' ? (folder.dirtySince ?? at) : null,
        dirtyFile: r.dirtyFile ?? null,
        missing: r.missing,
        wholeError: r.wholeError ?? null,
        failedSince: null,
      },
    );
    this.tell.event(id, {
      outcome: held
        ? 'held'
        : r.outcome !== 'ok'
          ? r.outcome
          : shown === 'noOneDrive'
            ? 'noOneDrive'
            : r.sent
              ? 'sent'
              : r.read || r.moved
                ? 'read'
                : 'idle',
      waiting: r.waiting.length,
    });
    this.tell.ran(id, { startedAt, byHand }, r);
  }

  /**
   * The folder cannot be synced with: said, and nothing is done until its listing changes or the person asks.
   * `emptied`: the status says that its files are gone, not the folder, and first of all that the brain is held.
   */
  private async stuck(
    id: string,
    status: 'noFolder' | 'newer',
    listing: Listing | null,
    o: Begun,
    emptied?: Emptied,
  ): Promise<void> {
    const open = emptied && !emptied.held;
    this.last.set(id, {
      listing,
      head: emptied?.head ?? null,
      stuck: true,
      status: open ? 'pending' : null,
      waiting: [],
      // a secrets check that could not run is tried again
      again:
        emptied?.held === 'unchecked'
          ? this.now().getTime() + LOOK_MS
          : Infinity,
      scrub: emptied?.held === 'scrub',
      lookedAt: this.now().getTime(),
    });
    await this.tell.patch(
      id,
      emptied
        ? {
            status: emptied.held ? 'held' : await this.tell.statusOf('pending'),
            heldReason: emptied.held,
            heldFile: emptied.heldFile,
          }
        : { status },
      emptied ? { missing: emptied.missing } : {},
    );
    this.tell.event(id, { outcome: status, waiting: 0 });
    this.tell.failed(id, { startedAt: o.startedAt, byHand: o.byHand });
  }

  /** A sync that failed leaves the brain as it is, never reads as up to date, and is tried again after a while. */
  private async fail(
    id: string,
    dir: string,
    e: unknown,
    o: Begun,
  ): Promise<void> {
    // Stopped, not failed: the app quits.
    if (this.stopping.signal.aborted) return;
    console.error('[brain] folder sync failed', errorMessage(e));
    const s = this.shared(id);
    if (!s) return;
    const listing = await listingOf(s.folder.path);
    // The folder went away while it synced. A marker that just could not be read is not waited for again.
    const found =
      e instanceof NotHereYetError
        ? null
        : await this.marker(id, s.folder).catch(() => null);
    if (typeof found === 'string') return this.stuck(id, found, listing, o);
    this.last.set(id, {
      listing,
      head: await this.headNow(id, dir),
      stuck: false,
      status: null,
      waiting: [],
      again: this.now().getTime() + TICK_MS,
      scrub: await this.scrubOpen(id),
      lookedAt: this.now().getTime(),
    });
    await this.tell.patch(
      id,
      s.b.sharing?.status === 'held' ? {} : { status: 'pending' },
      { failedSince: s.folder.failedSince ?? this.now().toISOString() },
    );
    this.tell.event(id, {
      outcome: 'failed',
      waiting: s.folder.waiting.length,
    });
    this.tell.failed(id, { startedAt: o.startedAt, byHand: o.byHand });
  }

  /** Lost jobs that were not run again: the status counts them. */
  private async addLeft(id: string, n: number): Promise<void> {
    const left = this.shared(id)?.folder.left ?? 0;
    await this.tell.patch(id, {}, { left: left + n });
  }

  private isKeeper(id: string): boolean {
    const b = this.d.brains.get(id);
    return !!b && !!this.d.installId && isAutomatic(b, this.d.installId);
  }
}
