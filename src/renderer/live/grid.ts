import { TOP, type Rect } from './layout';
import { wayOf, type Point, type Way } from './ways';

/**
 * Where what runs lies: services on a grid, in the order they call each other, the systems they use under them, then
 * the code no service comes from, and below all that the work. A repository is one block under all services that come
 * from it. Between the rows and columns there is room for the calls. Pure, as `layout.ts`.
 */

export const CELL = { w: 235, h: 190, gapX: 64, gapZ: 96 };
/** Above the systems: the name of the code under the last services is read between them. */
const SYSTEMS_GAP = 156;
const SMALL = { w: 108, h: 70, gapZ: 44 };
const CARD: [w: number, h: number] = [160, 92];
/** Above the work: its name, and the ways to it. */
const WORK_GAP = 150;
const MOST_COLUMNS = 7;
/** How far the code reaches out from under its services. */
const EDGE = 12;
/** The steps of what the app does: a row of their own, above the services. Larger than those: they are read first, and lie farthest away. */
const STEP = { w: 316, h: 205, gap: 56, room: 128 };

export type GridIn = {
  /** In their order; none without a design. */
  steps?: string[];
  /** Services that share a block of code; `code` is false for one whose code is not known. */
  houses: { key: string; services: string[]; code: boolean }[];
  systems: string[];
  /** Blocks of code no service comes from. */
  others: string[];
  left: string[];
  right: string[];
  below: [w: number, h: number];
};
type Grid = {
  /** Every step, service, system, block of code and card. */
  at: Map<string, Rect>;
  below: Rect;
  /** All steps together. */
  steps: Rect | null;
  /** Where the code begins that no service comes from; null without any. */
  othersTop: number | null;
  /** Where what runs lies, without the work. */
  runs: Rect;
  x: [number, number];
  z: [number, number];
  way: (from: string, to: string, tile: Rect | null) => Way | null;
};

/** Who calls first, then who is called; a circle is cut where it closes. */
export function callOrder(
  keys: readonly string[],
  calls: readonly { from: string; to: string }[],
): string[] {
  const callers = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const c of calls)
    if (c.from !== c.to && callers.has(c.from)) callers.get(c.to)?.push(c.from);
  const depth = new Map<string, number>();
  const open = new Set<string>();
  const of = (key: string): number => {
    const known = depth.get(key);
    if (known !== undefined) return known;
    if (open.has(key)) return -1;
    open.add(key);
    const d = Math.max(-1, ...callers.get(key)!.map(of)) + 1;
    open.delete(key);
    depth.set(key, d);
    return d;
  };
  return keys
    .map((k) => [k, of(k)] as const)
    .toSorted((a, b) => a[1] - b[1])
    .map(([k]) => k);
}

/** From -0.5 to 0.5, the same for the same text: two ways beside each other do not lie on each other. */
const spread = (text: string, turn: number): number => {
  let n = turn;
  for (let i = 0; i < text.length; i++)
    n = Math.imul(n ^ text.charCodeAt(i), 16777619) >>> 0;
  return ((n >>> 8) % 1000) / 1000 - 0.5;
};

type Spot = { rect: Rect; top: number; bottom: number };

/** How many services beside each other and how many under each other: few empty places, and wider than high. */
function shapeOf(n: number): { w: number; h: number } {
  const all = Array.from({ length: Math.min(n, MOST_COLUMNS) }, (_, i) => ({
    w: i + 1,
    h: Math.ceil(n / (i + 1)),
  }));
  const cost = (s: { w: number; h: number }) =>
    (s.w * s.h - n) * 0.6 + Math.abs(s.w / s.h - 1.4);
  return all.toSorted((a, b) => cost(a) - cost(b))[0]!;
}

/** Each block of services at the first place where it fits, in as many columns as make the whole fit a screen best. */
function pack<T extends { w: number; h: number }>(
  shapes: readonly T[],
  systems: number,
  others: number,
  /** What stands above them is this wide. */
  stepsWide: number,
): { columns: number; placed: (T & { r: number; c: number })[] } {
  const least = Math.max(1, ...shapes.map((s) => s.w));
  const tries = Array.from({ length: MOST_COLUMNS - least + 1 }, (_, i) => {
    const columns = least + i;
    const taken = new Set<string>();
    const placed = shapes.map((s) => {
      for (let r = 0; ; r++)
        for (let c = 0; c + s.w <= columns; c++) {
          const own = Array.from(
            { length: s.w * s.h },
            (_v, k) => `${r + Math.floor(k / s.w)} ${c + (k % s.w)}`,
          );
          if (own.some((k) => taken.has(k))) continue;
          for (const k of own) taken.add(k);
          return { ...s, r, c };
        }
    });
    const high =
      Math.max(0, ...placed.map((p) => p.r + p.h)) * (CELL.h + CELL.gapZ) +
      Math.ceil(systems / (columns * 2)) * (SMALL.h + SMALL.gapZ) +
      Math.ceil(others / columns) * (CELL.h + CELL.gapZ);
    const wide = Math.max(stepsWide, columns * (CELL.w + CELL.gapX));
    return { columns, placed, size: Math.max(wide / 1.7, high) + wide / 4 };
  });
  return tries.toSorted((a, b) => a.size - b.size)[0]!;
}

