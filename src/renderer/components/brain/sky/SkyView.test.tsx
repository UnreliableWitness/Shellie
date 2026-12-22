import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainPageRow } from '../../../../shared/brain';
import type { SkyFocus, SkyHandlers, SkyRoom, SkyScene } from './SkyScene';
import { skyLayout, type Sky } from './skyLayout';
import { SkyView, type SkyControls } from './SkyView';

/** A scene that draws nothing and remembers what it was told. */
class FakeScene {
  static made: FakeScene[] = [];
  static fail = false;
  calls: string[] = [];
  sky: Sky | null = null;
  focus: SkyFocus | null = null;
  room: SkyRoom | null = null;
  constructor(
    readonly host: HTMLElement,
    readonly handlers: SkyHandlers,
    readonly options: { reducedMotion: boolean },
  ) {
    if (FakeScene.fail) throw new Error('Error creating WebGL context');
    FakeScene.made.push(this);
  }
  setSky(sky: Sky, keep?: { camera: boolean }) {
    this.sky = sky;
    if (keep?.camera) this.calls.push('setSky keep');
  }
  setFocus(focus: SkyFocus) {
    this.focus = focus;
  }
  setRoom(room: SkyRoom) {
    this.room = room;
  }
  ringed: ReadonlySet<number> | null = null;
  setRinged(ringed: ReadonlySet<number>) {
    this.ringed = ringed;
  }
  zoomTo(by: number) {
    this.calls.push(`zoom ${by}`);
  }
  setTheme() {}
  /** Presses on a card, and how far they went. */
  moved = 0;
  press() {
    this.moved = 0;
    this.calls.push('press');
  }
  drag() {
    this.moved += 10;
    this.calls.push('drag');
  }
  release() {
    this.calls.push('release');
    return this.moved < 6;
  }
  setRunning(on: boolean) {
    this.calls.push(on ? 'run' : 'pause');
  }
  dispose() {
    this.calls.push('dispose');
  }
}
const scene = () => FakeScene.made[FakeScene.made.length - 1];
const loadScene = () =>
  Promise.resolve({ SkyScene: FakeScene as unknown as typeof SkyScene });

const row = (name: string, over: Partial<BrainPageRow> = {}): BrainPageRow => ({
  path: `wiki/${name}.md`,
  title: name,
  summary: '',
  type: 'component',
  lastUpdated: '2020-01-01',
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
  repositories: [],
  repository: null,
  ...over,
});
type Repository = NonNullable<BrainPageRow['repository']>;
const repo = (
  name: string,
  role: Repository['role'],
  calls: string[] = [],
): BrainPageRow =>
  row(name, {
    type: 'shellieRepository',
    repository: {
      role,
      relations: calls.map((to) => ({
        kind: 'callsRepository',
        to: `wiki/${to}.md`,
      })),
    },
  });
const ROWS = [
  row('Checkout', { repositories: ['wiki/web.md'] }),
  row('Cart', { linkedFrom: ['wiki/Checkout.md'] }),
  repo('web', 'work', ['api']),
  repo('api', 'work'),
  repo('kit', 'reference'),
  repo('starter', 'sample'),
  repo('loose', null),
];
const skyOf = (rows = ROWS) => skyLayout(rows, null, new Set(), Date.now());
const partAt = (sky: Sky, title: string) =>
  sky.parts.findIndex((p) => p.title === title);

const SIZE = { w: 800, h: 600 };
const onPick = vi.fn();
type Props = Partial<Parameters<typeof SkyView>[0]>;
async function show(props: Props = {}) {
  const all = {
    sky: skyOf(),
    selected: null,
    matches: null,
    active: true,
    onPick,
    theme: 'dark' as const,
    loadScene,
  };
  const view = render(<SkyView {...all} {...props} />);
  if (!FakeScene.fail) await waitFor(() => expect(scene()?.sky).toBeTruthy());
  return {
    rerender: (next: Props) =>
      view.rerender(<SkyView {...all} {...props} {...next} />),
  };
}
const cards = () =>
  within(
    screen.getByRole('group', { name: 'The parts of the project' }),
  ).getAllByRole('button');
