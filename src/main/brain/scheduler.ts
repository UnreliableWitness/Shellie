import {
  bookReady,
  picturesReady,
  tidyReady,
  azureReady,
  ontologyReady,
  writeReady,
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

/**
 * The brains' background work while the app is open: a wiki mirror older than 24 h is refreshed (a failed one again after an hour), and a brain with
 * `weeklyDigest` gets its digest on Monday, or the next time the app is open after a Monday it missed (once per week,
 * and only when nothing runs for it). A brain on templates v6 whose one-time picture pass has not finished gets it started
 * or resumed when none of its pass jobs is pending (after a restart the queue is empty, so it picks up again), from the
 * second check on.
 * A brain on templates v8 with pages and no book gets its first arrangement queued the same way, until two attempts
 * have failed.
 * A brain on templates v10 with `writeLongReads` on gets its next long read looked for the same way (the pass itself
 * decides whether one is due).
 * A brain on templates v11 with `tidyByItself` on gets a tidy queued the same way when nothing runs for it (the pass
 * itself decides whether something is there to fix).
 * A brain gets its Azure environments read when the last read on this computer is older than 24 h (a failed one: an
 * hour), from the second check on and only when nothing runs for it; the pass itself answers null, without asking
 * `az`, when the brain has no environments.
 * A brain on templates v18 gets its ontology pass asked the same way when nothing runs for it (the pass itself decides
 * whether a proposal is due or a back-fill is to be picked up again).
 * A shared brain gets none of this unless this machine is its keeper (`automatic`).
 * Checks at once and then every tick (default 15 min); returns the stop function.
 */
export function startBrainScheduler(d: {
  brains: () => Brain[];
  refresh: (id: string) => Promise<unknown>;
  digest: (id: string) => void;
  running: (id: string) => boolean;
  /** Starts or resumes the brain's picture pass; settles once it is saved. */
  picturePass: (id: string) => Promise<unknown>;
  /** Whether a background pictures job of the brain is queued, running or paused. */
  passRunning: (id: string) => boolean;
  /** Queues the brain's first book arrangement when it is due; settles once queued or skipped. */
  bookPass: (id: string) => Promise<unknown>;
  /** Whether the brain's first arrangement is queued, running or paused, or its attempt not saved yet. */
  bookPassRunning: (id: string) => boolean;
  /** Queues the brain's next long read when one is due; settles once queued or skipped. */
  readsPass: (id: string) => Promise<unknown>;
  /** Whether an automatic write of the brain is queued, running or paused, or its result not saved yet. */
  readsPassRunning: (id: string) => boolean;
  /** Queues the brain's tidy when something is fixable; settles once queued or skipped. */
  tidyPass: (id: string) => Promise<unknown>;
  /** Whether a tidy of the brain is queued, running or paused. */
  tidyPassRunning: (id: string) => boolean;
  /** Reads the brain's Azure environments; null when it has none. Absent: no Azure reads (tests of other passes). */
  azurePass?: (id: string) => Promise<{ ok: boolean } | null>;
  /** Whether an Azure read of the brain runs (the button's or this one). */
  azurePassRunning?: (id: string) => boolean;
  /** Queues the brain's ontology proposal or its next back-fill batch when one is due. Absent: no ontology passes. */
  ontologyPass?: (id: string) => Promise<unknown>;
  /** Whether an ontology job of the brain is queued, running or paused. */
  ontologyPassRunning?: (id: string) => boolean;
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
  const passing = new Set<string>();
  const bookPassing = new Set<string>();
  const readsPassing = new Set<string>();
  const tidying = new Set<string>();
  const azureReading = new Set<string>();
  const ontologyPassing = new Set<string>();
  // brain id -> when its Azure read failed or was stopped this run (a stopped read is not kept on the record).
  const azureFailedAt = new Map<string, number>();
  // The picture pass converts originals again, and both passes read every page: they wait one tick, so they never weigh on the launch.
  let firstCheck = true;

  const check = () => {
    const at = now();
    const launch = firstCheck;
    firstCheck = false;
    for (const b of d.brains()) {
      // A shared brain's colleagues leave its brain-wide work to the keeper; anyone can still start it by hand.
      if (b.archived || !d.automatic(b.id)) continue;
      const last = b.lastRefreshAt ? Date.parse(b.lastRefreshAt) : 0;
      const failed = failedAt.get(b.id);
      if (
        b.wiki &&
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
        (!b.lastDigestAt || Date.parse(b.lastDigestAt) < monday) &&
        !d.running(b.id)
      ) {
        digested.set(b.id, monday);
        try {
          d.digest(b.id);
        } catch (e) {
          console.error('[brain] scheduled digest failed', e);
        }
      }
      if (
        !launch &&
        picturesReady(b) &&
        !b.picturePass?.finishedAt &&
        !passing.has(b.id) &&
        !d.passRunning(b.id)
      ) {
        passing.add(b.id);
        void d
          .picturePass(b.id)
          .catch((e) => console.error('[brain] picture pass failed', e))
          .finally(() => passing.delete(b.id));
      }
      if (
        !launch &&
        bookReady(b) &&
        (b.bookPass?.attempts ?? 0) < MAX_BOOK_ATTEMPTS &&
        !bookPassing.has(b.id) &&
        !d.bookPassRunning(b.id)
      ) {
        bookPassing.add(b.id);
        void d
          .bookPass(b.id)
          .catch((e) => console.error('[brain] book pass failed', e))
          .finally(() => bookPassing.delete(b.id));
      }
      if (
        !launch &&
        b.options.writeLongReads &&
        writeReady(b) &&
        !readsPassing.has(b.id) &&
        !d.readsPassRunning(b.id)
      ) {
        readsPassing.add(b.id);
        void d
          .readsPass(b.id)
          .catch((e) => console.error('[brain] reads pass failed', e))
          .finally(() => readsPassing.delete(b.id));
      }
      if (
        !launch &&
        b.options.tidyByItself &&
        tidyReady(b) &&
        !d.running(b.id) &&
        !tidying.has(b.id) &&
        !d.tidyPassRunning(b.id)
      ) {
        tidying.add(b.id);
        void d
          .tidyPass(b.id)
          .catch((e) => console.error('[brain] tidy pass failed', e))
          .finally(() => tidying.delete(b.id));
      }
      const ontology = d.ontologyPass;
      if (
        !launch &&
        ontology &&
        ontologyReady(b) &&
        !d.running(b.id) &&
        !ontologyPassing.has(b.id) &&
        !d.ontologyPassRunning?.(b.id)
      ) {
        ontologyPassing.add(b.id);
        void ontology(b.id)
          .catch((e) => console.error('[brain] ontology pass failed', e))
          .finally(() => ontologyPassing.delete(b.id));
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
