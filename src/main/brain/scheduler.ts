import { followsWiki } from '../../shared/brainWiki';
import {
  bookReady,
  picturesReady,
  tidyReady,
  azureReady,
  ontologyReady,
  writeReady,
  reviewReady,
  type Brain,
} from '../../shared/brain';
import { MAX_BOOK_ATTEMPTS } from './bookPass';

const DAY_MS = 24 * 3600 * 1000;
export const TICK_MS = 15 * 60 * 1000;
/** A refresh that failed (offline, no access) is tried again after this, not on every tick. */
const RETRY_MS = 60 * 60 * 1000;

/** Monday 00:00 local of `now`'s week (the most recent Monday, today when it is one). */
function lastMonday(now: Date): Date {
  const back = (now.getDay() + 6) % 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
}

/** Whether what a brain does once a week, from Monday on, was not done yet in `at`'s week. */
const isWeekDue = (last: string | null, at: Date): boolean =>
  !last || Date.parse(last) < lastMonday(at).getTime();

/** One automatic pass of a brain, asked from the second check on for live brains this machine runs. */
export type BrainPass = {
  /** For the log: `[brain] <name> pass failed`. */
  name: string;
  /** Whether the brain is due for the pass; absent: every brain. */
  due?: (b: Brain, at: Date) => boolean;
  /** Starts the pass; settles once it is queued, skipped or saved. */
  run: (id: string) => Promise<unknown>;
  /** Whether the pass's job of the brain is queued, running or paused, or its result not saved yet. */
  running: (id: string) => boolean;
};

type PassHooks = Pick<BrainPass, 'run' | 'running'>;

/**
 * The brain's automatic passes and when each is due; the pass itself checks again and decides whether there is
 * work. Adding a pass is one entry here.
 * - picture: a brain on templates v6 whose one-time picture pass has not finished gets it started or resumed (after a
 *   restart the queue is empty, so it picks up again).
 * - book: a brain on templates v8 with pages and no book gets its first arrangement queued, until two attempts failed.
 * - reads: a brain on templates v10 with `writeLongReads` on gets its next long read looked for.
 * - tidy: a brain on templates v11 with `tidyByItself` on gets a tidy queued when nothing runs for it.
 * - ontology: a brain on templates v18 gets its proposal or its next back-fill batch asked when nothing runs for it.
 * - reflect: a brain on templates v25 has its ways of working looked at together once a week, on Monday or the next time
 *   the app is open after one it missed, when nothing runs for it; the weekly digest's switch says nothing of it.
 */
export function brainPasses(h: {
  /** Whether a job of the brain runs. */
  running: (id: string) => boolean;
  picture: PassHooks;
  book: PassHooks;
  reads: PassHooks;
  tidy: PassHooks;
  /** Absent: no ontology passes. */
  ontology?: PassHooks;
  /** Absent: no weekly look at the ways. */
  reflect?: PassHooks;
}): BrainPass[] {
  return [
    {
      name: 'picture',
      due: (b) => picturesReady(b) && !b.picturePass?.finishedAt,
      ...h.picture,
    },
    {
      name: 'book',
      due: (b) =>
        bookReady(b) && (b.bookPass?.attempts ?? 0) < MAX_BOOK_ATTEMPTS,
      ...h.book,
    },
    {
      name: 'reads',
      due: (b) => b.options.writeLongReads && writeReady(b),
      ...h.reads,
    },
    {
      name: 'tidy',
      due: (b) => b.options.tidyByItself && tidyReady(b) && !h.running(b.id),
      ...h.tidy,
    },
    ...(h.ontology
      ? [
          {
            name: 'ontology',
            due: (b: Brain) => ontologyReady(b) && !h.running(b.id),
            ...h.ontology,
          },
        ]
      : []),
    ...(h.reflect
      ? [
          {
            name: 'reflect',
            due: (b: Brain, at: Date) =>
              reviewReady(b) &&
              isWeekDue(b.lastReflectAt, at) &&
              !h.running(b.id),
            ...h.reflect,
          },
        ]
      : []),
  ];
}

/**
 * The brains' background work while the app is open: a wiki mirror older than 24 h is refreshed (a failed one again after an hour), and a brain with
 * `weeklyDigest` gets its digest on Monday, or the next time the app is open after a Monday it missed (once per week,
 * and only when nothing runs for it).
 * Each of `passes` (see `brainPasses`) is started for a brain it is due for when none of its jobs is pending and no
 * call of it is in flight, from the second check on; a failed one is logged and asked again on the next check.
 * A brain gets its Azure environments read when the last read on this computer is older than 24 h (a failed one: an
 * hour), from the second check on and only when nothing runs for it; the pass itself answers null, without asking
 * `az`, when the brain has no environments.
 * A shared brain gets none of this unless this machine is its keeper (`automatic`).
 * Checks at once and then every tick (default 15 min); returns the stop function.
 */
