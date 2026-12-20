/** Change files that keep a folder brain waiting: when one is tried again, and what the status says of it. */
import type { BrainSharing } from '../../../../shared/brain';
import { TICK_MS } from '../../scheduler';
import type { SyncResult } from './exchange';
import type { FolderRecord } from './record';

/** How often the folder's listing is compared. */
export const LOOK_MS = 2 * 60 * 1000;
/** A file a colleague's is waited for longer than this is named in the status. */
export const WAIT_SAY_MS = 60 * 60 * 1000;
const FIRST_PAUSE_MS = 5 * 60 * 1000;
const MAX_PAUSE_MS = 6 * 60 * 60 * 1000;

type TimedOut = FolderRecord['timedOut'];
type Waiting = SyncResult['waiting'];

/**
 * Until when (milliseconds) a file that ran out of time is left alone: 5 minutes, twice as long each time, at most 6
 * hours. A try noted in the future (the clock was ahead then) pauses nothing.
 */
export function pausedUntil(
  t: TimedOut[string] | undefined,
  now: Date,
): number {
  if (!t || Date.parse(t.at) > now.getTime()) return 0;
  const pause = Math.min(FIRST_PAUSE_MS * 2 ** (t.tries - 1), MAX_PAUSE_MS);
  return (Date.parse(t.at) || 0) + pause;
}

/** The time-outs after a sync: those it met counted, those of files no longer waited for gone. */
export function countTimeouts(
  was: TimedOut,
  r: Pick<SyncResult, 'waiting' | 'timedOut'>,
  now: Date,
): TimedOut {
  const out: TimedOut = {};
  const met = new Set(r.timedOut.map((f) => f.rel));
  for (const { file } of r.waiting) {
    const before = was[file.rel];
    if (met.has(file.rel))
      out[file.rel] = {
        tries: (before?.tries ?? 0) + 1,
        at: now.toISOString(),
      };
    else if (before) out[file.rel] = before;
  }
  return out;
}

/** Whose files have been waited for too long, one entry per install, with the oldest: never a file's name. */
export function longWaits(
  waiting: Waiting,
  now: Date,
): NonNullable<BrainSharing['folder']>['waiting'] {
  const oldest = new Map<string, string>();
  for (const { file, since } of waiting) {
    if (now.getTime() - Date.parse(since) <= WAIT_SAY_MS) continue;
    const seen = oldest.get(file.installDir);
    if (!seen || since < seen) oldest.set(file.installDir, since);
  }
  return [...oldest].map(([dir, since]) => ({
    // the install folder is the person's name and the start of the install's id
    from: dir.replace(/-[0-9a-f]{1,6}$/, ''),
    since,
  }));
}

/**
 * When (milliseconds) a sync is worth it though nothing in the folder or the brain changed: at the next look for a
 * person's file that was in the way or a secrets check that could not run, at the end of a waiting file's pause, after
 * a while for one that could not be read, and when the keeper's wait for a loss (`dueAt`) is over; a held sync never
 * gets to the losses. `retry`: something of this sync is still to be done, tried again after a while, held or not. `tooBig` files wait for the person. Never before the next look: each sync is followed by a look
 * of its own (`afterGit`), and would start the next at once.
 */
export function nextTry(
  r: Pick<SyncResult, 'outcome' | 'waiting' | 'timedOut'>,
  o: {
    /** When the sync ended: one that took minutes must not be followed at once. */
    now: Date;
    retry: boolean;
    unchecked: boolean;
    timedOut: TimedOut;
    tooBig: ReadonlySet<string>;
    dueAt: number[];
  },
): number {
  const soonest = o.now.getTime() + LOOK_MS;
  if (r.outcome === 'dirty' || o.unchecked) return soonest;
  const times = r.outcome === 'held' ? [] : [...o.dueAt];
  if (o.retry) times.push(o.now.getTime() + TICK_MS);
  for (const { file } of r.waiting) {
    if (o.tooBig.has(file.rel)) continue;
    const pause = pausedUntil(o.timedOut[file.rel], o.now);
    if (pause) times.push(pause);
    // two that ran out of time kept the rest from being tried
    else times.push(r.timedOut.length > 1 ? 0 : o.now.getTime() + TICK_MS);
  }
  return Math.max(soonest, Math.min(Infinity, ...times));
}
