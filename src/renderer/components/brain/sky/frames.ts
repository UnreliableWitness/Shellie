/** What is going on in the scene, for deciding whether a frame is worth drawing. */
export type Motion = {
  /** The camera is on its way somewhere. */
  flying: boolean;
  pointerDown: boolean;
  /** The user asked for reduced motion: nothing moves by itself. */
  reduced: boolean;
  /** Something changed that the last frame does not show. */
  dirty: boolean;
};

/** The ambient motion (twinkle, pulse, the dots along a lit line) is drawn at most this often, in ms: 30 frames a second. */
const AMBIENT_MS = 33;

/**
 * Whether to draw a frame now. What the user drives (a flight, a drag, a change, another star under the pointer) is
 * drawn at the display's rate; the motion the scene makes by itself at 30 frames a second at most, and never with
 * reduced motion. A pointer that rests over the scene changes nothing.
 */
export function frameDue(m: Motion, now: number, lastDraw: number): boolean {
  if (m.dirty || m.flying || m.pointerDown) return true;
  if (m.reduced) return false;
  return now - lastDraw >= AMBIENT_MS;
}
