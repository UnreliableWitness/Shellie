/**
 * What a piece of work cost and how long it took, written into its use with its end (`ends.ts`). Everything is of the
 * work, never of a person: days are calendar days, tokens and euros the AI's. What cannot be known is null, never zero:
 * tokens without a price have null euros beside them. What it cost stays on this computer (`costs.ts`).
 */
import { tokensOf } from '../../../shared/budget';
import { sizeOf } from '../../../shared/botTags';
import { errorMessage } from '../../../shared/errors';
import type { CostRecord } from '../../../shared/ledger';
import type { Task } from '../../../shared/types';
import { DAY_MS, type WorkFigures } from '../../../shared/ways';
import { round2 } from '../../ledger/report';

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

/** What the ledger of this computer holds of a piece of work. */
type InLedger = {
  /** What it used, in euros to the cent, null when a part of it has no price; null without a record. */
  cost: { tokens: number; eur: number | null } | null;
  /** When its first request was made, so its first session began. */
  first: string | null;
};

const keyOf = (w: LedgerWork): string =>
  JSON.stringify([w.organization, w.project, w.workItemId]);

/**
 * Adds up the requests of the tasks of every piece of work, in one walk, and gives what each used. A bot's build is a
 * task's work, so it is among them; a bot's own run on the item (a triage, a review), a brain job and a dream are not.
 */
export function tally(
  records: Iterable<CostRecord>,
): (work: LedgerWork) => InLedger {
  type Sum = { tokens: number; eur: number; isPriced: boolean; first: string };
  const works = new Map<string, Sum>();
  for (const r of records) {
    const a = r.attribution;
    if (a.level !== 'task' || a.workItemId === null) continue;
    const key = keyOf({ ...a, workItemId: a.workItemId });
    let sum = works.get(key);
    if (!sum) {
      sum = { tokens: 0, eur: 0, isPriced: true, first: r.at };
      works.set(key, sum);
    }
    if (r.at < sum.first) sum.first = r.at;
    const used = tokensOf(r);
    sum.tokens += used;
    if (r.costEur !== null) sum.eur += r.costEur;
    else if (used > 0) sum.isPriced = false;
  }
  return (work) => {
    const sum = works.get(keyOf(work));
    if (!sum) return { cost: null, first: null };
    // The priced part alone would pass for the whole.
    const eur = sum.isPriced ? round2(sum.eur) : null;
    return { cost: { tokens: sum.tokens, eur }, first: sum.first };
  };
}

/** Calendar days to one decimal; null when one of the two is not known, or they are the wrong way round. */
export function workDays(
  firstSessionAt: string | null,
  mergedAt: string | null,
): number | null {
  const ms = Date.parse(mergedAt ?? '') - Date.parse(firstSessionAt ?? '');
  return ms >= 0 ? Math.round((ms / DAY_MS) * 10) / 10 : null;
}

/**
 * Gathers the figures of work that ended. For one pass over the watched work: the ledger is asked for and walked once,
 * when the first work ended. A ledger that cannot be read leaves the cost unknown. Throws when the tags cannot be read: figures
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
      return tally(await d.records());
    } catch (e) {
      console.error('[brain] the cost of ended work:', errorMessage(e));
      return null;
    }
  };
  let read: ReturnType<typeof readLedger> | null = null;
  return async (task, { mergedAt, rounds }) => {
    if (!task) return { size: null, cost: null, days: null, rounds };
    const work = d.item(task);
    const usedBy = work && (await (read ??= readLedger()));
    const used = work && usedBy && usedBy(work);
    const tags = work && (await d.tags(task));
    return {
      size: tags && sizeOf(tags),
      cost: used && used.cost,
      days: workDays(used?.first ?? task.createdAt, mergedAt),
      rounds,
    };
  };
}
