import { describe, expect, it } from 'vitest';
import { Camera } from './camera';
import {
  calendarTiles,
  CALENDAR,
  codeBlock,
  places,
  sheetFor,
  type Rect,
} from './layout';
import { clockOf } from './time';

const inside = (a: Rect, b: Rect) =>
  a[0] >= b[0] - 1e-6 &&
  a[1] >= b[1] - 1e-6 &&
  a[0] + a[2] <= b[0] + b[2] + 1e-6 &&
  a[1] + a[3] <= b[1] + b[3] + 1e-6;
const overlap = (a: Rect, b: Rect) =>
  Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 1e-6 &&
  Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 1e-6;
const files = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    path: `src/f${i % 17}/g${i % 5}/file${i}.ts`,
    lines: 1 + ((i * 37) % 900),
  }));

describe('a block of code', () => {
  it('gives every file a place of its own inside the block', () => {
    const box: Rect = [10, 20, 300, 270];
    const { sheets, folders } = codeBlock(box, files(400));
    expect(sheets).toHaveLength(400);
    for (const s of sheets) expect(inside(s.rect, box)).toBe(true);
    for (let i = 0; i < sheets.length; i++)
      for (let k = i + 1; k < sheets.length; k++)
        expect(overlap(sheets[i]!.rect, sheets[k]!.rect)).toBe(false);
    expect(folders[0]).toMatchObject({ path: '', depth: 1 });
  });

  it('lays out the largest project it takes, with finite numbers', () => {
    const { sheets } = codeBlock([0, 0, 400, 360], files(12_000));
    expect(sheets).toHaveLength(12_000);
    for (const s of sheets)
      expect(s.pitch > 0 && Number.isFinite(s.column)).toBe(true);
  });

  it('holds all lines of a sheet', () => {
    for (const n of [0, 1, 50, 5000]) {
      const s = sheetFor([0, 0, 20, 12], n, { lift: 0 });
      const columns = Math.round((20 - 2 * s.margin) / s.column);
      expect(columns * s.rows).toBeGreaterThanOrEqual(n);
      expect(s.rows * s.pitch).toBeLessThanOrEqual(12 - 2 * s.margin + 1e-6);
    }
  });
});

describe('places', () => {
  it.each([0, 1, 2, 6])('keeps %i blocks, cards and calendar apart', (n) => {
    const p = places({
      blocks: Array.from({ length: n }, () => ({ lines: 300_000 })),
      left: 3,
      right: 2,
      below: [330, 340],
    });
    const all = [...p.blocks, ...p.left, ...p.right, p.below];
    for (let i = 0; i < all.length; i++)
      for (let k = i + 1; k < all.length; k++)
        expect(overlap(all[i]!, all[k]!)).toBe(false);
  });
});

describe('the calendar', () => {
  it('keeps every tile in its day, on a very busy one too', () => {
    const days = [...Array.from({ length: 900 }, () => 8), 0, 83];
    const tiles = calendarTiles(days);
    tiles.forEach((t, i) => {
      const d = days[i]!;
      expect(
        inside(t, [
          CALENDAR.edge + (d % 7) * CALENDAR.day[0],
          CALENDAR.edge + Math.floor(d / 7) * CALENDAR.day[1],
          ...CALENDAR.day,
        ]),
      ).toBe(true);
    });
    expect(overlap(tiles[0]!, tiles[1]!)).toBe(false);
  });
});

describe('the clock', () => {
  const day = 86_400;
  it('goes there and back', () => {
    const c = clockOf(5 * day, [100, 130, 4000, 2 * day, 2 * day + 5]);
    for (const t of [0, 100, 115, 3000, day, 5 * day])
      expect(c.toReal(c.toWall(t))).toBeCloseTo(t, 3);
    expect(c.toWall(5 * day)).toBeCloseTo(c.length);
  });

  it('takes half a minute to two minutes', () => {
    expect(clockOf(5 * day, []).length).toBe(30);
    expect(
      clockOf(
        5 * day,
        Array.from({ length: 2000 }, (_, i) => i * 200),
      ).length,
    ).toBe(120);
  });
});

describe('the camera', () => {
  const at = (d: number) => {
    const c = new Camera();
    Object.assign(c, { w: 1200, h: 700, d, x: 40, z: -50 });
    c.bounds = { x: [-500, 500], z: [-500, 500] };
    c.update();
    return c;
  };
  it.each([5, 200, 900])('finds a point back from the canvas at %i', (d) => {
    const c = at(d);
    const [sx, sy] = c.project(40 + d * 0.1, 0, -50 - d * 0.05)!;
    const [x, z] = c.ground(sx, sy)!;
    expect(x).toBeCloseTo(40 + d * 0.1, 2);
    expect(z).toBeCloseTo(-50 - d * 0.05, 2);
  });

  it('keeps what is under the pointer when it zooms', () => {
    const c = at(300);
    const before = c.ground(800, 300)!;
    c.zoomAt(0.5, 800, 300);
    const after = c.ground(800, 300)!;
    expect(after[0]).toBeCloseTo(before[0], 2);
    expect(after[1]).toBeCloseTo(before[1], 2);
  });
});

describe('from where all of it is seen', () => {
  const rects: [number, number, number, number][] = [
    [-600, -200, 400, 300],
    [900, 100, 300, 120],
    [-100, 200, 500, 260],
  ];
  it.each([
    [1440, 860],
    [1000, 900],
    [390, 780],
    [2400, 700],
  ])('has every corner between heading and controls at %i by %i', (w, h) => {
    const c = new Camera();
    Object.assign(c, { w, h });
    Object.assign(c, c.toSee(rects));
    c.update();
    const seen = rects.flatMap(([x, z, a, b]) => [
      c.project(x, 0, z)!,
      c.project(x + a, 0, z + b)!,
      c.project(x, 0, z + b)!,
      c.project(x + a, 0, z)!,
    ]);
    for (const [x, y] of seen) {
      expect(x).toBeGreaterThan(10);
      expect(x).toBeLessThan(w - 10);
      expect(y).toBeGreaterThan(70);
      expect(y).toBeLessThan(h - 60);
    }
    // And no farther than that takes.
    const wide =
      Math.max(...seen.map((q) => q[0])) - Math.min(...seen.map((q) => q[0]));
    const high =
      Math.max(...seen.map((q) => q[1])) - Math.min(...seen.map((q) => q[1]));
    expect(Math.max(wide / (w - 72), high / (h - 192))).toBeGreaterThan(0.9);
  });

  it('is somewhere for a project with nothing in it', () => {
    const c = new Camera();
    Object.assign(c, { w: 800, h: 600 });
    expect(Number.isFinite(c.toSee([[0, 0, 0, 0]]).d)).toBe(true);
  });
});
