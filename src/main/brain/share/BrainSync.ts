/**
 * Keeps a shared brain's folder in step with its server repo (the shared-brains spec, "Sync"): pull before jobs and
 * every 15 minutes, push after every brain commit, hold a push that would send a secret, and queue again the jobs
 * whose output lost a clash with a colleague's change. Only fetches, merges and adds commits; the one exception is
 * `squashUnsent`, which folds commits that never left the machine into one after a scrub.
 */
import fs from 'node:fs/promises';
import { errorMessage } from '../../../shared/errors';
import { AZURE_DIR } from '../../../shared/brainAzure';
import type { Brain, BrainSharing } from '../../../shared/brain';
import type { TelemetryProps } from '../../../shared/telemetry';
import { dayKey } from '../../../shared/time';
import { samePath } from '../../paths';
import { GitAuthError, type GitClient } from '../../services/GitClient';
import { PENDING } from '../bookPass';
import { SQUASH_MESSAGE, type JobRef } from '../brainCommits';
import type { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import type { BrainJobRunner } from '../jobs';
import { TICK_MS } from '../scheduler';
import { absPath } from '../paths';
import { READS_RECORD } from '../reads';
import { recordRun, type RunRecorder } from '../runRecorder';
import { withBrainLock } from '../state';
import {
  captureNotes,
  copySharedFacts,
  enqueueAgain,
  pickUpUncaptured,
  sameJob,
} from './afterSync';
import {
  headOf,
  isRecord,
  jobOutputChanged,
  linksAsText,
  mapReadCommits,
  parseJsonOrNull,
  SERVER,
  serverBase,
  unsentCount,
  unsentRange,
  withPrivateIndex,
} from './gitUtil';
import { mergeServer } from './merge';
import { gitDirOnDisk, headOnDisk, inStepOnDisk, noRefOnDisk } from './onDisk';
import { unsentSecretFile } from './secretScan';
import { hostKind } from '../../../shared/brainShare';

export const RAN_AGAIN =
  'Ran again: a colleague changed the brain at the same time';
/** A job runs again at most this many times after a clash; the next clash fails it (two runs that both clashed). */
const MAX_REPLAYS = 1;
const PUSH_DELAY_MS = 2000;
/** The brain's history from before it was shared (`shareBrain`), dropped after the first successful pull. */
export const PRE_SHARE_REF = 'refs/shellie/pre-share';

export type SyncRunner = Pick<
  BrainJobRunner,
  'enqueue' | 'jobs' | 'running' | 'fail' | 'release'
>;

export type BrainSyncDeps = {
  brains: BrainStore;
  git: GitClient;
  runner: () => SyncRunner;
  /** Tells the windows the brain changed (`brain:changed`). */
  changed: (brainId: string) => void;
  /** Commits edits made outside a job (`commitJobOutput` with OUTSIDE_EDIT_MESSAGE), so a merge runs on a clean tree. */
  commitOutsideEdits: (brainId: string) => Promise<void>;
  /** This install's id: the keeper picks up colleagues' sources left uncaptured. Absent: never the keeper. */
  installId?: string;
  /**
   * Asked when a brain's sync starts failing on the server (refused, or its repo not reached): whether the
   * brain's sign-in itself ended. Null: this kind of sign-in cannot tell, or it could not be asked. Absent: never
   * asked. An ended sign-in is the reason whatever git made of it, so the brain then reads `unauthorized`.
   */
  signInEnded?: (brain: Brain) => Promise<boolean | null>;
  /** Telemetry: one `brain.sync` per pull or push that merged, sent, held or failed on the server. Absent: none. */
  event?: (name: string, props?: TelemetryProps) => void;
  /** The brain's run log (createRunRecorder): a pull or push that moved commits, or failed. Absent: none. */
  runs?: Pick<RunRecorder, 'record'>;
  now?: () => Date;
  pushDelayMs?: number;
  tickMs?: number;
  /** The secrets scan of the unsent commits (`unsentSecretFile`; tests pass one that fails or races). */
  scanUnsent?: typeof unsentSecretFile;
};

const rejected = (e: unknown) =>
  /\[rejected\]|non-fast-forward|fetch first/i.test(errorMessage(e));

/** A fetch or push that failed: the server, the network or the sign-in, not the brain folder. */
class ServerError extends Error {
  constructor(readonly error: unknown) {
    super(errorMessage(error));
  }
}

/** Runs a fetch or push; its failure becomes a ServerError, a sign-in one stays a GitAuthError. */
const server = <T>(p: Promise<T>): Promise<T> =>
  p.catch((e: unknown) => {
    throw e instanceof GitAuthError ? e : new ServerError(e);
  });

/**
 * What a pull or push did, for `brain.sync`: `replays` is how many jobs that lost a clash were queued again. `sent`:
 * the commits a push sent, as counted before it sent them.
 */
type SyncOutcome = {
  outcome: 'pushed' | 'merged' | 'held';
  replays: number;
  sent?: number;
};

/** The status a failed sync leaves: a sign-in the server refused, a push it still refuses, or no server at all. */
function failureStatus(e: unknown): BrainSharing['status'] | null {
  if (e instanceof GitAuthError) return 'unauthorized';
  if (!(e instanceof ServerError)) return null;
  return rejected(e) ? 'pending' : 'unreachable';
}

export class BrainSync {
  private readonly now: () => Date;
  /** One pull or push at a time per brain. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly pushTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  /** Per brain and direction (`<id> pull`), the local day its failed sync was logged: once a day, while it keeps failing. */
  private readonly failedOn = new Map<string, string>();
  /** Per brain, the unsent commits the secrets scan already found clean: a later push scans only new ones. */
  private readonly scannedClean = new Map<string, Set<string>>();
  /** Per brain folder, the HEAD at which a look for outside edits found nothing to commit, index.md included. */
  private readonly tidyAt = new Map<string, string>();

  constructor(private readonly d: BrainSyncDeps) {
    this.now = d.now ?? (() => new Date());
  }

  /** The brain when it is shared through git and live; a Teams folder brain is not this class's to sync. */
  private shared(id: string): Brain | null {
    const b = this.d.brains.get(id);
    return b?.sharing && b.sharing.home !== 'folder' && !b.archived ? b : null;
  }

  private serial(id: string, fn: () => Promise<void>): Promise<void> {
    const run = (this.chains.get(id) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(id, tail);
    void tail.then(() => {
      if (this.chains.get(id) === tail) this.chains.delete(id);
    });
    return run;
  }

  private async patch(id: string, change: Partial<BrainSharing>) {
    const sharing = this.d.brains.get(id)?.sharing;
    if (!sharing) return;
    // Only a sync the server took ends the note that the sign-in ended: "can't reach" and "held" know nothing of it.
    if (change.status === 'ok' && sharing.signInEnded !== undefined)
      change = { ...change, signInEnded: false };
    const keys = Object.keys(change) as (keyof BrainSharing)[];
    if (keys.every((k) => sharing[k] === change[k])) return;
    await this.d.brains.patch(id, { sharing: { ...sharing, ...change } });
    this.d.changed(id);
  }

  private async fail(id: string, e: unknown) {
    console.error('[brain] sync failed', errorMessage(e));
    // A merge that could not run leaves the status: it says how the server is, and the next pull tries again.
    const status = failureStatus(e);
    if (status === 'unreachable' || status === 'unauthorized')
      this.report(id, { outcome: status, replays: 0 });
    if (!status) return;
    const brain = this.d.brains.get(id);
    const was = brain?.sharing;
    // Asked once per turn for the worse, not on every tick of a server that stays away; an ended one stays ended.
    const ask =
      (status === 'unauthorized' || status === 'unreachable') &&
      was?.signInEnded !== true &&
      was?.status !== status;
    const ended =
      ask && brain && this.d.signInEnded
        ? await this.d.signInEnded(brain).catch(() => null)
        : null;
    // An ended sign-in is the reason, whatever git made of it: the person signs in again.
    const gone =
      ended === true || (ended === null && was?.signInEnded === true);
    await this.patch(id, {
      status: gone ? 'unauthorized' : status,
      ...(ended === null ? {} : { signInEnded: ended }),
    }).catch(() => undefined);
  }

  /** One `brain.sync` event: no names, paths or URLs. */
  private report(
    id: string,
    r: {
      outcome: SyncOutcome['outcome'] | 'unreachable' | 'unauthorized';
      replays: number;
    },
  ) {
    const sharing = this.d.brains.get(id)?.sharing;
    this.d.event?.('brain.sync', {
      ...(sharing && {
        home: sharing.home,
        host: hostKind(sharing.remoteUrl),
      }),
      outcome: r.outcome,
      replays: r.replays,
    });
  }

  /**
   * A pull or push in the brain's run log: one that moved commits, or failed. A pull counts one received, whatever
   * it merged: counting the commits would ask git once more on every pull. A failure is logged once per local day
   * and direction (a server away all day would add one every tick), under an id of that day, so a restart the same
   * day still reads as one run.
   */
  private logRun(
    id: string,
    startedAt: string,
    kind: 'pull' | 'push',
    r: SyncOutcome | 'failed',
    byHand: boolean,
  ) {
    const failed = r === 'failed';
    if (!failed && r.outcome === 'held') return;
    let runId: string | undefined;
    if (failed) {
      const day = dayKey(this.now());
      const key = `${id} ${kind}`;
      if (this.failedOn.get(key) === day) return;
      this.failedOn.set(key, day);
      runId = `team-${kind}-failed-${id}-${day}`;
    }
    recordRun(this.d.runs, {
      id: runId,
      brainId: id,
      channel: 'team',
      outcome: failed ? 'failed' : 'changed',
      startedAt,
      byHand,
      counts: failed
        ? {}
        : kind === 'pull'
          ? { received: 1 }
          : { sent: r.sent ?? 1 },
    });
  }

  /** Runs a pull or push after the brain's earlier ones; reports what it did, and never throws. */
  private guarded(
    id: string,
    kind: 'pull' | 'push',
    byHand: boolean,
    work: () => Promise<SyncOutcome | null>,
  ): Promise<void> {
    return this.serial(id, () => {
      const startedAt = this.now().toISOString();
      return work().then(
        (r) => {
          if (!r) return;
          this.report(id, r);
          this.logRun(id, startedAt, kind, r, byHand);
        },
        (e: unknown) => {
          this.logRun(id, startedAt, kind, 'failed', byHand);
          return this.fail(id, e);
        },
      );
    });
  }

  /**
   * Fetches and merges the server's changes, queues again the jobs that lost a clash, and (on the keeper) captures
   * colleagues' sources left uncaptured. Skipped while a job holds the brain lock, unless the caller is that job
   * (`lockHeld`). Never throws: a sync error never blocks local work. `byHand`: the person's Sync now (the run log).
   */
  pull(
    id: string,
    o: { lockHeld?: boolean; byHand?: boolean } = {},
  ): Promise<void> {
    return this.guarded(id, 'pull', o.byHand ?? false, () =>
      this.pullNow(id, o.lockHeld ?? false),
    );
  }

  /**
   * Sends the commits the server lacks, unless their added text holds a possible secret. Never throws. `byHand`: the
   * person's Sync now (the run log).
   */
  push(id: string, o: { byHand?: boolean } = {}): Promise<void> {
    return this.guarded(id, 'push', o.byHand ?? false, () => this.pushNow(id));
  }

  /** After git writes to a brain folder: a shared brain pushes once the writes have been quiet for the debounce. */
  afterGit(dir: string): void {
    const b = this.d.brains
      .list()
      .find((x) => samePath(x.path, dir) && this.shared(x.id));
    if (!b) return;
    const id = b.id;
    clearTimeout(this.pushTimers.get(id));
    this.pushTimers.set(
      id,
      setTimeout(() => {
        this.pushTimers.delete(id);
        void this.push(id);
      }, this.d.pushDelayMs ?? PUSH_DELAY_MS),
    );
  }

  /** Pulls every shared brain now, one after another, then every tick while its jobs are idle. Returns the stop. */
  start(): () => void {
    const all = async (skipBusy: boolean) => {
      for (const b of this.d.brains.list()) {
        if (!this.shared(b.id)) continue;
        if (skipBusy && this.d.runner().running(b.id)) continue;
        await this.pull(b.id);
      }
    };
    void all(false);
    const timer = setInterval(() => all(true), this.d.tickMs ?? TICK_MS);
    return () => {
      clearInterval(timer);
      for (const t of this.pushTimers.values()) clearTimeout(t);
      this.pushTimers.clear();
    };
  }

  /** Null when skipped or when the server had nothing new. */
  private async pullNow(
    id: string,
    lockHeld: boolean,
  ): Promise<SyncOutcome | null> {
    const b = this.shared(id);
    if (!b) return null;
    const dir = b.path;
    if (lockHeld) return this.merge(id, dir);
    // A job of this runner holds the brain (even past the lock's stale hour): it pulls itself before it starts.
    if (this.d.runner().running(id)) return null;
    // A job of another process holds the brain.
    return withBrainLock(
      dir,
      async () => {
        // A job's own pull comes after beforeJob committed them; any other pull commits them here.
        await this.commitOutside(id, dir);
        return this.merge(id, dir);
      },
      { now: this.now, busy: () => null },
    );
  }

  /**
   * Commits outside edits. While HEAD is where an earlier look committed nothing and no such file changed, another one
   * would find the same: one git process instead of reading every page and three.
   */
  private async commitOutside(id: string, dir: string): Promise<void> {
    const head = async () => {
      const gitDir = await gitDirOnDisk(dir);
      return gitDir && headOnDisk(gitDir);
    };
    const before = await head();
    if (
      before &&
      this.tidyAt.get(dir) === before &&
      // index.md also lists the Azure overviews
      !(await jobOutputChanged(this.d.git, dir, [
        AZURE_DIR,
        'brain/azure.json',
      ]))
    )
      return;
    await this.d.commitOutsideEdits(id);
    if (before && (await head()) === before) this.tidyAt.set(dir, before);
    else this.tidyAt.delete(dir);
  }

  /** The pull itself: fetch, merge, and what follows from the merge. */
  private async merge(id: string, dir: string): Promise<SyncOutcome | null> {
    const git = this.d.git;
    await server(git.fetch(dir, SERVER, { unattended: true }));
    // Nothing new and nothing unsent, most of the time: said by the ref files, without git. A held brain takes the long
    // way, whose git turn starts the push that clears the hold; so does one with its history from before the share.
    if (
      this.d.brains.get(id)?.sharing?.status !== 'held' &&
      (await inStepOnDisk(dir)) &&
      !(await hasPreShare(dir))
    ) {
      await copySharedFacts(this.d, id, dir);
      await pickUpUncaptured(this.d, id, dir, this.now());
      await this.patch(id, {
        lastPullAt: this.now().toISOString(),
        status: 'ok',
      });
      return null;
    }
    const r = await withBrainGit(dir, async () => {
      await linksAsText(git, dir);
      const merged = await mergeServer(git, dir, SERVER, this.now());
      // The history from before the share is no longer needed once a pull went through.
      if (await git.commitExists(dir, PRE_SHARE_REF))
        await git
          .run(dir, ['update-ref', '-d', PRE_SHARE_REF])
          .catch(() => undefined);
      return merged;
    });
    await copySharedFacts(this.d, id, dir);
    const replays = this.runAgain(id, r.rerun);
    captureNotes(this.d.runner(), id, r.notes);
    await pickUpUncaptured(this.d, id, dir, this.now());
    const status = this.d.brains.get(id)?.sharing?.status;
    await this.patch(id, {
      lastPullAt: this.now().toISOString(),
      status:
        status === 'held'
          ? 'held'
          : (await unsentCount(git, dir)) > 0
            ? 'pending'
            : 'ok',
    });
    return r.merged ? { outcome: 'merged', replays } : null;
  }

  /**
   * Each job whose output lost a clash goes back to the front of the queue, or fails after its second run again.
   * Returns how many were queued again.
   */
  private runAgain(id: string, refs: JobRef[]): number {
    const runner = this.d.runner();
    let queued = 0;
    for (const ref of refs) {
      const last = runner.jobs(id).find((j) => sameJob(j, ref));
      // Queued or running already: it runs on the merged brain.
      if (last && PENDING.has(last.status)) continue;
      const replays = last?.replays ?? 0;
      if (replays >= MAX_REPLAYS) {
        if (last) runner.fail(id, last.id, RAN_AGAIN);
        continue;
      }
      enqueueAgain(runner, id, ref, last, replays + 1);
      queued++;
    }
    return queued;
  }

  /** Null when nothing waited to be sent. */
  private async pushNow(id: string): Promise<SyncOutcome | null> {
    const b = this.shared(id);
    if (!b) return null;
    const dir = b.path;
    const git = this.d.git;
    // Nothing waits: no push to hold or to send.
    const nothing = async () => {
      const status = this.d.brains.get(id)?.sharing?.status;
      if (status === 'held' || status === 'pending')
        await this.patch(id, {
          status: 'ok',
          heldFile: null,
          heldReason: null,
        });
      return null;
    };
    // Every git turn of the brain ends here, also one that committed nothing: the ref files say so without git.
    if (await inStepOnDisk(dir)) return nothing();
    // One commit id for the check, the scan and the push: a commit made meanwhile waits for the next push.
    let sha = await headOf(git, dir);
    let base = await serverBase(git, dir);
    const sent = await unsentCount(git, dir, sha, base);
    if (!sent) return nothing();
    const held: SyncOutcome = { outcome: 'held', replays: 0 };
    if (await this.hold(id, dir, unsentRange(base, sha))) return held;
    let replays = 0;
    const send = (c: string) =>
      server(git.push(dir, 'origin', `${c}:refs/heads/main`));
    try {
      await send(sha);
    } catch (e) {
      if (!(e instanceof ServerError) || !rejected(e)) throw e;
      // Someone pushed first: merge their changes, then send ours on top, once.
      replays = (await this.pullNow(id, false))?.replays ?? 0;
      sha = await headOf(git, dir);
      base = await serverBase(git, dir);
      if (await this.hold(id, dir, unsentRange(base, sha)))
        return { ...held, replays };
      await send(sha);
    }
    // What was scanned has been sent: it is never unsent again.
    this.scannedClean.delete(id);
    await this.patch(id, {
      status: 'ok',
      heldFile: null,
      heldReason: null,
      lastPushAt: this.now().toISOString(),
    });
    return { outcome: 'pushed', replays, sent };
  }

  /**
   * After a scrub of a held brain: the commits the server lacks become one commit of the tree as it is now, on top of
   * the last server commit the brain already holds (the merge base, so no colleague's change is undone), and the secret
   * an earlier one added never leaves the machine. Records that named a folded commit (`lastSyncCommit`, a long read's
   * `commit`) move to that server commit, inside the fold, so `/sync` and the long reads read the folded changes again.
   * Never while a job runs or holds the lock. True when it folded.
   */
  async squashUnsent(id: string): Promise<boolean> {
    const b = this.shared(id);
    if (!b || this.d.runner().running(id)) return false;
    const dir = b.path;
    return withBrainLock(dir, () => withBrainGit(dir, () => this.fold(dir)), {
      now: this.now,
      busy: () => false,
    });
  }

  private async fold(dir: string): Promise<boolean> {
    const git = this.d.git;
    const head = await headOf(git, dir);
    const parent =
      (await serverBase(git, dir)) === SERVER
        ? await git.mergeBase(dir, head, SERVER)
        : null;
    const folded = (
      await git.run(dir, ['rev-list', parent ? `${parent}..${head}` : head])
    )
      .split('\n')
      .filter(Boolean);
    if (!folded.length) return false;
    const records = await movedRecords(git, dir, head, folded, parent);
    // HEAD's tree with the records replaced, built in an index of its own: the person's staged work stays out.
    const tree = records.length
      ? await withPrivateIndex(
          git,
          dir,
          'shellie-fold-index',
          head,
          async (env, index) => {
            try {
              for (const r of records) {
                await fs.writeFile(`${index}.blob`, r.text, 'utf8');
                const blob = (
                  await git.run(dir, ['hash-object', '-w', `${index}.blob`])
                ).trim();
                await git.run(
                  dir,
                  ['update-index', '--cacheinfo', `100644,${blob},${r.path}`],
                  { env },
                );
              }
            } finally {
              await fs.rm(`${index}.blob`, { force: true });
            }
          },
        )
      : (await git.run(dir, ['rev-parse', `${head}^{tree}`])).trim();
    const squash = (
      await git.run(dir, [
        'commit-tree',
        tree,
        ...(parent ? ['-p', parent] : []),
        '-m',
        SQUASH_MESSAGE,
      ])
    ).trim();
    await git.run(dir, ['reset', '-q', '--soft', squash]);
    if (records.length) {
      await git.run(dir, ['reset', '-q', '--', ...records.map((r) => r.path)]);
      // The working copy follows, unless the person changed the file since.
      for (const r of records) {
        const file = absPath(dir, r.path);
        const now = await fs.readFile(file, 'utf8').catch(() => null);
        if (now === r.before) await fs.writeFile(file, r.text, 'utf8');
      }
    }
    return true;
  }

  /**
   * Holds the push when a commit in `range` (the commits the server lacks) adds a possible secret, or when the scan
   * could not run (the commits are never sent unscanned); true when held. Commits found clean are not scanned again.
   */
  private async hold(id: string, dir: string, range: string): Promise<boolean> {
    const clean = this.scannedClean.get(id) ?? new Set<string>();
    this.scannedClean.set(id, clean);
    let file: string | null;
    try {
      file = await (this.d.scanUnsent ?? unsentSecretFile)(dir, range, clean);
    } catch (e) {
      console.error('[brain] secrets scan failed', errorMessage(e));
      await this.patch(id, {
        status: 'held',
        heldFile: null,
        heldReason: 'unchecked',
      });
      return true;
    }
    if (!file) return false;
    await this.patch(id, {
      status: 'held',
      heldFile: file,
      heldReason: 'secret',
    });
    return true;
  }
}

/** Whether the brain may still have its history from before the share: only its ref files saying no is a no. */
async function hasPreShare(dir: string): Promise<boolean> {
  const gitDir = await gitDirOnDisk(dir);
  return !gitDir || !(await noRefOnDisk(gitDir, PRE_SHARE_REF));
}

/**
 * `brain/state.json` and `brain/reads.json` as HEAD has them, with `lastSyncCommit` and each long read's `commit` that
 * named a folded commit moved to `to` (null before the server has a main); only the files that changed.
 */
async function movedRecords(
  git: GitClient,
  dir: string,
  head: string,
  folded: string[],
  to: string | null,
): Promise<{ path: string; before: string; text: string }[]> {
  const isFolded = (c: unknown) =>
    typeof c === 'string' &&
    c.length >= 4 &&
    folded.some((f) => f.startsWith(c));
  const out: { path: string; before: string; text: string }[] = [];
  const edit = async (rel: string, change: (v: unknown) => boolean) => {
    const before = await git
      .run(dir, ['show', `${head}:${rel}`])
      .catch(() => null);
    if (before === null) return;
    const value = parseJsonOrNull(before);
    if (change(value))
      out.push({
        path: rel,
        before,
        text: `${JSON.stringify(value, null, 2)}\n`,
      });
  };
  await edit('brain/state.json', (v) => {
    if (!isRecord(v) || !isFolded(v.lastSyncCommit)) return false;
    v.lastSyncCommit = to;
    return true;
  });
  await edit(
    READS_RECORD,
    (v) => mapReadCommits(v, (c) => (isFolded(c) ? to : c)) === true,
  );
  return out;
}
