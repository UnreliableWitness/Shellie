import type { Staged, WayRow } from '../../../../shared/ways';

/** One way of the review: every staged way that says the same. */
export type ReviewRow = {
  /** The brain's page of it, or the first staged way of a new one. */
  key: string;
  /** The staged ways it stands for: kept or dropped together. */
  ids: string[];
  /** The brain has it already: this only counts more tasks for it. */
  known: boolean;
  /** A tick replaces the steps the brain has with these. */
  change: boolean;
  title: string;
  when: string;
  do: string;
  /** The titles of the tasks it was found in. */
  tasks: string[];
};

/** `known` of a way that repeats another staged one (`stagedKey` in main). */
const STAGED = 'staged:';

/**
 * What waits for a look, one row per way: those that repeat another staged way, or the same page, are one. `removed`:
 * the staged ways whose page a person removed from the brain; they are not asked about, and dropped.
 */
export function reviewRows(
  staged: Staged[],
  ways: Pick<WayRow, 'page' | 'state'>[],
): { rows: ReviewRow[]; removed: string[] } {
  const pages = new Map(ways.map((w) => [w.page, w.state]));
  const byId = new Map(staged.flatMap((s) => s.ways.map((w) => [w.id, w])));
  /** The page or the first staged way it comes down to. */
  const rootOf = (id: string): string => {
    const seen = new Set<string>();
    for (let at = id; ;) {
      seen.add(at);
      const known = byId.get(at)?.known ?? null;
      if (known !== null && pages.has(known)) return known;
      const next = known?.startsWith(STAGED) ? known.slice(STAGED.length) : '';
      if (!byId.has(next) || seen.has(next)) return at;
      at = next;
    }
  };
  const rows = new Map<string, ReviewRow>();
  const removed: string[] = [];
  const counted = new Set<string>();
  for (const { work, title, ways: found } of staged)
    for (const w of found) {
      const key = rootOf(w.id);
      if (pages.get(key) === 'removed') {
        removed.push(w.id);
        continue;
      }
      const row = rows.get(key) ?? {
        key,
        ids: [],
        known: pages.has(key),
        change: false,
        title: w.title,
        when: w.when,
        do: w.steps.map((s) => s.do).join(' '),
        tasks: [],
      };
      rows.set(key, row);
      row.ids.push(w.id);
      if (w.known === key && w.steps.length && !row.change) {
        row.change = true;
        row.when = w.when;
        row.do = w.steps.map((s) => s.do).join(' ');
      }
      if (counted.has(`${key}\n${work}`)) continue;
      counted.add(`${key}\n${work}`);
      row.tasks.push(title);
    }
  return { rows: [...rows.values()], removed };
}
