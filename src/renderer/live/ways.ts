import { TOP, type Rect } from './layout';

export type Point = [x: number, z: number];
export type Way = { points: Point[]; at: number[]; length: number };

export const wayOf = (list: Point[]): Way => {
  const points = list.filter(
    (p, i) => i === 0 || p[0] !== list[i - 1]![0] || p[1] !== list[i - 1]![1],
  );
  const at = [0];
  for (let i = 1; i < points.length; i++)
    at.push(
      at[i - 1]! +
        Math.hypot(
          points[i]![0] - points[i - 1]![0],
          points[i]![1] - points[i - 1]![1],
        ),
    );
  return { points, at, length: at.at(-1)! };
};

/** The point of a way so far from its start. */
export function along(w: Way, far: number): Point {
  const s = Math.min(w.length, Math.max(0, far));
  let k = 1;
  while (k < w.points.length - 1 && w.at[k]! < s) k++;
  const [a, b] = [w.points[k - 1]!, w.points[k] ?? w.points[k - 1]!];
  const t = (s - w.at[k - 1]!) / (w.at[k]! - w.at[k - 1]! || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Ways between blocks, cards and what is below, straight and around the blocks, by one rule for every project. */
export function routes(scene: {
  blocks: readonly { key: string; rect: Rect }[];
  cards: readonly { key: string; rect: Rect }[];
  below: Rect;
  lane: number;
}): (from: string, to: string, tile: Rect | null) => Way | null {
  const blocks = scene.blocks.map((b) => b.rect);
  const first = blocks[0];
  const last = blocks.at(-1);
  if (!first || !last) return () => null;
  const high = TOP - 28;
  const out = last[0] + last[2] + 58;
  const middleX = (r: Rect) => r[0] + r[2] / 2;
  const middleZ = (r: Rect) => r[1] + r[3] / 2;
  const beside = (z: number, r: Rect) =>
    Math.min(r[1] + r[3] - 14, Math.max(r[1] + 14, z));
  return (from, to, tile) => {
    const a = scene.blocks.find((b) => b.key === from)?.rect;
    if (a && to === 'below') {
      const [bx, bz, bw] = scene.below;
      const x = tile
        ? middleX(tile)
        : Math.min(bx + bw - 20, Math.max(bx + 20, middleX(a)));
      return wayOf([
        [middleX(a), a[1] + a[3]],
        [middleX(a), scene.lane],
        [x, scene.lane],
        [x, tile ? middleZ(tile) : bz],
      ]);
    }
    const cardFrom = scene.cards.find((c) => c.key === from)?.rect;
    const b = scene.blocks.find((k) => k.key === to)?.rect;
    if (cardFrom && b) {
      const right = cardFrom[0] + cardFrom[2];
      const z = middleZ(cardFrom);
      const gap = first[0] - 60;
      if (b === first)
        return wayOf([
          [right, z],
          [gap, z],
          [gap, beside(z, b)],
          [b[0], beside(z, b)],
        ]);
      return wayOf([
        [right, z],
        [gap, z],
        [gap, high],
        [middleX(b), high],
        [middleX(b), b[1]],
      ]);
    }
    const cardTo = scene.cards.find((c) => c.key === to)?.rect;
    if (a && cardTo) {
      const z = middleZ(cardTo);
      return wayOf([
        [a[0] + a[2], beside(z, a)],
        [out, beside(z, a)],
        [out, z],
        [cardTo[0], z],
      ]);
    }
    return null;
  };
}
