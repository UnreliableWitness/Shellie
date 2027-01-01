/** Where the map of a project puts its brain and its repositories. Pure. */

export const MAP_WIDTH = 360;
/** The most places around the brain; with more repositories the last one says how many. */
export const MAP_PLACES = 6;

/** The middle of a tile, and the line of text its name stands on. */
export type Place = { x: number; y: number; label: number };

const LEFT = 70;
const MIDDLE = 180;
const RIGHT = 290;
const above = (x: number, y: number): Place => ({ x, y, label: y - 52 });
const below = (x: number, y: number): Place => ({ x, y, label: y + 46 });

export function mapLayout(count: number): {
  brain: { x: number; y: number };
  places: Place[];
  height: number;
} {
  const n = Math.max(1, Math.min(count, MAP_PLACES));
  // From five on the first stands over the brain, and the corners make room for it.
  const crown = n === 1 || n >= 5;
  const y = n >= 5 ? 288 : 190;
  const top = y - 106;
  const places: Place[] = [];
  if (crown) places.push(above(MIDDLE, 84));
  if (n > 1) places.push(above(LEFT, top), above(RIGHT, top));
  if (n >= 4) places.push(below(LEFT, y + 110), below(RIGHT, y + 110));
  if (n === 3 || n === 6)
    places.push(below(MIDDLE, n === 3 ? y + 166 : y + 196));
  const lowest = Math.max(
    y + 84,
    ...places.map((p) => (p.label > p.y ? p.label + 20 : p.y + 28)),
  );
  return { brain: { x: MIDDLE, y }, places, height: lowest + 8 };
}
