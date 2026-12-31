import type { LivePulse } from '../../shared/liveRunning';
import type { LiveBranch } from '../../shared/liveView';
import { Camera, clamp, mix, smooth, TAN, type Spot } from './camera';
import {
  DRAWN_ON,
  gearOf,
  MIPS,
  STRIP,
  STRIPS,
  TEXTURE_USE,
  USE,
  type Gear,
} from './gear';
import { CHAR, sheetFor, type Rect, type Sheet } from './layout';
import { ROW, writeRows } from './letters';
import { drawLid, lidSize } from './lids';
import { Births, lineMarksOf } from './births';
import type {
  Lid as SceneLid,
  Moment,
  Pane,
  Scene,
  SceneCall,
  SceneEvent,
  SceneSheet,
  Stream,
  Tone,
} from './scene';
import { along, type Way } from './ways';

export type LiveTold = {
  status: string;
  tone: Tone;
  /** What the middle of the canvas shows, from close by. */
  where: string;
  /** The moment shown, in seconds since 1970; null at Now. */
  at: number | null;
  /** From 0 to 1, for the bar. */
  part: number;
  playing: boolean;
  /** A bot writes on this computer now, and can be followed. */
  canFollow: boolean;
  following: boolean;
  /** Figures of what runs are on the canvas, so they are worth asking for. */
  seesTraffic: boolean;
  /** What is on a branch is on the canvas, or nearly: so are they. */
  seesBranches: boolean;
  /** The service in the middle of which nobody said where its code is. */
  codeOf: string | null;
};
type LiveHandlers = {
  told: (t: LiveTold) => void;
  /** `branch`: the file as it is there (`LiveBranch.key`), not on the default branch. */
  text: (
    repoId: string,
    path: string,
    branch: string | null,
  ) => Promise<string[] | null>;
  /** The graphics card stopped; nothing is drawn any more. */
  lost: () => void;
};

/** A computer that cannot draw it. */
export class NoWebGpu extends Error {}

type Color = readonly [number, number, number];
const RED: Color = [0.96, 0.28, 0.33];
const GREEN: Color = [0.42, 0.82, 0.4];
const AMBER: Color = [0.95, 0.74, 0.28];
const BLUE: Color = [0.38, 0.7, 1];
const PALE: Color = [0.74, 0.83, 0.92];
const COLORS = { pale: PALE, blue: BLUE, red: RED, green: GREEN };
const TEXT = '#f4f2ee';
const QUIET = '#9aa3ad';
const css = (c: Color) => `rgba(${c.map((v) => Math.round(v * 255)).join()},1)`;

/** Room for what comes and goes: the branches' files and a bot's pages. */
const MOVING_SHEETS = 400;
const MOVING_LINES = 150_000;
/** Rows of letters on the card: the tiles', the pages', and the files somebody is close to. */
const TEXT_ROWS = 40_000;
const SHEET = 16;
/** How fast a pulse goes, in the view's own measure a second, and how long its tail is. */
const SPEED = 230;
const TAIL = 34;
/** How long something counts as just happened, in seconds. */
const FRESH = 2.4;
/** What a change leaves on its files, in hours. */
const GLOW_HOURS = 30;
const GLOW = { none: 0, bot: 1, branch: 2, waits: 3, changed: 10, lit: 0.99 };
/** From here on lines are thinner than a pixel, and some stand for all. */
const FAR = 620;
/** After resting this long it gives back the memory that only drawing needs: some hundreds of megabytes on a large screen. */
const REST_MS = 3000;
/** A sheet that is off the canvas this long gives its picture back. */
const UNSEEN_MS = 10_000;
/** At least this long at one page of a bot. */
const STAY_MS = 5000;
const PAGE: [number, number] = [64, 84];
const PAGE_ROWS = 110;

type Moving = Sheet & {
  key: string;
  branch: LiveBranch;
  path: string;
  page: number | null;
  under: number | null;
  y: number;
  lines: number;
  from: number;
  text: number;
};
type Lid = {
  pane: Pane;
  /** What it is drawn with, made when it is first seen. */
  made: {
    texture: GPUTexture;
    uniform: GPUBuffer;
    group: GPUBindGroup;
  } | null;
  /** What is on it. */
  lid: SceneLid | null;
  said: string;
  alpha: number;
  y: number;
  /** When it was last on the canvas. */
  seenAt: number;
};
type Pulse = { from: number; way: Way; color: Color; bad: boolean };

/** From this part of the canvas on the figures over something make way for what lies under them. */
const LOOKS: Record<
  Pane['look'],
  {
    /** Null: it rises as it goes. */
    y: number | null;
    gone: number;
    isTraffic: boolean;
  }
> = {
  block: { y: null, gone: 0.8, isTraffic: false },
  card: { y: null, gone: 0.8, isTraffic: false },
  small: { y: 9, gone: 0.8, isTraffic: false },
  // Above what is on a branch; the pages of a bot stay above them. The routes come as the figures go.
  service: { y: 33, gone: 0.72, isTraffic: true },
  routes: { y: 30, gone: 0.72, isTraffic: true },
  step: { y: 33, gone: 0.8, isTraffic: true },
};

/** Where the list of what stands out lies (`.live-finds`). */
const BESIDE = 290;
const LOW = 36;
const HIGH = 128;
/** The nearest it shows what is on a branch and what changed: from farther it is about what runs. */
const GIT_FROM = 430;
/** From here on they are asked for, so that they are there when somebody comes nearer. */
const GIT_SOON = 620;
/** From afar what runs floats above its code; from close by it comes down to where the way in begins. */
const floatOf = (d: number) => smooth(430, 860, d);
const CYAN: Color = [0.22, 0.62, 0.82];
const HOT: Color = [0.55, 0.9, 1];

const PAGE_LIFT = 44;
/** Calls run over the code; what goes on with the code itself runs under them, on the ground. */
const CALL_HEIGHT = 14;
/** How fast a call goes, and at most one so often on a line, in seconds: more than that nobody can count. */
const CALL_SPEED = 120;
/** A call that takes long goes slowly: from a few milliseconds to a second and more. */
const speedOf = (ms: number | null) =>
  ms === null
    ? CALL_SPEED
    : mix(230, 34, clamp(Math.log10(Math.max(1, ms) / 10) / 2, 0, 1));
const CALL_EVERY = 0.7;
/** While only calls go by it draws about thirty times a second: they are slow, and it can go on all day. */
const CALM_MS = 28;
const holds = ([x, z, w, h]: Rect, px: number, pz: number) =>
  px >= x && px < x + w && pz >= z && pz < z + h;
/** The ground a way crosses. */
const boundsOf = ({ points }: Way): Rect => {
  const [xs, zs] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [x, z] = [Math.min(...xs), Math.min(...zs)];
  return [x, z, Math.max(...xs) - x, Math.max(...zs) - z];
};
const isMoving = (s: SceneSheet | Moving): s is Moving => 'branch' in s;
const clock = () => performance.now();
const sumOf = (bytes: Uint8Array) =>
  bytes.reduce((n, b) => (n * 31 + b) >>> 0, bytes.length);

export class LiveEngine {
  private readonly camera = new Camera();
  private readonly abort = new AbortController();
  private readonly births = new Births();
  private scene: Scene | null = null;
  private branches: LiveBranch[] = [];
  private pulse: LivePulse | null = null;
  /** Calls are on their way over the canvas. */
  private isBusy = false;
  private moving: Moving[] = [];
  private lids: Lid[] = [];
  private calls: (SceneCall & { bounds: Rect })[] = [];
  /** The moment the sheets were placed for; null when they have to be placed again. */
  private placed: { wall: number; atNow: boolean; git: boolean } | null = null;
  private pulses: Pulse[] = [];
  private tracks: Way[] = [];
  /** By sheet: when it changed (playing time, recorded time). Only of sheets that ever do. */
  private changed = new Map<number, [wall: number, real: number][]>();
  private walls = new Map<string, number[]>();
  private sheetData = new Float32Array(0);
  private sheetCount = 0;
  private lineCount = 0;
  private movingAt = 0;
  private movingLines = 0;
  private buffers: GPUBuffer[] = [];
  private group: GPUBindGroup | null = null;
  private sheetBuffer!: GPUBuffer;
  private lineBuffer!: GPUBuffer;
  private textBuffer!: GPUBuffer;
  /** Rows of the pool: the fixed ones first, then files, begun anew when it is full. */
  private textFixed = 0;
  private textNext = 0;
  private readonly textOf = new Map<number, number>();
  private asking = new Set<number | string>();
  private said = '';
  /** The page the bot was last seen writing on. */
  private page = { key: '', since: 0 };
  private readonly neighbours = new Map<string, number | null>();
  /** Of files on a branch, by the file and its marks: another text has other marks. */
  private readonly movingText = new Map<string, number>();
  private readonly strips = new Float32Array(STRIPS * STRIP);
  private stripCount = 0;
  private readonly labels: [number, number, number, number][] = [];
  private color: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private restTimer = 0;
  /** The sheets are drawn on it one after the other, and kept on the card only. */
  private readonly board = document.createElement('canvas');
  /** What the names were last written for; null when they have to be written again. */
  private wrote: {
    scene: Scene;
    moving: Moving[];
    pulse: LivePulse | null;
    git: boolean;
    matrix: Float32Array;
  } | null = null;
  /** The moment shown, in playing time. */
  private wall = 0;
  private atNow = true;
  private playing = false;
  private following = false;
  private fly: {
    from: Spot;
    to: Spot;
    at: number;
    ms: number;
    done: () => void;
  } | null = null;
  private awakeUntil = 0;
  private frame = 0;
  private last = clock();
  private lidAt = 0;
  private seesTraffic = false;
  private toldAt = 0;
  private told = '';
  private isGone = false;

