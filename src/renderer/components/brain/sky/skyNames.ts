/** A rectangle on the sky, in px from its top left. */
export type Box = { x: number; y: number; w: number; h: number };

export type NameBox = Box & {
  /** Which way it makes room: up for a far chapter, down for a near one. */
  up: boolean;
  /** Shown even when no place is free. */
  keep?: boolean;
};

const STEP = 17;
const STEPS = 4;
/** Air between two names. */
const GAP = 4;

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w + GAP &&
  b.x < a.x + a.w + GAP &&
  a.y < b.y + b.h &&
  b.y < a.y + a.h;

/**
 * Where each name goes, first come first served: inside the view, and off the cards (`taken`) and the names before
 * it in at most four steps. Null for a name that finds no place: a name less reads better than two in one.
 */
export function placeNames(
  names: NameBox[],
  taken: Box[],
  view: { w: number; h: number },
): ({ x: number; y: number } | null)[] {
  const full = [...taken];
  const within = (at: number, size: number, room: number) =>
    Math.max(0, Math.min(room - size, at));
  return names.map((name) => {
    const x = within(name.x, name.w, view.w);
    const from = within(name.y, name.h, view.h);
    // From an edge there is only the way back.
    const way = from === name.y ? (name.up ? -1 : 1) : Math.sign(from - name.y);
    for (let k = 0; k <= STEPS; k++) {
      const y = from + way * k * STEP;
      const box = { x, y, w: name.w, h: name.h };
      const free =
        y === within(y, name.h, view.h) &&
        !full.some((other) => overlap(box, other));
      if (!free && !(name.keep && k === STEPS)) continue;
      full.push(box);
      return { x, y };
    }
    return null;
  });
}
