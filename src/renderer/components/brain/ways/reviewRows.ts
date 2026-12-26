import {
  canMerge,
  momentProposed,
  type Staged,
  type StagedWay,
  type WayMoment,
  type WayRow,
  type WayStep,
} from '../../../../shared/ways';

/** One way to look at: a staged way with those that repeat it. */
export type ReviewRow = {
  /** The staged way whose words these are; for one that was only seen again, its page. */
  key: string;
  /** The staged ways it stands for: kept or dropped together. */
  ids: string[];
  /**
   * `change`: a tick replaces the words of `page`; `merge`: it folds the ways in `drop` into it; `again`: it only counts
   * more tasks for it; `moments`: it says of the ways in `moments` when agents get them.
   */
  kind: 'new' | 'change' | 'merge' | 'moments' | 'again';
  /** The brain's page it is about; null for a new way. */
  page: string | null;
  when: string;
  steps: WayStep[];
  ends: string;
  /** The moment of a new way; of `moments`, that of each page. */
  moment: WayMoment | null;
  /** The example the page of a change has: it stays when its words are changed first. */
  example: string | null;
  moments: { page: string; moment: WayMoment }[];
  /** The pages a merge folds into `page`; none for any other row. */
  drop: string[];
  /**
   * It can only be left out: a change of a way that was folded into another, or a merge that main would refuse
   * (`canMerge`).
   */
  lost: boolean;
  /** The tasks it was found in. */
  tasks: Work[];
  /** The tasks whose reviewers asked for it. */
  reviews: Work[];
  /** It was Shellie's own reviewer that asked for it there, not a colleague. */
  byReviewer: boolean;
  /** The weekly look at the ways proposed it. */
  weekly: boolean;
  /** Whose agent took this route by itself, in work that was accepted; null for one a person asked for. */
  own: 'person' | 'bot' | null;
};
type Work = { work: string; title: string };
type Way = Pick<
  WayRow,
  'page' | 'state' | 'when' | 'into' | 'setByPerson' | 'moment' | 'example'
>;

/** The one row of all moments that are proposed. No staged way has this id. */
const MOMENTS = ':moments';

/** `known` of a way that repeats another staged one (`stagedKey` in main). */
const STAGED = 'staged:';

/**
 * What waits for a look, one row per way: those that repeat another staged way are one with it, each proposed change of
 * a page and each merge is its own. What was seen of a page that was folded into another is listed for that one, as
 * main counts it. `removed`: the staged ways whose page a person removed from the brain; they are not asked about, and
 * dropped.
 */
export function reviewRows(
  staged: Staged[],
  ways: Way[],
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
  for (const { work, title, from, ways: found } of staged)
    for (const w of found) {
      const root = rootOf(w);
      const { merge } = root;
      const at = momentProposed(root);
      const own = pages.get(root.known ?? '');
      const into = pages.get(own?.into ?? '');
      if (!merge && own?.state === 'removed' && !into) {
        removed.push(w.id);
        continue;
      }
      const kind = merge
        ? 'merge'
        : at && from === 'reflect'
          ? 'moments'
          : !own
            ? 'new'
            : root.steps.length
              ? 'change'
              : 'again';
      const page = kind === 'again' ? (into ?? own) : own;
      const key =
        kind === 'moments'
          ? MOMENTS
          : page && kind === 'again'
            ? page.page
            : root.id;
      const row = rows.get(key) ?? {
        key,
        ids: [],
        kind,
        page: kind === 'moments' ? null : (page?.page ?? null),
        moment: (kind === 'change' ? own?.moment : root.moment) ?? null,
        example: (kind === 'change' ? own?.example : null) ?? null,
        moments: [],
        when:
          page && (kind === 'again' || kind === 'merge')
            ? page.when
            : root.when,
        steps: root.steps,
        ends: root.ends,
        drop: merge?.drop ?? [],
        lost: merge ? !canMerge(merge, pages) : kind === 'change' && !!into,
        tasks: [],
        reviews: [],
        byReviewer: !!root.byReviewer,
        weekly: false,
        own: root.own ? (root.ownBy ?? 'person') : null,
      };
      rows.set(key, row);
      row.ids.push(w.id);
      if (kind === 'moments' && own && at)
        row.moments.push({ page: own.page, moment: at });
      if (from === 'reflect') row.weekly = true;
      else {
        const of = from === 'review' ? row.reviews : row.tasks;
        if (!of.some((t) => t.work === work)) of.push({ work, title });
      }
    }
  return { rows: [...rows.values()], removed };
}

