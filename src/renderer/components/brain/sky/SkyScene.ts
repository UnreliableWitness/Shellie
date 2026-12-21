import * as THREE from 'three';
import { frameDue } from './frames';
import {
  cardPoint,
  lookDown,
  partsBlock,
  ringFit,
  writeCardEnds,
} from './skyCamera';
import { SKY_TYPE_COLOR, SKY_TYPE_COLOR_LIGHT, type Sky } from './skyLayout';
import { DARK_SKY, type SkyTheme } from './skyTheme';

/** What is lit: the open page, the one under the pointer, the one the keys point at, or what a search found. */
export type SkyFocus = {
  selected: number | null;
  hovered: number | null;
  candidate: number | null;
  /** The same for a part in the middle; only one of a star and a part is selected or hovered. */
  selectedPart: number | null;
  hoveredPart: number | null;
  matches: ReadonlySet<number> | null;
};

/** What the caller lays over the scene's edges, in px, and how far the sky's middle is from the host's (y down). */
export type SkyRoom = {
  right: number;
  top: number;
  bottom: number;
  offsetY: number;
};

/**
 * A name to lay over the canvas: the point it belongs to, in CSS pixels from the host's top left. A chapter's is the
 * edge of its stars, with the name above it (`up`) or below.
 */
export type SkyLabel = {
  kind: 'chapter' | 'page';
  /** A cluster index for a chapter, a star index for a page. */
  index: number;
  x: number;
  y: number;
  alpha: number;
  up: boolean;
};

export type SkyHandlers = {
  /** A click on a star, or on none. */
  onPick(star: number | null): void;
  onHover(star: number | null): void;
  /**
   * Called with every drawn frame: the names, the most important first, the host's size, and where the sky's middle
   * is on the host (null when it is behind the camera).
   */
  onFrame(frame: {
    labels: SkyLabel[];
    size: { w: number; h: number };
    middle: { x: number; y: number } | null;
  }): void;
  /** The graphics context was lost and did not come back. */
  onLost(): void;
};

const NO_FOCUS: SkyFocus = {
  selected: null,
  hovered: null,
  candidate: null,
  selectedPart: null,
  hoveredPart: null,
  matches: null,
};
const NO_ROOM: SkyRoom = { right: 0, top: 0, bottom: 0, offsetY: 0 };
/** The camera's angle of view, in degrees; around parts `ringFit` chooses it. */
const FOV = 50;
/** How far from straight down the camera looks; around parts `ringFit` chooses it. */
const START_PHI = 1.25;
/** With parts the first chapter starts at the top left, and the book goes round clockwise. */
const START_THETA = 4.12;
const FLY_TURN = 0.55;
/** A ring around parts, before there are pages to lie on it. */
const EMPTY_RING = { radius: 105, reach: 15 };
/** How far one may go in and out around parts, on the overview's distance: past this the ring meets the cards. */
const ZOOM_AROUND = { min: 0.45, max: 1.2 };
const ZOOM_MS = 220;
/** Over this many threads each is drawn fainter around parts. */
const MANY_THREADS = 700;
/** How fast the sky turns around parts, in radians per ms: nearly two minutes round. */
const TURN = 0.00005;
const MIN_DIST = 12;
const MAX_DIST = 900;
/** How near the pointer has to be to a star to mean it, in px. */
const PICK_PX = 16;
/** A press that moves this far is a drag, in px. */
const CLICK_PX = 6;
/** Page names shown at once. */
const PAGE_LABELS = 22;
const NEIGHBOUR_LABELS = 14;
const FLY_MS = 1250;
const FIRST_FLY_MS = 2200;
/** The drift starts again this long after the last touch, in ms. */
const REST_MS = 2500;
/** How long a lost context may take to come back before the view gives up, in ms. */
const LOST_MS = 3000;

const VERTEX = `
attribute float aSize; attribute float aBright; attribute float aPhase; attribute float aNew; attribute float aLit;
attribute vec3 aColor;
uniform float uTime; uniform float uScale; uniform float uMin; uniform float uMax;
varying vec3 vColor; varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float tw = 0.88 + 0.12 * sin(uTime * 1.7 + aPhase);
  float pulse = 1.0 + aNew * 0.55 * (0.5 + 0.5 * sin(uTime * 3.0 + aPhase));
  // Capped, so a star flown up to stays a star and does not become a disc.
  gl_PointSize = clamp(aSize * pulse * uScale * (0.7 + 0.3 * min(aLit, 1.8)) / -mv.z, uMin, max(uMax, aSize * uMax / 12.0));
  vColor = aColor; vA = aBright * tw * aLit;
  gl_Position = projectionMatrix * mv;
}`;
const FRAGMENT = `
varying vec3 vColor; varying float vA; uniform float uLight;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.32, 0.0, d);
  float halo = pow(1.0 - d, 2.0);
  float lit = (halo * 0.85 + core) * vA;
  if (uLight > 0.5) {
    // On the light page a star is ink: its colour, deeper at the core, laid over the background.
    gl_FragColor = vec4(mix(vColor, vColor * 0.5, core * 0.8), clamp(lit * 1.25, 0.0, 1.0));
  } else {
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.8) * lit, 1.0);
  }
}`;

