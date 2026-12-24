/**
 * What a piece of work cost and how long it took, written into its use with its end (`ends.ts`). Everything is of the
 * work, never of a person: days are calendar days, tokens and euros the AI's. What cannot be known is null, never zero;
 * tokens without a price have 0 euros beside them, which is read as not known (`eurOf`).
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

/** What the ledger holds of the work, in one walk. `first`: when its first request was made, so its first session began. */
function tally(
  records: Iterable<CostRecord>,
  work: LedgerWork,
): { cost: { tokens: number; eur: number } | null; first: string | null } {
  let tokens = 0;
  let eur = 0;
  let isPriced = true;
  let first: string | null = null;
  for (const r of recordsOf(records, work)) {
    if (first === null || r.at < first) first = r.at;
    const used = tokensOf(r);
    tokens += used;
    if (r.costEur !== null) eur += r.costEur;
    else if (used > 0) isPriced = false;
  }
  return {
    cost:
      first === null
        ? null
        : // The priced part alone would pass for the whole.
          { tokens, eur: isPriced ? Math.round(eur * 100) / 100 : 0 },
    first,
  };
}

/** What the work used on this computer, in euros to the cent: 0 when a part of it has no price. Null without a record. */
export const workCost = (
  records: Iterable<CostRecord>,
  work: LedgerWork,
): { tokens: number; eur: number } | null => tally(records, work).cost;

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

/**
 * Gathers the figures of work that ended. For one pass over the watched work: the ledger is asked for once, when the
 * first work ended. A ledger that cannot be read leaves the cost unknown. Throws when the tags cannot be read: figures
 * are written once, so the end waits for them.
 */
export function createFigures(d: {
  /** The ledger's records on this computer. */
  records: () => Promise<Iterable<CostRecord>>;
  /** The task's work item in the ledger; null when it has none. */
  item: (task: Task) => LedgerWork | null;
  /** The tags its work item has now, asked of the tracker; null when it is gone. */
  tags: (task: Task) => Promise<readonly string[] | null>;
}): (task: Task | undefined, how: HowMerged) => Promise<WorkFigures> {
  const readLedger = async () => {
    try {
      return await d.records();
    } catch (e) {
      console.error('[brain] the cost of ended work:', errorMessage(e));
      return null;
    }
  };
  let read: Promise<Iterable<CostRecord> | null> | null = null;
  return async (task, { mergedAt, rounds }) => {
    if (!task) return { size: null, cost: null, days: null, rounds };
    const work = d.item(task);
    const records = work && (await (read ??= readLedger()));
    const used = work && records && tally(records, work);
    const tags = work && (await d.tags(task));
    return {
      size: tags && sizeOfTags(tags),
      cost: used && used.cost,
      days: workDays(used?.first ?? task.createdAt, mergedAt),
      rounds,
    };
  };
}