/**
 * What a person ticked and unticked, by row; `open`: nobody said yet; `waited`: a change that they are asked about
 * after another.
 */
export type Ticks = ReadonlyMap<string, boolean | 'open' | 'waited'>;

/** The look opens with nothing said: every row is for a person to read first. */
export const firstTicks = (rows: ReviewRow[]): Ticks =>
  new Map(rows.map((r) => [r.key, 'open']));

const ORDER: readonly ReviewRow['kind'][] = [
  'new',
  'change',
  'merge',
  'moments',
  'again',
];

/** The rows as a person walks through them: what is new first, what the brain has already last. */
export const lookOrder = (rows: ReviewRow[]): ReviewRow[] =>
  ORDER.flatMap((kind) => rows.filter((r) => r.kind === kind));

/**
 * Whether only one of two rows can be ticked: they change the same page, or one merge takes away a page the other
 * changes or merges.
 */
export const clash = (a: ReviewRow, b: ReviewRow): boolean => {
  if (a.lost || b.lost || a.kind === 'again' || b.kind === 'again')
    return false;
  if (a.kind === 'change' && b.kind === 'change') return a.page === b.page;
  const takesFrom = (x: ReviewRow, y: ReviewRow) =>
    x.drop.some((p) => p === y.page || y.drop.includes(p));
  return takesFrom(a, b) || takesFrom(b, a);
};

/**
 * How a row stands. `open`: it was there when the look opened, or can only be left out; `held`: one it cannot go in
 * beside is ticked (`clash`); `waited`: it was held and is not any more; `late`: it came in after the look was opened. A
 * person neither ticked nor unticked these four since, and none is sent, to keep or to drop.
 */
export type RowState =
  | 'ticked'
  | 'unticked'
  | 'open'
  | 'held'
  | 'waited'
  | 'late';

/** Whether a person can change the words of a row before it goes in, as it stands now. */
export const hasWords = (r: ReviewRow, state: RowState): boolean =>
  !r.lost && state !== 'held' && (r.kind === 'new' || r.kind === 'change');

export function rowStates(
  rows: ReviewRow[],
  opened: Ticks,
  ticks: Ticks,
): Map<string, RowState> {
  const taken: ReviewRow[] = [];
  return new Map(
    rows.map((r): [string, RowState] => {
      if (ticks.get(r.key) === false) return [r.key, 'unticked'];
      if (taken.some((t) => clash(t, r))) return [r.key, 'held'];
      const tick = ticks.get(r.key) ?? opened.get(r.key) ?? 'late';
      if (typeof tick === 'string') return [r.key, tick];
      // Ticked while it could still be done.
      if (tick && r.lost) return [r.key, 'open'];
      if (tick) taken.push(r);
      return [r.key, tick ? 'ticked' : 'unticked'];
    }),
  );
}

/**
 * The ticks after a person set one: the later ones it clashes with wait for their turn, and so does this one when an
 * earlier one is ticked. What was left out stays so. `on` null: as if they never said.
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
  if (!on) return next.set(row.key, false);
  const at = rows.findIndex((x) => x.key === row.key);
  const others = rows.filter((r) => r.key !== row.key && clash(r, row));
  for (const r of others)
    if (rows.indexOf(r) > at && next.get(r.key) !== false)
      next.set(r.key, 'waited');
  const held = others.some(
    (r) => rows.indexOf(r) < at && next.get(r.key) === true,
  );
  return next.set(row.key, held ? 'waited' : true);
}