export function gridOf(o: GridIn): Grid {
  const shapes = o.houses.map((h) => ({
    ...h,
    ...shapeOf(Math.max(1, h.services.length)),
  }));
  const steps = o.steps ?? [];
  const stepsWide = Math.max(0, steps.length * (STEP.w + STEP.gap) - STEP.gap);
  const packed = pack(shapes, o.systems.length, o.others.length, stepsWide);
  const { columns, placed } = packed;
  const stepX = CELL.w + CELL.gapX;
  const spots = new Map<string, Spot>();
  /** The rows from top to bottom: where each begins, and the middle of the room above it. */
  const rows: { z: number; lane: number; room: number }[] = [];
  const top = TOP + (steps.length > 0 ? STEP.h + STEP.room : 0);
  let z = top;
  const row = (h: number, gap: number) => {
    rows.push({ z, lane: z - gap / 2, room: gap });
    z += h;
    return rows.length - 1;
  };

  const serviceRows = Math.max(0, ...placed.map((p) => p.r + p.h));
  for (let r = 0; r < serviceRows; r++) {
    if (r > 0) z += CELL.gapZ;
    row(CELL.h, CELL.gapZ);
  }
  for (const p of placed) {
    p.services.forEach((key, i) => {
      const r = p.r + Math.floor(i / p.w);
      spots.set(key, {
        rect: [(p.c + (i % p.w)) * stepX, rows[r]!.z, CELL.w, CELL.h],
        top: r,
        bottom: r,
      });
    });
    if (!p.code) continue;
    const top = rows[p.r]!.z;
    const last = p.r + p.h - 1;
    spots.set(p.key, {
      rect: [
        p.c * stepX - EDGE,
        top - EDGE,
        p.w * stepX - CELL.gapX + 2 * EDGE,
        rows[last]!.z + CELL.h - top + 2 * EDGE,
      ],
      top: p.r,
      bottom: last,
    });
  }
  // The systems: two in a column.
  o.systems.forEach((key, i) => {
    const across = columns * 2;
    if (i % across === 0) {
      z += i === 0 ? SYSTEMS_GAP : SMALL.gapZ;
      row(SMALL.h, i === 0 ? SYSTEMS_GAP : SMALL.gapZ);
    }
    const at = i % across;
    const r = rows.length - 1;
    spots.set(key, {
      rect: [
        Math.floor(at / 2) * stepX + (at % 2) * (CELL.w - SMALL.w),
        rows[r]!.z,
        SMALL.w,
        SMALL.h,
      ],
      top: r,
      bottom: r,
    });
  });
  let othersTop: number | null = null;
  o.others.forEach((key, i) => {
    if (i % columns === 0) {
      const gap = i === 0 ? CELL.gapZ * 1.6 : CELL.gapZ;
      z += rows.length > 0 ? gap : 0;
      row(CELL.h, gap);
      othersTop ??= z - CELL.h;
    }
    const r = rows.length - 1;
    spots.set(key, {
      rect: [(i % columns) * stepX, rows[r]!.z, CELL.w, CELL.h],
      top: r,
      bottom: r,
    });
  });
  const width = columns * stepX - CELL.gapX;
  const runs: Rect = [-EDGE, top - EDGE, width + 2 * EDGE, z - top + 2 * EDGE];
  const stepsX = (width - stepsWide) / 2;
  steps.forEach((key, i) =>
    // Above the first row: the way down from it is as from any row.
    spots.set(key, {
      rect: [stepsX + i * (STEP.w + STEP.gap), TOP, STEP.w, STEP.h],
      top: -1,
      bottom: -1,
    }),
  );

  // The work: who did it, day by day, and what came of it.
  z += WORK_GAP;
  const lane = z - 40;
  const work = rows.length;
  const below: Rect = [(width - o.below[0]) / 2, z, ...o.below];
  const beside = 150;
  const leftX = below[0] - beside - CARD[0];
  const rightX = below[0] + below[2] + beside;
  const sides = new Map<string, { rect: Rect; gate: number; door: number }>();
  o.left.forEach((key, i) =>
    sides.set(key, {
      rect: [leftX, z + i * (CARD[1] + 22), ...CARD],
      gate: leftX + CARD[0] + 50 + i * 16,
      door: leftX + CARD[0],
    }),
  );
  o.right.forEach((key, i) =>
    sides.set(key, {
      rect: [rightX, z + i * (CARD[1] + 22), ...CARD],
      gate: rightX - 50 - i * 16,
      door: rightX,
    }),
  );

  const corridors = Array.from(
    { length: columns + 1 },
    (_, c) => c * stepX - CELL.gapX / 2,
  );
  const middle = (from: number, w: number) => from + w / 2;
  const way: Grid['way'] = (from, to, tile) => {
    const id = `${from}>${to}`;
    const [s1, s2, s3] = [spread(id, 7), spread(id, 31), spread(id, 101)];
    const laneOf = (r: number, by: number) =>
      r >= work ? lane + by * 24 : rows[r]!.lane + by * rows[r]!.room * 0.55;
    const portOf = ([x, , w]: Rect, by: number) => middle(x, w) + by * w * 0.55;
    const corridor = (a: number, b: number) =>
      corridors.toSorted(
        (p, q) =>
          Math.abs(p - a) + Math.abs(p - b) - Math.abs(q - a) - Math.abs(q - b),
      )[0]! +
      s3 * CELL.gapX * 0.55;
    const a = spots.get(from);
    const b = spots.get(to);
    const out = sides.get(from);
    const into = sides.get(to);
    if (out && b) {
      const { rect, gate, door } = out;
      const x = portOf(b.rect, s2);
      const at = middle(rect[1], rect[3]);
      return wayOf([
        [door, at],
        [gate, at],
        [gate, laneOf(work, s1)],
        ...up(work, b, gate, x),
      ]);
    }
    if (!a) return null;
    const ax = portOf(a.rect, s1);
    const [, az, , ah] = a.rect;
    if (into || to === 'below') {
      const door: Point[] = into
        ? [
            [into.gate, laneOf(work, s2)],
            [into.gate, middle(into.rect[1], into.rect[3])],
            [into.door, middle(into.rect[1], into.rect[3])],
          ]
        : tile
          ? [
              [middle(tile[0], tile[2]), laneOf(work, s2)],
              [middle(tile[0], tile[2]), middle(tile[1], tile[3])],
            ]
          : [
              [middle(below[0], below[2]), laneOf(work, s2)],
              [middle(below[0], below[2]), below[1]],
            ];
      return wayOf([[ax, az + ah], ...down(a, work, ax, door[0]![0]), ...door]);
    }
    if (!b) return null;
    const bx = portOf(b.rect, s2);
    if (b.top > a.bottom)
      return wayOf([
        [ax, az + ah],
        ...down(a, b.top, ax, bx),
        [bx, laneOf(b.top, s2)],
        [bx, b.rect[1]],
      ]);
    if (b.bottom < a.top)
      return wayOf([
        [ax, az],
        [ax, laneOf(a.top, s1)],
        ...up(a.top, b, ax, bx),
      ]);
    // Side by side it is one straight line; else around what stands between.
    const [left, right] = a.rect[0] < b.rect[0] ? [a, b] : [b, a];
    const room = right.rect[0] - left.rect[0] - left.rect[2];
    if (room <= CELL.gapX) {
      const at = middle(az, Math.min(ah, b.rect[3])) + s1 * ah * 0.5;
      const ends: Point[] = [
        [left.rect[0] + left.rect[2], at],
        [right.rect[0], at],
      ];
      return wayOf(left === a ? ends : ends.toReversed());
    }
    const under = laneOf(a.bottom + 1, s1);
    return wayOf([
      [ax, az + ah],
      [ax, under],
      [bx, under],
      [bx, b.rect[1] + b.rect[3]],
    ]);

    /** To the room above row `r`, not yet along it. */
    function down(from_: Spot, r: number, x: number, end: number): Point[] {
      if (r === from_.bottom + 1) return [[x, laneOf(r, s2)]];
      const c = corridor(x, end);
      return [
        [x, laneOf(from_.bottom + 1, s1)],
        [c, laneOf(from_.bottom + 1, s1)],
        [c, laneOf(r, s2)],
      ];
    }
    /** From the room above row `r` to the bottom of what lies higher. */
    function up(r: number, end: Spot, x: number, port: number): Point[] {
      const foot = end.rect[1] + end.rect[3];
      if (end.bottom === r - 1)
        return [
          [port, laneOf(r, s1)],
          [port, foot],
        ];
      const c = corridor(x, port);
      return [
        [c, laneOf(r, s1)],
        [c, laneOf(end.bottom + 1, s2)],
        [port, laneOf(end.bottom + 1, s2)],
        [port, foot],
      ];
    }
  };

  return {
    at: new Map([
      ...[...spots].map(([k, s]) => [k, s.rect] as const),
      ...[...sides].map(([k, s]) => [k, s.rect] as const),
    ]),
    below,
    othersTop,
    runs,
    steps: steps.length > 0 ? [stepsX, TOP, stepsWide, STEP.h] : null,
    x: [
      Math.min(-EDGE, leftX, stepsX),
      Math.max(width + EDGE, rightX + CARD[0], stepsX + stepsWide),
    ],
    z: [TOP - EDGE, below[1] + below[3]],
    way,
  };
}
