import type { SystemFlow, SystemMap } from '../../../shared/systemMap';

/** A component's box on the map's plane, in map units (the flat map uses them as px). */
export type Box = { id: string; x: number; y: number; w: number; h: number };
/** A flow's line: from the edge of one box to the edge of the other. */
export type Route = { flowId: string; points: [number, number][] };

export const BOX_W = 220;
export const BOX_H = 96;
const GAP_X = 150;
/** Wider than the mock's flat rows: the map is seen at a lean, which draws rows closer together. */
const GAP_Y = 150;

/**
 * The children of `parent` (null: the roots) placed in rows by flow order: a part comes after what sends to it,
 * parts with no flow on this level in rows below. Same input, same output, and a new part without a
 * flow moves none of the connected ones, so the map does not reshuffle between opens.
 */
export function layoutLevel(
  map: SystemMap,
  parent: string | null,
  flows: SystemFlow[],
  /** Parts from outside this level that its flows reach: placed among the rest, in flow order. */
  outside: string[] = [],
): Box[] {
  const ids = [
    ...map.components.filter((c) => c.parent === parent).map((c) => c.id),
    ...outside,
  ].sort();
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
  // In flow order (who sends first, then by name), folded into rows that turn at the end like a snake: what
  // follows a part stays next to it, and the map is a block the window can show whole instead of one long row.
  const far = new Set(outside);
  const ordered = [...nodes].sort(
    (a, b) =>
      Number(far.has(a)) - Number(far.has(b)) ||
      layer.get(a)! - layer.get(b)! ||
      (a < b ? -1 : 1),
  );
  // Three in a row as on the design; more only in steps, so one new part does not move every other one.
  const perRow = (n: number) => (n <= 9 ? 3 : n <= 24 ? 4 : 6);
  const cols = perRow(ordered.length);
  ordered.forEach((id, i) => {
    const row = Math.floor(i / cols);
    const at = i % cols;
    place(id, row % 2 ? cols - 1 - at : at, row);
  });
  const rows = Math.ceil(ordered.length / cols);

  const alone = ids.filter((id) => !connected.has(id));
  // Under a connected map, rows of its width; on their own, a block of their own.
  const wide = ordered.length ? cols : perRow(alone.length);
  alone.forEach((id, i) => place(id, i % wide, rows + Math.floor(i / wide)));
  return boxes;
}

/** Whether the straight way from `p` to `q` runs through the box (its edge does not count). */
function through(b: Box, p: [number, number], q: [number, number]): boolean {
  // Liang–Barsky: the part of the segment inside the box, if any.
  let t0 = 0;
  let t1 = 1;
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const edges: [number, number][] = [
    [-dx, p[0] - (b.x + 1)],
    [dx, b.x + b.w - 1 - p[0]],
    [-dy, p[1] - (b.y + 1)],
    [dy, b.y + b.h - 1 - p[1]],
  ];
  for (const [k, r] of edges) {
    if (k === 0) {
      if (r < 0) return false;
    } else if (k < 0) t0 = Math.max(t0, r / k);
    else t1 = Math.min(t1, r / k);
  }
  return t0 < t1;
}

/**
 * A line per flow between the facing edges of its two boxes: straight when nothing stands in the way; over the row
 * (or beside the column) when another box does, each such line on a lane of its own. There and back between the
 * same two run a third and two thirds along the edge, so both show. A flow with an end that is not among `boxes`
 * has no line.
 */
export function routeFlows(boxes: Box[], flows: SystemFlow[]): Route[] {
  const by = new Map(boxes.map((b) => [b.id, b]));
  const pairs = new Set(flows.map((f) => `${f.from}>${f.to}`));
  const routes: Route[] = [];
  /** Lines already led over a row or beside a column, by that row's y or column's x. */
  const lanes = new Map<string, number>();
  const lane = (key: string) => {
    const n = lanes.get(key) ?? 0;
    lanes.set(key, n + 1);
    return 40 + (n % 5) * 16;
  };
  /** How far from the middle of a gap its next line lies: 0, then 14 to either side, 28… */
  const gaps = new Map<string, number>();
  const apart = (key: string) => {
    const n = gaps.get(key) ?? 0;
    gaps.set(key, n + 1);
    // Never further than the gap is wide: past the ninth, lines share a place.
    return (n % 2 ? 1 : -1) * Math.ceil((n % 9) / 2) * 14;
  };
  for (const f of flows) {
    const a = by.get(f.from);
    const b = by.get(f.to);
    if (!a || !b || a === b) continue;
    const back = pairs.has(`${f.to}>${f.from}`);
    const at = !back ? 1 / 2 : f.from < f.to ? 1 / 3 : 2 / 3;
    const right = a.x < b.x;
    const down = a.y < b.y;
    let points: [number, number][];
    if (a.y === b.y)
      points = right
        ? [
            [a.x + a.w, a.y + a.h * at],
            [b.x, b.y + b.h * at],
          ]
        : [
            [a.x, a.y + a.h * at],
            [b.x + b.w, b.y + b.h * at],
          ];
    else if (a.x === b.x)
      points = down
        ? [
            [a.x + a.w * at, a.y + a.h],
            [b.x + b.w * at, b.y],
          ]
        : [
            [a.x + a.w * at, a.y],
            [b.x + b.w * at, b.y + b.h],
          ];
    else {
      // Another row and another column: out of the box into the gap beside its row, along the gaps between rows
      // and columns (never across a box), into the other. Lines that share a gap lie a little apart.
      const dir = down ? 1 : -1;
      const ay = down ? a.y + a.h : a.y;
      const by2 = down ? b.y : b.y + b.h;
      const y1 = ay + (dir * GAP_Y) / 2;
      const y2 = by2 - (dir * GAP_Y) / 2;
      const ax = a.x + a.w * (right ? 0.75 : 0.25);
      const bx = b.x + b.w * (right ? 0.25 : 0.75);
      if (y1 === y2) {
        const y = y1 + apart(`row ${y1}`);
        points = [
          [ax, ay],
          [ax, y],
          [bx, y],
          [bx, by2],
        ];
      } else {
        const cx0 = right ? b.x - GAP_X / 2 : b.x + b.w + GAP_X / 2;
        const cx = cx0 + apart(`col ${cx0}`);
        const ya = y1 + apart(`row ${y1}`);
        const yb = y2 + apart(`row ${y2}`);
        points = [
          [ax, ay],
          [ax, ya],
          [cx, ya],
          [cx, yb],
          [bx, yb],
          [bx, by2],
        ];
      }
    }
    const blocked =
      points.length === 2 &&
      boxes.some((o) => o !== a && o !== b && through(o, points[0], points[1]));
    if (blocked && a.y === b.y) {
      // Same row: up out of the top, along above the row, down into the top.
      const y = a.y - lane(`row ${a.y}`);
      const ax = a.x + a.w * (right ? 0.7 : 0.3);
      const bx = b.x + b.w * (right ? 0.3 : 0.7);
      points = [
        [ax, a.y],
        [ax, y],
        [bx, y],
        [bx, b.y],
      ];
    } else if (blocked && a.x === b.x) {
      // Same column: out of the left side, along beside the column, into the left side.
      const x = a.x - lane(`col ${a.x}`);
      const ay = a.y + a.h * (down ? 0.7 : 0.3);
      const by3 = b.y + b.h * (down ? 0.3 : 0.7);
      points = [
        [a.x, ay],
        [x, ay],
        [x, by3],
        [b.x, by3],
      ];
    }
    routes.push({ flowId: f.id, points });
  }
  return routes;
}
