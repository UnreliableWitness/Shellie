import { describe, expect, it } from 'vitest';
import { callOrder, gridOf, type GridIn } from './grid';
import type { Rect } from './layout';
import { along } from './ways';

const inside = ([x, z, w, h]: Rect, px: number, pz: number) =>
  px > x + 0.01 && px < x + w - 0.01 && pz > z + 0.01 && pz < z + h - 0.01;
const overlap = (a: Rect, b: Rect) =>
  a[0] < b[0] + b[2] &&
  b[0] < a[0] + a[2] &&
  a[1] < b[1] + b[3] &&
  b[1] < a[1] + a[3];
const names = (of: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${of}${i}`);
const input = (sizes: number[], systems: number, others: number): GridIn => ({
  houses: sizes.map((n, i) => ({
    key: `repo${i}`,
    services: names(`s${i}-`, n),
    code: i % 3 !== 2,
  })),
  systems: names('db', systems),
  others: names('other', others),
  left: ['you', 'colleagues', 'bots'],
  right: ['failed', 'releases'],
  below: [338, 340],
});

describe('callOrder', () => {
  it('puts who calls before who is called, also in a circle', () => {
    const c = (from: string, to: string) => ({ from, to });
    expect(
      callOrder(['db', 'api', 'web'], [c('web', 'api'), c('api', 'db')]),
    ).toEqual(['web', 'api', 'db']);
    expect(
      callOrder(['a', 'b'], [c('a', 'b'), c('b', 'a'), c('a', 'a')]),
    ).toHaveLength(2);
    expect(callOrder(['a'], [c('gone', 'a'), c('a', 'gone')])).toEqual(['a']);
  });
});

describe('the grid', () => {
  it.each([
    [[1], 0, 0],
    [[1, 1, 1], 3, 1],
    [[6], 5, 0],
    [[1, 4, 1, 9, 2, 1, 1], 24, 5],
    [Array.from({ length: 24 }, () => 1), 24, 6],
    [[], 0, 3],
    [[1], 1, 0, 8],
    [[1, 4, 1, 9, 2, 1, 1], 24, 5, 7],
  ])('has a place and a way for all of %j', (sizes, systems, others, n = 0) => {
    const o = { ...input(sizes, systems, others), steps: names('step', n) };
    const g = gridOf(o);
    const services = o.houses.flatMap((h) => h.services);
    const cells = [...services, ...o.systems, ...o.others, ...o.steps];
    const rects = [...cells, ...o.left, ...o.right].map((k) => g.at.get(k)!);
    rects.push(g.below);
    rects.forEach((a, i) =>
      rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)),
    );
    for (const h of o.houses) {
      if (!h.code) {
        expect(g.at.has(h.key)).toBe(false);
        continue;
      }
      const house = g.at.get(h.key)!;
      for (const s of h.services)
        expect(
          inside(house, ...(g.at.get(s)!.slice(0, 2) as [number, number])),
        ).toBe(true);
    }
    // The way down from a step crosses nothing either.
    for (const from of o.steps)
      for (const to of services) {
        const w = g.way(from, to, null)!;
        for (let s = 0; s <= w.length; s += 7) {
          const [x, z] = along(w, s);
          expect(cells.some((k) => inside(g.at.get(k)!, x, z))).toBe(false);
        }
      }
    // A call goes from edge to edge, and over no other service or system.
    for (const from of services)
      for (const to of [...services, ...o.systems]) {
        if (from === to) continue;
        const w = g.way(from, to, null)!;
        for (let s = 0; s <= w.length; s += 7) {
          const [x, z] = along(w, s);
          expect(cells.some((k) => inside(g.at.get(k)!, x, z))).toBe(false);
        }
      }
    const code = [
      ...o.houses.filter((h) => h.code).map((h) => h.key),
      ...o.others,
    ];
    for (const k of code) {
      for (const who of o.left)
        expect(g.way(who, k, null)!.length).toBeGreaterThan(0);
      for (const to of o.right)
        expect(g.way(k, to, null)!.length).toBeGreaterThan(0);
      const w = g.way(k, 'below', [10, 2000, 4, 2])!;
      expect(along(w, w.length)).toEqual([12, 2001]);
    }
    expect(g.way('nobody', 'below', null)).toBeNull();
  });
});
