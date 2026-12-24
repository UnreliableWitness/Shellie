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

/** What a person ticked and unticked, by row; `waited`: a change that they are asked about after another. */
export type Ticks = ReadonlyMap<string, boolean | 'waited'>;

/** The ticks a look opens with: all of it, but of the changes of one page only the first. */
export function firstTicks(rows: ReviewRow[]): Ticks {
  const asked = new Set<string>();
  return new Map(
    rows.map((r) => {
      const later = r.kind === 'change' && asked.has(r.page ?? '');
      if (r.kind === 'change') asked.add(r.page ?? '');
      return [r.key, later ? 'waited' : true];
    }),
  );
}

/**
 * How a row stands. `held`: an earlier change of its page is ticked, and main takes one at a time; `waited`: it was held
 * and is not any more; `late`: it came in after the look was opened. A person neither ticked nor unticked these three
 * since, and none is sent: a button pressed twice must not decide about them.
 */
export type RowState = 'ticked' | 'unticked' | 'held' | 'waited' | 'late';

export function rowStates(
  rows: ReviewRow[],
  opened: Ticks,
  ticks: Ticks,
): Map<string, RowState> {
  const taken = new Set<string>();
  return new Map(
    rows.map((r): [string, RowState] => {
      const page = r.kind === 'change' ? r.page : null;
      if (page !== null && taken.has(page)) return [r.key, 'held'];
      const tick = ticks.get(r.key) ?? opened.get(r.key) ?? 'late';
      if (typeof tick === 'string') return [r.key, tick];
      if (tick && page !== null) taken.add(page);
      return [r.key, tick ? 'ticked' : 'unticked'];
    }),
  );
}

/** The ticks after a person set one: with a change ticked, the later ones of its page wait for their turn. */
export function tickRow(
  rows: ReviewRow[],
  ticks: Ticks,
  row: ReviewRow,
  on: boolean,
): Ticks {
  const next = new Map(ticks);
  if (on && row.kind === 'change')
    for (const r of rows.slice(rows.findIndex((x) => x.key === row.key) + 1))
      if (r.kind === 'change' && r.page === row.page) next.set(r.key, 'waited');
  return next.set(row.key, on);
}
