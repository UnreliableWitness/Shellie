import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { plural } from '../../../../shared/text';
import type { ColorScheme } from '../../../../shared/theme';
import { reducedMotion } from '../../../colorScheme';
import { BrainGraph } from '../BrainGraph';
import { GRAPH_MAX_NODES } from '../pageGraph';
import { whenIdleAfterPaint } from './afterPaint';
import { cardTitles } from './cardTitles';
import { PartCard } from './PartCard';
import type {
  SkyFocus,
  SkyHandlers,
  SkyLabel,
  SkyRoom,
  SkyScene,
} from './SkyScene';
import { chapterLights } from './skyFocus';
import { moreAt } from './skyCamera';
import { SKY_TYPE_COLOR, SKY_TYPE_COLOR_LIGHT, type Sky } from './skyLayout';
import { placeNames, type Box, type NameBox } from './skyNames';
import { usePaint } from '../../../look';
import { skyTheme } from './skyTheme';

/** A star or a part of the sky, by its index in `Sky.stars` or `Sky.parts`. */
export type SkyPick = { kind: 'star' | 'part'; index: number };

/** What a caller's own buttons and keys can ask of the scene. */
export type SkyControls = {
  /** Nearer above 1, further away below it. */
  zoom(by: number): void;
};

type SceneModule = { SkyScene: typeof SkyScene };
const loadSkyScene = (): Promise<SceneModule> => import('./SkyScene');

/** The parts that go with `at`, itself included. */
function partsWith(sky: Sky, at: SkyPick): number[] {
  if (at.kind === 'star') return sky.stars[at.index].parts;
  return [
    at.index,
    ...sky.partLinks.flatMap(([a, b]) =>
      a === at.index ? [b] : b === at.index ? [a] : [],
    ),
  ];
}

/** `pick` when this sky has it: a number from before the brain changed may point past its end. */
const known = (sky: Sky, pick: SkyPick | null): SkyPick | null =>
  pick && (pick.kind === 'star' ? sky.stars : sky.parts)[pick.index]
    ? pick
    : null;

type Now = {
  sky: Sky;
  selected: SkyPick | null;
  hovered: SkyPick | null;
  /** With a part in focus: per chapter how many of its pages go with it; else null. */
  lights: number[] | null;
  /** That part, by index, and its name as its card says it. */
  part: number | null;
  partName: string;
  /** Per chapter: its pages drawn, and the colour of its threads. */
  pages: number[];
  colors: string[];
};

/** Per chapter: how many of its pages are drawn, and its threads' colour, that of the kind of page it has most of. */
function chapterFacts(
  sky: Sky,
  theme: ColorScheme,
): { pages: number[]; colors: string[] } {
  const palette = theme === 'light' ? SKY_TYPE_COLOR_LIGHT : SKY_TYPE_COLOR;
  const kinds = sky.clusters.map(
    () => new Map<Sky['stars'][number]['type'], number>(),
  );
  for (const star of sky.stars) {
    const kind = kinds[star.cluster];
    kind?.set(star.type, (kind.get(star.type) ?? 0) + 1);
  }
  return {
    pages: kinds.map((k) => [...k.values()].reduce((a, b) => a + b, 0)),
    colors: kinds.map((k) => {
      const most = [...k].sort((a, b) => b[1] - a[1])[0];
      return palette[most?.[0] ?? 'other'];
    }),
  };
}

/** A thread is this much wider per page of the part in its chapter, from 1 px, up to `THREAD_MAX`. */
const THREAD_PER_PAGE = 0.8;
const THREAD_MAX = 6;
/** How far the curve of a thread bows, as a share of its length. */
const THREAD_BOW = 0.12;
const SVG = 'http://www.w3.org/2000/svg';

/** The cards as rectangles around the middle; null while they have no size. */
function measure(cards: HTMLElement): Box[] | null {
  const boxes = ([...cards.children] as HTMLElement[]).map((el) => ({
    x: el.offsetLeft - el.offsetWidth / 2,
    y: el.offsetTop - el.offsetHeight / 2,
    w: el.offsetWidth,
    h: el.offsetHeight,
  }));
  return boxes.some((box) => box.w > 0) ? boxes : null;
}

