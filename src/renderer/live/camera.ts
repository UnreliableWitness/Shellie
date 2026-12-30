/** Looks straight down on a line of code, and from the side on the whole. */

const VIEW_ANGLE = 0.62;
export const TAN = Math.tan(VIEW_ANGLE / 2);
const NEAR = 0.02;
const CLOSEST = 0.4;

export const clamp = (v: number, a: number, b: number) =>
  Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** From 0 at `a` to 1 at `b`, slow at both ends. */
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

type V3 = [number, number, number];
export type Spot = { x: number; z: number; d: number };
export type Projected = [x: number, y: number, far: number];

export class Camera {
  x = 0;
  z = 0;
  /** From the point it looks at. */
  d = 1000;
  /** How high that point lies. */
  y = 0;
  w = 1;
  h = 1;
  /** From where all of it is seen. */
  whole = 2000;
  bounds = { x: [-1, 1], z: [-1, 1] };
  /** World to screen, column by column; the depth is reversed: 1 near, 0 far away. */
  readonly matrix = new Float32Array(16);
  eye: V3 = [0, 1, 0];

  private view() {
    const pitch = mix(1.5533, 0.74, smooth(60, 900, this.d));
    const turn = mix(0, 0.36, smooth(90, 1000, this.d));
    const c = Math.cos(pitch);
    const dir: V3 = [Math.sin(turn) * c, Math.sin(pitch), Math.cos(turn) * c];
    const right: V3 = [Math.cos(turn), 0, -Math.sin(turn)];
    const up: V3 = [
      dir[1] * right[2] - dir[2] * right[1],
      dir[2] * right[0] - dir[0] * right[2],
      dir[0] * right[1] - dir[1] * right[0],
    ];
    const eye: V3 = [
      this.x + dir[0] * this.d,
      this.y + dir[1] * this.d,
      this.z + dir[2] * this.d,
    ];
    return { eye, right, up, dir };
  }

  update(): void {
    const { eye, right, up, dir } = this.view();
    this.eye = eye;
    const fx = this.h / this.w / TAN;
    const fy = 1 / TAN;
    const dot = (a: V3) => a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2];
    const m = this.matrix;
    for (let i = 0; i < 3; i++) {
      m[i * 4] = right[i]! * fx;
      m[i * 4 + 1] = up[i]! * fy;
      m[i * 4 + 2] = 0;
      m[i * 4 + 3] = -dir[i]!;
    }
    m[12] = -dot(right) * fx;
    m[13] = -dot(up) * fy;
    m[14] = this.d * NEAR;
    m[15] = dot(dir);
  }

  /** Where a point is on the canvas; null when it is behind the eye. */
  project(x: number, y: number, z: number): Projected | null {
    const m = this.matrix;
    const q = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (q <= this.d * NEAR) return null;
    const a = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / q;
    const b = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / q;
    return [((a + 1) * this.w) / 2, ((1 - b) * this.h) / 2, q];
  }

  /** What a point of the canvas shows, at the height the camera looks at. */
  ground(sx: number, sy: number): [number, number] | null {
    const v = this.view();
    const a = ((sx / this.w) * 2 - 1) * TAN * (this.w / this.h);
    const b = (1 - (sy / this.h) * 2) * TAN;
    const d = [0, 1, 2].map(
      (i) => v.right[i]! * a + v.up[i]! * b - v.dir[i]!,
    ) as V3;
    if (d[1] > -0.05) return null;
    const t = (this.y - v.eye[1]) / d[1];
    return [v.eye[0] + d[0] * t, v.eye[2] + d[2] * t];
  }

  /** How many pixels of the canvas a length takes at that distance. */
  pixels(far: number, length: number): number {
    return (length * this.h) / 2 / TAN / far;
  }

  keepInside(): void {
    this.x = clamp(this.x, this.bounds.x[0]!, this.bounds.x[1]!);
    this.z = clamp(this.z, this.bounds.z[0]!, this.bounds.z[1]!);
  }

  /** Nearer (under 1) or farther, with what is under that point of the canvas staying there. */
  zoomAt(by: number, sx: number, sy: number): void {
    const a = this.ground(sx, sy);
    this.d = clamp(this.d * by, CLOSEST, this.whole * 1.2);
    const b = this.ground(sx, sy);
    if (a && b) {
      this.x += a[0] - b[0];
      this.z += a[1] - b[1];
    }
    this.keepInside();
  }

  pan(from: [number, number], to: [number, number]): void {
    const a = this.ground(...from);
    const b = this.ground(...to);
    if (!a || !b) return;
    this.x += a[0] - b[0];
    this.z += a[1] - b[1];
    this.keepInside();
  }

  /** From where all these rectangles are on the canvas, between its heading and its controls. The camera itself stays. */
  toSee(
    rects: readonly (readonly [number, number, number, number])[],
    top = 104,
    /** How high something stands on them, from that far. */
    high_: (d: number) => number = () => 0,
    /** Kept free at its right. */
    beside = 0,
  ): Spot {
    const try_ = new Camera();
    try_.w = this.w;
    try_.h = this.h;
    const corners = rects.flatMap(([x, z, w, h]) =>
      [x, x + w].flatMap((a) => [z, z + h].map((b) => [a, b] as const)),
    );
    const ends = (at: number[]) => [Math.min(...at), Math.max(...at)] as const;
    const [left, right] = ends(corners.map((c) => c[0]));
    const [far, near] = ends(corners.map((c) => c[1]));
    try_.x = (left + right) / 2;
    try_.z = (far + near) / 2;
    try_.d = Math.max(right - left, near - far, 1) * 2;
    const [side, foot] = [36, 88];
    const wide = Math.max(this.w - 2 * side - beside, this.w * 0.5);
    const middle = (this.w - Math.min(beside, this.w * 0.5)) / 2;
    const high = Math.max(this.h - top - foot, this.h * 0.5);
    // It turns as it comes nearer, so it goes there in steps.
    for (let i = 0; i < 24; i++) {
      try_.update();
      const seen = corners.flatMap(([x, z]) =>
        [0, high_(try_.d)].flatMap((y) => try_.project(x, y, z) ?? []),
      );
      if (seen.length < corners.length * 6) {
        try_.d *= 1.5;
        continue;
      }
      const [l, r] = ends(seen.filter((_v, k) => k % 3 === 0));
      const [t, b] = ends(seen.filter((_v, k) => k % 3 === 1));
      const mid = try_.ground((l + r) / 2, (t + b) / 2);
      const aim = try_.ground(middle, top + high / 2);
      if (mid && aim) {
        try_.x += mid[0] - aim[0];
        try_.z += mid[1] - aim[1];
      }
      try_.d *= Math.max((r - l) / wide, (b - t) / high);
    }
    return { x: try_.x, z: try_.z, d: try_.d };
  }

  /** From how far a width fills the canvas. */
  toFit(width: number): number {
    return width / (2 * TAN * Math.min(this.w / this.h, 1.7));
  }
}