const card = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  FakeScene.made = [];
  FakeScene.fail = false;
  onPick.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('SkyView', () => {
  it('makes the scene only when the browser is idle after the first paint', async () => {
    const frames: FrameRequestCallback[] = [];
    const idles: IdleRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      frames.push(cb),
    );
    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) =>
      idles.push(cb),
    );
    const load = vi.fn(loadScene);
    try {
      render(
        <SkyView
          sky={skyOf()}
          selected={null}
          matches={null}
          active
          onPick={onPick}
          theme="dark"
          loadScene={load}
        />,
      );
      // The cards are there at once; the scene is not even loaded.
      expect(cards().length).toBeGreaterThan(0);
      expect(load).not.toHaveBeenCalled();
      act(() => frames.forEach((f) => f(0)));
      expect(load).not.toHaveBeenCalled();
      act(() =>
        idles.forEach((f) => f({ didTimeout: false, timeRemaining: () => 5 })),
      );
      await waitFor(() => expect(scene()?.sky).toBeTruthy());
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the parts as buttons, column by column, with their role in words', async () => {
    await show();
    expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual([
      'web, we work on it',
      'loose',
      'api, we work on it',
      'kit, we look things up in it',
      'starter, an example',
    ]);
    expect(card('web, we work on it')).toHaveAttribute('title', 'web');
  });

  it('writes each name whole, with the start it shares, else its role, on a small line', async () => {
    await show({
      sky: skyOf([
        repo('LCNX.Platform.Template', 'work'),
        repo('LCNX.Platform.Configuration', null),
        repo('DXP', 'work'),
      ]),
    });
    const lines = (name: string) =>
      [...card(name).querySelectorAll('.sky-part-name, .sky-part-sub')].map(
        (el) => el.textContent,
      );
    expect(lines('LCNX.Platform.Template, we work on it')).toEqual([
      'Template',
      'LCNX Platform',
    ]);
    expect(lines('LCNX.Platform.Configuration')).toEqual([
      'Configuration',
      'LCNX Platform',
    ]);
    expect(lines('DXP, we work on it')).toEqual(['DXP', 'we work on it']);
    expect(card('LCNX.Platform.Template, we work on it')).toHaveAttribute(
      'title',
      'LCNX.Platform.Template',
    );
  });

  it('draws one icon per role, and one for a part others depend on', async () => {
    await show();
    const icon = (name: string) =>
      card(name).querySelector('svg')!.getAttribute('data-icon');
    expect(icon('web, we work on it')).toBe('work');
    expect(icon('api, we work on it')).toBe('needed');
    expect(icon('kit, we look things up in it')).toBe('reference');
    expect(icon('starter, an example')).toBe('sample');
    // Nobody said what it is for.
    expect(icon('loose')).toBe('plain');
  });

  it('a chosen card or star is told to the caller, and so is a click beside them', async () => {
    await show();
    const sky = scene().sky!;
    await userEvent.click(card('api, we work on it'));
    expect(onPick).toHaveBeenLastCalledWith({
      kind: 'part',
      index: partAt(sky, 'api'),
    });
    act(() => scene().handlers.onPick(1));
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'star', index: 1 });
    act(() => scene().handlers.onPick(null));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it('a chosen part lights its parts and dims the others, and the camera stays', async () => {
    const sky = skyOf();
    await show({ sky, selected: { kind: 'part', index: partAt(sky, 'web') } });
    expect(card('web, we work on it')).toHaveAttribute('aria-pressed', 'true');
    expect(card('api, we work on it')).not.toHaveClass('is-dim');
    expect(card('kit, we look things up in it')).toHaveClass('is-dim');
    expect(scene().focus).toMatchObject({
      selected: null,
      selectedPart: partAt(sky, 'web'),
    });
    expect(scene().calls).toEqual(['run']);
  });

  it('a chosen star dims the parts it does not go with', async () => {
    const sky = skyOf();
    await show({ sky, selected: { kind: 'star', index: 0 } });
    expect(card('web, we work on it')).not.toHaveClass('is-dim');
    expect(card('api, we work on it')).toHaveClass('is-dim');
    expect(scene().focus!.selected).toBe(0);
  });

  it('a hovered card or star lights the same, until the pointer leaves', async () => {
    await show();
    await userEvent.hover(card('web, we work on it'));
    expect(scene().focus!.hoveredPart).toBe(partAt(scene().sky!, 'web'));
    expect(card('kit, we look things up in it')).toHaveClass('is-dim');
    await userEvent.unhover(card('web, we work on it'));
    expect(scene().focus!.hoveredPart).toBeNull();
    act(() => scene().handlers.onHover(0));
    expect(card('api, we work on it')).toHaveClass('is-dim');
    expect(card('web, we work on it')).not.toHaveClass('is-dim');
  });

  it('a search dims the parts whose title does not match', async () => {
    const sky = skyOf();
    await show({
      sky,
      matches: new Set([1]),
      partMatches: new Set([partAt(sky, 'kit')]),
    });
    expect(cards().filter((c) => !c.classList.contains('is-dim'))).toEqual([
      card('kit, we look things up in it'),
    ]);
    expect([...scene().focus!.matches!]).toEqual([1]);
  });

  it('rings the stars the caller names, never one the sky does not have', async () => {
    const { rerender } = await show({ ringed: new Set([1, 99]) });
    expect([...scene().ringed!]).toEqual([1]);
    rerender({ ringed: new Set() });
    expect([...scene().ringed!]).toEqual([]);
  });

  it('rings them on the flat map too', async () => {
    FakeScene.fail = true;
    const sky = skyOf();
    await show({ sky, ringed: new Set([1]) });
    const node = await screen.findByRole('button', {
      name: sky.stars[1].title,
    });
    expect(node.querySelector('.brain-graph-ringed')).not.toBeNull();
    expect(document.querySelectorAll('.brain-graph-ringed')).toHaveLength(1);
  });

  it('counts the parts there is no room for', async () => {
    const onMore = vi.fn();
    const rows = Array.from({ length: 11 }, (_, i) => repo(`r${i}`, 'work'));
    await show({ sky: skyOf(rows), onMore });
    expect(cards()).toHaveLength(9);
    await userEvent.click(card('+ 3 more'));
    expect(onMore).toHaveBeenCalled();
  });

  it('puts the cards where the scene has its middle, and away when that is behind the camera', async () => {
    await show();
    const group = screen.getByRole('group', {
      name: 'The parts of the project',
    });
    act(() =>
      scene().handlers.onFrame({
        clusters: [],
        labels: [],
        size: SIZE,
        middle: { x: 300, y: 200.4 },
      }),
    );
    expect(group.style.left).toBe('300px');
    expect(group.style.top).toBe('200px');
    act(() =>
      scene().handlers.onFrame({
        clusters: [],
        labels: [],
        size: SIZE,
        middle: null,
      }),
    );
    expect(group.hidden).toBe(true);
    act(() =>
      scene().handlers.onFrame({
        clusters: [],
        labels: [],
        size: SIZE,
        middle: { x: 1, y: 1 },
      }),
    );
    expect(group.hidden).toBe(false);
  });

  it('writes the names of a frame, a chapter without its number', async () => {
    await show();
    act(() =>
      scene().handlers.onFrame({
        clusters: [],
        labels: [
          { kind: 'page', index: 0, x: 10, y: 10, alpha: 1, up: false },
          { kind: 'chapter', index: 0, x: 99, y: 90, alpha: 0.9, up: true },
        ],
        size: SIZE,
        middle: { x: 0, y: 0 },
      }),
    );
    expect(screen.getByText('Checkout')).toHaveClass('sky-label-page');
    expect(
      screen
        .getByText(scene().sky!.clusters[0].title, {
          selector: '.sky-label-name',
        })
        .closest('.sky-label'),
    ).toHaveClass('sky-label-chapter');
  });

  it('keeps the cards in place while the middle only wobbles inside a pixel', async () => {
    await show();
    const group = screen.getByRole('group', {
      name: 'The parts of the project',
    });
    const frame = (x: number, y: number) =>
      act(() =>
        scene().handlers.onFrame({
          clusters: [],
          labels: [],
          size: SIZE,
          middle: { x, y },
        }),
      );
    frame(300.5, 200.5);
    const at = [group.style.left, group.style.top];
    // A window of an odd size puts the middle on half a pixel: the turning camera's rounding lands either side.
    for (const d of [-1e-6, 1e-6, -1e-6, 1e-6]) {
      frame(300.5 + d, 200.5 - d);
      expect([group.style.left, group.style.top]).toEqual(at);
    }
    // A real move is followed.
    frame(320, 240);
    expect([group.style.left, group.style.top]).toEqual(['320px', '240px']);
  });

  it('names a chapter outside its stars, away from the middle, with its pages counted', async () => {
    await show();
    act(() =>
      scene().handlers.onFrame({
        clusters: [{ x: 500, y: 200, r: 30 }],
        labels: [
          {
            kind: 'chapter',
            index: 0,
            x: 530,
            y: 200,
            alpha: 1,
            up: false,
            side: 'right',
          },
        ],
        size: SIZE,
        middle: { x: 300, y: 200 },
      }),
    );
    const label = screen
      .getByText(scene().sky!.clusters[0].title, {
        selector: '.sky-label-name',
      })
      .closest('.sky-label') as HTMLElement;
    expect(label.querySelector('.sky-label-sub')!.textContent).toBe('2 pages');
    // Just right of its edge, 6 px past it.
    expect(label.style.transform).toMatch(/^translate\(536px, /);
  });

  it('puts a side name under its stars when the window has no room beside them', async () => {
    await show();
    // jsdom gives no size: a chapter's name of 40 x 20 px stands in, so it would end past the 800 px window.
    const of = (n: number) =>
      function (this: HTMLElement) {
        return this.classList.contains('sky-label-chapter') ? n : 0;
      };
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      of(40),
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      of(20),
    );
    try {
      act(() =>
        scene().handlers.onFrame({
          clusters: [{ x: 780, y: 300, r: 15 }],
          labels: [
            {
              kind: 'chapter',
              index: 0,
              x: 795,
              y: 300,
              alpha: 1,
              up: false,
              side: 'right',
            },
          ],
          size: SIZE,
          middle: { x: 400, y: 300 },
        }),
      );
      const label = document.querySelector('.sky-label-chapter') as HTMLElement;
      // Centred on its stars, under them.
      expect(label.style.transform).toBe('translate(760px, 319px)');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('draws a thread from a pointed-at part to each chapter its pages are in, and says how many', async () => {
    await show();
    const frame = () =>
      act(() =>
        scene().handlers.onFrame({
          clusters: [{ x: 500, y: 120, r: 30 }],
          labels: [
            {
              kind: 'chapter',
              index: 0,
              x: 500,
              y: 90,
              alpha: 1,
              up: true,
              side: 'up',
            },
          ],
          size: SIZE,
          middle: { x: 300, y: 300 },
        }),
      );
    frame();
    const threads = () => [...document.querySelectorAll('.sky-threads path')];
    expect(threads()).toHaveLength(0);
    await userEvent.hover(card('web, we work on it'));
    frame();
    expect(threads()).toHaveLength(1);
    expect(threads()[0].getAttribute('d')).toMatch(/^M[\d.-]+ [\d.-]+ Q/);
    expect(Number(threads()[0].getAttribute('stroke-width'))).toBeCloseTo(1.8);
    expect(document.querySelector('.sky-label-sub')!.textContent).toBe(
      '2 pages · 1 about web',
    );
    await userEvent.unhover(card('web, we work on it'));
    frame();
    expect(threads()).toHaveLength(0);
  });

  it('fades the name of a chapter the pointed-at part is not in', async () => {
    // Without a book a chapter is a kind of page: web's page is a component, the decision is not about it.
    const sky = skyOf([...ROWS, row('Pay later', { type: 'decision' })]);
    const other = sky.stars.find((s) => s.type === 'decision')!.cluster;
    await show({ sky });
    await userEvent.hover(card('web, we work on it'));
    act(() =>
      scene().handlers.onFrame({
        clusters: sky.clusters.map(() => ({ x: 500, y: 120, r: 30 })),
        labels: [
          {
            kind: 'chapter',
            index: other,
            x: 500,
            y: 90,
            alpha: 1,
            up: true,
            side: 'up',
          },
        ],
        size: SIZE,
        middle: { x: 300, y: 300 },
      }),
    );
    const label = document.querySelector('.sky-label-chapter') as HTMLElement;
    expect(Number(label.style.opacity)).toBeLessThan(0.5);
  });

  it('fades nothing for a part no page is about yet', async () => {
    await show();
    await userEvent.hover(card('api, we work on it'));
    act(() =>
      scene().handlers.onFrame({
        clusters: [{ x: 500, y: 120, r: 30 }],
        labels: [
          {
            kind: 'chapter',
            index: 0,
            x: 500,
            y: 90,
            alpha: 1,
            up: true,
            side: 'up',
          },
        ],
        size: SIZE,
        middle: { x: 300, y: 300 },
      }),
    );
    const label = document.querySelector('.sky-label-chapter') as HTMLElement;
    expect(Number(label.style.opacity)).toBe(1);
    expect(document.querySelectorAll('.sky-threads path')).toHaveLength(0);
  });

  it('says on the cards only what tells them apart, and the whole name elsewhere', async () => {
    await show({
      sky: skyOf([repo('acme-shop-web', null), repo('acme-shop-worker', null)]),
    });
    expect(cards().map((c) => c.textContent)).toEqual([
      'webacme shop',
      'workeracme shop',
    ]);
    expect(card('acme-shop-web')).toHaveAttribute('title', 'acme-shop-web');
  });

  it.each([
    ['star', 1],
    ['part', 4],
  ] as const)(
    'a brain that loses the hovered or chosen %s shows the rest',
    async (kind, index) => {
      const small = skyOf([row('Checkout'), repo('web', 'work')]);
      const { rerender } = await show();
      if (kind === 'star') act(() => scene().handlers.onHover(index));
      else await userEvent.hover(cards()[index]);
      rerender({ sky: small });
      expect(cards()).toHaveLength(1);
      expect(cards()[0]).not.toHaveClass('is-dim');
      expect(scene().focus).toMatchObject({ hovered: null, hoveredPart: null });
      // The caller's own numbers may be a render behind.
      rerender({
        sky: small,
        selected: { kind, index },
        matches: new Set([0, 7]),
        partMatches: new Set([7]),
      });
      expect(cards()).toHaveLength(1);
      expect(scene().focus).toMatchObject({
        selected: null,
        selectedPart: null,
      });
      expect([...scene().focus!.matches!]).toEqual([0]);
      act(() => scene().handlers.onLost());
      expect(cards()).toHaveLength(1);
    },
  );

  it('a drag from a card turns the sky, and only a press that stays is a click', async () => {
    await show();
    const web = card('web, we work on it');
    const pointer = { pointerId: 1, button: 0 };
    fireEvent.pointerDown(web, pointer);
    fireEvent.pointerMove(web, pointer);
    fireEvent.pointerUp(web, pointer);
    fireEvent.click(web, { detail: 1 });
    expect(scene().calls).toEqual(['run', 'press', 'drag', 'release']);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.pointerDown(web, pointer);
    fireEvent.pointerUp(web, pointer);
    fireEvent.click(web, { detail: 1 });
    expect(onPick).toHaveBeenCalledTimes(1);
    // Passing over a card is no drag.
    const calls = scene().calls.length;
    fireEvent.pointerMove(web, pointer);
    expect(scene().calls).toHaveLength(calls);
  });

  it('Enter and Space on a card choose it, also after a drag', async () => {
    await show();
    const web = card('web, we work on it');
    const pointer = { pointerId: 1, button: 0 };
    fireEvent.pointerDown(web, pointer);
    fireEvent.pointerMove(web, pointer);
    fireEvent.pointerUp(web, pointer);
    web.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  describe('with sizes', () => {
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
        function (this: HTMLElement) {
          return this.closest('[hidden]') ? 0 : 100;
        },
      );
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(
        20,
      );
    });
    afterEach(() => vi.restoreAllMocks());
    const page = (index: number, x = 10, y = 10) => ({
      kind: 'page' as const,
      index,
      x,
      y,
      alpha: 1,
      up: false,
    });

    it('a name without a place is shown only for the hovered or chosen star', async () => {
      await show({
        sky: skyOf([row('One'), row('Two'), row('Three')]),
      });
      act(() => scene().handlers.onHover(2));
      act(() =>
        scene().handlers.onFrame({
          clusters: [],
          labels: [page(0), page(1), page(2)],
          // Room for one line.
          size: { w: 800, h: 20 },
          middle: null,
        }),
      );
      expect(screen.getByText('One').hidden).toBe(false);
      expect(screen.getByText('Two').hidden).toBe(true);
      expect(screen.getByText('Three').hidden).toBe(false);
    });

    it('measures a name that is 0 wide once, not again each frame', async () => {
      await show({ sky: skyOf([row('One'), row('Two')]) });
      let reads = 0;
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
        function (this: HTMLElement) {
          if (this.textContent !== 'Two') return 100;
          reads++;
          return 0;
        },
      );
      for (let i = 0; i < 3; i++)
        act(() =>
          scene().handlers.onFrame({
            clusters: [],
            labels: [page(0), page(1, 10, 200)],
            size: SIZE,
            middle: null,
          }),
        );
      expect(reads).toBe(1);
    });

    it('a sky without parts has Add the parts in its middle, and the names stay off it', async () => {
      const onAdd = vi.fn();
      await show({ sky: skyOf([row('Checkout')]), addParts: onAdd });
      act(() =>
        scene().handlers.onFrame({
          clusters: [],
          labels: [page(0, 288, 310)],
          size: SIZE,
          middle: { x: 350, y: 310 },
        }),
      );
      const name = document.querySelector<HTMLElement>('.sky-label')!;
      expect(name.style.transform).toBe('translate(300px, 334px)');
      await userEvent.click(
        screen.getByRole('button', { name: 'Add the parts of this project' }),
      );
      expect(onAdd).toHaveBeenCalled();
    });

    it('knows the cards once they show, when the brain changed while they were away', async () => {
      const { rerender } = await show();
      const frame = (middle: { x: number; y: number } | null) =>
        act(() =>
          scene().handlers.onFrame({
            clusters: [],
            labels: [page(0, 288, 310)],
            size: SIZE,
            middle,
          }),
        );
      frame(null);
      rerender({ sky: skyOf([row('Checkout'), repo('web', 'work')]) });
      frame(null);
      frame({ x: 350, y: 310 });
      // The card covers 300 to 400 and 300 to 320: the name makes room, in two steps.
      const name = document.querySelector<HTMLElement>('.sky-label')!;
      expect(name.style.transform).toBe('translate(300px, 334px)');
    });
  });

  it('passes on the wheel over a card to the scene', async () => {
    await show();
    const wheel = vi.fn();
    scene().host.addEventListener('wheel', wheel);
    fireEvent.wheel(card('web, we work on it'), { deltaY: 30 });
    expect(wheel).toHaveBeenCalledTimes(1);
    expect((wheel.mock.calls[0][0] as WheelEvent).deltaY).toBe(30);
  });

  it('hands the caller the zoom', async () => {
    const controls = createRef<SkyControls>();
    await show({ ref: controls });
    controls.current!.zoom(1.2);
    expect(scene().calls).toEqual(['run', 'zoom 1.2']);
  });

  it('gives the scene the room the caller leaves', async () => {
    await show({ offsetY: -40, room: { top: 120 } });
    expect(scene().room).toEqual({
      offsetY: -40,
      top: 120,
      bottom: 0,
      right: 0,
    });
  });

  it.each([true, false])('passes on Reduce Motion (%s)', async (matches) => {
    vi.stubGlobal('matchMedia', () => ({
      matches,
      addEventListener() {},
      removeEventListener() {},
    }));
    await show();
    expect(scene().options.reducedMotion).toBe(matches);
  });

  it('without graphics it shows the flat map with the parts above it', async () => {
    await show();
    act(() => scene().handlers.onLost());
    const map = await screen.findByRole('region', { name: 'How pages link' });
    expect(
      cards()[0].compareDocumentPosition(map) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(cards()).toHaveLength(5);
    expect(scene().calls).toContain('dispose');
    await userEvent.click(within(map).getByRole('button', { name: 'Cart' }));
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'star', index: 1 });
  });

  it('a machine that cannot make a scene gets the flat map at once', async () => {
    FakeScene.fail = true;
    await show();
    expect(
      await screen.findByRole('region', { name: 'How pages link' }),
    ).toBeInTheDocument();
    expect(cards()).toHaveLength(5);
  });

  it('the flat map keeps clear of what the caller lays over the view', async () => {
    FakeScene.fail = true;
    const { rerender } = await show({ room: { top: 180, bottom: 96 } });
    await screen.findByRole('region', { name: 'How pages link' });
    const flat = document.querySelector<HTMLElement>('.sky-flat')!;
    expect(flat.style.top).toBe('180px');
    expect(flat.style.bottom).toBe('96px');
    // A box that grew pushes it down.
    rerender({ room: { top: 240, bottom: 96 } });
    expect(flat.style.top).toBe('240px');
    // Without room, the stylesheet places it.
    rerender({ room: undefined });
    expect(flat.style.top).toBe('');
  });

  it('shows the cards before the scene is there', () => {
    render(
      <SkyView
        sky={skyOf()}
        selected={null}
        matches={null}
        active
        onPick={onPick}
        theme="light"
        loadScene={() => new Promise(() => {})}
      />,
    );
    expect(cards()).toHaveLength(5);
  });

  it('makes no scene until it is in front, runs only while it is, and disposes on unmount', async () => {
    const all = { sky: skyOf(), selected: null, matches: null, onPick };
    const view = render(
      <SkyView {...all} active={false} theme="dark" loadScene={loadScene} />,
    );
    await act(() => Promise.resolve());
    expect(FakeScene.made).toHaveLength(0);
    view.rerender(
      <SkyView {...all} active theme="dark" loadScene={loadScene} />,
    );
    await waitFor(() => expect(scene()?.calls).toContain('run'));
    view.rerender(
      <SkyView {...all} active={false} theme="dark" loadScene={loadScene} />,
    );
    // Paused, not thrown away: the camera is where it was on the way back.
    expect(scene().calls).toEqual(['run', 'pause']);
    view.rerender(
      <SkyView {...all} active theme="dark" loadScene={loadScene} />,
    );
    expect(FakeScene.made).toHaveLength(1);
    view.unmount();
    expect(scene().calls).toContain('dispose');
  });

  it('waits for the pages before the first sky, and keeps the camera when the brain changes', async () => {
    const all = { selected: null, matches: null, active: true, onPick };
    const view = render(
      <SkyView
        {...all}
        sky={skyOf([])}
        loaded={false}
        theme="dark"
        loadScene={loadScene}
      />,
    );
    await waitFor(() => expect(FakeScene.made).toHaveLength(1));
    await act(() => Promise.resolve());
    expect(scene().sky).toBeNull();
    view.rerender(
      <SkyView {...all} sky={skyOf()} theme="dark" loadScene={loadScene} />,
    );
    await waitFor(() => expect(scene().sky).not.toBeNull());
    expect(scene().calls).not.toContain('setSky keep');
    view.rerender(
      <SkyView
        {...all}
        sky={skyOf([...ROWS, row('New')])}
        theme="dark"
        loadScene={loadScene}
      />,
    );
    expect(scene().calls).toContain('setSky keep');
  });
});
