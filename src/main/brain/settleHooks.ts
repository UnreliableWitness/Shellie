import type { BrainJob } from '../../shared/brain';
import { PENDING } from './bookPass';
import {
  readConflicts,
  updateConflicts,
  type ConflictsFile,
} from './conflicts';
import { NOTHING_TO_REEVALUATE } from './jobResults';
import type { BrainJobRunner, JobPrompt } from './jobs';
import { writeState } from './state';

const NO_DECISION = 'The settle wrote no decision page';
const DECISION_PAGE = /^decision: (wiki\/decision-[^\s]+\.md)\s*$/m;

/** A failed settle's words for a Shellie that does not read its `failure` (older ones): they name no computer. */
export const SETTLE_DID_NOT_FINISH = 'The settle did not finish.';

/**
 * The settle job's hooks. `promptFor` hands `/settle` the decision kept in brain/conflicts.json; `afterJob` marks
 * the settle done (with the decision page the skill named, and an answer source recorded as captured) or failed
 * (the decision kept for Retry); `resume` queues, at launch, every pending settle whose job was lost.
 * `runner` is read late: the runner is built with these hooks.
 */
export function createSettleHooks(d: {
  brainDir: (brainId: string) => string | null;
  /** Archived brains run nothing at launch. */
  brains: () => { id: string; archived: boolean }[];
  runner: () => Pick<BrainJobRunner, 'enqueue' | 'jobs'>;
  changed: (brainId: string) => void;
  /** How the conflicts file is changed (main commits it); plain `updateConflicts` by default. */
  update?: (
    dir: string,
    change: (f: ConflictsFile) => ConflictsFile,
    message: string,
  ) => Promise<ConflictsFile>;
  now?: () => Date;
  /** This install's id, kept with a failed settle's reason so other computers word it as theirs-not-here. */
  installId?: () => Promise<string>;
}) {
  const now = d.now ?? (() => new Date());
  const update = d.update ?? ((dir, change) => updateConflicts(dir, change));
  return {
    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'settle') return undefined;
      const dir = d.brainDir(job.brainId);
      if (!dir || !job.conflict) return { skip: NOTHING_TO_REEVALUATE };
      const rec = (await readConflicts(dir)).conflicts[job.conflict]?.settled;
      return rec
        ? `/settle ${JSON.stringify(rec.decision)}`
        : { skip: NOTHING_TO_REEVALUATE };
    },

    afterJob: async (job: BrainJob): Promise<void> => {
      if (job.kind !== 'settle' || !job.conflict) return;
      if (
        job.status !== 'done' &&
        job.status !== 'failed' &&
        job.status !== 'stopped'
      )
        return;
      const dir = d.brainDir(job.brainId);
      if (!dir) return;
      const id = job.conflict;
      const page = DECISION_PAGE.exec(job.result ?? '')?.[1] ?? null;
      // A run that names no decision page did not settle anything: failed, so the conflict is not hidden for nothing.
      const done = job.status === 'done' && page !== null;
      const error = done
        ? null
        : job.status === 'done'
          ? NO_DECISION
          : job.status === 'stopped'
            ? 'Stopped'
            : // Never the raw error (it stays on the job, for Activity): the reason is kept as `failure`.
              SETTLE_DID_NOT_FINISH;
      const failure =
        job.status === 'failed'
          ? {
              reason: job.reason ?? ('other' as const),
              agent: job.agent,
              ...(job.failedIn ? { failedIn: job.failedIn } : {}),
              ...(d.installId ? { by: await d.installId() } : {}),
            }
          : undefined;
      const file = await update(
        dir,
        (f) => {
          const rec = f.conflicts[id];
          if (!rec?.settled) return f;
          return {
            ...f,
            conflicts: {
              ...f.conflicts,
              [id]: {
                ...rec,
                settled: {
                  ...rec.settled,
                  status: done ? 'done' : 'failed',
                  page: done ? page : rec.settled.page,
                  error,
                  failure,
                },
              },
            },
          };
        },
        done ? 'Brain: conflict settled' : 'Brain: settle failed',
      );
      // The settle read the answer: it is folded in, not left for a capture.
      const answer = file.conflicts[id]?.settled?.decision.answer;
      if (done && answer) {
        const at = now().toISOString();
        await writeState(dir, (s) => ({
          ...s,
          captured: {
            ...s.captured,
            [answer]: { at, sessionId: job.sessionId },
          },
        }));
      }
      d.changed(job.brainId);
    },

    resume: async (): Promise<void> => {
      for (const { id: brainId, archived } of d.brains()) {
        if (archived) continue;
        const dir = d.brainDir(brainId);
        if (!dir) continue;
        const inRunner = new Set(
          d
            .runner()
            .jobs(brainId)
            .filter((j) => j.kind === 'settle' && PENDING.has(j.status))
            .map((j) => j.conflict),
        );
        const file = await readConflicts(dir);
        for (const [id, rec] of Object.entries(file.conflicts))
          if (rec.settled?.status === 'pending' && !inRunner.has(id))
            d.runner().enqueue(brainId, 'settle', null, { conflict: id });
      }
    },
  };
}
