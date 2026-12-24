import type {
  Staged,
  StagedWay,
  WayRow,
  WayStep,
} from '../../../../shared/ways';

/** One way to look at: a staged way with those that repeat it. */
export type ReviewRow = {
  /** The staged way whose words these are; for one that was only seen again, its page. */
  key: string;
  /** The staged ways it stands for: kept or dropped together. */
  ids: string[];
  /** `change`: a tick replaces the words of `page`; `again`: it only counts more tasks for it. */
  kind: 'new' | 'change' | 'again';
  /** The brain's page it is about; null for a new way. */
  page: string | null;
  when: string;
  steps: WayStep[];
  ends: string;
  /** The tasks it was found in. */
  tasks: { work: string; title: string }[];
};

/** `known` of a way that repeats another staged one (`stagedKey` in main). */
const STAGED = 'staged:';

/**
 * What waits for a look, one row per way: those that repeat another staged way are one with it, each proposed change of
 * a page is its own. `removed`: the staged ways whose page a person removed from the brain; they are not asked about,
 * and dropped.
 */
export function reviewRows(
  staged: Staged[],
  ways: Pick<WayRow, 'page' | 'state' | 'when'>[],
): { rows: ReviewRow[]; removed: string[] } {
  const pages = new Map(ways.map((w) => [w.page, w]));
  const byId = new Map(staged.flatMap((s) => s.ways.map((w) => [w.id, w])));
  /** The staged way that this one comes down to. */
  const rootOf = (way: StagedWay): StagedWay => {
    const seen = new Set<StagedWay>();
    for (let at = way; ;) {
      seen.add(at);
      const next = at.known?.startsWith(STAGED)
        ? byId.get(at.known.slice(STAGED.length))
        : undefined;
      if (!next || seen.has(next)) return at;
      at = next;
    }
  };
  const rows = new Map<string, ReviewRow>();
  const removed: string[] = [];
  for (const { work, title, ways: found } of staged)
    for (const w of found) {
      const root = rootOf(w);
      const page = pages.get(root.known ?? '');
      if (page?.state === 'removed') {
        removed.push(w.id);
        continue;
      }
      const kind = !page ? 'new' : root.steps.length ? 'change' : 'again';
      const key = page && kind === 'again' ? page.page : root.id;
      const row = rows.get(key) ?? {
        key,
        ids: [],
        kind,
        page: page?.page ?? null,
        when: page && kind === 'again' ? page.when : root.when,
        steps: root.steps,
        ends: root.ends,
        tasks: [],
      };
      rows.set(key, row);
      row.ids.push(w.id);
      if (!row.tasks.some((t) => t.work === work))
        row.tasks.push({ work, title });
    }
  return { rows: [...rows.values()], removed };
}

/**
 * What a person ticked and unticked, by row; `open`: nobody said yet; `waited`: a change that they are asked about
 * after another.
 */
export type Ticks = ReadonlyMap<string, boolean | 'open' | 'waited'>;

/** The ticks a look opens with: only what was seen again. What has words of its own is for a person to read first. */
export const firstTicks = (rows: ReviewRow[]): Ticks =>
  new Map(rows.map((r) => [r.key, r.kind === 'again' ? true : 'open']));

/**
 * How a row stands. `open`: it was there when the look opened; `held`: another change of its page is ticked, and main
 * takes one at a time; `waited`: it was held and is not any more; `late`: it came in after the look was opened. A person
 * neither ticked nor unticked these four since, and none is sent, to keep or to drop.
 */
export type RowState =
  | 'ticked'
  | 'unticked'
  | 'open'
  | 'held'
  | 'waited'
  | 'late';

export function rowStates(
  rows: ReviewRow[],
  opened: Ticks,
  ticks: Ticks,
): Map<string, RowState> {
  const taken = new Set<string>();
  return new Map(
    rows.map((r): [string, RowState] => {
      const page = r.kind === 'change' ? r.page : null;
      if (ticks.get(r.key) === false) return [r.key, 'unticked'];
      if (page !== null && taken.has(page)) return [r.key, 'held'];
      const tick = ticks.get(r.key) ?? opened.get(r.key) ?? 'late';
      if (typeof tick === 'string') return [r.key, tick];
      if (tick && page !== null) taken.add(page);
      return [r.key, tick ? 'ticked' : 'unticked'];
    }),
  );
}

/**
 * The ticks after a person set one: with a change ticked, the later ones of its page wait for their turn, and so does
 * this one when an earlier one is ticked. What was left out stays so. `on` null: as if they never said.
 */
export function tickRow(
  rows: ReviewRow[],
  ticks: Ticks,
  row: ReviewRow,
  on: boolean | null,
): Ticks {
  const next = new Map(ticks);
  if (on === null) {
    next.delete(row.key);
    return next;
  }
  if (!on || row.kind !== 'change') return next.set(row.key, on);
  const at = rows.findIndex((x) => x.key === row.key);
  const others = rows.filter((r) => r.kind === 'change' && r.page === row.page);
  for (const r of others)
    if (rows.indexOf(r) > at && next.get(r.key) !== false)
      next.set(r.key, 'waited');
  const held = others.some(
    (r) => rows.indexOf(r) < at && next.get(r.key) === true,
  );
  return next.set(row.key, held ? 'waited' : true);
}
