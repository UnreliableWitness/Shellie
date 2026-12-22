import type { SkyPart } from './skyLayout';

/** Half a card's greatest width and height in px, as `sky.css` draws it. */
export const CARD_HALF = { x: 88, y: 30 };
/** From the lowest card near the middle to the card that counts the rest, centre to centre. */
export const MORE_STEP = 56;
/** Room kept beyond the outermost chapters for their names, and at the sides. */
const NAME_ROOM = 26;
const SIDE_ROOM = 8;

/** The cards as one block around the middle, in px: half its width, and how far it goes up and down. */
export type PartsBlock = { x: number; above: number; below: number };

/** Where the card that counts the rest stands: under the cards that are above it, below the middle. */
export function moreAt(parts: SkyPart[]): number {
  // One column step to the side is clear of it.
  const over = parts.filter((p) => Math.abs(p.at.x) < CARD_HALF.x * 2);
  return Math.max(0, ...over.map((p) => p.at.y)) + MORE_STEP;
}

export function partsBlock(parts: SkyPart[], more: boolean): PartsBlock {
  if (parts.length === 0) return { x: 0, above: 0, below: 0 };
  const ys = parts.map((p) => p.at.y);
  return {
    x: Math.max(...parts.map((p) => Math.abs(p.at.x))) + CARD_HALF.x,
    above: CARD_HALF.y - Math.min(...ys),
    below: Math.max(...ys, more ? moreAt(parts) : 0) + CARD_HALF.y,
  };
}

export type RingInput = {
  /** The ring of chapters around the origin, and how far the largest chapter reaches from its centre, in units. */
  radius: number;
  reach: number;
  /** Free px from the middle to the sides, up and down. */
  left: number;
  above: number;
  below: number;
  /** The host's height, which the camera's angle of view covers. */
  height: number;
  block: PartsBlock;
};

/** How the camera sees the whole ring: from how far, how steeply down (radians), and its angle of view in degrees. */
export type RingFit = { dist: number; tilt: number; fov: number };

const TILTS = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
/** The first is the sky's own; a narrower one has a flatter ring, which passes a wide block of cards. */
const FOVS = [50, 40, 30, 20];
/** How much of a chapter must be in view when it is at the side. */
const WHOLE = [1, 0.75, 0.5, 0.25, 0];
const POINTS = 48;

/** Pixels per unit at `depth` before the camera. */
const pxPerUnit = (height: number, fov: number, depth: number) =>
  height / (2 * Math.tan((fov * Math.PI) / 360) * depth);

/** Points of the ring in px from the middle, y down, with their scale (px per unit; larger is nearer). */
export function ringOnScreen(
  { radius, height }: RingInput,
  { dist, tilt, fov }: RingFit,
): { x: number; y: number; scale: number }[] {
  return Array.from({ length: POINTS }, (_, i) => {
    const angle = (i / POINTS) * 2 * Math.PI;
    const away = radius * Math.sin(angle);
    const scale = pxPerUnit(height, fov, dist + away * Math.cos(tilt));
    return {
      x: radius * Math.cos(angle) * scale,
      y: -away * Math.sin(tilt) * scale,
      scale,
    };
  });
}

/** The nearest distance from which the ring, with this much of its chapters, is inside the free room. */
function nearest(
  input: RingInput,
  tilt: number,
  fov: number,
  whole: number,
): number {
  const reach = input.reach * whole;
  const name = NAME_ROOM * whole;
  const side = SIDE_ROOM * whole;
  const inside = (dist: number) =>
    ringOnScreen(input, { dist, tilt, fov }).every(
      (p) =>
        Math.abs(p.x) + reach * p.scale <= input.left - side &&
        // A chapter is a little flatter than it is wide.
        -p.y + reach * 0.9 * p.scale + name <= input.above &&
        p.y + reach * 0.9 * p.scale + name <= input.below,
    );
  // Never inside the ring, and never so far that it is a dot.
  let low = input.radius * 1.05 + 1;
  let high = (input.radius + input.reach + 1) * 60;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (inside(mid)) high = mid;
    else low = mid;
  }
  return high;
}

const passes = (input: RingInput, fit: RingFit) =>
  !ringOnScreen(input, fit).some(
    (p) =>
      Math.abs(p.x) < input.block.x &&
      -p.y < input.block.above &&
      p.y < input.block.below,
  );

/**
 * The overview of a ring of chapters around the cards: as near as the room allows, looking down just steeply enough
 * that the ring passes above, beside and below the cards. In a small window a wide block leaves no room for that,
 * so there the chapters may go over the edge for a part while they are at the side.
 */
export function ringFit(input: RingInput): RingFit {
  for (const whole of WHOLE)
    for (const fov of FOVS)
      for (const tilt of TILTS) {
        const fit = { dist: nearest(input, tilt, fov, whole), tilt, fov };
        if (passes(input, fit)) return fit;
      }
  // More cards than the window has room for: the whole ring, steep.
  const [tilt, fov] = [0.9, FOVS[0]];
  return { dist: nearest(input, tilt, fov, 1), tilt, fov };
}

/**
 * The point behind a card: `at` px from the middle, on the plane through the origin that faces the camera. `m` is
 * the camera's world matrix, by column. Null when the origin is not before the camera.
 */
export function cardPoint(
  m: ArrayLike<number>,
  fov: number,
  height: number,
  at: { x: number; y: number },
): [number, number, number] | null {
  // The camera looks along its own -z, so its place along z is how far the origin is.
  const depth = m[12] * m[8] + m[13] * m[9] + m[14] * m[10];
  if (depth <= 0) return null;
  const scale = pxPerUnit(height, fov, depth);
  const right = at.x / scale;
  const up = -at.y / scale;
  return [
    m[0] * right + m[4] * up,
    m[1] * right + m[5] * up,
    m[2] * right + m[6] * up,
  ];
}

/**
 * Moves the ends at cards in an array of line points to where the cards are now; `ends` says per point which star it
 * is at, or a part as -1 - its index. A card that is nowhere to be seen leaves its line without length. False when no
 * end is at a card.
 */
export function writeCardEnds(
  points: Float32Array,
  ends: number[],
  cards: ([number, number, number] | null)[],
): boolean {
  let any = false;
  for (let i = 0; i < ends.length; i++) {
    if (ends[i] >= 0) continue;
    any = true;
    const other = i % 2 ? i - 1 : i + 1;
    const card =
      cards[-1 - ends[i]] ?? (ends[other] < 0 ? cards[-1 - ends[other]] : null);
    if (card) points.set(card, i * 3);
    else if (ends[other] < 0) points.fill(0, i * 3, i * 3 + 3);
    else points.copyWithin(i * 3, other * 3, other * 3 + 3);
  }
  return any;
}

/**
 * The camera's angle from straight down, within its range. Around parts one looks down on the ring, so near chapters
 * stay below the cards.
 */
export function lookDown(phi: number, aroundParts: boolean): number {
  const lowest = aroundParts ? Math.PI / 2 - 0.2 : 2.9;
  return Math.min(lowest, Math.max(0.25, phi));
}
