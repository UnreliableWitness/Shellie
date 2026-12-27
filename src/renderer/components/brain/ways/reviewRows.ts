import { clash, type ReviewRow } from '../../../../shared/waysReview';

/**
 * What a person ticked and unticked, by row; `open`: nobody said yet; `waited`: a change that they are asked about
 * after another.
 */
export type Ticks = ReadonlyMap<string, boolean | 'open' | 'waited'>;

/** The look opens with nothing said: every row is for a person to read first. */
export const firstTicks = (rows: ReviewRow[]): Ticks =>
  new Map(rows.map((r) => [r.key, 'open']));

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
  !r.lost &&
  state !== 'held' &&
  (r.kind === 'new' || r.kind === 'change' || r.kind === 'clash');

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