/** A chapter's name and, under it, how many pages it has. */
function writeChapter(el: HTMLElement, name: string, sub: string) {
  if (el.children.length !== 2) {
    el.textContent = '';
    for (const cls of ['sky-label-name', 'sky-label-sub']) {
      const span = document.createElement('span');
      span.className = cls;
      el.appendChild(span);
    }
  }
  const [a, b] = el.children;
  if (a.textContent !== name) a.textContent = name;
  if (b.textContent !== sub) b.textContent = sub;
}

/**
 * The threads from the part in focus to each chapter its pages are in: a curve from its card towards the chapter's
 * middle, ending at the edge of its stars, wider the more pages.
 */
function writeThreads(
  svg: SVGSVGElement | null,
  { sky, part, lights, colors }: Now,
  middle: { x: number; y: number } | null,
  clusters: ({ x: number; y: number; r: number } | null)[],
) {
  if (!svg) return;
  const card = part === null || !middle ? null : sky.parts[part];
  const threads =
    !card || !lights
      ? []
      : lights.flatMap((pages, c) => {
          const at = clusters[c];
          if (!pages || !at) return [];
          const x1 = middle!.x + card.at.x;
          const y1 = middle!.y + card.at.y;
          const dx = at.x - x1;
          const dy = at.y - y1;
          const length = Math.hypot(dx, dy) || 1;
          const end = Math.max(0, length - at.r * 0.6) / length;
          const x2 = x1 + dx * end;
          const y2 = y1 + dy * end;
          const cx = (x1 + x2) / 2 - dy * THREAD_BOW;
          const cy = (y1 + y2) / 2 + dx * THREAD_BOW;
          const f = (n: number) => n.toFixed(1);
          return [
            {
              d: `M${f(x1)} ${f(y1)} Q${f(cx)} ${f(cy)} ${f(x2)} ${f(y2)}`,
              width: String(Math.min(THREAD_MAX, 1 + THREAD_PER_PAGE * pages)),
              color: colors[c],
            },
          ];
        });
  while (svg.children.length > threads.length) svg.lastChild!.remove();
  while (svg.children.length < threads.length)
    svg.appendChild(document.createElementNS(SVG, 'path'));
  threads.forEach((t, i) => {
    const path = svg.children[i];
    for (const [name, value] of [
      ['d', t.d],
      ['stroke-width', t.width],
      ['stroke', t.color],
    ])
      if (path.getAttribute(name) !== value) path.setAttribute(name, value);
  });
}

