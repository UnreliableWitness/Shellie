import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LivePulse,
  LiveRunning,
  RunningService,
} from '../../shared/liveRunning';
import type { LiveBranch, LiveFacts } from '../../shared/liveView';
import { LiveEngine, type LiveTold } from './engine';
import { sceneOf } from './scene';

/** A graphics card that only counts what it was given, and what it gave back. */
const card = {
  made: 0,
  alive: new Map<object, number>(),
  passes: 0,
};
const sizeOf = (o: { size: number | number[]; sampleCount?: number }) =>
  typeof o.size === 'number'
    ? o.size
    : o.size.reduce((n, x) => n * x, 4 * (o.sampleCount ?? 1));
const thing = (bytes: number) => {
  const t = {
    createView: () => ({}),
    destroy: () => void card.alive.delete(t),
  };
  card.made++;
  card.alive.set(t, bytes);
  return t;
};
const nothing = () => ({});
const pass = {
  setBindGroup: nothing,
  setPipeline: nothing,
  setVertexBuffer: nothing,
  draw: nothing,
  end: () => void card.passes++,
};
const device = {
  queue: {
    writeBuffer: nothing,
    submit: nothing,
    copyExternalImageToTexture: nothing,
  },
  lost: new Promise(() => undefined),
  createBuffer: (o: { size: number }) => thing(o.size),
  createTexture: (o: { size: number[] }) => thing(sizeOf(o)),
  createShaderModule: nothing,
  createBindGroupLayout: nothing,
  createBindGroup: nothing,
  createPipelineLayout: nothing,
  createRenderPipeline: nothing,
  createSampler: nothing,
  createCommandEncoder: () => ({
    beginRenderPass: () => pass,
    finish: nothing,
  }),
  destroy: () => card.alive.clear(),
};
/** How often the names were wiped to be written again. */
let wiped = 0;
const pen = new Proxy({} as Record<string, unknown>, {
  get: (o, k: string) =>
    k in o
      ? o[k]
      : k === 'measureText'
        ? (t: string) => ({ width: t.length * 8 })
        : k === 'clearRect'
          ? () => void wiped++
          : nothing,
  set: (o, k: string, v) => ((o[k] = v), true),
});

const NOW = Math.round(new Date(2026, 11, 29, 15).getTime() / 1000);
const facts = (over: Partial<LiveFacts> = {}): LiveFacts => ({
  stamp: 's',
  project: 'Shop',
  readAt: NOW,
  repos: [
    {
      id: 'r1',
      name: 'shop',
      commit: 'c',
      files: [
        ['src/a.ts', 30],
        ['src/b.ts', 40],
      ],
      marks: new Uint8Array(70 * 4).fill(1),
      changes: [],
      tags: [],
    },
  ],
  pulls: [],
  failed: [],
  missing: [],
  ...over,
});
const usual = { perDay: 1440, ms: 50, fails: 0, quiet: false };
const service = (name: string, calls: string[]): RunningService => ({
  key: `service ${name}`,
  name,
  usual,
  logs: true,
  routes: [{ name: 'GET /', ...usual }],
  otherRoutes: 0,
  moreRoutes: [],
  page: null,
  calls: calls.map((to) => ({ to: `service ${to}`, ...usual })),
  code: { is: 'repository', repoId: 'r1' },
});
const running: LiveRunning = {
  brainId: 'b',
  environments: [{ slug: 'prod', name: 'prod' }],
  slug: 'prod',
  name: 'prod',
  asks: true,
  services: [service('web', ['orders']), service('orders', [])],
  systems: [],
  missing: [],
};
const { calls } = sceneOf(facts(), running);
const pulse: LivePulse = {
  slug: 'prod',
  from: NOW - 600,
  to: NOW,
  services: {},
  routes: {},
  calls: { [calls[0]!.key]: { times: 600, failed: 0, ms: 50 } },
  problem: null,
};

