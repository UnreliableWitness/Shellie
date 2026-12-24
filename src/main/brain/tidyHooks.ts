import {
  findingKey,
  tidyReady,
  type Brain,
  type BrainFinding,
  type BrainJob,
} from '../../shared/brain';
import { anyPending, ENDED, kindPending } from './bookPass';
import { isShelliePage, isShelliePagePath } from '../../shared/shelliePages';
import { isWayPage } from '../../shared/ways';
import { NOTHING_TO_TIDY } from './jobResults';
import { readPages } from './pages';
import type { BrainJobRunner, JobPrompt } from './jobs';
import {
  countAttempt,
  prune,
  readTidy,
  sortFindings,
  TIDY_BATCH,
  updateTidy,
  type TidyFile,
} from './tidy';

/** After a tidy that failed, none starts by itself for this long (Tidy now still does). */
export const TIDY_RETRY_MS = 6 * 3600 * 1000;

/**
 * The tidy job's hooks. `promptFor` hands `/tidy` the first fixable findings (Shellie's own, not set aside);
 * `afterJob` checks the brain again and counts a run for each of them still standing, so a finding two runs could
 * not fix is set aside (brain/tidy.json) and no tidy runs on it again. `tidyPass` is the scheduler's: one background
 * tidy when something is fixable and nothing else is pending. `runner` is read late: the runner is built with these
 * hooks.
 */
export function createTidyHooks(d: {
  brains: { get: (id: string) => Brain | undefined };
  runner: () => Pick<BrainJobRunner, 'enqueue' | 'jobs'>;
  /** Shellie's own findings of the brain, computed now. */
  findings: (brain: Brain) => Promise<BrainFinding[]>;
  /** How the tidy file is changed (main commits it); plain `updateTidy` by default. */
  update?: (
    dir: string,
    change: (f: TidyFile) => TidyFile,
  ) => Promise<TidyFile>;
  changed: (brainId: string) => void;
  now?: () => number;
}) {
  const now = d.now ?? (() => Date.now());
  const update = d.update ?? updateTidy;
  // job id -> the keys of the findings it was given.
  const given = new Map<string, string[]>();
  // brain id -> when its last tidy failed.
  const failedAt = new Map<string, number>();
  // Brain ids with a pass in flight: one at a time per brain.
  const checking = new Set<string>();

  /**
   * The findings still to try and those set aside. A finding on a way of working or on one of Shellie's own pages (by
   * its `type:`, or at Shellie's page paths, which the agents are denied) is never handed to a tidy: it is set aside.
   */
  const sorted = async (brain: Brain, findings: BrainFinding[]) => {
    const s = sortFindings(findings, await readTidy(brain.path));
    if (!s.fixable.length) return s;
    const shellie = new Set(
      (await readPages(brain.path))
        .filter((p) => isShelliePage(p) || isWayPage(p))
        .map((p) => p.path),
    );
    const closed = (f: BrainFinding) =>
      shellie.has(f.page) || isShelliePagePath(f.page);
    return {
      fixable: s.fixable.filter((f) => !closed(f)),
      setAside: [...s.setAside, ...s.fixable.filter(closed)],
    };
  };

  return {
    sorted,

    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'tidy') return undefined;
      const b = d.brains.get(job.brainId);
      if (!b) return { skip: NOTHING_TO_TIDY };
      const { fixable } = await sorted(b, await d.findings(b));
      const batch = fixable.slice(0, TIDY_BATCH);
      if (!batch.length) return { skip: NOTHING_TO_TIDY };
      given.set(job.id, batch.map(findingKey));
      return `/tidy ${JSON.stringify(
        batch.map(({ kind, page, detail }) => ({ kind, page, detail })),
      )}`;
    },

    afterJob: async (job: BrainJob): Promise<void> => {
      if (job.kind !== 'tidy' || !ENDED.has(job.status)) return;
      if (job.status === 'failed') failedAt.set(job.brainId, now());
      else failedAt.delete(job.brainId);
      const keys = given.get(job.id);
      given.delete(job.id);
      const b = d.brains.get(job.brainId);
      if (!keys || !b) return;
      const standing = new Set((await d.findings(b)).map(findingKey));
      await update(b.path, (f) =>
        prune(countAttempt(f, keys, standing), standing),
      );
      d.changed(job.brainId);
    },

    /** Queues the brain's tidy when one is due; settles once queued or skipped. */
    tidyPass: async (id: string): Promise<void> => {
      if (checking.has(id)) return;
      checking.add(id);
      try {
        const b = d.brains.get(id);
        if (!b || b.archived || !b.options.tidyByItself || !tidyReady(b))
          return;
        const failed = failedAt.get(id);
        if (failed !== undefined && now() - failed < TIDY_RETRY_MS) return;
        if (anyPending(d.runner(), id)) return;
        const { fixable } = await sorted(b, await d.findings(b));
        // Judged after the reads and queued in the same turn, so nothing queues in between.
        if (!fixable.length || anyPending(d.runner(), id)) return;
        d.runner().enqueue(id, 'tidy', null, { background: true });
      } finally {
        checking.delete(id);
      }
    },

    /** Whether a tidy of the brain is queued, running or paused. */
    passRunning: (id: string) => kindPending(d.runner(), id, 'tidy'),
  };
}