/** A circle of a fixed width around a star, at the size the star is drawn. `aLit` as on the star. */
const RING_VERTEX = `
attribute float aSize; attribute float aLit;
uniform float uTime; uniform float uScale; uniform float uMin; uniform float uMax; uniform float uRatio;
varying float vRadius; varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float star = clamp(aSize * uScale / -mv.z, uMin, max(uMax, aSize * uMax / 12.0));
  vRadius = max(11.0 * uRatio, star * 0.31) + 1.5 * uRatio * sin(uTime * 2.0);
  gl_PointSize = 2.0 * (vRadius + 2.0 * uRatio);
  vA = aLit < 1.0 ? 0.3 : 1.0;
  gl_Position = projectionMatrix * mv;
}`;
const RING_FRAGMENT = `
uniform vec3 uColor; uniform float uRatio;
varying float vRadius; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0 * (vRadius + 2.0 * uRatio);
  float a = 1.0 - smoothstep(uRatio - 0.5, uRatio + 0.5, abs(d - vRadius));
  if (a <= 0.0) discard;
  gl_FragColor = vec4(uColor, a * vA);
}`;

/** `#rrggbb` as three 0..1 numbers, as written: the shader draws them without a colour space step. */
function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
const floats = (values: number[], size: number) =>
  new THREE.BufferAttribute(new Float32Array(values), size);

type Flight = {
  t0: number;
  ms: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  d0: number;
  d1: number;
  th0: number;
  th1: number;
  ph0: number;
  ph1: number;
};

/** What the scene needs of a press, on the canvas or on a card over it. */
type Press = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>;

/** The end of a line: a star by its index, or a part as -1 - its index. */
type End = number;
const partEnd = (part: number): End => -1 - part;

/**
 * The brain's sky, drawn with three.js: stars, the threads between them, a glow per chapter and far dust, with a
 * camera that turns, zooms and flies. It knows nothing of React: the view tells it what to show and what is lit,
 * and hears what was picked. It draws only while running, within the frame budget of `frameDue`, and rebuilds
 * itself when the graphics context is lost and comes back.
 */
