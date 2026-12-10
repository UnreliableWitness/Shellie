import * as THREE from 'three';
import type {
  SceneBox,
  SceneHandlers,
  ScenePick,
  SceneRoute,
  SceneTheme,
  SceneView,
} from './sceneTypes';

export type {
  SceneBox,
  SceneHandlers,
  ScenePick,
  SceneRoute,
  SceneTheme,
  SceneView,
} from './sceneTypes';

const SLAB = 16;
const FOV = 32;
/** How far the camera leans back from straight above. */
const TILT = 0.62;
const MOVE_MS = 520;
/** A click this near a line (px) selects it. */
const LINE_REACH = 9;

type Drawn = { box: SceneBox; mesh: THREE.Mesh; edge: THREE.LineSegments };
type Line = {
  route: SceneRoute;
  /** The corners of the line, from the sending box to the receiving one. */
  pts: THREE.Vector3[];
  /** The length along the line up to each corner; the last is the whole length. */
  upTo: number[];
  pulses: THREE.Mesh[];
};

/** The point at `d` along the line. */
function along(l: Pick<Line, 'pts' | 'upTo'>, d: number): THREE.Vector3 {
  let i = 1;
  while (i < l.pts.length - 1 && l.upTo[i] < d) i++;
  const seg = l.upTo[i] - l.upTo[i - 1] || 1;
  return l.pts[i - 1].clone().lerp(l.pts[i], (d - l.upTo[i - 1]) / seg);
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * The map in three dimensions: each part a slab on a plane seen from above at a lean, each flow a line along which
 * light moves in the flow's direction. It draws; what is on it and what is selected is the screen's (`setView`).
 * Titles are DOM labels this scene places over its canvas, so text stays sharp. Nothing here reads the brain.
 */
export class SystemScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 10, 20000);
  private readonly labels: HTMLDivElement;
  private readonly ray = new THREE.Raycaster();
  private readonly group = new THREE.Group();
  private readonly observer: ResizeObserver;
  private boxes: Drawn[] = [];
  private lines: Line[] = [];
  private labelEls = new Map<string, HTMLElement>();
  private view: SceneView = { level: null, boxes: [], routes: [] };
  private theme: SceneTheme;
  private readonly still: boolean;
  /** What the camera looks at and from how far; `goal` is where a move ends. */
  private look = { x: 0, z: 0, d: 1200 };
  private goal = { x: 0, z: 0, d: 1200 };
  private from = { x: 0, z: 0, d: 1200 };
  private moveAt = 0;
  private frame = 0;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private gone = false;
  private first = true;
  private stand = '';

  constructor(
    private readonly host: HTMLElement,
    private readonly handlers: SceneHandlers,
    opts: { reducedMotion: boolean; theme: SceneTheme },
  ) {
    this.theme = opts.theme;
    this.still = opts.reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = this.renderer.domElement;
    canvas.className = 'system-scene-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.append(canvas);
    this.labels = document.createElement('div');
    this.labels.className = 'system-scene-labels';
    this.labels.setAttribute('aria-hidden', 'true');
    host.append(this.labels);

    this.scene.add(this.group);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-400, 900, 500);
    this.scene.add(sun);

    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('dblclick', this.onDouble);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('webglcontextlost', this.onLost);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  setTheme(theme: SceneTheme) {
    this.theme = theme;
    this.build();
  }

  setView(view: SceneView) {
    // Where the boxes stand: selecting or another environment keeps the camera, another level or layout moves it.
    const stand = `${view.level}|${view.boxes.map((b) => `${b.x},${b.y}`).join(' ')}`;
    const moved = stand !== this.stand;
    this.stand = stand;
    this.view = view;
    this.build();
    if (moved) this.fit(!this.first && !this.still);
    this.first = false;
  }

  dispose() {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onDown);
    canvas.removeEventListener('pointermove', this.onMove);
    canvas.removeEventListener('pointerup', this.onUp);
    canvas.removeEventListener('pointerleave', this.onLeave);
    canvas.removeEventListener('dblclick', this.onDouble);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('webglcontextlost', this.onLost);
    this.clear();
    this.renderer.dispose();
    canvas.remove();
    this.labels.remove();
  }

  private clear() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.group.clear();
    this.boxes = [];
    this.lines = [];
  }

  /** Makes the slabs, lines and labels of the view again: a view has at most some hundreds of them. */
  private build() {
    this.clear();
    const t = this.theme;
    const wanted = new Set<string>();
    for (const box of this.view.boxes) {
      const geo = new THREE.BoxGeometry(box.w, SLAB, box.h);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          // A selected part stands out by its face too, not only its edge.
          color: new THREE.Color(t.card).lerp(
            new THREE.Color(t.accent),
            box.selected ? 0.22 : 0,
          ),
          roughness: 0.9,
          transparent: true,
          opacity: box.faded ? 0.3 : 1,
        }),
      );
      mesh.position.set(box.x + box.w / 2, SLAB / 2, box.y + box.h / 2);
      mesh.userData.id = box.id;
      const color = new THREE.Color(box.selected ? t.accent : box.color);
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        box.inferred
          ? new THREE.LineDashedMaterial({
              color,
              dashSize: 8,
              gapSize: 6,
              transparent: true,
              opacity: box.faded ? 0.35 : 1,
            })
          : new THREE.LineBasicMaterial({
              color,
              transparent: true,
              opacity: box.faded ? 0.35 : 1,
            }),
      );
      edge.computeLineDistances();
      edge.position.copy(mesh.position);
      if (box.selected) edge.scale.setScalar(1.012);
      this.group.add(mesh, edge);
      this.boxes.push({ box, mesh, edge });
      wanted.add(`b:${box.id}`);
      this.label(`b:${box.id}`, 'system-scene-label', (el) => {
        el.replaceChildren();
        const strong = document.createElement('strong');
        strong.textContent = box.title;
        const sub = document.createElement('span');
        sub.textContent = box.subtitle;
        el.append(strong, sub);
        el.classList.toggle('is-faded', box.faded);
        el.classList.toggle('is-selected', box.selected);
        el.style.setProperty('--tone', box.color);
      });
    }
    for (const route of this.view.routes) {
      const pts = route.points.map(
        ([x, y]) => new THREE.Vector3(x, SLAB / 2, y),
      );
      const upTo = [0];
      for (let k = 1; k < pts.length; k++)
        upTo.push(upTo[k - 1] + pts[k].distanceTo(pts[k - 1]));
      const from = pts[pts.length - 2];
      const to = pts[pts.length - 1];
      const color = new THREE.Color(
        route.selected ? t.accent : route.inferred ? t.muted : t.line,
      );
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(
        geo,
        route.inferred
          ? new THREE.LineDashedMaterial({ color, dashSize: 6, gapSize: 9 })
          : new THREE.LineBasicMaterial({ color }),
      );
      line.computeLineDistances();
      this.group.add(line);
      // The head: a small cone lying along the line, its tip on the receiving box.
      const dir = to.clone().sub(from).normalize();
      const len = upTo[upTo.length - 1] || 1;
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(6, 16, 12),
        new THREE.MeshBasicMaterial({ color }),
      );
      head.position.copy(to).addScaledVector(dir, -8);
      head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.group.add(head);
      const pulses: THREE.Mesh[] = [];
      // What is stated moves; what is inferred stands still, so the two read apart at a glance.
      if (!route.inferred && !this.still)
        for (let i = 0; i < Math.max(1, Math.round(len / 160)); i++) {
          const p = new THREE.Mesh(
            new THREE.SphereGeometry(3.4, 10, 10),
            new THREE.MeshBasicMaterial({
              color: new THREE.Color(route.selected ? t.accent : t.text),
            }),
          );
          this.group.add(p);
          pulses.push(p);
        }
      this.lines.push({ route, pts, upTo, pulses });
      if (route.label) {
        wanted.add(`f:${route.id}`);
        this.label(`f:${route.id}`, 'system-scene-flow', (el) => {
          el.textContent = route.inferred
            ? `${route.label} · inferred`
            : route.label;
          el.classList.toggle('is-selected', route.selected);
        });
      }
    }
    for (const [key, el] of this.labelEls)
      if (!wanted.has(key)) {
        el.remove();
        this.labelEls.delete(key);
      }
  }

  private label(key: string, cls: string, fill: (el: HTMLElement) => void) {
    let el = this.labelEls.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = cls;
      this.labels.append(el);
      this.labelEls.set(key, el);
    }
    fill(el);
  }

  /** Aims the camera so the whole level is in sight, with room for the labels. */
  private fit(animate: boolean) {
    const b = this.view.boxes;
    if (!b.length) return;
    const minX = Math.min(...b.map((x) => x.x));
    const maxX = Math.max(...b.map((x) => x.x + x.w));
    const minY = Math.min(...b.map((x) => x.y));
    const maxY = Math.max(...b.map((x) => x.y + x.h));
    const w = maxX - minX + 140;
    const h = maxY - minY + 200;
    const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const aspect = this.camera.aspect || 1;
    const d = Math.max(h / (2 * half), w / (2 * half * aspect), 420);
    this.goal = { x: (minX + maxX) / 2, z: (minY + maxY) / 2, d: d * 1.12 };
    if (animate) {
      this.from = { ...this.look };
      this.moveAt = performance.now();
    } else {
      this.look = { ...this.goal };
      this.moveAt = 0;
    }
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.view.boxes.length && !this.drag) this.fit(false);
  }

  private readonly tick = (now: number) => {
    if (this.gone) return;
    this.frame = requestAnimationFrame(this.tick);
    if (document.hidden) return;
    if (this.moveAt) {
      const t = Math.min(1, (now - this.moveAt) / MOVE_MS);
      const k = ease(t);
      this.look = {
        x: this.from.x + (this.goal.x - this.from.x) * k,
        z: this.from.z + (this.goal.z - this.from.z) * k,
        d: this.from.d + (this.goal.d - this.from.d) * k,
      };
      if (t === 1) this.moveAt = 0;
    }
    const { x, z, d } = this.look;
    this.camera.position.set(x, d * Math.cos(TILT), z + d * Math.sin(TILT));
    this.camera.lookAt(x, 0, z);
    for (const l of this.lines) {
      const len = l.upTo[l.upTo.length - 1] || 1;
      l.pulses.forEach((p, i) => {
        const t = ((now / 1000) * (90 / len) + i / l.pulses.length) % 1;
        p.position.copy(along(l, t * len));
      });
    }
    this.renderer.render(this.scene, this.camera);
    this.place();
  };

  private screen(v: THREE.Vector3): { x: number; y: number } {
    const p = v.clone().project(this.camera);
    return {
      x: ((p.x + 1) / 2) * this.host.clientWidth,
      y: ((1 - p.y) / 2) * this.host.clientHeight,
    };
  }

  /** Puts each label over its slab or its line, sized with the distance. */
  private place() {
    // As large as the slab it lies on: a pixel of label per unit of plane at the point looked at.
    const scale = Math.min(
      1.25,
      this.host.clientHeight /
        (2 * this.look.d * Math.tan(THREE.MathUtils.degToRad(FOV / 2))),
    );
    for (const { box, mesh } of this.boxes) {
      const el = this.labelEls.get(`b:${box.id}`);
      if (!el) continue;
      const at = this.screen(
        new THREE.Vector3(mesh.position.x, SLAB, mesh.position.z),
      );
      el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      el.style.width = `${box.w - 28}px`;
    }
    for (const l of this.lines) {
      const el = this.labelEls.get(`f:${l.route.id}`);
      if (!el) continue;
      const at = this.screen(along(l, l.upTo[l.upTo.length - 1] / 2));
      el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -140%) scale(${scale.toFixed(3)})`;
      el.style.display = scale < 0.5 ? 'none' : '';
    }
  }

  private at(e: PointerEvent | MouseEvent): ScenePick {
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    this.ray.setFromCamera(
      new THREE.Vector2((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1),
      this.camera,
    );
    const hit = this.ray.intersectObjects(
      this.boxes.map((b) => b.mesh),
      false,
    )[0];
    if (hit) return { kind: 'component', id: hit.object.userData.id as string };
    let best: { id: string; d: number } | null = null;
    for (const l of this.lines) {
      const on = l.pts.map((p) => this.screen(p));
      for (let k = 1; k < on.length; k++) {
        const a = on[k - 1];
        const b = on[k];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const t = Math.max(
          0,
          Math.min(
            1,
            ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy || 1),
          ),
        );
        const d = Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t));
        if (d <= LINE_REACH && (!best || d < best.d))
          best = { id: l.route.id, d };
      }
    }
    return best ? { kind: 'flow', id: best.id } : null;
  }

  private readonly onDown = (e: PointerEvent) => {
    this.drag = { x: e.clientX, y: e.clientY, moved: false };
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
  };
  private readonly onMove = (e: PointerEvent) => {
    const canvas = this.renderer.domElement;
    if (!this.drag) {
      canvas.style.cursor = this.at(e) ? 'pointer' : 'grab';
      return;
    }
    const dx = e.clientX - this.drag.x;
    const dy = e.clientY - this.drag.y;
    if (!this.drag.moved && Math.hypot(dx, dy) < 4) return;
    this.drag = { x: e.clientX, y: e.clientY, moved: true };
    canvas.style.cursor = 'grabbing';
    // A pixel on screen is this much of the plane at the point looked at.
    const unit =
      (2 * this.look.d * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) /
      Math.max(1, this.host.clientHeight);
    this.moveAt = 0;
    this.look.x -= dx * unit;
    this.look.z -= (dy * unit) / Math.cos(TILT);
  };
  private readonly onUp = (e: PointerEvent) => {
    const drag = this.drag;
    this.drag = null;
    this.renderer.domElement.releasePointerCapture?.(e.pointerId);
    if (drag && !drag.moved) this.handlers.onPick(this.at(e));
  };
  private readonly onLeave = () => {
    if (!this.drag) this.renderer.domElement.style.cursor = '';
  };
  private readonly onDouble = (e: MouseEvent) => {
    const pick = this.at(e);
    if (pick?.kind === 'component') this.handlers.onOpen(pick.id);
  };
  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.moveAt = 0;
    this.look.d = Math.min(
      12000,
      Math.max(260, this.look.d * Math.exp(e.deltaY * 0.0012)),
    );
  };
  private readonly onLost = (e: Event) => {
    e.preventDefault();
    this.handlers.onLost();
  };
}
