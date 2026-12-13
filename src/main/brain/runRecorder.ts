import type { BrainJob } from '../../shared/brain';
import {
  channelOfJob,
  type BrainRun,
  type BrainRunOutcome,
} from '../../shared/brainRuns';
import { NOTHING_TO_REEVALUATE, NOTHING_TO_TIDY } from './jobResults';
import type { RunLog } from './runLog';

export type RunRecorder = {
  /** Logs a job that ended (done, failed or stopped); any other job is ignored. */
  job(j: BrainJob): void;
  /** Logs a job paused at the daily budget, once per job per day. */
  waited(j: BrainJob): void;
  /** Logs a run that is not a job (a refresh, a dream, a team pass); `at` is now when left out. */
  record(run: Omit<BrainRun, 'at'> & { at?: string }): void;
};

/** What a run's channel gives to log a run: the recorder's `record`. */
export type RunRecord = Pick<RunRecorder, 'record'>;

/** Logs a run through a recorder that may be absent (tests); a throw is reported, never passed on. */
export function recordRun(
  runs: RunRecord | undefined,
  run: Parameters<RunRecorder['record']>[0],
): void {
  try {
    runs?.record(run);
  } catch (e) {
    console.error('[brain] run log', e);
  }
}

const outcomeOf = (j: BrainJob): BrainRunOutcome | null => {
  switch (j.status) {
    case 'done':
      // A job whose agent had nothing to do changed nothing.
      return j.result === NOTHING_TO_TIDY || j.result === NOTHING_TO_REEVALUATE
        ? 'nothing'
        : 'changed';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'stopped';
    default:
      return null;
  }
};

/** The local day as yyyy-mm-dd. */
export const localDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Turns the brain's jobs into runs of its run log. Every call returns at once and never throws: a failure is
 * reported with console.error, never into the job. A run of a brain that is not on this computer (deleted while its
 * job ran or waited, or a dream closing on it) is dropped, so a deleted brain's log never comes back.
 */
export function createRunRecorder(d: {
  log: Pick<RunLog, 'append'>;
  /** Whether the brain is on this computer (the brain store has it). */
  known: (brainId: string) => boolean;
  now?: () => Date;
}): RunRecorder {
  const now = d.now ?? (() => new Date());
  /** Per waiting job, the day its waited run was logged. */
  const waitedOn = new Map<string, string>();

  /** `fn` gives the run to log, or null for none. */
  const write = (fn: () => BrainRun | null) => {
    try {
      const run = fn();
      if (run && d.known(run.brainId))
        void d.log
          .append(run)
          .catch((e: unknown) => console.error('[brain] run log', e));
    } catch (e) {
      console.error('[brain] run log', e);
    }
  };

  const ofJob = (
    j: BrainJob,
  ): Pick<
    BrainRun,
    'brainId' | 'channel' | 'sessionId' | 'byHand' | 'agent' | 'counts'
  > => ({
    brainId: j.brainId,
    channel: channelOfJob(j.kind, j.cause === 'refresh'),
    sessionId: j.sessionId,
    byHand: j.byHand === true,
    // Every job that ends ran (or tried to run) its agent.
    agent: true,
    counts: {},
  });

  return {
    job(j) {
      write(() => {
        const outcome = outcomeOf(j);
        if (!outcome) return null;
        waitedOn.delete(j.id);
        return {
          ...ofJob(j),
          id: j.id,
          outcome,
          startedAt: j.startedAt,
          at: j.endedAt ?? now().toISOString(),
        };
      });
    },
    waited(j) {
      write(() => {
        const t = now();
        const day = localDay(t);
        if (waitedOn.get(j.id) === day) return null;
        waitedOn.set(j.id, day);
        return {
          ...ofJob(j),
          id: `${j.id}-waited-${day}`,
          outcome: 'waited',
          // Paused before its agent started.
          agent: false,
          startedAt: j.startedAt,
          at: t.toISOString(),
        };
      });
    },
    record(run) {
      write(() => ({ ...run, at: run.at ?? now().toISOString() }));
    },
  };
}