/** Writes a frame's names and middle to the page. Kept outside the view, as it lives as long as the scene. */
function frameWriter(
  labelBox: RefObject<HTMLDivElement | null>,
  cardBox: RefObject<HTMLDivElement | null>,
  threadBox: RefObject<SVGSVGElement | null>,
  cardSizes: RefObject<Box[] | null>,
  now: RefObject<Now>,
): SkyHandlers['onFrame'] {
  /**
   * Where the cards were last put. A window of an odd size has its middle on half a pixel, where the turning camera's
   * rounding lands either side frame by frame: the cards move only when the middle moved a whole pixel.
   */
  let placed: { x: number; y: number } | null = null;
  /** The size of each name in its style: reading it from the page is slow, and it does not change. */
  const sizes = new Map<string, { w: number; h: number }>();
  const show = (el: HTMLElement, on: boolean) => {
    if (el.hidden === on) el.hidden = !on;
  };
  /** `laidOut`: the scene has a size, so a name that measures 0 wide is 0 wide, and is not measured again. */
  const write = (
    el: HTMLElement,
    label: SkyLabel,
    laidOut: boolean,
    view: { w: number; h: number },
    clusters: ({ x: number; y: number; r: number } | null)[],
  ): NameBox => {
    const { sky, selected, hovered } = now.current;
    const chapter = label.kind === 'chapter';
    const is = (pick: SkyPick | null) =>
      !chapter && pick?.kind === 'star' && pick.index === label.index;
    const { lights, partName, pages } = now.current;
    const main = is(selected ?? hovered);
    const text = (chapter ? sky.clusters : sky.stars)[label.index]?.title ?? '';
    const about = chapter && lights ? (lights[label.index] ?? 0) : 0;
    const sub = chapter
      ? `${plural(pages[label.index] ?? 0, 'page')}${about > 0 ? ` · ${about} about ${partName}` : ''}`
      : '';
    const cls = `sky-label sky-label-${label.kind}${main ? ' is-main' : ''}`;
    if (chapter) writeChapter(el, text, sub);
    else if (el.textContent !== text) el.textContent = text;
    if (el.className !== cls) el.className = cls;
    const key = `${cls}\n${text}\n${sub}`;
    let size = sizes.get(key);
    if (!size) {
      // Hidden, it has no size. Every other name stays as it is until it has a place.
      show(el, true);
      size = { w: el.offsetWidth, h: el.offsetHeight };
      if (size.w > 0 || laidOut) sizes.set(key, size);
    }
    // A side with no room left in the window: centred over or under the stars instead, never on them.
    const around = chapter ? clusters[label.index] : null;
    if (
      around &&
      ((label.side === 'right' && label.x + 6 + size.w > view.w) ||
        (label.side === 'left' && label.x - 6 - size.w < 0))
    ) {
      const x = around.x - size.w / 2;
      const y = label.up
        ? around.y - around.r - 4 - size.h
        : around.y + around.r + 4;
      return { x, y, ...size, up: label.up, keep: false };
    }
    // A chapter's name stands on its side of its stars, else centred over or under them; a page's is beside its star.
    const [x, y] = !chapter
      ? [label.x + 12, label.y - size.h / 2]
      : label.side === 'right'
        ? [label.x + 6, label.y - size.h / 2]
        : label.side === 'left'
          ? [label.x - size.w - 6, label.y - size.h / 2]
          : label.side === 'down'
            ? [label.x - size.w / 2, label.y + 4]
            : [label.x - size.w / 2, label.y + (label.up ? -size.h : 0)];
    return { x, y, ...size, up: label.up, keep: is(selected) || is(hovered) };
  };
  return ({ labels, size, middle, clusters }) => {
    const cards = cardBox.current;
    if (cards) {
      show(cards, middle !== null);
      if (middle) {
        if (
          !placed ||
          Math.abs(middle.x - placed.x) >= 1 ||
          Math.abs(middle.y - placed.y) >= 1
        ) {
          placed = { x: Math.round(middle.x), y: Math.round(middle.y) };
          cards.style.left = `${placed.x}px`;
          cards.style.top = `${placed.y}px`;
        }
        // Only now, as they have no size while they are away.
        cardSizes.current ??= measure(cards);
      }
    }
    writeThreads(threadBox.current, now.current, middle && placed, clusters);
    const box = labelBox.current;
    if (!box) return;
    while (box.children.length < labels.length)
      box.appendChild(document.createElement('div'));
    const els = [...box.children] as HTMLElement[];
    const laidOut = size.w > 1 && size.h > 1;
    const names = labels.map((label, i) =>
      write(els[i], label, laidOut, size, clusters),
    );
    const taken =
      cards && middle && placed
        ? (cardSizes.current ?? []).map((c) => ({
            ...c,
            x: c.x + placed!.x,
            y: c.y + placed!.y,
          }))
        : [];
    const places = placeNames(names, taken, size);
    els.forEach((el, i) => {
      const place = places[i];
      // No longer a name, or one without a place.
      if (!place) {
        show(el, false);
        return;
      }
      show(el, true);
      const { lights } = now.current;
      const faded =
        labels[i].kind === 'chapter' && lights && !lights[labels[i].index];
      el.style.opacity = String(labels[i].alpha * (faded ? 0.35 : 1));
      el.style.transform = `translate(${place.x.toFixed(1)}px, ${place.y.toFixed(1)}px)`;
    });
  };
}

/** What a machine without WebGL shows: the parts in a row, and under them the pages as a flat map. */
function SkyFlat({
  sky,
  selected,
  matches,
  ringed,
  onPick,
  parts,
  room,
}: {
  sky: Sky;
  selected: SkyPick | null;
  matches: ReadonlySet<number> | null;
  ringed: ReadonlySet<number>;
  onPick(pick: SkyPick): void;
  parts: ReactNode;
  /** What lies over the view's top and bottom, which the map stays under and above; the stylesheet's without it. */
  room?: { top: number; bottom: number };
}) {
  const rows = useMemo(
    () =>
      sky.stars.map((s) => ({
        ...s,
        linkedFrom: s.links.map((i) => sky.stars[i].path),
      })),
    [sky],
  );
  const fresh = useMemo(
    () => new Set(sky.stars.filter((s) => s.isNew).map((s) => s.path)),
    [sky],
  );
  const lit =
    matches ??
    (selected?.kind === 'part' ? sky.parts[selected.index].links : null);
  const pages = sky.total - sky.apart;
  return (
    <div
      className="sky-flat"
      style={room && { top: `${room.top}px`, bottom: `${room.bottom}px` }}
    >
      <p className="muted small">
        The 3D view is not available on this machine; this is the flat map.
        {pages > GRAPH_MAX_NODES &&
          ` ${plural(pages - GRAPH_MAX_NODES, 'page')} with fewer links are not drawn.`}
      </p>
      {parts}
      <BrainGraph
        rows={rows}
        newPaths={fresh}
        onOpen={(path) =>
          onPick({
            kind: 'star',
            index: sky.stars.findIndex((s) => s.path === path),
          })
        }
        focus={
          selected?.kind === 'star' ? sky.stars[selected.index].path : null
        }
        matches={lit && new Set([...lit].map((i) => sky.stars[i].path))}
        ringed={new Set([...ringed].map((i) => sky.stars[i].path))}
        height={520}
      />
    </div>
  );
}