let engine: LiveEngine;
let told: LiveTold | null = null;
let isHidden = false;
const bytes = () => [...card.alive.values()].reduce((n, b) => n + b, 0);
/** What a frame is drawn on: four samples a pixel, in colour and in depth. */
const TARGETS = 2 * 1000 * 600 * 4 * 4;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW * 1000 });
  Object.assign(card, { made: 0, passes: 0 });
  card.alive.clear();
  wiped = 0;
  isHidden = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = nothing;
      disconnect = nothing;
    },
  );
  Object.defineProperty(navigator, 'gpu', {
    configurable: true,
    value: {
      requestAdapter: async () => ({ requestDevice: async () => device }),
      getPreferredCanvasFormat: () => 'bgra8unorm',
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
    kind: string,
  ) =>
    kind === '2d'
      ? pen
      : {
          configure: nothing,
          getCurrentTexture: () => ({ createView: nothing }),
        }) as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden);
  engine = await LiveEngine.create(
    document.createElement('canvas'),
    document.createElement('canvas'),
    { told: (t) => (told = t), text: async () => null, lost: nothing },
    { calm: false, font: 'x', codeFont: 'x' },
  );
});
afterEach(() => {
  engine.dispose();
  Reflect.deleteProperty(navigator, 'gpu');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the engine at rest', () => {
  it('stops drawing, gives back what only a frame needs, and has it again when it wakes', async () => {
    engine.setScene(sceneOf(facts()));
    engine.seek(1);
    await vi.advanceTimersByTimeAsync(1000);
    const busy = bytes();
    expect(busy).toBeGreaterThan(TARGETS);
    await vi.advanceTimersByTimeAsync(8000);
    const { passes } = card;
    expect(busy - bytes()).toBe(TARGETS);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(card.passes).toBe(passes);
    engine.showAll();
    await vi.advanceTimersByTimeAsync(500);
    expect(card.passes).toBeGreaterThan(passes);
    expect(bytes()).toBe(busy);
  });

  it('gives it back when the window goes out of sight', async () => {
    engine.setScene(sceneOf(facts()));
    await vi.advanceTimersByTimeAsync(200);
    const busy = bytes();
    isHidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(busy - bytes()).toBe(TARGETS);
  });

  it('keeps what it draws on for another reading of the same size', async () => {
    engine.setScene(sceneOf(facts()));
    await vi.advanceTimersByTimeAsync(200);
    const busy = bytes();
    engine.setScene(sceneOf(facts({ stamp: '2' })));
    expect(bytes()).toBeGreaterThan(TARGETS);
    await vi.advanceTimersByTimeAsync(200);
    expect(bytes()).toBe(busy);
  });

  it('leaves nothing on the card', () => {
    engine.setScene(sceneOf(facts()));
    engine.dispose();
    expect(card.alive.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the engine while calls go by', () => {
  beforeEach(async () => {
    engine.setScene(sceneOf(facts(), running));
    engine.setPulse(pulse);
    engine.seek(1);
    await vi.advanceTimersByTimeAsync(5000);
  });

  it('draws them, and writes the names only when they moved', async () => {
    const [passes, before] = [card.passes, wiped];
    await vi.advanceTimersByTimeAsync(3000);
    expect(card.passes - passes).toBeGreaterThan(60);
    expect(wiped).toBe(before);
    engine.look({ x: engine.spot.x + 5 });
    await vi.advanceTimersByTimeAsync(100);
    expect(wiped).toBeGreaterThan(before);
    const moved = wiped;
    engine.setPulse({ ...pulse });
    await vi.advanceTimersByTimeAsync(100);
    expect(wiped).toBeGreaterThan(moved);
  });

  it('gives back the routes nobody looks at any more, and draws them again', async () => {
    const far = bytes();
    const [x, z, w, h] = sceneOf(facts(), running).services[0]!.rect;
    const back = engine.spot;
    engine.look({ x: x + w / 2, z: z + h / 2, d: 330 });
    await vi.advanceTimersByTimeAsync(500);
    const near = bytes();
    expect(near).toBeGreaterThan(far);
    engine.look(back);
    await vi.advanceTimersByTimeAsync(500);
    expect(bytes()).toBeGreaterThanOrEqual(near);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(bytes()).toBe(far);
    engine.look({ x: x + w / 2, z: z + h / 2, d: 330 });
    await vi.advanceTimersByTimeAsync(500);
    expect(bytes()).toBeGreaterThan(far);
  });

  it('asks for branches only from nearby', async () => {
    expect(told!.seesBranches).toBe(false);
    engine.setBranches([] as LiveBranch[]);
    engine.look({ d: 600 });
    await vi.advanceTimersByTimeAsync(500);
    expect(told!.seesBranches).toBe(true);
  });
});
