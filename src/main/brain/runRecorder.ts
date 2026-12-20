import { randomUUID } from 'node:crypto';
import type { BrainJob } from '../../shared/brain';
import {
  channelOfJob,
  type BrainRun,
  type BrainRunOutcome,
} from '../../shared/brainRuns';
import { RELATE_RUN_COUNT } from '../../shared/projectRelations';
import { dayKey } from '../../shared/time';
import { NOTHING_TO_REEVALUATE, NOTHING_TO_TIDY } from './jobResults';
import type { RunLog } from './runLog';

type Defaulted = 'id' | 'at' | 'sessionId' | 'byHand' | 'agent' | 'counts';

/**
 * A run that is not a job, as its channel gives it. Left out: `id` is a fresh UUID, `at` now, `sessionId` null, and
 * `byHand`, `agent` false and `counts` empty.
 */
export type RunInput = Omit<BrainRun, Defaulted> &
  Partial<Pick<BrainRun, Defaulted>>;

export type RunRecorder = {
  /** Logs a job that ended (done, failed or stopped); any other job is ignored. */
  job(j: BrainJob): void;
  /** Logs a job paused at the daily budget, once per job per day. */
  waited(j: BrainJob): void;
  /** Logs a run that is not a job (a refresh, a dream, a team pass). */
  record(run: RunInput): void;
};

/** Logs a run through a recorder that may be absent (tests); a throw is reported, never passed on. */
export function recordRun(
  runs: Pick<RunRecorder, 'record'> | undefined,
  run: RunInput,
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
      // A job whose agent had nothing to do changed nothing; a lint only checks (a fix is a tidy job).
      return j.kind === 'lint' ||
        j.result === NOTHING_TO_TIDY ||
        j.result === NOTHING_TO_REEVALUATE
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
    // A relate pass is marked, so the Project view can say what the last one cost.
    counts: j.kind === 'relate' ? { [RELATE_RUN_COUNT]: 1 } : {},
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
        const day = dayKey(t);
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
      write(() => ({
        ...run,
        id: run.id ?? randomUUID(),
        at: run.at ?? now().toISOString(),
        sessionId: run.sessionId ?? null,
        byHand: run.byHand ?? false,
        agent: run.agent ?? false,
        counts: run.counts ?? {},
      }));
    },
  };
}