/**
 * The brain as a sky (`SkyScene`, loaded only when the view is first shown): every page a star, and the project's
 * repositories as cards in the middle, which stand still while the chapters go round them. The scene draws the stars
 * and the lines; the cards and the names are HTML over it. It fills the positioned element it is put in, and the
 * search, the panel and the buttons are the caller's. A machine without WebGL gets the flat map, the parts above it.
 */
export function SkyView({
  sky,
  selected: asked,
  matches: found,
  partMatches,
  ringed: marked,
  ringedParts,
  active,
  loaded = true,
  onPick,
  onMore,
  addParts,
  theme,
  offsetY = 0,
  room,
  ref,
  loadScene = loadSkyScene,
}: {
  sky: Sky;
  selected: SkyPick | null;
  /** The stars to light, all others dimmed; null for no search. */
  matches: ReadonlySet<number> | null;
  /** With `matches`: the parts that are not dimmed. */
  partMatches?: ReadonlySet<number>;
  /** The stars with a ring: Shellie has a question about their page. */
  ringed?: ReadonlySet<number>;
  /** The parts with a ring. */
  ringedParts?: ReadonlySet<number>;
  /** Whether the view is in front: the scene runs only then. */
  active: boolean;
  /** Whether the pages are read: the first sky waits for them, so the flight in shows the real brain. */
  loaded?: boolean;
  /** A star or part was chosen; null for a click beside them. */
  onPick(pick: SkyPick | null): void;
  /** The parts there is no room for were asked for; without it their number is only said. */
  onMore?(): void;
  /** For a sky without parts: a card in the middle that goes to add them, which the names stay off as off a part. */
  addParts?(): void;
  theme: ColorScheme;
  /** How far the sky's middle is from the view's own, in px, y down. */
  offsetY?: number;
  /** What the caller lays over the view's edges, in px: the overview stays clear of it. */
  room?: Partial<Omit<SkyRoom, 'offsetY'>>;
  /** Null until there is a scene. */
  ref?: Ref<SkyControls | null>;
  /** How the scene is made; a test gives one that draws nothing. */
  loadScene?: () => Promise<SceneModule>;
}) {
  const selected = known(sky, asked);
  const matches = useMemo(
    () => found && new Set([...found].filter((i) => sky.stars[i])),
    [sky, found],
  );
  const ringed = useMemo(
    () => new Set([...(marked ?? [])].filter((i) => sky.stars[i])),
    [sky, marked],
  );
  // With the sky it was hovered on: its number means nothing on another one.
  const [hover, setHover] = useState<{ sky: Sky; pick: SkyPick } | null>(null);
  const hovered = hover?.sky === sky ? known(sky, hover.pick) : null;
  const [scene, setScene] = useState<SkyScene | null>(null);
  /** No WebGL, or it was lost for good: the flat map takes over. */
  const [flat, setFlat] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const labelBox = useRef<HTMLDivElement>(null);
  const cardBox = useRef<HTMLDivElement>(null);
  const threadBox = useRef<SVGSVGElement>(null);
  /** The cards as rectangles around the middle, for the names to stay off; null to measure them again. */
  const cardSizes = useRef<Box[] | null>(null);

  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const focus = useMemo<SkyFocus>(() => {
    const of = (pick: SkyPick | null, kind: SkyPick['kind']) =>
      pick?.kind === kind ? pick.index : null;
    return {
      selected: of(selected, 'star'),
      hovered: of(hovered, 'star'),
      selectedPart: of(selected, 'part'),
      hoveredPart: of(hovered, 'part'),
      matches,
    };
  }, [selected, hovered, matches]);
  const titles = useMemo(
    () => cardTitles(sky.parts.map((part) => part.title)),
    [sky],
  );
  const chapters = useMemo(() => chapterFacts(sky, theme), [sky, theme]);
  const lights = useMemo(() => chapterLights(sky, focus), [sky, focus]);
  const part = lights ? (focus.selectedPart ?? focus.hoveredPart) : null;
  const now = useRef<Now>(null!);
  now.current = {
    sky,
    selected,
    hovered,
    lights,
    part,
    partName: part === null ? '' : (titles[part]?.name ?? ''),
    ...chapters,
  };
  const setHovered = useCallback(
    (pick: SkyPick | null) => setHover(pick && { sky: now.current.sky, pick }),
    [],
  );

  /** The scene's names and middle, written straight to the page: a frame is no reason for React to render. */
  const [onFrame] = useState(() =>
    frameWriter(labelBox, cardBox, threadBox, cardSizes, now),
  );

  // The scene is made the first time the view is in front, and lives until the view goes: another one in front
  // pauses it (below), so the camera is where it was on the way back. Loading three.js and making the scene wait
  // until the view has painted and the browser is idle: the cards, and the view around them, come first.
  const wanted = useRef(false);
  const made = useRef<SkyScene | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    if (!active || wanted.current) return;
    wanted.current = true;
    whenIdleAfterPaint(() => {
      if (gone.current) return;
      loadScene().then(
        ({ SkyScene: Scene }) => {
          if (gone.current || !host.current) return;
          try {
            made.current = new Scene(
              host.current,
              {
                onPick: (index) =>
                  pickRef.current(
                    index === null ? null : { kind: 'star', index },
                  ),
                onHover: (index) =>
                  setHovered(index === null ? null : { kind: 'star', index }),
                onFrame,
                onLost: () => setFlat(true),
              },
              { reducedMotion: reducedMotion(), theme: skyTheme(host.current) },
            );
            setScene(made.current);
          } catch {
            setFlat(true);
          }
        },
        () => setFlat(true),
      );
    });
  }, [active, loadScene, onFrame, setHovered]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      made.current?.dispose();
      made.current = null;
    };
  }, []);
  // Without graphics the flat map takes over, and the scene goes.
  useEffect(() => {
    if (!flat || !made.current) return;
    made.current.dispose();
    made.current = null;
    setScene(null);
  }, [flat]);

  const { right = 0, top = 0, bottom = 0 } = room ?? {};
  useEffect(
    () => scene?.setRoom({ right, top, bottom, offsetY }),
    [scene, right, top, bottom, offsetY],
  );
  // The sky follows the app's theme, also when it changes while the page is open.
  // The sky's colours are read from the styles: again after another theme or look.
  const paint = usePaint();
  useEffect(
    () => scene?.setTheme(skyTheme(host.current)),
    [scene, theme, paint],
  );

  const first = useRef(true);
  useEffect(() => {
    if (!scene || !loaded) return;
    scene.setSky(sky, first.current ? undefined : { camera: true });
    first.current = false;
  }, [scene, sky, loaded]);
  // After the sky: a number means a star of that one.
  useEffect(() => {
    if (loaded) scene?.setRinged(ringed);
  }, [scene, ringed, loaded]);

  useEffect(() => scene?.setFocus(focus), [scene, sky, focus]);

  useImperativeHandle<SkyControls | null, SkyControls | null>(
    ref,
    () =>
      scene && {
        zoom: (by) => scene.zoomTo(by),
      },
    [scene],
  );

  const hasParts = sky.parts.length > 0;
  /** The middle has cards: the parts, or the one that adds them. */
  const hasCards = hasParts || !!addParts;
  // Also when the cards come or go: a still sky writes no names by itself, and they stay off the cards.
  useEffect(() => scene?.setRunning(active), [scene, active, hasCards]);
  // The cards lie over the scene and not in it, so the wheel and a drag are passed on by hand.
  useEffect(() => {
    const box = cardBox.current;
    if (!box || !scene) return;
    /** The pointers that went down on a card, and whether the last one was a drag. */
    const held = new Set<number>();
    let dragged = false;
    const on: { [K in keyof HTMLElementEventMap]?: (e: never) => void } = {
      wheel: (e: WheelEvent) => {
        e.preventDefault();
        host.current?.dispatchEvent(new WheelEvent('wheel', e));
      },
      pointerdown: (e: PointerEvent) => {
        if (e.button !== 0) return;
        // To the card and not the scene, so a press that stays is the card's own click.
        (e.target as Element)
          .closest('.sky-part')
          ?.setPointerCapture?.(e.pointerId);
        held.add(e.pointerId);
        dragged = false;
        scene.press(e);
      },
      pointermove: (e: PointerEvent) => {
        if (held.has(e.pointerId)) scene.drag(e);
      },
      pointerup: (e: PointerEvent) => {
        if (held.delete(e.pointerId)) dragged = !scene.release(e);
      },
      pointercancel: (e: PointerEvent) => {
        if (held.delete(e.pointerId)) scene.release(e);
      },
      click: (e: MouseEvent) => {
        // The keyboard's click has no count.
        if (dragged && e.detail > 0) e.stopPropagation();
      },
    };
    for (const [type, listener] of Object.entries(on))
      box.addEventListener(type, listener as EventListener, {
        passive: false,
        capture: true,
      });
    return () => {
      for (const [type, listener] of Object.entries(on))
        box.removeEventListener(type, listener as EventListener, true);
      for (const pointerId of held) scene.release({ pointerId });
    };
  }, [scene, hasCards]);

  useLayoutEffect(() => {
    cardSizes.current = null;
  }, [sky, flat, hasCards]);

  const at = selected ?? hovered;
  const near = useMemo(() => (at ? partsWith(sky, at) : null), [sky, at]);
  const dim = (index: number) =>
    hovered?.kind === 'part' && hovered.index === index
      ? false
      : matches
        ? !partMatches?.has(index)
        : near !== null && !near.includes(index);
  const is = (pick: SkyPick | null, index: number) =>
    pick?.kind === 'part' && pick.index === index;
  /** From the middle of the sky; the flat map has the cards in a row. */
  const place = ({ x, y }: { x: number; y: number }) =>
    flat ? undefined : { left: x, top: y };
  const more = `+ ${sky.moreParts} more`;
  const moreProps = {
    className: 'sky-part',
    style: place({ x: 0, y: moreAt(sky.parts) }),
  };
  const cards = (
    <>
      {sky.parts.map((part, index) => (
        <PartCard
          key={part.path}
          part={part}
          title={titles[index]}
          style={place(part.at)}
          chosen={is(selected, index)}
          asked={ringedParts?.has(index) ?? false}
          lit={is(hovered, index)}
          dim={dim(index)}
          onPick={() => onPick({ kind: 'part', index })}
          onHover={(on) => setHovered(on ? { kind: 'part', index } : null)}
        />
      ))}
      {!hasParts && addParts && (
        <button
          type="button"
          className="sky-part sky-add-parts"
          style={place({ x: 0, y: 0 })}
          onClick={addParts}
        >
          Add the parts of this project
        </button>
      )}
      {sky.moreParts > 0 &&
        (onMore ? (
          <button type="button" {...moreProps} onClick={onMore}>
            {more}
          </button>
        ) : (
          <span {...moreProps}>{more}</span>
        ))}
    </>
  );
  const group = { role: 'group', 'aria-label': 'The parts of the project' };

  if (flat)
    return (
      <SkyFlat
        sky={sky}
        selected={selected}
        matches={matches}
        ringed={ringed}
        onPick={onPick}
        room={room && { top, bottom }}
        parts={
          hasCards && (
            <div {...group} className="sky-flat-parts">
              {cards}
            </div>
          )
        }
      />
    );
  return (
    <>
      <div
        ref={host}
        className={`sky-scene${hovered?.kind === 'star' ? ' is-over' : ''}`}
        role="application"
        aria-label="The brain as a sky of pages. Drag to turn, scroll to zoom, click a star to choose its page."
      />
      <div ref={labelBox} className="sky-labels" aria-hidden="true" />
      {hasCards && (
        <div className="sky-over">
          <svg ref={threadBox} className="sky-threads" aria-hidden="true" />
          <div
            {...group}
            ref={cardBox}
            className="sky-parts"
            // Until the first frame says where the middle is.
            style={{
              left: `calc(50% - ${right / 2}px)`,
              top: `calc(50% + ${offsetY}px)`,
            }}
          >
            {cards}
          </div>
        </div>
      )}
    </>
  );
}
