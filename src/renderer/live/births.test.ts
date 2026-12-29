import { describe, expect, it } from 'vitest';
import { Births } from './births';
import { along, routes } from './ways';
import { ROW, writeRows } from './letters';

const page = (...texts: string[]) =>
  texts.map((text, i) => ({ n: i + 1, text, changed: true }));

describe('births', () => {
  it('takes what is there at the first look as old, and what comes later as new, line by line', () => {
    let now = 10_000;
    const b = new Births(() => now);
    expect(b.of('a', page('one', 'two'))).toEqual([0, 0]);
    b.keep(['a']);
    expect(b.areFresh).toBe(false);
    now += 3000;
    const born = b.of('a', page('zero', 'one', 'two', 'three'));
    expect(born[1]).toBe(0);
    expect(born[2]).toBe(0);
    expect(born[0]).toBeGreaterThan(0);
    expect(born[3]).toBeGreaterThan(born[0]!);
    expect(b.last(['a'])).toEqual({ page: 0, line: 0 });
    now += 2600;
    expect(b.last(['a'])).toEqual({ page: 0, line: 3 });
    // The same page again: nothing is new, and what was new keeps its moment.
    expect(b.of('a', page('zero', 'one', 'two', 'three'))).toEqual(born);
    now += 60_000;
    expect(b.areFresh).toBe(false);
    expect(b.of('a', page('zero', 'one', 'two', 'three'))).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('takes a page that comes while the bot writes as new', () => {
    const b = new Births(() => 5000);
    b.of('a', page('one'));
    b.keep(['a']);
    expect(b.of('b', page('new'))[0]).toBeGreaterThan(0);
  });
});

describe('ways', () => {
  const scene = {
    blocks: [
      { key: 'a', rect: [0, -330, 200, 180] },
      { key: 'b', rect: [300, -330, 200, 180] },
    ],
    cards: [
      { key: 'you', rect: [-400, -330, 100, 60] },
      { key: 'failed', rect: [620, -330, 100, 60] },
    ],
    below: [80, -80, 330, 300],
    lane: -110,
  } as unknown as Parameters<typeof routes>[0];

  it('ends at the tile, and never crosses a block', () => {
    const way = routes(scene);
    const w = way('b', 'below', [100, 0, 4, 2])!;
    expect(along(w, w.length)).toEqual([102, 1]);
    expect(along(w, -5)).toEqual([400, -150]);
    for (const [from, to] of [
      ['you', 'a'],
      ['you', 'b'],
      ['b', 'failed'],
      ['a', 'below'],
    ] as const) {
      const v = way(from, to, null)!;
      for (let s = 1; s < v.length - 1; s++) {
        const [x, z] = along(v, s);
        for (const { rect } of scene.blocks)
          expect(
            x > rect[0] &&
              x < rect[0] + rect[2] &&
              z > rect[1] &&
              z < rect[1] + rect[3],
          ).toBe(false);
      }
    }
    expect(way('nobody', 'a', null)).toBeNull();
  });

  it('has no way in a project without code', () => {
    expect(routes({ ...scene, blocks: [] })('you', 'a', null)).toBeNull();
  });
});

describe('letters', () => {
  it('keeps to what the card can draw, and marks words of code', () => {
    const to = new Uint8Array(2 * ROW);
    writeRows(to, 1, ['\tconst é = “x”… 日'], true);
    const row = [...to.subarray(ROW)];
    expect(String.fromCharCode(...row.map((b) => b & 127)).slice(0, 20)).toBe(
      '    const e = "x". ?',
    );
    expect(row[4]! & 128).toBe(128);
    expect(row[10]! & 128).toBe(0);
    expect(to.subarray(0, ROW).every((b) => b === 0)).toBe(true);
  });
});
