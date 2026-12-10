import type { SystemFlow, SystemMap } from '../../../shared/systemMap';

/** A component's box on the map's plane, in map units (the flat map uses them as px). */
export type Box = { id: string; x: number; y: number; w: number; h: number };
/** A flow's line: from the edge of one box to the edge of the other. */
export type Route = { flowId: string; points: [number, number][] };

export const BOX_W = 220;
export const BOX_H = 96;
const GAP_X = 150;
const GAP_Y = 98;
/** At most this many boxes above each other; a fuller layer takes another column. */
const PER_COLUMN = 6;

/**
 * The children of `parent` (null: the roots) placed in columns by flow order: a part sits to the right of what
 * sends to it, parts with no flow on this level in rows below. Same input, same output, and a new part without a
 * flow moves none of the connected ones, so the map does not reshuffle between opens.
 */
export function layoutLevel(
  map: SystemMap,
  parent: string | null,
  flows: SystemFlow[],
): Box[] {
  const ids = map.components
    .filter((c) => c.parent === parent)
    .map((c) => c.id)
    .sort();
  const here = new Set(ids);
  const out = new Map<string, string[]>();
  const connected = new Set<string>();
  for (const f of flows) {
    if (f.from === f.to || !here.has(f.from) || !here.has(f.to)) continue;
    let list = out.get(f.from);
    if (!list) out.set(f.from, (list = []));
    if (!list.includes(f.to)) list.push(f.to);
    connected.add(f.from);
    connected.add(f.to);
  }
  for (const list of out.values()) list.sort();

  // Layers by the longest way in, with the flows that close a loop left out (found depth first, in name order).
  const state = new Map<string, 1 | 2>();
  const order: string[] = [];
  const forward = new Map<string, string[]>();
  const nodes = ids.filter((id) => connected.has(id));
  for (const root of nodes) {
    if (state.has(root)) continue;
    const stack: [string, number][] = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top[0])?.[top[1]++];
      if (next === undefined) {
        state.set(top[0], 2);
        order.push(top[0]);
        stack.pop();
      } else if (state.get(next) !== 1) {
        // Not a way back into the path being walked: it counts.
        let list = forward.get(top[0]);
        if (!list) forward.set(top[0], (list = []));
        list.push(next);
        if (!state.has(next)) {
          state.set(next, 1);
          stack.push([next, 0]);
        }
      }
    }
  }
  const layer = new Map<string, number>(nodes.map((id) => [id, 0]));
  for (const id of order.reverse())
    for (const to of forward.get(id) ?? [])
      layer.set(to, Math.max(layer.get(to)!, layer.get(id)! + 1));

  const boxes: Box[] = [];
  const place = (id: string, col: number, row: number) =>
    boxes.push({
      id,
      x: col * (BOX_W + GAP_X),
      y: row * (BOX_H + GAP_Y),
      w: BOX_W,
      h: BOX_H,
    });
  const layers: string[][] = [];
  for (const id of nodes) (layers[layer.get(id)!] ??= []).push(id);
  let col = 0;
  let rows = 0;
  for (const members of layers) {
    if (!members) continue;
    members.forEach((id, i) =>
      place(id, col + Math.floor(i / PER_COLUMN), i % PER_COLUMN),
    );
    rows = Math.max(rows, Math.min(members.length, PER_COLUMN));
    col += Math.ceil(members.length / PER_COLUMN);
  }

  const alone = ids.filter((id) => !connected.has(id));
  // On their own they make a block about as wide as it is high; under a connected map, rows of its width.
  const perRow = nodes.length
    ? Math.max(col, 3)
    : Math.min(PER_COLUMN, Math.max(1, Math.ceil(Math.sqrt(alone.length))));
  alone.forEach((id, i) =>
    place(id, i % perRow, rows + Math.floor(i / perRow)),
  );
  return boxes;
}

/**
 * One straight line per flow between the facing edges of its two boxes; there and back between the same two run a
 * third and two thirds along the edge, so both show. A flow with an end that is not among `boxes` has no line.
 */
export function routeFlows(boxes: Box[], flows: SystemFlow[]): Route[] {
  const by = new Map(boxes.map((b) => [b.id, b]));
  const pairs = new Set(flows.map((f) => `${f.from}>${f.to}`));
  const routes: Route[] = [];
  for (const f of flows) {
    const a = by.get(f.from);
    const b = by.get(f.to);
    if (!a || !b || a === b) continue;
    const back = pairs.has(`${f.to}>${f.from}`);
    const at = !back ? 1 / 2 : f.from < f.to ? 1 / 3 : 2 / 3;
    const beside = a.x + a.w <= b.x || b.x + b.w <= a.x;
    routes.push({
      flowId: f.id,
      points: beside
        ? a.x < b.x
          ? [
              [a.x + a.w, a.y + a.h * at],
              [b.x, b.y + b.h * at],
            ]
          : [
              [a.x, a.y + a.h * at],
              [b.x + b.w, b.y + b.h * at],
            ]
        : a.y < b.y
          ? [
              [a.x + a.w * at, a.y + a.h],
              [b.x + b.w * at, b.y],
            ]
          : [
              [a.x + a.w * at, a.y],
              [b.x + b.w * at, b.y + b.h],
            ],
    });
  }
  return routes;
}
