/**
 * Five days are played in at most two minutes, so a moment on the bar is not a moment of the day: the time between two
 * events takes the longer the longer it was, but a night no more than a few hours at work.
 */
export type Clock = {
  /** How long it plays, in seconds. */
  length: number;
  /** A moment of the recording (seconds from its start) as a moment of playing it. */
  toWall: (real: number) => number;
  toReal: (wall: number) => number;
};

const LONGEST = 120;
const SHORTEST = 30;

export function clockOf(span: number, events: readonly number[]): Clock {
  const at = [
    ...new Set([0, ...events.filter((t) => t > 0 && t < span), span]),
  ].toSorted((a, b) => a - b);
  const gaps = at.slice(1).map((t, i) => Math.sqrt(t - at[i]!));
  const sum = gaps.reduce((n, g) => n + g, 0) || 1;
  const length = Math.min(LONGEST, SHORTEST + events.length * 0.6);
  const wall = [0];
  for (const g of gaps) wall.push(wall.at(-1)! + (g / sum) * length);
  const along = (from: readonly number[], to: readonly number[], v: number) => {
    let lo = 1;
    let hi = from.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (from[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    const [a, b] = [from[lo - 1]!, from[lo]!];
    const part = Math.min(1, Math.max(0, (v - a) / (b - a || 1)));
    return to[lo - 1]! + (to[lo]! - to[lo - 1]!) * part;
  };
  return {
    length,
    toWall: (real) => along(at, wall, real),
    toReal: (w) => along(wall, at, w),
  };
}
