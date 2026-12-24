/**
 * What a piece of work cost and how long it took, written into its use with its end (`ends.ts`). Everything is of the
 * work, never of a person: days are calendar days, tokens and euros the AI's. What cannot be known is null, never zero.
 */
import { tokensOf } from '../../../shared/budget';
import { sizeOf } from '../../../shared/botTags';
import { errorMessage } from '../../../shared/errors';
import type { CostRecord } from '../../../shared/ledger';
import type { Task } from '../../../shared/types';
import type { WorkFigures } from '../../../shared/ways';
import { kindOf } from '../../ledger/report';

/** A work item as the cost ledger names it (`Attribution`). */
export type LedgerWork = {
  organization: string;
  project: string;
  workItemId: number;
};

/** How the pull requests of the work went. */
export type HowMerged = {
  /** The last merge; null when the work was not accepted. */
  mergedAt: string | null;
  /** Null when no pull request says. */
  rounds: number | null;
};

const DAY_MS = 24 * 3600 * 1000;

/**
 * The requests of the work's tasks. A bot's build is a task's work, so it is among them; a bot's own run on the item
 * (a triage, a review), a brain job and a dream are not.
 */
function* recordsOf(
  records: Iterable<CostRecord>,
  work: LedgerWork,
): Generator<CostRecord> {
  for (const r of records) {
    const a = r.attribution;
    if (
      a.level === 'task' &&
      a.workItemId === work.workItemId &&
      a.project === work.project &&
      a.organization === work.organization &&
      kindOf(r, { tasks: {}, brains: {} }) === 'person'
    )
      yield r;
  }
}

/** What the work used on this computer, in euros to the cent; null without a record, or when none of them has a price. */
export function workCost(
  records: Iterable<CostRecord>,
  work: LedgerWork,
): { tokens: number; eur: number } | null {
  let tokens = 0;
  let eur: number | null = null;
  let isKnown = false;
  for (const r of recordsOf(records, work)) {
    isKnown = true;
    tokens += tokensOf(r);
    if (r.costEur !== null) eur = (eur ?? 0) + r.costEur;
  }
  if (!isKnown || (eur === null && tokens > 0)) return null;
  return { tokens, eur: Math.round((eur ?? 0) * 100) / 100 };
}

/** Calendar days to one decimal; null when one of the two is not known, or they are the wrong way round. */
export function workDays(
  firstSessionAt: string | null,
  mergedAt: string | null,
): number | null {
  const ms = Date.parse(mergedAt ?? '') - Date.parse(firstSessionAt ?? '');
  return ms >= 0 ? Math.round((ms / DAY_MS) * 10) / 10 : null;
}

export const sizeOfTags = (tags: readonly string[]): 's' | 'm' | 'l' | null =>
  sizeOf([...tags]);

/** The first request of the work: its first session began then. */
function firstRequest(
  records: Iterable<CostRecord>,
  work: LedgerWork,
): string | null {
  let first: string | null = null;
  for (const r of recordsOf(records, work))
    if (first === null || r.at < first) first = r.at;
  return first;
}

/**
 * Gathers the figures of work that ended. For one pass over the watched work: the ledger is asked for once, when the
 * first work ended. What fails is left unknown, so it never keeps an end from being written.
 */
export function createFigures(d: {
  /** The ledger's records on this computer. */
  records: () => Promise<Iterable<CostRecord>>;
  /** The task's work item in the ledger; null when it has none. */
  item: (task: Task) => LedgerWork | null;
  /** The tags its work item has now, asked of the tracker; null when it is gone. */
  tags: (task: Task) => Promise<readonly string[] | null>;
}): (task: Task | undefined, how: HowMerged) => Promise<WorkFigures> {
  const orNull = async <T>(what: string, ask: () => Promise<T>) => {
    try {
      return await ask();
    } catch (e) {
      console.error(`[brain] ${what} of ended work:`, errorMessage(e));
      return null;
    }
  };
  let read: Promise<Iterable<CostRecord> | null> | null = null;
  return async (task, { mergedAt, rounds }) => {
    if (!task) return { size: null, cost: null, days: null, rounds };
    const work = d.item(task);
    const records =
      work && (await (read ??= orNull('the cost', () => d.records())));
    const tags = work && (await orNull('the size', () => d.tags(task)));
    return {
      size: tags && sizeOfTags(tags),
      cost: work && records && workCost(records, work),
      days: workDays(
        (work && records && firstRequest(records, work)) ?? task.createdAt,
        mergedAt,
      ),
      rounds,
    };
  };
}