  private constructor(
    private readonly device: GPUDevice,
    private readonly canvas: HTMLCanvasElement,
    private readonly over: HTMLCanvasElement,
    private readonly context: GPUCanvasContext,
    private readonly format: GPUTextureFormat,
    private readonly gear: Gear,
    private readonly on: LiveHandlers,
    private readonly o: { calm: boolean; font: string },
  ) {
    this.listen();
    this.size();
    this.wake();
  }

  static async create(
    canvas: HTMLCanvasElement,
    over: HTMLCanvasElement,
    on: LiveHandlers,
    o: { calm: boolean; font: string; codeFont: string },
  ): Promise<LiveEngine> {
    const adapter = await navigator.gpu?.requestAdapter({
      powerPreference: 'high-performance',
    });
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!adapter || !context) throw new NoWebGpu();
    const device = await adapter.requestDevice();
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const engine = new LiveEngine(
      device,
      canvas,
      over,
      context,
      format,
      gearOf(device, format, o.codeFont),
      on,
      o,
    );
    void device.lost.then((why) => {
      if (why.reason !== 'destroyed' && !engine.isGone) on.lost();
    });
    return engine;
  }

  /** A new reading of the project. The camera stays, and at Now what came since is played. */
  setScene(scene: Scene): void {
    const before = this.scene;
    const was = before && before.start + before.clock.toReal(this.wall);
    this.scene = scene;
    this.clearScene();
    const c = this.camera;
    c.bounds = {
      x: [scene.x[0] - 40, scene.x[1] + 40],
      z: [scene.z[0] - 60, scene.z[1] + 60],
    };
    this.build(scene);
    this.size();
    // Another environment is another place.
    if (!before || before.place !== scene.place) {
      this.stop();
      Object.assign(c, this.home());
    }
    const at =
      was === null ? scene.span : clamp(was - scene.start, 0, scene.span);
    this.wall = scene.clock.toWall(at);
    if (this.atNow && !this.o.calm && scene.clock.length - this.wall < 20)
      this.playing = true;
    else if (this.atNow) this.wall = scene.clock.length;
    this.neighbours.clear();
    this.showBranches();
  }

  /** What goes on in the environment; null when that is not known. */
  setPulse(pulse: LivePulse | null): void {
    this.pulse = pulse;
    this.lidAt = 0;
    this.wake();
  }

  setBranches(branches: LiveBranch[]): void {
    // Asked every few seconds, and mostly the same: then it goes on resting.
    const said = JSON.stringify(branches, (_k, v) =>
      v instanceof Uint8Array ? sumOf(v) : v,
    );
    if (said === this.said) return;
    this.said = said;
    this.branches = branches;
    this.showBranches();
  }

  private showBranches(): void {
    if (!this.scene) return;
    this.placeMoving(this.scene);
    this.lidAt = 0;
    this.wake();
  }

  /** To a moment, from 0 to 1; 1 is Now. */
  seek(part: number): void {
    const s = this.scene;
    if (!s) return;
    this.playing = false;
    this.wall = clamp(part, 0, 1) * s.clock.length;
    this.atNow = part >= 1;
    this.lidAt = 0;
    this.wake();
  }

  play(on: boolean): void {
    if (!this.scene) return;
    this.following = false;
    if (on && this.wall >= this.scene.clock.length - 0.05) this.wall = 0;
    this.atNow = !on && this.wall >= this.scene.clock.length;
    this.playing = on;
    this.wake();
  }

  showAll(): void {
    this.stop();
    void this.flyTo(this.home(), 2200);
  }

  /** To services and systems, by their keys. */
  goTo(keys: readonly string[]): void {
    const rects = this.lids
      .filter((l) => keys.includes(l.pane.key))
      .map((l) => l.pane.rect);
    if (rects.length === 0) return;
    this.stop();
    const to = this.camera.toSee(rects, 150, (d) => HIGH * floatOf(d), BESIDE);
    // Of one service its figures stay on the canvas; nearer they make way for its routes.
    void this.flyTo({ ...to, d: Math.max(to.d, 640) }, 1400);
  }

  /** Flies to the pages of the bot that writes and stays with its last line, until somebody moves. */
  async follow(): Promise<void> {
    this.stop();
    this.seek(1);
    const pages = this.moving.filter((m) => m.page !== null);
    if (!pages.length) return;
    this.following = true;
    const [x0, z0] = pages[0]!.rect;
    const end = pages.at(-1)!.rect;
    const wide = end[0] + end[2] - x0;
    await this.flyTo(
      {
        x: x0 + wide / 2,
        z: z0 + PAGE[1] * 0.44,
        d:
          Math.max(
            this.camera.toFit(wide * 1.08),
            (PAGE[1] * 1.5) / (2 * TAN),
          ) + 64,
      },
      3000,
    );
  }

  /** For checks: a place to look from, and the time a frame takes. */
  look(to: Partial<Spot>): void {
    this.stop();
    Object.assign(this.camera, to);
    this.wake();
  }
  get spot(): Spot {
    return { x: this.camera.x, z: this.camera.z, d: this.camera.d };
  }

  dispose(): void {
    if (this.isGone) return;
    this.isGone = true;
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.restTimer);
    this.abort.abort();
    this.watch.disconnect();
    this.fly?.done();
    this.device.destroy();
  }

  // --- what it is made of ---

  private buffer(data: ArrayBufferView, usage: number): GPUBuffer {
    const size = Math.max(16, Math.ceil(data.byteLength / 4) * 4);
    const b = this.device.createBuffer({
      size,
      usage: usage | USE.written,
    });
    this.device.queue.writeBuffer(b, 0, data as BufferSource);
    this.buffers.push(b);
    return b;
  }

  private clearScene(): void {
    for (const b of this.buffers) b.destroy();
    for (const { made } of this.lids) {
      made?.texture.destroy();
      made?.uniform.destroy();
    }
    this.buffers = [];
    this.lids = [];
    this.pulses = [];
    this.changed.clear();
    this.walls.clear();
    this.textOf.clear();
    this.movingText.clear();
    this.asking = new Set();
  }

  private build(scene: Scene): void {
    const fixed = scene.sheets.length;
    this.movingAt = fixed;
    const folders = scene.blocks.flatMap((b) => b.folders);
    this.sheetCount =
      fixed + MOVING_SHEETS + folders.length + scene.plates.length;
    this.sheetData = new Float32Array(this.sheetCount * SHEET);
    this.lineCount = scene.marks.length / 4;
    const lines = new Uint32Array((this.lineCount + MOVING_LINES) * 2);
    const tiles = scene.sheets.filter((s) => s.text);
    this.textFixed = tiles.reduce((n, t) => n + t.lines, 0) + 3 * PAGE_ROWS;
    this.textNext = this.textFixed;
    const text = new Uint8Array((this.textFixed + TEXT_ROWS) * ROW);
    let row = 3 * PAGE_ROWS;
    scene.sheets.forEach((s, i) => {
      for (let n = 0; n < s.lines; n++) {
        const at = (s.from + n) * 4;
        const m = scene.marks;
        lines[(s.from + n) * 2] =
          m[at]! | (m[at + 1]! << 8) | (m[at + 2]! << 16);
        lines[(s.from + n) * 2 + 1] = ((i << 18) | n) >>> 0;
      }
      if (s.text) {
        writeRows(text, row, s.text, false);
        this.textOf.set(i, row);
        row += s.lines;
      }
      this.putSheet(i, s, {
        y: 3 + s.lift,
        glow: 0,
        text: this.textOf.get(i) ?? -1,
      });
    });
    const plate = (i: number, [x, z, w, h]: Rect, y: number, deep: number) =>
      this.sheetData.set(
        [
          x,
          z,
          w,
          h,
          0,
          0,
          0,
          0,
          y,
          0,
          -1,
          0,
          deep,
          y - (deep ? 0.8 : 5),
          deep,
          1,
        ],
        i * SHEET,
      );
    let i = fixed + MOVING_SHEETS;
    for (const f of folders) plate(i++, f.rect, f.depth * 0.8, f.depth);
    for (const p of scene.plates)
      plate(i++, p.rect, p.deep ? 0.8 : 0, p.deep ? 1 : 0);
    this.sheetBuffer = this.buffer(this.sheetData, USE.storage);
    this.lineBuffer = this.buffer(lines, USE.storage);
    this.textBuffer = this.buffer(text, USE.storage);
    this.group = this.device.createBindGroup({
      layout: this.gear.main,
      entries: [
        { binding: 0, resource: { buffer: this.gear.uniform } },
        { binding: 1, resource: { buffer: this.sheetBuffer } },
        { binding: 2, resource: { buffer: this.lineBuffer } },
        { binding: 3, resource: { buffer: this.textBuffer } },
        { binding: 4, resource: this.gear.atlas },
        { binding: 5, resource: this.gear.sampler },
      ],
    });

    this.placed = null;
    this.lids = scene.panes.map((pane) => ({
      pane,
      made: null,
      lid: null,
      said: '',
      alpha: 0,
      y: 0,
      seenAt: 0,
    }));
    this.calls = scene.calls.map((c) => ({ ...c, bounds: boundsOf(c.way) }));
    this.gatherPulses(scene);
  }

  private putSheet(
    i: number,
    s: Sheet,
    o: { y: number; glow: number; text: number; floats?: boolean },
  ): void {
    const [x, z, w, h] = s.rect;
    this.sheetData.set(
      [
        x,
        z,
        w,
        h,
        s.margin,
        s.pitch,
        s.column,
        s.rows,
        o.y,
        0,
        o.text,
        o.glow,
        0,
        o.floats ? o.y - 0.7 : Math.min(1.2, o.y),
        0,
        0,
      ],
      i * SHEET,
    );
  }

  private makeLid({ look, rect }: Pane): NonNullable<Lid['made']> {
    const texture = this.device.createTexture({
      size: lidSize(look, rect),
      format: 'rgba8unorm',
      mipLevelCount: MIPS,
      usage: TEXTURE_USE,
    });
    const uniform = this.device.createBuffer({
      size: 32,
      usage: USE.uniform | USE.written,
    });
    const group = this.device.createBindGroup({
      layout: this.gear.lid,
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: texture.createView() },
      ],
    });
    return { texture, uniform, group };
  }

  private gatherPulses(scene: Scene): void {
    const { way } = scene;
    const tracks = new Map<string, Way>();
    for (const s of scene.streams) {
      const walls = s.events.map((e) => scene.clock.toWall(e.t));
      this.walls.set(s.id, walls);
      if (!s.to) continue;
      s.events.forEach((e, k) => {
        const tile = e.tile === null ? null : scene.sheets[e.tile]!.rect;
        const w = way(s.from, s.to, tile);
        const wall = walls[k]!;
        // It arrives at the moment it happened.
        if (w)
          this.pulses.push({
            from: wall - w.length / SPEED,
            way: w,
            color: COLORS[s.color],
            bad: s.color === 'red',
          });
        for (const i of e.tile === null ? e.sheets : [...e.sheets, e.tile]) {
          const list = this.changed.get(i) ?? [];
          this.changed.set(i, list);
          list.push([wall, e.t]);
        }
      });
      const track = way(s.from, s.to, null);
      if (track && !tracks.has(s.id)) tracks.set(s.id, track);
    }
    for (const list of this.changed.values()) list.sort((a, b) => a[0] - b[0]);
    scene.sheets.forEach((s, i) => {
      if (s.kind === 'tile' && !this.changed.has(i)) this.changed.set(i, []);
    });
    this.pulses.sort((a, b) => a.from - b.from);
    this.tracks = [...tracks.values()];
  }

  /** The open branches: their files above the ones of the default branch, and the pages of a bot that writes. */
  private placeMoving(scene: Scene): void {
    const list: Moving[] = [];
    const lines = new Uint32Array(MOVING_LINES * 2);
    let used = 0;
    const above = new Map<number, number>();
    const add = (
      m: Omit<Moving, 'from'>,
      marks: Uint8Array,
      kindOf: (n: number) => number,
      bornOf: (n: number) => number,
    ) => {
      if (list.length >= MOVING_SHEETS) return;
      // Without room for its lines it is an empty sheet.
      const n = used + marks.length / 4 > MOVING_LINES ? 0 : marks.length / 4;
      const at = this.movingAt + list.length;
      for (let k = 0; k < n; k++) {
        lines[(used + k) * 2] =
          (marks[k * 4]! |
            (marks[k * 4 + 1]! << 8) |
            ((kindOf(k) || marks[k * 4 + 2]!) << 16) |
            (bornOf(k) << 24)) >>>
          0;
        lines[(used + k) * 2 + 1] = ((at << 18) | k) >>> 0;
      }
      list.push({ ...m, from: used, lines: n });
      used += n;
    };
    const colorOf = (b: LiveBranch) =>
      b.waiting ? 7 : b.who === 'bot' ? 5 : 8;
    const none = new Uint8Array(0);
    // First, so that it is there however much is on the branches.
    const writer = this.branches.find((b) => b.building && b.pages.length > 0);
    if (writer) {
      const under = writer.pages
        .map(
          (p) =>
            scene.fileAt.get(`${writer.repoId}/${p.path}`) ??
            this.neighbour(scene, writer.repoId, p.path),
        )
        .find((u) => u !== null);
      const base = under === undefined ? null : scene.sheets[under!]!;
      const block = scene.blocks.find((b) => b.key === base?.block);
      if (base && block) {
        const [bx, bz, bw, bh] = block.rect;
        const step = PAGE[0] + 5;
        const wide = writer.pages.length * step - 5;
        const x0 = clamp(
          base.rect[0] + base.rect[2] / 2 - wide / 2,
          bx + 8,
          Math.max(bx + 8, bx + bw - wide - 8),
        );
        const z0 = clamp(
          base.rect[1] - PAGE[1] * 0.35,
          bz + 18,
          Math.max(bz + 18, bz + bh - PAGE[1] - 6),
        );
        const text = new Uint8Array(PAGE_ROWS * ROW);
        writer.pages.forEach((p, k) => {
          const own = p.lines.slice(-PAGE_ROWS);
          text.fill(0);
          writeRows(
            text,
            0,
            own.map((l) => l.text),
            true,
          );
          this.device.queue.writeBuffer(
            this.textBuffer,
            k * PAGE_ROWS * ROW,
            text,
          );
          const born = this.births.of(`${writer.key}/${p.path}`, own);
          const rect: Rect = [x0 + k * step, z0, ...PAGE];
          add(
            {
              // The height of a line stays while the page grows.
              ...sheetFor(rect, PAGE_ROWS, { width: 88, biggest: 2, lift: 0 }),
              rows: PAGE_ROWS,
              key: `${writer.key}#${p.path}`,
              branch: writer,
              path: p.path,
              page: k,
              under: under!,
              y: 3 + base.lift + PAGE_LIFT,
              lines: 0,
              text: k * PAGE_ROWS,
            },
            lineMarksOf(own),
            (n) => (own[n]!.changed ? 5 : 0),
            (n) => born[n]!,
          );
        });
        this.births.keep(writer.pages.map((p) => `${writer.key}/${p.path}`));
      }
    }
    if (!writer) this.births.keep([]);
    // Every branch gets its share: one with a thousand files does not push the others out.
    const share = Math.max(
      8,
      Math.floor((MOVING_SHEETS - list.length) / this.branches.length),
    );
    for (const b of this.branches)
      for (const f of b.files.slice(0, share)) {
        const under =
          scene.fileAt.get(`${b.repoId}/${f.path}`) ??
          this.neighbour(scene, b.repoId, f.path);
        if (under === null) continue;
        const base = scene.sheets[under]!;
        const k = above.get(under) ?? 0;
        above.set(under, k + 1);
        const [x, z, w, h] = base.rect;
        const changed = new Set<number>();
        for (const [from, count] of f.changed)
          for (let i = from; i < from + count; i++) changed.add(i);
        const marks = f.marks ?? none;
        const key = `${b.key}/${f.path}/${sumOf(marks)}`;
        const y = 3 + base.lift + 9 + k * 5;
        add(
          {
            ...sheetFor([x + w * 0.16, z, w, h], marks.length / 4, {
              lift: y,
            }),
            key,
            branch: b,
            path: f.path,
            page: null,
            under,
            y,
            lines: 0,
            text: this.movingText.get(key) ?? -1,
          },
          marks,
          (n) => (changed.has(n) ? colorOf(b) : 0),
          () => 0,
        );
      }
    this.moving = list;
    this.placed = null;
    this.movingLines = used;
    this.device.queue.writeBuffer(
      this.lineBuffer,
      this.lineCount * 8,
      lines,
      0,
      used * 2,
    );
    for (let k = 0; k < MOVING_SHEETS; k++)
      this.sheetData.fill(
        0,
        (this.movingAt + k) * SHEET,
        (this.movingAt + k + 1) * SHEET,
      );
    if (this.following && !list.some((m) => m.page !== null))
      this.following = false;
  }

  /** For a new file: a file in its folder, or in the nearest folder above that is there. */
  private neighbour(scene: Scene, repoId: string, path: string): number | null {
    const key = `${repoId}/${path.slice(0, path.lastIndexOf('/') + 1)}`;
    const kept = this.neighbours.get(key);
    if (kept !== undefined) return kept;
    const found = this.findNeighbour(scene, repoId, path);
    this.neighbours.set(key, found);
    return found;
  }

  private findNeighbour(
    scene: Scene,
    repoId: string,
    path: string,
  ): number | null {
    let folder = path;
    while (folder.includes('/')) {
      folder = folder.slice(0, folder.lastIndexOf('/'));
      const at = scene.sheets.findIndex(
        (s) =>
          s.kind === 'file' &&
          s.repoId === repoId &&
          s.path.startsWith(`${folder}/`),
      );
      if (at >= 0) return at;
    }
    const at = scene.sheets.findIndex(
      (s) => s.kind === 'file' && s.repoId === repoId,
    );
    return at < 0 ? null : at;
  }

  // --- the moment ---

  private upTo(s: Stream): number {
    const walls = this.walls.get(s.id) ?? [];
    let [a, b] = [0, walls.length];
    while (a < b) {
      const m = (a + b) >> 1;
      if (walls[m]! <= this.wall + 1e-6) a = m + 1;
      else b = m;
    }
    return a;
  }

  private moment(scene: Scene): Moment {
    const last = (of: (s: Stream) => boolean, within: number) => {
      let best: SceneEvent | null = null;
      let at = -1;
      for (const s of scene.streams) {
        if (!of(s)) continue;
        const n = this.upTo(s);
        const wall = n > 0 ? this.walls.get(s.id)![n - 1]! : -1;
        if (n > 0 && wall > at && this.wall - wall < within) {
          best = s.events[n - 1]!;
          at = wall;
        }
      }
      return best;
    };
    return {
      count: (of) =>
        scene.streams.reduce((n, s) => n + (of(s) ? this.upTo(s) : 0), 0),
      last: (of) => last(of, Infinity),
      fresh: (of) => (this.playing ? last(of, FRESH) : null),
      branches: this.atNow && !this.playing ? this.branches : null,
      pulse: this.atNow && !this.playing ? this.pulse : null,
    };
  }

  private get showsBranches(): boolean {
    return this.atNow && this.showsGit;
  }

  /** Over what runs, what changed is only told from close to the code, or where the work is looked at. */
  private get showsGit(): boolean {
    const s = this.scene;
    return !s || s.hasWork || this.following || this.camera.d < GIT_FROM;
  }

  // --- moving about ---

  private readonly watch = new ResizeObserver(() => {
    this.size();
    this.wake();
  });

  private size(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const c = this.camera;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    c.w = w;
    c.h = h;
    const size = [Math.round(w * dpr), Math.round(h * dpr)] as const;
    // A new reading of the project comes by here too: the same size again would empty the canvas and what it draws on.
    if (this.canvas.width !== size[0] || this.canvas.height !== size[1]) {
      for (const el of [this.canvas, this.over]) [el.width, el.height] = size;
      this.wrote = null;
      this.dropTargets();
    }
    const s = this.scene;
    if (!s) return;
    const was = this.all.d;
    // The heading has a line more over what runs.
    this.all =
      s.services.length > 0
        ? c.toSee(s.home, 150, (d) => HIGH * floatOf(d), s.hasWork ? 0 : BESIDE)
        : c.toSee(s.home);
    c.whole = c.toSee([
      ...s.home,
      ...s.services.map((x) => x.rect),
      ...s.cards.map((k) => k.rect),
      ...(s.hasWork ? [s.below] : []),
    ]).d;
    if (c.d === was) Object.assign(c, this.home());
  }

  /** What a frame is drawn on, before it is on the canvas: four times each pixel. */
  private targets(): { color: GPUTexture; depth: GPUTexture } {
    const o = {
      size: [this.canvas.width, this.canvas.height],
      sampleCount: 4,
      usage: DRAWN_ON,
    };
    this.color ??= this.device.createTexture({ ...o, format: this.format });
    this.depth ??= this.device.createTexture({ ...o, format: 'depth32float' });
    return { color: this.color, depth: this.depth };
  }

  private dropTargets(): void {
    this.color?.destroy();
    this.depth?.destroy();
    this.color = this.depth = null;
  }

  /** Gives back the pictures of the sheets nobody saw since then. */
  private dropLids(since: number): void {
    for (const l of this.lids) {
      if (!l.made || l.seenAt >= since) continue;
      l.made.texture.destroy();
      l.made.uniform.destroy();
      l.made = null;
      l.said = '';
    }
  }

  /** From where it opens. */
  private all: Spot = { x: 0, z: 0, d: 2000 };

  private home(): Spot {
    return this.all;
  }

  private flyTo(to: Spot, ms: number): Promise<void> {
    this.fly?.done();
    this.fly = null;
    if (this.o.calm) {
      Object.assign(this.camera, to);
      this.wake();
      return Promise.resolve();
    }
    this.wake(ms + 1000);
    return new Promise((done) => {
      this.fly = { from: this.spot, to, at: clock(), ms, done };
    });
  }

  private stop(): void {
    this.following = false;
    this.fly?.done();
    this.fly = null;
    this.wake();
  }

  private listen(): void {
    const { signal } = this.abort;
    const el = this.canvas;
    const down = new Map<number, [number, number]>();
    let tapped = 0;
    let moved = 0;
    const at = (e: PointerEvent | WheelEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    el.addEventListener(
      'pointerdown',
      (e) => {
        el.setPointerCapture(e.pointerId);
        down.set(e.pointerId, at(e));
        moved = 0;
        this.stop();
      },
      { signal },
    );
    el.addEventListener(
      'pointermove',
      (e) => {
        const old = down.get(e.pointerId);
        if (!old) return;
        const now = at(e);
        if (down.size === 1) {
          moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
          this.camera.pan(old, now);
          down.set(e.pointerId, now);
        } else if (down.size === 2) {
          moved = 99;
          const middle = () => {
            const [a, b] = [...down.values()] as [
              [number, number],
              [number, number],
            ];
            return {
              at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number],
              wide: Math.hypot(a[0] - b[0], a[1] - b[1]),
            };
          };
          const before = middle();
          down.set(e.pointerId, now);
          const after = middle();
          if (before.wide > 4 && after.wide > 4)
            this.camera.zoomAt(before.wide / after.wide, ...after.at);
          this.camera.pan(before.at, after.at);
        }
        this.wake();
      },
      { signal },
    );
    const up = (e: PointerEvent) => {
      down.delete(e.pointerId);
      if (e.type !== 'pointerup' || moved >= 8) return;
      const now = clock();
      if (now - tapped < 320) {
        const g = this.camera.ground(...at(e));
        if (g)
          void this.flyTo(
            { x: g[0], z: g[1], d: Math.max(6, this.camera.d * 0.32) },
            800,
          );
        tapped = 0;
      } else {
        tapped = now;
        const step = this.stepAt(...at(e));
        if (step) {
          tapped = 0;
          this.goTo(step);
        }
      }
    };
    el.addEventListener('pointerup', up, { signal });
    el.addEventListener('pointercancel', up, { signal });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.stop();
        const by = clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.012 : 0.0022);
        this.camera.zoomAt(Math.exp(by), ...at(e));
      },
      { signal, passive: false },
    );
    el.addEventListener('keydown', (e) => this.key(e), { signal });
    this.watch.observe(el);
    // Out of sight no frame is asked for, also when it was in the middle of something.
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.dropTargets();
      },
      { signal },
    );
  }

  private key(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = this.camera;
    const step = c.d * 0.12;
    const by: Record<string, () => void> = {
      ArrowLeft: () => (c.x -= step),
      ArrowRight: () => (c.x += step),
      ArrowUp: () => (c.z -= step),
      ArrowDown: () => (c.z += step),
      '+': () => c.zoomAt(0.8, c.w / 2, c.h / 2),
      '=': () => c.zoomAt(0.8, c.w / 2, c.h / 2),
      '-': () => c.zoomAt(1.25, c.w / 2, c.h / 2),
      '0': () => this.showAll(),
    };
    const act = by[e.key];
    if (!act) return;
    e.preventDefault();
    this.stop();
    act();
    c.keepInside();
  }

  /** The sheet under a point, the highest first. */
  /** The services of the step at a point of the canvas. */
  private stepAt(x: number, y: number): string[] | null {
    const lid = this.lids.find((l) => {
      if (l.pane.look !== 'step') return false;
      const [a, b, w, h] = l.pane.rect;
      const q = [
        [a, b],
        [a + w, b],
        [a + w, b + h],
        [a, b + h],
      ].map(([px, pz]) => this.camera.project(px!, l.y, pz!));
      // At the same side of all four edges.
      const sides = q.map((p, i) => {
        const r = q[(i + 1) % 4];
        return p && r
          ? Math.sign((r[0] - p[0]) * (y - p[1]) - (r[1] - p[1]) * (x - p[0]))
          : 0;
      });
      return sides[0] !== 0 && sides.every((s) => s === sides[0]);
    });
    const keys = this.scene?.steps
      .find((s) => s.key === lid?.pane.key)
      ?.to.map((t) => t.key);
    return keys?.length ? keys : null;
  }

  private sheetUnder(x: number, z: number): SceneSheet | Moving | null {
    const hit = (s: Sheet) => holds(s.rect, x, z);
    if (this.showsBranches) {
      const top = this.moving.filter(hit).toSorted((a, b) => b.y - a.y)[0];
      if (top) return top;
    }
    return this.scene?.sheets.find(hit) ?? null;
  }

  // --- drawing ---

  /** It draws while something moves, and rests otherwise. */
  private wake(ms = 1500): void {
    this.awakeUntil = Math.max(this.awakeUntil, clock() + ms);
    if (!this.frame && !this.isGone) {
      window.clearTimeout(this.restTimer);
      this.last = clock();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  /** `frame` stays set while it draws: a `wake` from in there would else start a second loop, and each of those two more. */
  private readonly tick = (now: number): void => {
    if (this.isGone) return;
    if (this.isBusy && !this.isLively(now) && now - this.last < CALM_MS) {
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    const dt = clamp((now - this.last) / 1000, 0, 0.1);
    this.last = now;
    this.step(now, dt);
    if (this.scene && this.group && this.camera.w > 1)
      this.draw(this.scene, now, dt);
    if (this.isBusy || this.isLively(now))
      this.frame = requestAnimationFrame(this.tick);
    else {
      this.frame = 0;
      this.restTimer = window.setTimeout(() => {
        this.dropTargets();
        this.dropLids(this.last);
      }, REST_MS);
    }
  };

  /** Something moves that has to be smooth. */
  private isLively(now: number): boolean {
    return (
      this.playing ||
      this.fly !== null ||
      this.following ||
      this.asking.size > 0 ||
      this.births.areFresh ||
      now < this.awakeUntil
    );
  }

  private step(now: number, dt: number): void {
    const c = this.camera;
    if (this.fly) {
      const { from, to, at, ms, done } = this.fly;
      const t = clamp((now - at) / ms, 0, 1);
      const k = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      c.d = from.d * (to.d / from.d) ** k;
      const g =
        Math.abs(to.d - from.d) < Math.min(from.d, to.d) * 0.2
          ? k
          : clamp((from.d - c.d) / (from.d - to.d), 0, 1);
      c.x = mix(from.x, to.x, g);
      c.z = mix(from.z, to.z, g);
      if (t >= 1) {
        this.fly = null;
        done();
      }
    } else if (this.following) {
      const at = this.caret();
      if (at) {
        const k = this.o.calm ? 1 : 1 - Math.exp(-dt * 2.8);
        const wide = at.pitch * CHAR;
        c.x += (at.x + wide * 38 - c.x) * k;
        c.z += (at.z - c.z) * k;
        c.d += (c.toFit(wide * 100) - c.d) * k;
      }
    }
    if (this.playing && this.scene) {
      this.wall += dt;
      if (this.wall >= this.scene.clock.length) {
        this.wall = this.scene.clock.length;
        this.playing = false;
        this.atNow = true;
        this.lidAt = 0;
      }
    }
  }

  /** Where the bot is: the last line that landed, or the last changed one. */
  private caret(): {
    x: number;
    z: number;
    y: number;
    pitch: number;
    w: number;
  } | null {
    if (!this.showsBranches) return null;
    const pages = this.moving.filter((m) => m.page !== null);
    const keyOf = (p: Moving) => `${p.branch.key}/${p.path}`;
    let at = this.births.last(pages.map(keyOf));
    let page = pages[at?.page ?? pages.length - 1];
    if (!page) return null;
    // Two files written at once: it stays at one for a while, or whoever follows sees neither.
    const stay = pages.find((p) => keyOf(p) === this.page.key);
    if (stay && stay !== page && clock() - this.page.since < STAY_MS) {
      page = stay;
      at = this.births.last([keyOf(stay)]);
    } else if (stay !== page) this.page = { key: keyOf(page), since: clock() };
    const line =
      at?.line ??
      page.branch.pages[page.page!]!.lines.findLastIndex((l) => l.changed);
    return {
      x: page.rect[0] + page.margin,
      z: page.rect[1] + page.margin + (Math.max(0, line) + 0.5) * page.pitch,
      y: page.y,
      pitch: page.pitch,
      w: page.rect[2] - page.margin * 2,
    };
  }

  private placeSheets(scene: Scene): void {
    // Where they lie and how they glow hangs on the moment only.
    const { wall, atNow, placed, showsGit: git } = this;
    if (
      placed &&
      placed.wall === wall &&
      placed.atNow === atNow &&
      placed.git === git
    )
      return;
    this.placed = { wall, atNow, git };
    const real = scene.clock.toReal(this.wall);
    for (const [i, events] of this.changed) {
      const s = scene.sheets[i]!;
      let last: [number, number] | null = null;
      for (const e of events)
        if (e[0] <= this.wall + 1e-6) last = e;
        else break;
      const now = last ? Math.exp(-(this.wall - last[0]) * 1.4) : 0;
      let y = 3 + s.lift;
      let glow = 0;
      if (s.kind === 'tile') {
        glow = GLOW.changed + (s.old ? 0.42 : last ? 0.72 + now * 0.27 : 0);
        // Not there yet at this moment.
        y = s.old || last ? y + now * 9 : -900;
      } else if (last && git) {
        const hours = (real - last[1]) / 3600;
        glow =
          GLOW.changed +
          Math.max(now * 0.95, 0.45 * clamp(1 - hours / GLOW_HOURS, 0, 1));
      }
      this.putSheet(i, y < -99 ? { ...s, rect: [1e6, 0, 1, 1] } : s, {
        y,
        glow: Math.min(glow, GLOW.changed + GLOW.lit),
        text: this.textOf.get(i) ?? -1,
      });
    }
    this.moving.forEach((m, k) =>
      this.putSheet(
        this.movingAt + k,
        this.showsBranches ? m : { ...m, rect: [1e6, 0, 1, 1] },
        {
          y: m.y,
          floats: true,
          text: m.text,
          glow: m.branch.waiting
            ? GLOW.waits
            : m.branch.who === 'bot'
              ? GLOW.bot
              : GLOW.branch,
        },
      ),
    );
    // The folders and the ground never move.
    this.device.queue.writeBuffer(
      this.sheetBuffer,
      0,
      this.sheetData as Float32Array<ArrayBuffer>,
      0,
      (this.movingAt + MOVING_SHEETS) * SHEET,
    );
  }

  /** Surely not on the canvas. `room`: how much more than its own size it may be away. */
  private isOff([x, z, w, h]: Rect, y: number, room: number): boolean {
    const c = this.camera;
    const q = c.project(x + w / 2, y, z + h / 2);
    if (!q) return false;
    // Half its diagonal, and some for how high it lies.
    const reach = c.pixels(q[2], Math.hypot(w, h) / 2 + 2) * room;
    return (
      q[0] < -reach || q[0] > c.w + reach || q[1] < -reach || q[1] > c.h + reach
    );
  }

  /** Which lines are on the canvas, in runs: neighbours on a sheet, and mostly sheets too, are neighbours in the list. */
  private linesInView(scene: Scene): [from: number, count: number][] {
    const c = this.camera;
    const runs: [number, number][] = [];
    const wide = Math.max(1, c.w / c.h);
    // From the eye to the lowest code, with some room for how it tilts.
    const half = (c.d + c.y) * TAN * 1.4;
    for (let i = 0; i < this.movingAt; i++) {
      const s = scene.sheets[i]!;
      const [x, z, w, h] = s.rect;
      // Straight down only what lies around the point it looks at can be on the canvas, whatever is behind the eye.
      if (
        c.d < 60 &&
        (Math.abs(x + w / 2 - c.x) > w / 2 + half * wide ||
          Math.abs(z + h / 2 - c.z) > h / 2 + half)
      )
        continue;
      if (this.isOff(s.rect, 3 + s.lift, 1.3)) continue;
      const last = runs.at(-1);
      // A short gap is cheaper drawn than skipped.
      if (last && s.from - (last[0] + last[1]) < 400)
        last[1] = s.from + s.lines - last[0];
      else runs.push([s.from, s.lines]);
    }
    return runs;
  }

  /** Letters of the files that are close enough to read. */
  private readNear(scene: Scene): void {
    const c = this.camera;
    if (c.d > 260 || this.asking.size >= 4) return;
    const reach = c.d * 0.75 * Math.max(1, c.w / c.h);
    const isNear = ({ rect: [x, z, w, h], pitch }: Sheet) =>
      x <= c.x + reach &&
      x + w >= c.x - reach &&
      z <= c.z + reach &&
      z + h >= c.z - reach &&
      c.pixels(c.d, pitch) >= 3;
    // The nearest first, and no more than half of the pool: whatever is in it, after making room once all of it fits.
    const wanted: { far: number; lines: number; ask: (() => void) | null }[] =
      [];
    const want = (s: Sheet & { lines: number }, ask: (() => void) | null) => {
      const [x, z, w, h] = s.rect;
      wanted.push({
        far: Math.hypot(
          Math.max(x - c.x, 0, c.x - x - w),
          Math.max(z - c.z, 0, c.z - z - h),
        ),
        lines: s.lines,
        ask,
      });
    };
    if (this.showsBranches)
      for (const m of this.moving) {
        if (m.page !== null || m.lines === 0 || !isNear(m)) continue;
        const { key } = m;
        want(
          m,
          this.movingText.has(key) || this.asking.has(key)
            ? null
            : () =>
                this.askText(
                  key,
                  m.branch.repoId,
                  m.path,
                  m.branch.key,
                  (lines) => {
                    const row = this.takeText(lines, m.lines);
                    this.movingText.set(key, row);
                    for (const now of this.moving)
                      if (now.key === key) now.text = row;
                  },
                ),
        );
      }
    for (let i = 0; i < this.movingAt; i++) {
      const s = scene.sheets[i]!;
      if (s.kind !== 'file' || !isNear(s)) continue;
      want(
        s,
        this.textOf.has(i) || this.asking.has(i)
          ? null
          : () =>
              this.askText(i, s.repoId, s.path, null, (lines) => {
                const row = this.takeText(lines, s.lines);
                this.textOf.set(i, row);
                this.sheetData[i * SHEET + 10] = row;
              }),
      );
    }
    let sum = 0;
    for (const { lines, ask } of wanted.toSorted((a, b) => a.far - b.far)) {
      sum += lines;
      if (this.asking.size >= 4 || (sum > TEXT_ROWS / 2 && sum !== lines))
        break;
      ask?.();
    }
  }

  private askText(
    key: number | string,
    repoId: string,
    path: string,
    branch: string | null,
    take: (lines: string[]) => void,
  ): void {
    const { asking } = this;
    asking.add(key);
    void this.on
      .text(repoId, path, branch)
      .catch(() => null)
      .then((lines) => {
        // Another reading of the project came meanwhile.
        if (this.isGone || asking !== this.asking) return;
        asking.delete(key);
        take(lines ?? []);
        this.placed = null;
        this.wake();
      });
  }

  /** The row the lines got; -1 for a file that is too long for the pool: it stays bars. */
  private takeText(lines: string[], room: number): number {
    if (room > TEXT_ROWS || lines.length === 0) return -1;
    if (this.textNext + room > this.textFixed + TEXT_ROWS) {
      this.textNext = this.textFixed;
      const { sheets } = this.scene!;
      for (const i of this.textOf.keys())
        if (sheets[i]!.kind === 'file') {
          this.textOf.delete(i);
          this.sheetData[i * SHEET + 10] = -1;
        }
      this.movingText.clear();
      for (const m of this.moving) if (m.page === null) m.text = -1;
    }
    const row = this.textNext;
    const rows = new Uint8Array(room * ROW);
    writeRows(rows, 0, lines.slice(0, room), true);
    this.device.queue.writeBuffer(this.textBuffer, row * ROW, rows);
    this.textNext += room;
    return row;
  }

  private strip(
    a: readonly [number, number],
    b: readonly [number, number],
    o: {
      y: number;
      /** The height of its other end, when that is another. */
      to?: number;
      wide: number;
      /** In pixels, at least and at most (0: no limit). */
      px: number;
      cap?: number;
      color: Color;
      a: number;
      /** Soft light on what is there, no paint over it. */
      glows?: boolean;
    },
  ): void {
    if (this.stripCount >= STRIPS) return;
    const [r, g, bl] = o.color;
    this.strips.set(
      [
        ...a,
        ...b,
        o.y,
        o.wide,
        o.px,
        o.cap ?? 0,
        r * o.a,
        g * o.a,
        bl * o.a,
        o.glows ? -1 : o.a,
        o.to ?? o.y,
      ],
      this.stripCount++ * STRIP,
    );
  }

  /** Something that goes along a way: brightest at its head. */
  private tail(
    way: Way,
    head: number,
    o: {
      long: number;
      pieces: number;
      /** Beside the middle of the way. */
      off: number;
      y: number | ((at: number) => number);
      wide: number;
      px: number;
      cap: number;
      color: Color;
      a: number;
    },
  ): void {
    for (let q = 0; q < o.pieces; q++) {
      const s0 = head - (o.long * q) / o.pieces;
      const s1 = head - (o.long * (q + 1)) / o.pieces;
      if (s0 <= 0 || s1 >= way.length) continue;
      const [a, b] = [along(way, s0), along(way, s1)];
      const flat = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]);
      const [ox, oz] = flat ? [0, o.off] : [o.off, 0];
      const yOf = (at: number) => (typeof o.y === 'number' ? o.y : o.y(at));
      const ends = { y: yOf(s1), to: yOf(s0) };
      this.strip([b[0] + ox, b[1] + oz], [a[0] + ox, a[1] + oz], {
        ...o,
        ...ends,
        a: o.a * (1 - q / o.pieces) ** 1.5,
      });
      this.strip([b[0] + ox, b[1] + oz], [a[0] + ox, a[1] + oz], {
        ...o,
        ...ends,
        wide: o.wide * 5,
        px: o.px * 4,
        cap: 26,
        a: o.a * 0.4 * (1 - q / o.pieces),
        glows: true,
      });
    }
  }

  private layStrips(scene: Scene, now: number, moment: Moment): void {
    this.stripCount = 0;
    for (const t of this.tracks)
      for (let k = 1; k < t.points.length; k++) {
        const [a, b] = [t.points[k - 1]!, t.points[k]!];
        this.strip(a, b, {
          y: 1.1,
          wide: 10,
          px: 0,
          cap: 26,
          color: [0.13, 0.145, 0.165],
          a: 0.9,
        });
        this.strip(a, b, {
          y: 1.2,
          wide: 0.9,
          px: 1,
          color: [0.36, 0.44, 0.52],
          a: 0.6,
        });
      }
    this.layBeams(scene, moment);
    this.layCalls(scene, now, moment);
    const pieces = this.camera.d < 500 ? 14 : 7;
    for (const [k, p] of this.pulses.entries()) {
      if (p.from > this.wall) break;
      const head = (this.wall - p.from) * SPEED;
      if (head > p.way.length + TAIL) continue;
      const off = (((k * 37) % 17) / 17 - 0.5) * 4.4;
      this.tail(p.way, head, {
        long: TAIL,
        pieces,
        off,
        y: 5.6,
        wide: p.bad ? 5.4 : 3.6,
        px: p.bad ? 3.9 : 2.9,
        cap: 6,
        color: p.color,
        a: 1,
      });
    }
    const at = this.caret();
    if (at) {
      this.strip(
        [at.x - at.pitch, at.z - at.pitch / 2],
        [at.x - at.pitch, at.z + at.pitch / 2],
        {
          y: at.y + 0.05,
          wide: at.pitch * 0.3,
          px: 2.4,
          color: GREEN,
          a: this.o.calm ? 1 : 0.6 + 0.4 * Math.sin(now / 140),
        },
      );
      this.strip([at.x, at.z], [at.x + at.w, at.z], {
        y: at.y + 0.02,
        wide: at.pitch,
        px: 0,
        color: GREEN,
        a: 0.1,
      });
    }
  }

  /** Light from a service down to its code. Where nobody said whose code it is, it ends in the air. */
  private layBeams(scene: Scene, moment: Moment): void {
    const heat = scene.health(moment.pulse)?.heat;
    const heatOf = (l: Lid) => heat?.get(l.pane.key) ?? 0;
    const float = floatOf(this.camera.d);
    if (float <= 0.02) return;
    for (const s of scene.services) {
      const lid = this.lids.find(
        (l) => l.pane.look === 'service' && l.pane.rect === s.rect,
      );
      if (!lid) continue;
      const [x, z, w, h] = s.rect;
      const top = lid.y;
      const isUnsaid = s.code.is === 'unknown';
      if (!s.hasCode && !isUnsaid) continue;
      const color = lid.lid?.isBad ? RED : isUnsaid ? AMBER : CYAN;
      const foot = s.hasCode ? 4 : Math.max(2, top - 30);
      const ends = [
        [x, z],
        [x + w, z],
        [x + w, z + h],
        [x, z + h],
      ] as const;
      ends.forEach((from, k) =>
        this.curtain(from, ends[(k + 1) % 4]!, {
          top,
          foot,
          color,
          a: float * (isUnsaid ? 0.09 : 0.08 + 0.16 * heatOf(lid)),
        }),
      );
    }
  }

  /** A wall of light between two points; `foot` is above 0. */
  private curtain(
    a: readonly [number, number],
    b: readonly [number, number],
    o: { top: number; foot: number; color: Color; a: number },
  ): void {
    if (this.stripCount >= STRIPS) return;
    this.strips.set(
      [...a, ...b, o.top, 0, 0, -o.foot, ...o.color, o.a],
      this.stripCount++ * STRIP,
    );
  }

  /** Who calls whom: a line each, thicker the more it is used, and at Now a pulse for each call there was. */
  private layCalls(scene: Scene, now: number, moment: Moment): void {
    this.isBusy = false;
    // Close to the code they would lie across it.
    const near = smooth(150, 260, this.camera.d);
    if (near <= 0.01) return;
    const float = floatOf(this.camera.d);
    const topOf = new Map(
      this.lids.flatMap((l) =>
        l.pane.look === 'routes' ? [] : [[l.pane.key, l.y] as const],
      ),
    );
    const endAt = (key: string) =>
      mix(CALL_HEIGHT, (topOf.get(key) ?? LOW) - 3, float);
    // From a step to who does it, and to the next step: only lines, for nobody measured what goes along them.
    for (const s of scene.steps) {
      const from = endAt(s.key);
      const lay = (way: Way, to: number, a: number) => {
        const { points, at: far, length } = way;
        const y = (k: number) => mix(from, to, far[k]! / length);
        for (let k = 1; k < points.length; k++)
          this.strip(points[k - 1]!, points[k]!, {
            y: y(k - 1),
            to: y(k),
            color: PALE,
            wide: 0.8,
            px: 1.1,
            cap: 4,
            a: near * a,
          });
      };
      if (s.next) lay(s.next, from, 0.7);
      for (const { key, way } of s.to) lay(way, endAt(key), 0.28);
    }
    for (const c of this.calls) {
      const { length, points, at: far } = c.way;
      const [from, to] = [endAt(c.from), endAt(c.to)];
      const yAt = (s: number) => mix(from, to, clamp(s / length, 0, 1));
      // A long line comes much nearer at one end than its middle is.
      if (this.isOff(c.bounds, (from + to) / 2, 3)) continue;
      const t = scene.traffic(c, moment);
      const color: Color = t.isBad
        ? RED
        : t.isSlow
          ? AMBER
          : t.isHot
            ? HOT
            : [0.26, 0.55, 0.7];
      const stands = t.isBad || t.isSlow || t.isHot;
      const a = near * (t.isStill ? 0.22 : stands ? 0.95 : 0.3 + 0.4 * t.heat);
      const wide = 0.9 + 4.2 * t.heat ** 2;
      const line = (s0: number, s1: number, more: number, strong: number) => {
        const [p, q] = [along(c.way, s0), along(c.way, s1)];
        const ends = { y: yAt(s0), to: yAt(s1), color };
        this.strip(p, q, {
          ...ends,
          wide: wide * more,
          px: 1.1 * more,
          cap: 9,
          a: Math.min(1, a * strong),
        });
        if (stands)
          this.strip(p, q, {
            ...ends,
            wide: wide * 7,
            px: 9,
            cap: 34,
            a: near * 0.2,
            glows: true,
          });
      };
      for (let k = 1; k < points.length; k++) line(far[k - 1]!, far[k]!, 1, 1);
      // The end that is called.
      line(length - 9, length, 2.6, 1.3);
      if (t.every === null || this.o.calm) continue;
      this.isBusy = true;
      const every = Math.max(CALL_EVERY, t.every);
      const speed = speedOf(t.ms);
      const turn = now / 1000 / every + (length % 7) / 7;
      const first = Math.floor(turn);
      for (let k = 0; ; k++) {
        const head = (turn - first + k) * every * speed;
        if (head > length + TAIL) break;
        // As many of them red as calls fail, spread evenly.
        const id = first - k;
        const isRed = Math.floor((id + 1) * t.fails) > Math.floor(id * t.fails);
        this.tail(c.way, head, {
          long: TAIL * 0.7,
          pieces: 5,
          off: 0,
          y: (s) => yAt(s) + 0.4,
          wide: isRed ? 5 : 3.4,
          px: isRed ? 3.6 : 2.6,
          cap: 7,
          color: isRed ? RED : PALE,
          a: near,
        });
      }
    }
  }

  /** How much of a sheet over a point is still there: what lies under it is not named through it. */
  private veil(x: number, z: number): number {
    return this.lids.reduce(
      (most, { pane, alpha }) =>
        holds(pane.rect, x, z) ? Math.max(most, alpha) : most,
      0,
    );
  }

  /** How high a sheet is on its way to where it belongs: other figures come once a minute, and it moves there. */
  private riseTo(l: Lid, y: number, dt: number): number {
    if (l.y === 0 || this.o.calm || this.fly) return y;
    if (Math.abs(y - l.y) < 0.2) return y;
    this.wake(200);
    return l.y + (y - l.y) * (1 - Math.exp(-dt * 7));
  }

  private draw(scene: Scene, now: number, dt: number): void {
    const c = this.camera;
    const { queue } = this.device;
    const under = c.d < 260 ? this.sheetUnder(c.x, c.z) : null;
    const height = under
      ? (isMoving(under) ? under.y : 3 + under.lift) * smooth(260, 80, c.d)
      : 0;
    // A tenth of a second or so, however many frames that is; it goes on until it is there.
    const rise = (height - c.y) * (this.o.calm ? 1 : 1 - Math.exp(-dt * 9));
    // Never from under the page it looks at: the lines around would lie across the whole canvas.
    c.y = Math.max(c.y + rise, height - c.d * 0.5);
    if (Math.abs(height - c.y) > c.d * 0.002) this.wake(200);
    c.update();
    this.placeSheets(scene);
    this.readNear(scene);

    const moment = this.moment(scene);
    const isLidTime = now - this.lidAt > 200;
    if (isLidTime) this.lidAt = now;
    if (isLidTime) this.dropLids(now - UNSEEN_MS);
    let seesTraffic = false;
    /** A sheet rises or fades: what is named beside it moves too. */
    let isStill = true;
    const float = scene.services.length > 0 ? floatOf(c.d) : 0;
    const heat = scene.health(moment.pulse)?.heat;
    for (const l of this.lids) {
      const { key, look, rect, name, stays } = l.pane;
      const { y, gone: goneAt, isTraffic } = LOOKS[look];
      const [x, z, w, h] = rect;
      const q = c.project(x + w / 2, 6, z + h / 2);
      const wide = q ? c.pixels(q[2], Math.max(w, h)) : 1e4;
      const size = wide / Math.max(Math.min(c.w, c.h), 520);
      const gone = smooth(0.5, goneAt, size);
      const [wasAlpha, wasY] = [l.alpha, l.y];
      l.alpha =
        look === 'routes'
          ? gone * (stays ? 1 : 1 - smooth(1.3, 1.9, size))
          : stays
            ? 1
            : 1 - gone;
      l.y =
        y === null
          ? mix(13, 24, 1 - l.alpha)
          : this.riseTo(
              l,
              // The steps stand above all of it.
              mix(
                y,
                mix(LOW, HIGH, look === 'step' ? 1 : (heat?.get(key) ?? 0)),
                float,
              ),
              dt,
            );
      isStill &&= l.alpha === wasAlpha && l.y === wasY;
      const isSeen =
        q === null ||
        (q[0] > -wide &&
          q[0] < c.w + wide &&
          q[1] > -wide &&
          q[1] < c.h + wide);
      if (isTraffic && isSeen && l.alpha > 0.02) seesTraffic = true;
      if (l.alpha <= 0.02 || !isSeen) continue;
      l.seenAt = now;
      const isNew = l.made === null;
      l.made ??= this.makeLid(l.pane);
      if (isLidTime || isNew || !l.lid) {
        const lid = scene.lid(l.pane, moment);
        const said = JSON.stringify(lid);
        // Most say the same as a moment ago.
        if (said !== l.said) {
          l.said = said;
          [this.board.width, this.board.height] = lidSize(look, rect);
          drawLid(this.board, lid, { look, name, font: this.o.font });
          this.upload(this.board, l.made.texture);
        }
        l.lid = lid;
      }
      queue.writeBuffer(
        l.made.uniform,
        0,
        new Float32Array([
          x,
          z,
          w,
          h,
          l.y,
          l.alpha * 0.92,
          l.lid.isBad ? 1 : 0,
          look === 'small' ? 1 : 0,
        ]),
      );
    }
    this.seesTraffic = seesTraffic;
    this.layStrips(scene, now, moment);
    queue.writeBuffer(
      this.gear.strips,
      0,
      this.strips,
      0,
      this.stripCount * STRIP,
    );
    const stride = c.d > FAR ? Math.min(6, Math.ceil(c.d / FAR)) : 1;
    const u = new Float32Array(32);
    u.set(c.matrix);
    u.set(
      [
        ...c.eye,
        (2 * TAN) / this.canvas.height,
        this.births.tick(now),
        stride,
        0,
        c.d,
        c.x,
        c.y,
        c.z,
        this.lineCount,
      ],
      16,
    );
    queue.writeBuffer(this.gear.uniform, 0, u);

    const { color, depth } = this.targets();
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: color.createView(),
          resolveTarget: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'discard',
          clearValue: { r: 0.026, g: 0.026, b: 0.029, a: 1 },
        },
      ],
      depthStencilAttachment: {
        view: depth.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
        depthClearValue: 0,
      },
    });
    pass.setBindGroup(0, this.group!);
    pass.setPipeline(this.gear.boxes);
    pass.draw(30, this.sheetCount);
    pass.setPipeline(this.gear.lines);
    if (stride > 1) pass.draw(6, Math.ceil(this.lineCount / stride));
    else
      for (const [from, count] of this.linesInView(scene))
        pass.draw(6, count, 0, from);
    pass.draw(6, this.movingLines, 0, this.lineCount);
    pass.setPipeline(this.gear.ways);
    pass.setVertexBuffer(0, this.gear.strips);
    pass.draw(6, this.stripCount);
    pass.setPipeline(this.gear.lids);
    for (const l of this.lids) {
      if (l.alpha <= 0.02 || !l.made) continue;
      pass.setBindGroup(1, l.made.group);
      pass.draw(6);
    }
    pass.end();
    queue.submit([encoder.finish()]);
    const isWritten = this.isWritten(scene);
    if (!isStill || !isWritten) this.write(scene);
    if (now - this.toldAt > 120) {
      this.toldAt = now;
      this.tell(scene, moment);
    }
  }

  private upload(from: HTMLCanvasElement, to: GPUTexture): void {
    let source = from;
    this.device.queue.copyExternalImageToTexture({ source }, { texture: to }, [
      from.width,
      from.height,
    ]);
    for (let m = 1; m < MIPS; m++) {
      const c = this.gear.small[m - 1]!;
      c.width = from.width >> m;
      c.height = from.height >> m;
      const g = c.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, c.width, c.height);
      source = c;
      this.device.queue.copyExternalImageToTexture(
        { source },
        { texture: to, mipLevel: m },
        [c.width, c.height],
      );
    }
  }

  // --- names ---

  private put(
    g: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    size: number,
    o: { a?: number; color?: string; weight?: number } = {},
  ): void {
    const { a = 1, color = TEXT, weight = 500 } = o;
    if (a <= 0.02) return;
    const { w, h } = this.camera;
    g.font = `${weight} ${size}px ${this.o.font}`;
    const wide = g.measureText(text).width;
    const box: [number, number, number, number] = [
      x - wide / 2 - 5,
      y - size / 2 - 3,
      x + wide / 2 + 5,
      y + size / 2 + 3,
    ];
    if (
      box[0] < 4 ||
      box[2] > w - 4 ||
      box[1] < 4 ||
      box[3] > h - 4 ||
      this.labels.some(
        (l) => box[0] < l[2] && box[2] > l[0] && box[1] < l[3] && box[3] > l[1],
      )
    )
      return;
    this.labels.push(box);
    g.globalAlpha = a;
    g.lineJoin = 'round';
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(10,10,11,0.88)';
    g.strokeText(text, x - wide / 2, y + size * 0.34);
    g.fillStyle = color;
    g.fillText(text, x - wide / 2, y + size * 0.34);
    g.globalAlpha = 1;
  }

  /** What is said of a call that stands out, on its line. */
  private nameCalls(g: CanvasRenderingContext2D, scene: Scene): void {
    const c = this.camera;
    if (c.d < 260) return;
    const { pulse } = this.moment(scene);
    for (const f of scene.health(pulse)?.findings ?? []) {
      const call = f.tag && this.calls.find((x) => x.key === f.key);
      if (!call) continue;
      const [x, z] = along(call.way, call.way.length * 0.8);
      const top = (key: string) =>
        this.lids.find((l) => l.pane.key === key)?.y ?? LOW;
      const q = c.project(
        x,
        mix(CALL_HEIGHT, mix(top(call.from), top(call.to), 0.8), floatOf(c.d)),
        z,
      );
      if (q)
        this.put(g, f.tag!, q[0], q[1] - 13, 15, {
          color: css(f.tone === 'bad' ? RED : AMBER),
          weight: 600,
        });
    }
  }

  /** The names are there as they should be: only calls went by since. */
  private isWritten(scene: Scene): boolean {
    const { wrote, moving, showsBranches: git } = this;
    const pulse = this.atNow && !this.playing ? this.pulse : null;
    const { matrix } = this.camera;
    if (
      wrote?.scene === scene &&
      wrote.moving === moving &&
      wrote.pulse === pulse &&
      wrote.git === git &&
      wrote.matrix.every((v, i) => v === matrix[i])
    )
      return true;
    this.wrote = { scene, moving, pulse, git, matrix: matrix.slice() };
    return false;
  }

  private write(scene: Scene): void {
    const g = this.over.getContext('2d');
    if (!g) return;
    const c = this.camera;
    const k = this.over.width / c.w;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, c.w, c.h);
    this.labels.length = 0;
    const isNear = c.d < 420;
    const pages = this.showsBranches
      ? this.moving.filter((m) => m.page !== null)
      : [];
    const first = pages[0];
    if (first) {
      const color = css(first.branch.waiting ? AMBER : GREEN);
      const end = pages.at(-1)!;
      const q = c.project(
        (first.rect[0] + end.rect[0] + end.rect[2]) / 2,
        first.y,
        first.rect[1],
      );
      if (q)
        this.put(
          g,
          isNear ? `A bot, writing for: ${first.branch.title}` : 'A bot writes',
          q[0],
          q[1] - (isNear ? 30 : 12),
          isNear ? 15 : 14,
          { color },
        );
      if (isNear)
        for (const p of pages) {
          const top = c.project(p.rect[0] + p.rect[2] / 2, p.y, p.rect[1]);
          if (top && c.pixels(top[2], p.rect[2]) > 120)
            this.put(
              g,
              p.path.split('/').at(-1)! +
                (p.branch.pages[p.page!]!.isNew ? ', new file' : ''),
              top[0],
              top[1] - 9,
              13,
              { color, weight: 400 },
            );
        }
    }
    if (this.showsBranches) {
      const named = new Set<string>();
      for (const m of this.moving) {
        if (m.page !== null) continue;
        const isFirst = !named.has(m.branch.key);
        named.add(m.branch.key);
        if ((!isFirst && !isNear) || (first && m.branch === first.branch))
          continue;
        const q = c.project(m.rect[0] + m.rect[2] / 2, m.y, m.rect[1]);
        if (q)
          this.put(
            g,
            isNear
              ? `${m.path.split('/').at(-1)}, on a branch`
              : m.branch.title,
            q[0],
            q[1] - 10,
            13,
            {
              a:
                1 -
                this.veil(m.rect[0] + m.rect[2] / 2, m.rect[1] + m.rect[3] / 2),
              color: css(
                m.branch.waiting
                  ? AMBER
                  : m.branch.who === 'bot'
                    ? GREEN
                    : BLUE,
              ),
            },
          );
      }
    }
    this.nameCalls(g, scene);
    for (const b of scene.blocks) {
      const lid = this.lids.find((l) => l.pane.key === b.key);
      const [x, z, w, h] = b.rect;
      // Beside what runs it has no figures over it, and is named at its foot: it is code, and no service.
      const q = lid
        ? c.project(x + w / 2, lid.y, z)
        : c.project(x + w / 2, 1, z + h);
      if (!q) continue;
      const wide = c.pixels(q[2], w);
      const a = 1 - smooth(0.75, 1.3, wide / Math.max(c.w, c.h));
      if (lid)
        this.put(g, b.name, q[0], q[1] - 16, clamp(wide * 0.085, 14, 22), {
          a,
        });
      else if (wide > 90)
        this.put(g, `Code of ${b.name}`, q[0], q[1] + 13, 15, { a });
    }
    for (const n of scene.notes) {
      const q = c.project(n.x, 1, n.z);
      if (q && c.d > 330) this.put(g, n.text, q[0], q[1], 15);
    }
    const [bx, bz, bw, bh] = scene.below;
    if (c.d > 330 && scene.belowName) {
      const q = c.project(bx + bw / 2, 1, bz + bh);
      if (q) this.put(g, scene.belowName, q[0], q[1] + 18, 15);
    }
    for (const n of scene.weekNames) {
      const q = c.project(bx, 1, bz + n.z);
      if (q && c.pixels(q[2], 27) > 17)
        this.put(g, n.text, q[0] - 30, q[1], 12, { color: QUIET, weight: 400 });
    }
    /** Under the pages of a bot nothing is named: it would show through. */
    const isVeiled = ([x, z, w, h]: Rect) =>
      first !== undefined &&
      x + w / 2 > first.rect[0] - 30 &&
      x + w / 2 < pages.at(-1)!.rect[0] + PAGE[0] + 30 &&
      z + h > first.rect[1] - 20 &&
      z < first.rect[1] + PAGE[1] + 30;
    if (c.d < 560)
      for (const b of scene.blocks) {
        const list = b.folders.flatMap((f) => {
          if (f.depth < 2 || isVeiled(f.rect)) return [];
          const [x, z, w, h] = f.rect;
          const q = c.project(x + w / 2, 12, z + h / 2);
          if (!q) return [];
          const small = c.pixels(q[2], Math.min(w, h));
          return small > 46 && small < Math.min(c.w, c.h) * 0.5
            ? [{ f, q, small }]
            : [];
        });
        for (const { f, q, small } of list
          .toSorted((a, z) => z.small - a.small)
          .slice(0, 24))
          this.put(g, f.name, q[0], q[1], clamp(small / 9, 13, 24), {
            a:
              0.95 *
              smooth(46, 70, small) *
              (1 -
                this.veil(
                  f.rect[0] + f.rect[2] / 2,
                  f.rect[1] + f.rect[3] / 2,
                )),
            weight: 400,
          });
      }
    if (c.d < 150)
      for (const s of scene.sheets) {
        const [x, z, w] = s.rect;
        if (
          s.kind === 'tile' ||
          Math.abs(x + w / 2 - c.x) > c.d ||
          Math.abs(z - c.z) > c.d ||
          isVeiled(s.rect)
        )
          continue;
        const q = c.project(x + w / 2, 3 + s.lift, z);
        // Once its lines can be read the name is in the heading, not over them.
        if (q && c.pixels(q[2], w) > 90 && c.pixels(q[2], s.pitch) < 7)
          this.put(g, s.label.split('/').at(-1)!, q[0], q[1] - 6, 13, {
            a: 0.9,
            color: '#c9ced4',
          });
      }
  }

  private tell(scene: Scene, moment: Moment): void {
    const c = this.camera;
    const s = scene.status(moment);
    const sheet = c.d < 190 ? this.sheetUnder(c.x, c.z) : null;
    const isHere = ({ rect }: { rect: Rect }) => holds(rect, c.x, c.z);
    const service = scene.services.find(isHere);
    let where = '';
    if (sheet && isMoving(sheet))
      where = `${sheet.path}, as it is on the branch of: ${sheet.branch.title}`;
    else if (sheet) {
      const file = sheet;
      where = file.kind === 'tile' ? file.label : file.path;
    } else if (c.d < 520)
      where = (service ?? scene.blocks.find(isHere))?.name ?? '';
    const told: LiveTold = {
      status: s.text,
      tone: s.tone,
      where,
      at:
        this.atNow && !this.playing
          ? null
          : scene.start + scene.clock.toReal(this.wall),
      part: this.wall / scene.clock.length,
      playing: this.playing,
      canFollow: this.moving.some((m) => m.page !== null),
      following: this.following,
      seesTraffic: this.seesTraffic,
      seesBranches: this.showsGit || c.d < GIT_SOON,
      codeOf: c.d < 420 && service?.code.is === 'unknown' ? service.name : null,
    };
    const text = JSON.stringify(told);
    if (text === this.told) return;
    this.told = text;
    this.on.told(told);
  }
}