export function startBrainScheduler(d: {
  brains: () => Brain[];
  refresh: (id: string) => Promise<unknown>;
  digest: (id: string) => void;
  running: (id: string) => boolean;
  passes: BrainPass[];
  /** On every check, whoever keeps the brains: queues paused at yesterday's daily cap go on. */
  newDay?: () => void;
  /** Reads the brain's Azure environments; null when it has none. Absent: no Azure reads (tests of other passes). */
  azurePass?: (id: string) => Promise<{ ok: boolean } | null>;
  /** Whether an Azure read of the brain runs (the button's or this one). */
  azurePassRunning?: (id: string) => boolean;
  /** Whether this machine runs the brain's automatic work: a local brain, or a shared one it keeps. */
  automatic: (id: string) => boolean;
  now?: () => Date;
  tick?: number;
}): () => void {
  const now = d.now ?? (() => new Date());
  const refreshing = new Set<string>();
  // brain id -> when its last refresh failed (it rejected or answered ok: false).
  const failedAt = new Map<string, number>();
  // brain id -> the Monday its digest was enqueued, so a slow lastDigestAt write never enqueues it twice.
  const digested = new Map<string, number>();
  // `${pass name}:${brain id}` of the pass calls in flight.
  const passing = new Set<string>();
  const azureReading = new Set<string>();
  // brain id -> when its Azure read failed or was stopped this run (a stopped read is not kept on the record).
  const azureFailedAt = new Map<string, number>();
  // The picture pass converts originals again, and both passes read every page: they wait one tick, so they never weigh on the launch.
  let firstCheck = true;

  const check = () => {
    const at = now();
    const launch = firstCheck;
    firstCheck = false;
    try {
      d.newDay?.();
    } catch (e) {
      console.error('[brain] queues paused yesterday did not go on', e);
    }
    for (const b of d.brains()) {
      // A shared brain's colleagues leave its brain-wide work to the keeper; anyone can still start it by hand.
      if (b.archived || !d.automatic(b.id)) continue;
      const last = b.lastRefreshAt ? Date.parse(b.lastRefreshAt) : 0;
      const failed = failedAt.get(b.id);
      if (
        followsWiki(b) &&
        !refreshing.has(b.id) &&
        at.getTime() - last > DAY_MS &&
        (failed === undefined || at.getTime() - failed >= RETRY_MS)
      ) {
        refreshing.add(b.id);
        void d
          .refresh(b.id)
          .then(
            (r) => {
              if ((r as { ok?: boolean } | null)?.ok === false)
                failedAt.set(b.id, now().getTime());
              else failedAt.delete(b.id);
            },
            (e) => {
              failedAt.set(b.id, now().getTime());
              console.error('[brain] scheduled refresh failed', e);
            },
          )
          .finally(() => refreshing.delete(b.id));
      }
      const monday = lastMonday(at).getTime();
      if (
        b.options.weeklyDigest &&
        digested.get(b.id) !== monday &&
        isWeekDue(b.lastDigestAt, at) &&
        !d.running(b.id)
      ) {
        digested.set(b.id, monday);
        try {
          d.digest(b.id);
        } catch (e) {
          console.error('[brain] scheduled digest failed', e);
        }
      }
      for (const p of launch ? [] : d.passes) {
        const key = `${p.name}:${b.id}`;
        if ((p.due && !p.due(b, at)) || passing.has(key) || p.running(b.id))
          continue;
        passing.add(key);
        void p
          .run(b.id)
          .catch((e) => console.error(`[brain] ${p.name} pass failed`, e))
          .finally(() => passing.delete(key));
      }
      const azure = d.azurePass;
      // An `at` that does not read counts as never read.
      const azureLast = (b.azureLast && Date.parse(b.azureLast.at)) || 0;
      const azureFailed = azureFailedAt.get(b.id);
      if (
        !launch &&
        azure &&
        azureReady(b) &&
        at.getTime() - azureLast >
          (b.azureLast && !b.azureLast.ok ? RETRY_MS : DAY_MS) &&
        (azureFailed === undefined || at.getTime() - azureFailed >= RETRY_MS) &&
        !d.running(b.id) &&
        !azureReading.has(b.id) &&
        !d.azurePassRunning?.(b.id)
      ) {
        azureReading.add(b.id);
        void azure(b.id)
          .then(
            (r) => {
              if (r?.ok === false) azureFailedAt.set(b.id, now().getTime());
              else azureFailedAt.delete(b.id);
            },
            (e) => {
              azureFailedAt.set(b.id, now().getTime());
              console.error('[brain] scheduled Azure read failed', e);
            },
          )
          .finally(() => azureReading.delete(b.id));
      }
    }
  };

  const first = setTimeout(check, 0);
  const timer = setInterval(check, d.tick ?? TICK_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