export class SkyScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 3000);
  private readonly world = new THREE.Group();
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly resizer: ResizeObserver;
  private readonly canvas: HTMLCanvasElement;
  private stars: THREE.Points | null = null;
  private readonly ringMaterial: THREE.ShaderMaterial;
  /** The stars with a ring, and the rings in that order. */
  private ringed: number[] = [];
  private rings: THREE.Points | null = null;
  private haze: THREE.Points | null = null;
  private baseLines: THREE.LineSegments | null = null;
  private hotLines: THREE.LineSegments | null = null;
  /** From parts to stars, and from part to part: their ends follow the cards, so they are written each frame. */
  private partLines: THREE.LineSegments | null = null;
  private heartLines: THREE.LineSegments | null = null;
  private partEnds: End[] = [];
  private heartEnds: End[] = [];
  private dots: THREE.Points | null = null;
  private hotEnds: End[] = [];
  /** The point behind each card in this frame; null without a middle before the camera. */
  private cardPoints: ([number, number, number] | null)[] = [];
  /** The camera the card points were worked out for; null when they are to be done again. */
  private cardCamera: {
    at: THREE.Matrix4;
    fov: number;
    height: number;
  } | null = null;
  private sky: Sky = {
    stars: [],
    links: [],
    clusters: [],
    parts: [],
    partLinks: [],
    moreParts: 0,
    total: 0,
  };
  private focus: SkyFocus = NO_FOCUS;
  private readonly view = {
    target: new THREE.Vector3(),
    theta: 0.3,
    phi: START_PHI,
    dist: 300,
  };
  private overview = { target: new THREE.Vector3(), dist: 300 };
  /** The user chose how steeply to look down, so a resize leaves it. */
  private tilted = false;
  private flight: Flight | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private moved = 0;
  private hovering = false;
  private dirty = true;
  private running = false;
  private lost = false;
  private lostTimer: ReturnType<typeof setTimeout> | null = null;
  private raf = 0;
  private lastDraw = 0;
  private lastTouch = 0;
  private width = 1;
  private height = 1;
  private room = NO_ROOM;
  private disposed = false;
  private readonly v = new THREE.Vector3();
  private theme: SkyTheme;
  private readonly dustPoints: THREE.Points;
  private ratioQuery: MediaQueryList | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly handlers: SkyHandlers,
    private readonly options: { reducedMotion: boolean; theme?: SkyTheme },
  ) {
    this.theme = options.theme ?? DARK_SKY;
    // Throws without WebGL: the view then shows the flat map.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.canvas = this.renderer.domElement;
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    host.appendChild(this.canvas);
    this.scene.add(this.world);
    this.starMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 1 },
        uMin: { value: 3 },
        uMax: { value: 90 },
        uLight: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
    // The size of a star, its time and its limits are the stars' own.
    const { uTime, uScale, uMin, uMax } = this.starMaterial.uniforms;
    this.ringMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uScale,
        uMin,
        uMax,
        uRatio: { value: 1 },
        uColor: { value: new THREE.Vector3() },
      },
      vertexShader: RING_VERTEX,
      fragmentShader: RING_FRAGMENT,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
    this.dustPoints = this.dust();
    this.scene.add(this.dustPoints);
    this.applyTheme();

    host.addEventListener('pointerdown', this.onDown);
    host.addEventListener('pointermove', this.onMove);
    host.addEventListener('pointerup', this.onUp);
    host.addEventListener('pointercancel', this.onUp);
    host.addEventListener('pointerleave', this.onLeave);
    host.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener(
      'webglcontextrestored',
      this.onContextRestored,
    );
    document.addEventListener('visibilitychange', this.onVisibility);
    this.watchRatio();
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
  }

  /**
   * Show this sky. The first one is flown into from far away; with `keep.camera` the camera stays where it is (the
   * brain changed while it was being looked at).
   */
  setSky(sky: Sky, keep?: { camera: boolean }): void {
    // Around parts everything lies elsewhere: a camera from before them has nothing to keep.
    const around = sky.parts.length > 0;
    const fresh = !keep?.camera || around !== this.sky.parts.length > 0;
    this.sky = sky;
    this.build();
    if (fresh) this.tilted = false;
    if (around) {
      this.overview.target = new THREE.Vector3();
      this.frameRing();
    } else {
      const box = new THREE.Box3();
      for (const s of sky.stars) box.expandByPoint(this.v.set(s.x, s.y, s.z));
      const sphere = new THREE.Sphere();
      if (sky.stars.length) box.getBoundingSphere(sphere);
      this.overview = {
        target: sphere.center.clone(),
        dist: Math.max(90, sphere.radius * 1.95),
      };
      this.setFov(FOV);
      if (fresh) this.view.phi = START_PHI;
    }
    if (fresh) {
      const still = this.options.reducedMotion;
      this.view.target.copy(this.overview.target);
      if (around) this.view.theta = START_THETA - (still ? 0 : FLY_TURN);
      // Around parts from nearby, as the cards stand still while the ring grows.
      const from = around ? ZOOM_AROUND.max : 1.9;
      this.view.dist = this.overview.dist * (still ? 1 : from);
      this.fly(this.overview.target, this.overview.dist, FIRST_FLY_MS);
    }
    this.applyFocus();
  }

  /** The overview of the ring for the host's size. The camera goes along, as near or far as it was on the last one. */
  private frameRing(): void {
    const { parts, moreParts, clusters } = this.sky;
    // A view that is not in front has no size yet.
    if (parts.length === 0 || this.width < 2 || this.height < 2) return;
    const middle = this.height / 2 + this.room.offsetY;
    const ring = clusters.length
      ? {
          radius: Math.max(...clusters.map((c) => Math.hypot(c.x, c.z))),
          reach: Math.max(...clusters.map((c) => c.r)),
        }
      : EMPTY_RING;
    const fit = ringFit({
      ...ring,
      left: (this.width - this.panel) / 2,
      above: middle - this.room.top,
      below: this.height - middle - this.room.bottom,
      height: this.height,
      block: partsBlock(parts, moreParts > 0),
    });
    const by = fit.dist / this.overview.dist;
    this.overview.dist = fit.dist;
    if (this.aroundParts) this.view.dist *= by;
    if (this.flight && this.flight.to.lengthSq() < 1) {
      this.flight.d0 *= by;
      this.flight.d1 *= by;
    }
    if (!this.tilted) {
      this.view.phi = Math.PI / 2 - fit.tilt;
      if (this.flight) this.flight.ph0 = this.flight.ph1 = this.view.phi;
    }
    this.setFov(fit.fov);
  }

  /** Whether the camera circles the parts, and not a star it flew to. */
  private get aroundParts(): boolean {
    return this.sky.parts.length > 0 && this.view.target.lengthSq() < 1;
  }

  /** The width at the right the scene keeps its middle clear of; a narrow host has none to spare. */
  private get panel(): number {
    return this.width > this.room.right * 1.6 ? this.room.right : 0;
  }

  private setFov(fov: number): void {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.starMaterial.uniforms.uScale.value =
      (this.height * this.renderer.getPixelRatio()) /
      (2 * Math.tan((fov * Math.PI) / 360));
  }

  /** The page's background and whether it is light: light is added on a dark page, ink laid over a light one. */
  setTheme(theme: SkyTheme): void {
    if (
      theme.light === this.theme.light &&
      theme.background === this.theme.background &&
      theme.accent === this.theme.accent &&
      theme.ring === this.theme.ring
    )
      return;
    this.theme = theme;
    this.applyTheme();
    // The stars' colours and the threads' materials are made per theme.
    this.build();
    this.applyFocus();
  }

  private get blending(): THREE.Blending {
    return this.theme.light ? THREE.NormalBlending : THREE.AdditiveBlending;
  }

  private applyTheme(): void {
    const { light, background, ring } = this.theme;
    this.renderer.setClearColor(background, 1);
    this.ringMaterial.uniforms.uColor.value.set(
      ...rgb(`#${ring.toString(16).padStart(6, '0')}`),
    );
    this.starMaterial.uniforms.uLight.value = light ? 1 : 0;
    this.starMaterial.blending = this.blending;
    this.starMaterial.needsUpdate = true;
    const dust = this.dustPoints.material as THREE.PointsMaterial;
    dust.color.setHex(light ? 0x6b778c : 0x8fa6d8);
    dust.opacity = light ? 0.4 : 0.45;
    this.dirty = true;
    this.schedule();
  }

  /** The stars to draw a ring around, by their index in the sky shown now. */
  setRinged(stars: ReadonlySet<number>): void {
    this.ringed = [...stars];
    this.buildRings();
    this.applyFocus();
  }

  setFocus(focus: SkyFocus): void {
    this.focus = focus;
    this.applyFocus();
  }

  flyToStar(star: number): void {
    const s = this.sky.stars[star];
    if (!s) return;
    this.fly(new THREE.Vector3(s.x, s.y, s.z), 30 + s.links.length * 1.2);
  }

  flyToOverview(): void {
    this.fly(this.overview.target, this.overview.dist);
  }

  /** Nearer (above 1) or further away, as a step the eye can follow. */
  zoomTo(by: number): void {
    const from = this.flight?.d1 ?? this.view.dist;
    this.lastTouch = performance.now();
    this.fly(
      this.flight?.to ?? this.view.target,
      this.within(from / by),
      ZOOM_MS,
      0,
    );
  }

  /** What is laid over the scene's edges: the scene keeps its middle, and the ring around parts, clear of it. */
  setRoom(room: SkyRoom): void {
    this.room = room;
    this.resize();
  }

  /** Off: no frame is drawn or asked for. */
  setRunning(on: boolean): void {
    this.running = on;
    this.dirty = true;
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.lostTimer) clearTimeout(this.lostTimer);
    this.resizer.disconnect();
    const host = this.host;
    host.removeEventListener('pointerdown', this.onDown);
    host.removeEventListener('pointermove', this.onMove);
    host.removeEventListener('pointerup', this.onUp);
    host.removeEventListener('pointercancel', this.onUp);
    host.removeEventListener('pointerleave', this.onLeave);
    host.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener(
      'webglcontextrestored',
      this.onContextRestored,
    );
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.ratioQuery?.removeEventListener('change', this.onRatio);
    this.clear();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Points) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.starMaterial.dispose();
    this.ringMaterial.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  /** Far dust, for depth; it belongs to no brain. */
  private dust(): THREE.Points {
    let seed = 99;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const count = 1600;
    const at = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.v
        .set(random() - 0.5, random() - 0.5, random() - 0.5)
        .normalize()
        .multiplyScalar(260 + random() * 700);
      at.set([this.v.x, this.v.y, this.v.z], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
    return new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: 0x8fa6d8,
        size: 1.4,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
  }

  private clear(): void {
    for (const o of [
      this.stars,
      this.rings,
      this.haze,
      this.baseLines,
      this.hotLines,
      this.partLines,
      this.heartLines,
      this.dots,
    ]) {
      if (!o) continue;
      this.world.remove(o);
      o.geometry.dispose();
      if (o.material !== this.starMaterial && o.material !== this.ringMaterial)
        (o.material as THREE.Material).dispose();
    }
    this.stars = this.rings = this.haze = this.dots = null;
    this.baseLines = this.hotLines = null;
    this.partLines = this.heartLines = null;
  }

  /** The sky's geometry, from scratch: on a new sky and after a lost context. */
  private build(): void {
    this.clear();
    const { stars, clusters, links, parts, partLinks } = this.sky;
    const light = this.theme.light;
    const palette = light ? SKY_TYPE_COLOR_LIGHT : SKY_TYPE_COLOR;
    const colors = stars.flatMap((s) => rgb(palette[s.type]));
    const points = (
      position: number[],
      color: number[],
      size: number[],
      bright: number[],
      phase: number[],
      fresh: number[],
    ) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', floats(position, 3));
      g.setAttribute('aColor', floats(color, 3));
      g.setAttribute('aSize', floats(size, 1));
      g.setAttribute('aBright', floats(bright, 1));
      g.setAttribute('aPhase', floats(phase, 1));
      g.setAttribute('aNew', floats(fresh, 1));
      g.setAttribute(
        'aLit',
        floats(
          size.map(() => 1),
          1,
        ),
      );
      const p = new THREE.Points(g, this.starMaterial);
      p.frustumCulled = false;
      this.world.add(p);
      return p;
    };
    this.stars = points(
      stars.flatMap((s) => [s.x, s.y, s.z]),
      colors,
      stars.map((s) => s.size),
      stars.map((s) => s.bright),
      stars.map((_, i) => (i * 2.399963) % 6.283),
      stars.map((s) => (s.isNew ? 1 : 0)),
    );
    // A faint glow per chapter, so a cluster reads as one thing from far away.
    this.haze = points(
      clusters.flatMap((c) => [c.x, c.y, c.z]),
      clusters.flatMap(() => [0.35, 0.5, 0.95]),
      clusters.map((c) => c.r * 4.2),
      clusters.map(() => 0.085),
      clusters.map((_, i) => i),
      clusters.map(() => 0),
    );

    /**
     * Lines in the colours of stars: `tint` says which star colours each end. The line material takes them as
     * linear; on the dark page that lightens them, on the light one they would no longer be their star's colour.
     */
    const tone = new THREE.Color();
    const starTones = stars.map((s) => {
      tone.setRGB(...rgb(palette[s.type]));
      return (
        light ? tone.convertSRGBToLinear() : tone.multiplyScalar(0.5)
      ).toArray();
    });
    const threads = (ends: End[], tint: number[]) => {
      const g = this.segments(ends);
      g.setAttribute(
        'color',
        floats(
          tint.flatMap((i) => starTones[i]),
          3,
        ),
      );
      return g;
    };
    this.cardPoints = parts.map(() => null);
    this.cardCamera = null;
    this.partEnds = parts.flatMap((part, p) =>
      part.links.flatMap((star) => [partEnd(p), star]),
    );
    this.heartEnds = partLinks.flatMap(([a, b]) => [partEnd(a), partEnd(b)]);
    const line = (geometry: THREE.BufferGeometry, color?: number) => {
      const l = new THREE.LineSegments(
        geometry,
        new THREE.LineBasicMaterial({
          ...(color === undefined ? { vertexColors: true } : { color }),
          transparent: true,
          opacity: color === undefined ? 0.38 : 0.85,
          blending: this.blending,
          depthWrite: false,
        }),
      );
      l.frustumCulled = false;
      this.world.add(l);
      return l;
    };
    this.baseLines = line(threads(links.flat(), links.flat()));
    this.partLines = line(
      threads(
        this.partEnds,
        parts.flatMap((part) => part.links.flatMap((star) => [star, star])),
      ),
    );
    this.heartLines = line(this.segments(this.heartEnds), this.theme.accent);
    this.hotLines = line(
      new THREE.BufferGeometry(),
      light ? 0x0b5cad : 0xbfdcff,
    );
    this.dots = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: light ? 0x201f1e : 0xffffff,
        size: 4,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.95,
        blending: this.blending,
        depthWrite: false,
      }),
    );
    this.dots.frustumCulled = false;
    this.world.add(this.dots);
    this.buildRings();
    this.dirty = true;
  }

  private buildRings(): void {
    if (this.rings) {
      this.world.remove(this.rings);
      this.rings.geometry.dispose();
      this.rings = null;
    }
    // A sky that shrank keeps no ring of a star it lost.
    this.ringed = this.ringed.filter((i) => this.sky.stars[i]);
    if (this.ringed.length === 0) return;
    const stars = this.ringed.map((i) => this.sky.stars[i]);
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      floats(
        stars.flatMap((s) => [s.x, s.y, s.z]),
        3,
      ),
    );
    g.setAttribute(
      'aSize',
      floats(
        stars.map((s) => s.size),
        1,
      ),
    );
    g.setAttribute(
      'aLit',
      floats(
        stars.map(() => 1),
        1,
      ),
    );
    this.rings = new THREE.Points(g, this.ringMaterial);
    this.rings.frustumCulled = false;
    this.rings.renderOrder = 1;
    this.world.add(this.rings);
  }

  /** Lines between these ends, two by two. */
  private segments(ends: End[]): THREE.BufferGeometry {
    const at = new Float32Array(ends.length * 3);
    ends.forEach((end, i) => {
      if (end < 0) return;
      const { x, y, z } = this.sky.stars[end];
      at.set([x, y, z], i * 3);
    });
    writeCardEnds(at, ends, this.cardPoints);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
    return g;
  }

  /** The points behind the cards for this frame, and the lines that end there. Nothing when the camera stood still. */
  private followCards(): void {
    const { parts } = this.sky;
    const { fov, matrixWorld } = this.camera;
    const { height, cardCamera: last } = this;
    if (
      parts.length === 0 ||
      (last?.fov === fov &&
        last.height === height &&
        last.at.equals(matrixWorld))
    )
      return;
    this.cardCamera = { at: matrixWorld.clone(), fov, height };
    this.cardPoints = parts.map((part) =>
      cardPoint(matrixWorld.elements, fov, height, part.at),
    );
    this.writeEnds(this.partLines, this.partEnds);
    this.writeEnds(this.heartLines, this.heartEnds);
    this.writeEnds(this.hotLines, this.hotEnds);
  }

  private writeEnds(lines: THREE.LineSegments | null, ends: End[]): void {
    if (!lines) return;
    const at = lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    if (writeCardEnds(at.array as Float32Array, ends, this.cardPoints))
      at.needsUpdate = true;
  }

  /** What is lit with all it goes with, as a line's end: the open page or part, else the one under the pointer. */
  private focused(): End | null {
    const { selected, hovered, selectedPart, hoveredPart } = this.focus;
    const { stars, parts } = this.sky;
    if (selected !== null && stars[selected]) return selected;
    if (selectedPart !== null && parts[selectedPart])
      return partEnd(selectedPart);
    if (hovered !== null && stars[hovered]) return hovered;
    if (hoveredPart !== null && parts[hoveredPart]) return partEnd(hoveredPart);
    return null;
  }

  /** What an end goes with. */
  private linksOf(end: End): End[] {
    const { stars, parts, partLinks } = this.sky;
    if (end >= 0)
      return [...stars[end].links, ...stars[end].parts.map(partEnd)];
    const part = -1 - end;
    return [
      ...parts[part].links,
      ...partLinks.flatMap(([a, b]) =>
        a === part ? [partEnd(b)] : b === part ? [partEnd(a)] : [],
      ),
    ];
  }

  private applyFocus(): void {
    if (!this.stars || !this.hotLines || !this.dots) return;
    const { stars } = this.sky;
    const { hovered, candidate, matches } = this.focus;
    const at = this.focused();
    const chosen =
      this.focus.selected !== null || this.focus.selectedPart !== null;
    const links = at === null ? [] : this.linksOf(at);
    const near = new Set(links);
    const lit = this.stars.geometry.getAttribute(
      'aLit',
    ) as THREE.BufferAttribute;
    for (let i = 0; i < stars.length; i++) {
      let v = 1;
      if (matches) v = matches.has(i) ? 1.7 : 0.1;
      else if (at !== null)
        v = i === at ? 1.9 : near.has(i) ? 1.35 : chosen ? 0.2 : 0.5;
      if (i === candidate || i === hovered) v = Math.max(v, 1.9);
      lit.setX(i, v);
    }
    lit.needsUpdate = true;
    const rings = this.rings?.geometry.getAttribute('aLit') as
      | THREE.BufferAttribute
      | undefined;
    if (rings) {
      this.ringed.forEach((star, i) => rings.setX(i, lit.getX(star)));
      rings.needsUpdate = true;
    }
    this.hotEnds =
      at === null || matches ? [] : links.flatMap((end) => [at, end]);
    this.hotLines.geometry.dispose();
    this.hotLines.geometry = this.segments(this.hotEnds);
    this.dots.geometry.dispose();
    this.dots.geometry = new THREE.BufferGeometry();
    this.dots.geometry.setAttribute(
      'position',
      floats(
        this.hotEnds.flatMap((_, i) => (i % 2 ? [] : [0, 0, 0])),
        3,
      ),
    );
    this.dots.visible = !this.options.reducedMotion && this.hotEnds.length > 0;
    // Around parts the threads cross the middle: a brain with thousands would paint it over.
    const thin =
      this.sky.parts.length > 0
        ? Math.min(1, MANY_THREADS / Math.max(1, this.sky.links.length))
        : 1;
    const opacity =
      thin * (matches ? 0.06 : at === null ? 0.38 : chosen ? 0.07 : 0.18);
    for (const [lines, value] of [
      [this.baseLines, opacity],
      // Fainter than the threads: they all come together in the middle.
      [this.partLines, opacity * 0.7],
      // From part to part is what the project is made of: twice as strong.
      [this.heartLines, matches ? 0.12 : at === null ? 0.76 : 0.14],
    ] as const)
      if (lines) (lines.material as THREE.LineBasicMaterial).opacity = value;
    this.dirty = true;
    this.schedule();
  }

  private fly(
    target: THREE.Vector3,
    dist: number,
    ms = FLY_MS,
    turn = FLY_TURN,
  ): void {
    // From beside a star one may look from below; back around the parts not.
    const phi = lookDown(
      this.view.phi,
      this.sky.parts.length > 0 && target.lengthSq() < 1,
    );
    if (this.options.reducedMotion) {
      this.view.target.copy(target);
      this.view.phi = phi;
      this.view.dist = dist;
      this.flight = null;
    } else
      this.flight = {
        t0: performance.now(),
        ms,
        from: this.view.target.clone(),
        to: target.clone(),
        d0: this.view.dist,
        d1: dist,
        th0: this.view.theta,
        th1: this.view.theta + turn,
        ph0: this.view.phi,
        ph1: phi,
      };
    this.dirty = true;
    this.schedule();
  }

  private resize(): void {
    this.width = this.host.clientWidth || 1;
    this.height = this.host.clientHeight || 1;
    // Read again each time: the window may have moved to a display with another scaling.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    // Keep the scene's middle in the space the panel leaves free, and where the caller wants it.
    const { panel } = this;
    const { offsetY } = this.room;
    if (panel || offsetY)
      this.camera.setViewOffset(
        this.width,
        this.height,
        panel / 2,
        -offsetY,
        this.width,
        this.height,
      );
    else this.camera.clearViewOffset();
    this.setFov(this.camera.fov);
    this.frameRing();
    const ratio = this.renderer.getPixelRatio();
    this.starMaterial.uniforms.uMin.value = 3 * ratio;
    this.starMaterial.uniforms.uMax.value = 90 * ratio;
    this.ringMaterial.uniforms.uRatio.value = ratio;
    this.dirty = true;
    this.schedule();
  }

  /** A point in the sky as CSS pixels on the host, or null behind the camera. */
  private project(x: number, y: number, z: number): [number, number] | null {
    this.v.set(x, y, z).project(this.camera);
    if (this.v.z > 1) return null;
    return [
      (this.v.x * 0.5 + 0.5) * this.width,
      (-this.v.y * 0.5 + 0.5) * this.height,
    ];
  }

  /** Whether a point is on the host: what is not has no name, as names are kept inside. */
  private inView([x, y]: [number, number]): boolean {
    return x >= 0 && x <= this.width && y >= 0 && y <= this.height;
  }

  private pick(clientX: number, clientY: number): number | null {
    const box = this.host.getBoundingClientRect();
    let best: number | null = null;
    let nearest = PICK_PX;
    this.sky.stars.forEach((s, i) => {
      const at = this.project(s.x, s.y, s.z);
      if (!at) return;
      const d = Math.hypot(
        at[0] - (clientX - box.left),
        at[1] - (clientY - box.top),
      );
      if (d < nearest) {
        nearest = d;
        best = i;
      }
    });
    return best;
  }

  private touched(): void {
    this.lastTouch = performance.now();
    this.dirty = true;
    this.schedule();
  }

  /** A pointer went down, here or on a card over the scene. */
  press({ pointerId, clientX: x, clientY: y }: Press): void {
    this.pointers.set(pointerId, { x, y });
    this.moved = 0;
    this.pinch = 0;
    this.flight = null;
    this.touched();
  }

  /** It moved: one turns the sky, two zoom. */
  drag({ pointerId, clientX: x, clientY: y }: Press): void {
    const held = this.pointers.get(pointerId);
    if (!held) return;
    this.pointers.set(pointerId, { x, y });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const apart = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch) this.zoom(this.pinch / apart);
      this.pinch = apart;
      this.moved = 99;
    } else {
      const dx = x - held.x;
      const dy = y - held.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.view.theta += dx * 0.006;
      this.view.phi = lookDown(this.view.phi - dy * 0.006, this.aroundParts);
      if (dy) this.tilted = true;
    }
    this.touched();
  }

  /** It went up. Whether it was a click: a press that stayed where it was. */
  release({ pointerId }: Pick<Press, 'pointerId'>): boolean {
    if (!this.pointers.delete(pointerId)) return false;
    this.pinch = 0;
    this.touched();
    return this.moved < CLICK_PX;
  }

  private readonly onDown = (e: PointerEvent) => {
    this.host.setPointerCapture?.(e.pointerId);
    this.press(e);
  };

  private readonly onMove = (e: PointerEvent) => {
    if (this.pointers.has(e.pointerId)) {
      if (e.buttons) return this.drag(e);
      // It went up unseen: the card it was on left with a change of the brain.
      this.release(e);
    }
    this.hovering = true;
    const over = this.pick(e.clientX, e.clientY);
    if (over !== this.focus.hovered) this.handlers.onHover(over);
    this.schedule();
  };

  private readonly onUp = (e: PointerEvent) => {
    if (this.release(e) && e.type === 'pointerup')
      this.handlers.onPick(this.pick(e.clientX, e.clientY));
  };

  private readonly onLeave = () => {
    this.hovering = false;
    if (this.focus.hovered !== null) this.handlers.onHover(null);
  };

  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.flight = null;
    this.zoom(Math.exp(e.deltaY * 0.0012));
    this.touched();
  };

  private zoom(by: number): void {
    this.view.dist = this.within(this.view.dist * by);
  }

  private within(dist: number): number {
    const [min, max] = this.aroundParts
      ? [
          this.overview.dist * ZOOM_AROUND.min,
          this.overview.dist * ZOOM_AROUND.max,
        ]
      : [MIN_DIST, Math.max(MAX_DIST, this.overview.dist)];
    return Math.min(max, Math.max(min, dist));
  }

  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lostTimer = setTimeout(() => {
      if (this.lost && !this.disposed) this.handlers.onLost();
    }, LOST_MS);
  };

  private readonly onContextRestored = () => {
    this.lost = false;
    if (this.lostTimer) clearTimeout(this.lostTimer);
    this.build();
    this.applyFocus();
  };

  /**
   * A move to a display with another scaling need not change the host's size, so no resize is seen: a media query
   * on the current ratio tells, once, and is asked again for the new ratio.
   */
  private watchRatio(): void {
    this.ratioQuery?.removeEventListener('change', this.onRatio);
    this.ratioQuery = window.matchMedia(
      `(resolution: ${window.devicePixelRatio || 1}dppx)`,
    );
    this.ratioQuery.addEventListener('change', this.onRatio);
  }

  private readonly onRatio = () => {
    this.watchRatio();
    this.resize();
  };

  private readonly onVisibility = () => {
    this.dirty = true;
    this.schedule();
  };

  /** Ask for the next frame, unless there is nothing to draw it for. */
  private schedule(): void {
    if (
      this.raf ||
      this.disposed ||
      this.lost ||
      !this.running ||
      document.hidden
    )
      return;
    // With reduced motion and nothing to show, the loop stops until something changes.
    if (
      this.options.reducedMotion &&
      !this.dirty &&
      !this.flight &&
      !this.pointers.size
    )
      return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number) => {
    this.raf = 0;
    const due = frameDue(
      {
        flying: this.flight !== null,
        pointerDown: this.pointers.size > 0,
        hovering: this.hovering,
        reduced: this.options.reducedMotion,
        dirty: this.dirty,
      },
      now,
      this.lastDraw,
    );
    if (due) this.draw(now);
    this.schedule();
  };

  private draw(now: number): void {
    const since = now - this.lastDraw;
    this.lastDraw = now;
    this.dirty = false;
    const view = this.view;
    const flight = this.flight;
    if (flight) {
      const t = Math.min(1, (now - flight.t0) / flight.ms);
      const k = ease(t);
      view.target.lerpVectors(flight.from, flight.to, k);
      view.dist = flight.d0 + (flight.d1 - flight.d0) * k;
      view.theta = flight.th0 + (flight.th1 - flight.th0) * k;
      view.phi = flight.ph0 + (flight.ph1 - flight.ph0) * k;
      if (t >= 1) this.flight = null;
    } else if (
      !this.options.reducedMotion &&
      !this.pointers.size &&
      now - this.lastTouch > REST_MS
    ) {
      // Around parts the sky stands still while something is lit, so what goes with it can be read and clicked.
      if (this.sky.parts.length > 0)
        view.theta += this.focused() === null ? TURN * Math.min(50, since) : 0;
      else view.theta += this.focus.selected === null ? 0.0022 : 0.0012;
    }
    const ring = Math.sin(view.phi);
    this.camera.position.set(
      view.target.x + view.dist * ring * Math.cos(view.theta),
      view.target.y + view.dist * Math.cos(view.phi),
      view.target.z + view.dist * ring * Math.sin(view.theta),
    );
    this.camera.lookAt(view.target);
    this.camera.updateMatrixWorld();
    this.followCards();
    if (!this.options.reducedMotion)
      this.starMaterial.uniforms.uTime.value = now / 1000;
    if (this.dots?.visible) {
      const s = this.hotLines!.geometry.getAttribute('position').array;
      const at = this.dots.geometry.getAttribute(
        'position',
      ) as THREE.BufferAttribute;
      for (let i = 0; i < s.length / 6; i++) {
        const t = (now / 1400 + i * 0.37) % 1;
        at.setXYZ(
          i,
          s[i * 6] + (s[i * 6 + 3] - s[i * 6]) * t,
          s[i * 6 + 1] + (s[i * 6 + 4] - s[i * 6 + 1]) * t,
          s[i * 6 + 2] + (s[i * 6 + 5] - s[i * 6 + 2]) * t,
        );
      }
      at.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
    const middle = this.project(0, 0, 0);
    this.handlers.onFrame({
      labels: this.labels(middle?.[1] ?? 0),
      size: { w: this.width, h: this.height },
      middle: middle && { x: middle[0], y: middle[1] },
    });
  }

  /**
   * The names to lay over this frame: chapters from far, pages once something is in focus. The most important come
   * first, as they are the first to get a place: the page in focus, the ones it goes with, then the nearest chapters.
   */
  private labels(middleY: number): SkyLabel[] {
    const { stars, clusters, parts } = this.sky;
    const { hovered, candidate, matches } = this.focus;
    const out: SkyLabel[] = [];
    const byLinks = (a: number, b: number) =>
      stars[b].links.length - stars[a].links.length;
    const want: number[] = [];
    const at = this.focused();
    if (matches)
      want.push(
        ...[...matches]
          .filter((i) => stars[i])
          .sort(byLinks)
          .slice(0, NEIGHBOUR_LABELS),
      );
    else if (at !== null) {
      if (at >= 0) want.push(at);
      want.push(
        ...this.linksOf(at)
          .filter((end) => end >= 0)
          .sort(byLinks)
          .slice(0, NEIGHBOUR_LABELS),
      );
    }
    for (const extra of [hovered, candidate])
      if (extra !== null && stars[extra] && !want.includes(extra))
        want.push(extra);
    for (const index of want.slice(0, PAGE_LABELS)) {
      const s = stars[index];
      if (!s) continue;
      const p = this.project(s.x, s.y, s.z);
      if (p && this.inView(p))
        out.push({
          kind: 'page',
          index,
          x: p[0],
          y: p[1],
          alpha: 1,
          up: p[1] < middleY,
        });
    }
    // With something lit around the parts, the names are those of what is lit.
    if (parts.length > 0 && at !== null && !matches) return out;
    const far = Math.min(1, Math.max(0, (this.view.dist - 40) / 60));
    const alpha = (matches ? 0.35 : 0.95) * far;
    if (alpha <= 0.02) return out;
    const eye = this.camera.position;
    const m = this.camera.matrixWorld.elements;
    const away = (c: { x: number; y: number; z: number }) =>
      eye.distanceToSquared(this.v.set(c.x, c.y, c.z));
    clusters
      .map((c, index) => ({ c, index, away: away(c) }))
      .sort((a, b) => a.away - b.away)
      .forEach(({ c, index }) => {
        const centre = this.project(c.x, c.y, c.z);
        if (!centre || !this.inView(centre)) return;
        // Around parts a near chapter has its name below, away from the cards; without them it is always above.
        const up = parts.length === 0 || centre[1] < middleY - 20;
        // The edge of its stars as seen from here: along the camera's own up.
        const rim = c.r * (up ? 0.95 : -0.95);
        const edge = this.project(
          c.x + m[4] * rim,
          c.y + m[5] * rim,
          c.z + m[6] * rim,
        );
        if (edge)
          out.push({
            kind: 'chapter',
            index,
            x: edge[0],
            y: edge[1],
            alpha: up && parts.length > 0 ? alpha * 0.75 : alpha,
            up,
          });
      });
    return out;
  }
}
