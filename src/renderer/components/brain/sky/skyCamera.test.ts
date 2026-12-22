import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { SkyPart } from './skyLayout';
import {
  cardPoint,
  lookDown,
  partsBlock,
  ringFit,
  ringOnScreen,
  writeCardEnds,
  type RingInput,
} from './skyCamera';

const part = (x: number, y: number) => ({ at: { x, y } }) as SkyPart;
/** Seven cards in three columns, the largest three high. */
const SEVEN = partsBlock(
  [-188, 0, 188].flatMap((x) => [part(x, -74), part(x, 74)]),
  false,
);
/** Eight cards in four columns. */
const FOUR_COLUMNS = partsBlock(
  [-282, -94, 94, 282].flatMap((x) => [part(x, -37), part(x, 37)]),
  false,
);
const input = (over: Partial<RingInput> = {}): RingInput => ({
  radius: 112,
  reach: 21,
  left: 490,
  above: 380,
  below: 380,
  height: 760,
  block: SEVEN,
  ...over,
});
/** The smallest sky: a 960 x 600 window (its least) with the navigation open, 740 px wide. */
const small = { left: 370, above: 260, below: 260, height: 520 };
/** The smallest sky four columns of cards fit in, with the ring passing them: 840 px wide. */
const smallForFour = { ...small, left: 420 };

/** Whether a point of the ring lies on the block of cards. */
const onBlock = (
  p: { x: number; y: number },
  b: ReturnType<typeof partsBlock>,
) => Math.abs(p.x) < b.x && p.y > -b.above && p.y < b.below;

describe('ringFit', () => {
  it.each([
    ['a wide window', input()],
    ['a wide window, four columns', input({ block: FOUR_COLUMNS })],
    ['a small window', input(small)],
    [
      'a small window, four columns',
      input({ ...smallForFour, block: FOUR_COLUMNS }),
    ],
    [
      'a small window and a big ring',
      input({ ...smallForFour, radius: 263, reach: 61, block: FOUR_COLUMNS }),
    ],
  ])('%s: the whole ring is in view and passes the cards', (_name, i) => {
    const ring = ringOnScreen(i, ringFit(i));
    for (const p of ring) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(i.left);
      expect(-p.y).toBeLessThanOrEqual(i.above);
      expect(p.y).toBeLessThanOrEqual(i.below);
      expect(onBlock(p, i.block)).toBe(false);
    }
  });

  it('shows the chapters whole where there is room, near ones below the middle and far ones above', () => {
    const i = input();
    const ring = ringOnScreen(i, ringFit(i));
    for (const p of ring)
      expect(Math.abs(p.x) + i.reach * p.scale).toBeLessThanOrEqual(i.left);
    const near = ring.reduce((a, b) => (b.scale > a.scale ? b : a));
    const far = ring.reduce((a, b) => (b.scale < a.scale ? b : a));
    expect(near.y).toBeGreaterThan(i.block.below);
    expect(far.y).toBeLessThan(-i.block.above);
  });

  it('comes no closer than a caller leaves room for', () => {
    const roomy = ringFit(input());
    const tight = ringFit(input({ above: 240, below: 300 }));
    expect(tight.dist).toBeGreaterThan(roomy.dist);
  });

  it('gives an answer when nothing fits', () => {
    const fit = ringFit(
      input({ left: 60, above: 40, below: 40, height: 80, radius: 0 }),
    );
    expect(Number.isFinite(fit.dist) && fit.dist > 0).toBe(true);
  });
});

describe('partsBlock', () => {
  it('is the cards around the middle, with the card that counts the rest under them', () => {
    expect(partsBlock([], false)).toEqual({ x: 0, above: 0, below: 0 });
    const b = partsBlock([part(-145, 37), part(145, -37)], false);
    expect(b).toEqual({ x: 145 + 88, above: 37 + 30, below: 37 + 30 });
    // Clear of the lowest card, whose half is 30 px, and of its own, 23 px.
    expect(partsBlock([part(0, 0)], true).below).toBeGreaterThanOrEqual(
      30 + 23 + 30,
    );
  });
});

describe('cardPoint', () => {
  it.each([0.3, 2, 4.4])(
    'is the point behind the card, whichever way the camera looks (%s)',
    (theta) => {
      const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 3000);
      camera.position.set(
        300 * Math.cos(theta),
        140,
        300 * Math.sin(theta) + 9,
      );
      camera.lookAt(4, 2, 0);
      camera.updateMatrixWorld();
      const at = { x: 145, y: -74 };
      const on = (p: number[]) => {
        const v = new THREE.Vector3(...p).project(camera);
        return [(v.x * 0.5 + 0.5) * 900, (-v.y * 0.5 + 0.5) * 600];
      };
      const point = cardPoint(camera.matrixWorld.elements, 50, 600, at)!;
      const middle = on([0, 0, 0]);
      expect(on(point)[0]).toBeCloseTo(middle[0] + 145, 3);
      expect(on(point)[1]).toBeCloseTo(middle[1] - 74, 3);
    },
  );

  it('is nowhere when the middle is behind the camera', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 90);
    camera.updateMatrixWorld();
    expect(
      cardPoint(camera.matrixWorld.elements, 50, 600, { x: 0, y: 0 }),
    ).toBeNull();
  });
});

describe('writeCardEnds', () => {
  it('writes only the ends at cards, and gives a line to nowhere no length', () => {
    // Card 0 to a star, card 1 (nowhere) to a star, a star to card 0.
    const ends = [-1, 5, -2, 6, 7, -1];
    const at = new Float32Array(Array.from({ length: 18 }, (_, i) => i));
    expect(writeCardEnds(at, ends, [[90, 91, 92], null])).toBe(true);
    expect([...at]).toEqual([
      90, 91, 92, 3, 4, 5, 9, 10, 11, 9, 10, 11, 12, 13, 14, 90, 91, 92,
    ]);
  });

  it('between two cards follows the one that is there', () => {
    const at = new Float32Array(6);
    writeCardEnds(at, [-1, -2], [null, [1, 2, 3]]);
    expect([...at]).toEqual([1, 2, 3, 1, 2, 3]);
    writeCardEnds(at, [-1, -2], [null, null]);
    expect([...at]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('says when no end is at a card', () => {
    expect(writeCardEnds(new Float32Array(6), [1, 2], [])).toBe(false);
  });
});

describe('lookDown', () => {
  it('around parts stays above the ring, elsewhere nearly any way', () => {
    expect(lookDown(2.5, true)).toBeCloseTo(Math.PI / 2 - 0.2);
    expect(lookDown(1, true)).toBe(1);
    expect(lookDown(2.5, false)).toBe(2.5);
    expect(lookDown(0, false)).toBe(0.25);
  });
});
