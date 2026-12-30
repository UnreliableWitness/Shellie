/**
 * The bookkeeping of the jobs whose agent only answers and never writes (`link`, `relate`): the brain's tree before
 * each run and the run's rights. A run that changed a file of a job is put back.
 */
import type { BrainJob } from '../../shared/brain';
import type { TelemetryProps } from '../../shared/telemetry';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';
import type { JobRights } from './jobs';
import { restore, touchedPaths, type Snapshot } from './ontology/hooks';

export function answerJobs<
  B extends { brain: Snapshot; rights: JobRights },
>(o: {
  git: Pick<GitClient, 'run'>;
  kind: BrainJob['kind'];
  /** The message of the stash that holds what a refused run wrote. */
  stash: string;
  /** Why a job that was not prepared is not committed. */
  notPrepared: string;
}) {
  const before = new Map<string, B>();
  // brain id -> its job being executed.
  const current = new Map<string, string>();
  // job id -> what it kept, for telemetry when it ends.
  const kept = new Map<string, TelemetryProps>();

  /**
   * Puts back what the run changed of what a job may write in the brain: a person's change elsewhere, or a git setting
   * Shellie's sync wrote meanwhile, is left alone. True when it changed anything.
   */
  const putBack = async (b: B): Promise<boolean> => {
    const touched = await touchedPaths(o.git, b.brain);
    if (touched.paths.length)
      await restore(o.git, b.brain, touched, new Set(), o.stash);
    return touched.paths.length > 0;
  };

  return {
    putBack,

    /** The job is prepared and runs next. */
    set: (job: BrainJob, b: B): void => {
      before.set(job.id, b);
      current.set(job.brainId, job.id);
    },

    /** The rights of a prepared job; undefined for one of another kind. */
    rights: (job: BrainJob): JobRights | undefined =>
      job.kind === o.kind ? before.get(job.id)?.rights : undefined,

    /**
     * Runs `keep`, which checks the answer, commits it and says what was kept, under the brain's git lock. A throw
     * fails the job.
     */
    commit: (
      job: BrainJob,
      keep: (b: B) => Promise<TelemetryProps>,
    ): Promise<void> => {
      const b = before.get(job.id);
      if (!b) return Promise.reject(new Error(o.notPrepared));
      return withBrainGit(b.brain.dir, async () => {
        try {
          kept.set(job.id, await keep(b));
        } catch (e) {
          // A refused answer may quote what the agent read: it is not kept.
          job.result = null;
          throw e;
        } finally {
          before.delete(job.id);
        }
      });
    },

    /** Puts back what the brain's run being executed changed (it was stopped or failed); nothing otherwise. */
    discard: async (brainId: string): Promise<void> => {
      const id = current.get(brainId);
      const b = id ? before.get(id) : undefined;
      if (!id || !b) return;
      before.delete(id);
      await withBrainGit(b.brain.dir, () => putBack(b));
    },

    /** Forgets the job; what it kept, or null. */
    forget: (job: BrainJob): TelemetryProps | null => {
      before.delete(job.id);
      if (current.get(job.brainId) === job.id) current.delete(job.brainId);
      const props = kept.get(job.id) ?? null;
      kept.delete(job.id);
      return props;
    },
  };
}
