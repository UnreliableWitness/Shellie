import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainPageRow } from '../../../../shared/brain';
import { skyLayout } from './skyLayout';
import { SkyScene } from './SkyScene';

const drawn = vi.hoisted(() => ({ frames: 0 }));

// jsdom has no WebGL: everything but the drawing itself is the real scene.
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    domElement = document.createElement('canvas');
    setPixelRatio() {}
    getPixelRatio() {
      return 1;
    }
    setSize() {}
    setClearColor() {}
    render() {
      drawn.frames++;
    }
    forceContextLoss() {}
    dispose() {}
  },
}));

const row = (name: string, linkedFrom: string[] = []): BrainPageRow => ({
  path: `wiki/${name}.md`,
  title: name,
  summary: '',
  type: 'subject',
  lastUpdated: null,
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom,
  pictures: [],
  repositories: [],
  repository: null,
});
const sky = skyLayout(
  [row('a'), row('b', ['wiki/a.md'])],
  null,
  new Set(),
  Date.parse('2026-12-22'),
);

/** The frames asked for, run by hand at a 60 Hz display's pace. */
let asked: FrameRequestCallback | null = null;
let now = 0;
const run = (frames: number) => {
  for (let i = 0; i < frames; i++) {
    const next = asked;
    asked = null;
    now += 1000 / 60;
    next?.(now);
  }
};
const onFrame = vi.fn();
let host: HTMLElement;
let scene: SkyScene;

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  asked = null;
  drawn.frames = 0;
  onFrame.mockClear();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    asked = f;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    asked = null;
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement('div');
  scene = new SkyScene(
    host,
    { onPick() {}, onHover() {}, onFrame, onLost() {} },
    { reducedMotion: false },
  );
  scene.setRunning(true);
  scene.setSky(sky);
  // Past the first flight.
  run(200);
  drawn.frames = 0;
  onFrame.mockClear();
});
afterEach(() => {
  scene.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SkyScene', () => {
  it('a still sky twinkles at half the rate and writes no names', () => {
    run(60);
    expect(drawn.frames).toBeGreaterThan(15);
    expect(drawn.frames).toBeLessThanOrEqual(31);
    expect(onFrame).not.toHaveBeenCalled();
  });

  it('a pointer resting over it draws no more than that', () => {
    host.dispatchEvent(new MouseEvent('pointermove', { clientX: 900 }));
    run(60);
    expect(drawn.frames).toBeLessThanOrEqual(31);
    expect(onFrame).not.toHaveBeenCalled();
  });

  it('writes the names again when something changes and all through a flight', () => {
    scene.setFocus({
      selected: 0,
      hovered: null,
      selectedPart: null,
      hoveredPart: null,
      matches: null,
    });
    run(1);
    expect(onFrame).toHaveBeenCalledTimes(1);
    scene.zoomTo(1.25);
    run(30);
    // 220 ms of flight at 60 Hz, its last frame included.
    expect(onFrame.mock.calls.length).toBeGreaterThan(12);
    const settled = onFrame.mock.calls.length;
    run(30);
    expect(onFrame).toHaveBeenCalledTimes(settled);
  });

  it('draws nothing while it is not in front, and nothing once disposed', () => {
    scene.setRunning(false);
    // The frame already asked for is the last.
    run(1);
    drawn.frames = 0;
    run(10);
    expect(drawn.frames).toBe(0);
    scene.setRunning(true);
    scene.dispose();
    run(10);
    expect(drawn.frames).toBe(0);
  });
});
