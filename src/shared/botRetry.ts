import { jobKey } from './botTracker';

/** What "Try again" on a failed run says when a newer run took care of its target. */
export const NEWER_DONE = 'A newer run already handled this.';
export const NEWER_GOING = 'A newer run of this is already waiting or going.';

/** What an older check of the Implementer says when its item was checked again since. */
export const NEWER_CHECKED = 'A newer run looked at this item again.';

/**
 * Whether a run of the same bot on the same target makes giving it back wrong: one that posted, or is going, after
 * the last that failed. A merged pull request is read once, so there any run that posted counts. `runs`: newest first.
 */
export function newerRun(
  runs: readonly {
    botId: string;
    itemId: number;
    repo?: string | null;
    outcome: string;
    /** There for a run on a merged pull request. */
    wiki?: unknown;
  }[],
  target: { botId: string; itemId: number; repo: string | null },
): string | null {
  const key = jobKey(target);
  const mine = runs.filter(
    (r) =>
      r.botId === target.botId &&
      jobKey({ itemId: r.itemId, repo: r.repo ?? null }) === key,
  );
  if (mine.some((r) => r.outcome === 'posted' && r.wiki)) return NEWER_DONE;
  const last = mine.find((r) =>
    ['posted', 'running', 'failed'].includes(r.outcome),
  );
  return last?.outcome === 'posted'
    ? NEWER_DONE
    : last?.outcome === 'running'
      ? NEWER_GOING
      : null;
}
