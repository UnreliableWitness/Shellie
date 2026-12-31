import {
  LIVE,
  type LiveBranch,
  type LiveChange,
  type LiveFacts,
  type LiveRepo,
  type LiveWho,
} from '../../shared/liveView';
import {
  failsOf,
  isWorse,
  partKey,
  type LivePulse,
  type LiveRunning,
  type Now,
  type RunningService,
  type Usual,
} from '../../shared/liveRunning';
import type { LiveRecipe } from '../../shared/liveSteps';
import type { SystemKind } from '../../shared/running';
import { plural } from '../../shared/text';
import { dayStart, hhmm, shortDate } from '../../shared/time';
import { callOrder, CELL, gridOf } from './grid';
import { about, healthOf, percent, took, type Health } from './health';
import {
  calendarSize,
  calendarTiles,
  CALENDAR,
  codeBlock,
  places,
  sheetFor,
  type FolderBox,
  type Rect,
  type Sheet,
} from './layout';
import {
  outsideOf,
  stateOf,
  stepsOf,
  withNames,
  withSteps,
  type Step,
} from './steps';
import { clockOf, type Clock } from './time';
import { routes, wayOf, type Way } from './ways';

/**
 * The choices of the view: what of a project's facts is a block, a card, a pulse and a tile, and in which words. A
 * design made for one project (release 2) takes the place of this file; layout and engine stay as they are.
 */

const DAY = 86_400;
export type Tone = 'plain' | 'dim' | 'good' | 'wait' | 'bad';
type Pale = 'pale' | 'green' | 'blue' | 'red';

type Block = {
  key: string;
  name: string;
  repoId: string;
  rect: Rect;
  files: number;
  lines: number;
  folders: FolderBox[];
};
type Card = {
  key: 'you' | 'colleagues' | 'bots' | 'failed' | 'releases';
  name: string;
  side: 'left' | 'right';
  rect: Rect;
};
export type SceneSheet = Sheet & {
  kind: 'file' | 'tile';
  /** In its repository; of a tile its number. */
  path: string;
  /** What it is called on screen, inside its block. */
  label: string;
  repoId: string;
  block: string | null;
  lines: number;
  /** Where its lines begin in `Scene.marks`, in lines. */
  from: number;
  /** The words of a tile; a file's are asked when somebody is close. */
  text: string[] | null;
  /** A change from before what can be played. */
  old: boolean;
};
export type SceneEvent = {
  /** Seconds since the recording began. */
  t: number;
  /** The files it changed, and its tile. */
  sheets: number[];
  tile: number | null;
  words: string;
};
export type Stream = {
  id: string;
  from: string;
  /** A block, a card, or the calendar. */
  to: string;
  color: Pale;
  events: SceneEvent[];
};
export type Lid = {
  /** What the log calls it, under the name a person gave it. */
  under?: string;
  big: string;
  unit: string;
  rows: { text: string; tone: Tone }[];
  /** Something is wrong with it: it is drawn red. */
  isBad?: boolean;
  /** How a service goes, when it is not bad: at its side, to be seen from afar. */
  stripe?: Tone;
  /** What kind of system it is. */
  icon?: SystemKind;
  /** Instead of the figure: the routes of a service, `share` of the one that is asked most. */
  routes?: { name: string; text: string; share: number; tone: Tone }[];
};
/**
 * A sheet with words that lies over something. `block` and `service` fade as somebody comes nearer, `routes` comes then and
 * fades later; `stays`: nothing lies under it, so it does not.
 */
export type Pane = {
  /** What it is of: the figures of a service and its routes have the same. */
  key: string;
  look: 'block' | 'card' | 'small' | 'service' | 'routes' | 'step';
  rect: Rect;
  /** On the sheet itself; a block has its name above it. */
  name: string | null;
  stays: boolean;
};
/** A service that calls another, or uses a system. */
export type SceneCall = {
  key: string;
  from: string;
  to: string;
  way: Way;
  usual: Usual;
};
/** What goes on along such a line. */
type Traffic = {
  isBad: boolean;
  /** Nothing goes there. */
  isStill: boolean;
  /** Seconds between two calls; null when there are none, or nobody knows. */
  every: number | null;
  /** The part of them that fails, from 0 to 1. */
  fails: number;
  isSlow: boolean;
  /** It is on the busiest path. */
  isHot: boolean;
  /** From 0 to 1, how much of the traffic it has. */
  heat: number;
  /** How long one takes; null when that is not known. */
  ms: number | null;
};
/** What the words are made of: the streams so far, and at Now the open branches. */
export type Moment = {
  count: (stream: (s: Stream) => boolean) => number;
  last: (stream: (s: Stream) => boolean) => SceneEvent | null;
  /** The one that came just now. */
  fresh: (stream: (s: Stream) => boolean) => SceneEvent | null;
  /** Null while an earlier moment is shown. */
  branches: LiveBranch[] | null;
  /** What goes on in the environment, at Now. */
  pulse: LivePulse | null;
};

export type Scene = {
  start: number;
  span: number;
  clock: Clock;
  blocks: Block[];
  cards: Card[];
  sheets: SceneSheet[];
  /** The sheet of a file, by `<repository's id>/<path>`. */
  fileAt: Map<string, number>;
  marks: Uint8Array;
  panes: Pane[];
  /** Ground under what lies on it; `deep`: a step higher. */
  plates: { rect: Rect; deep: boolean }[];
  calls: SceneCall[];
  /**
   * The steps of what the app does, and last what is in none: the services it is done by, each with a line to it, and
   * the line to the next. That one says their order: nothing goes along it.
   */
  steps: {
    key: string;
    rect: Rect;
    to: { key: string; way: Way }[];
    next: Way | null;
  }[];
  /** The services by their place, each with whose code it is. */
  services: {
    rect: Rect;
    name: string;
    code: RunningService['code'];
    /** It stands on its code. */
    hasCode: boolean;
  }[];
  notes: { text: string; x: number; z: number }[];
  /** What is seen when it opens, and after "Show all". */
  home: Rect[];
  /** Which environment it is of, and whether of its work, or none: another one is another place to stand. */
  place: string;
  way: (from: string, to: string, tile: Rect | null) => Way | null;
  below: Rect;
  belowName: string;
  weekNames: { text: string; z: number }[];
  x: [number, number];
  z: [number, number];
  streams: Stream[];
  lid: (pane: Pick<Pane, 'key' | 'look'>, m: Moment) => Lid;
  traffic: (call: SceneCall, m: Moment) => Traffic;
  status: (m: Moment) => { text: string; tone: Tone };
  /** What is worth a look; null of a project of which nothing is known that runs. */
  health: (pulse: LivePulse | null) => Health | null;
  /** The people, the checks and the calendar are on it. */
  hasWork: boolean;
};

type File = LiveRepo['files'][number];
type Group = { path: string; files: number[]; lines: number };
type Split = { name: string; files: number[]; base: string };

/** A folder with more of the lines than this is looked into. */
const MOST = 0.6;

/** One repository as at most three blocks: where its code branches, the two largest folders and all the rest. */
export function splitRepo(name: string, files: readonly File[]): Split[] {
  const all = files.map((_, i) => i);
  const linesOf = (list: number[]) =>
    list.reduce((n, i) => n + files[i]![1], 0);
  const total = linesOf(all);
  const into = (list: number[], base: string): Group[] => {
    const by = new Map<string, number[]>();
    for (const i of list) {
      const rest = files[i]![0].slice(base.length);
      const at = rest.indexOf('/');
      if (at < 0) continue;
      const folder = base + rest.slice(0, at + 1);
      const own = by.get(folder);
      if (own) own.push(i);
      else by.set(folder, [i]);
    }
    return [...by]
      .map(([path, own]) => ({ path, files: own, lines: linesOf(own) }))
      .toSorted((a, b) => b.lines - a.lines);
  };
  let groups = into(all, '');
  while (groups[0] && groups[0].lines > total * MOST) {
    const inner = into(groups[0].files, groups[0].path);
    if (inner.length < 2 && inner[0]?.lines !== groups[0].lines) break;
    if (inner.length === 0) break;
    groups = inner;
  }
  const big = groups.slice(0, 2).filter((g) => g.lines > total * 0.08);
  if (big.length < 2) return [{ name, files: all, base: '' }];
  const taken = new Set(big.flatMap((g) => g.files));
  const rest = all.filter((i) => !taken.has(i));
  return [
    ...big.map((g) => ({
      name: g.path.slice(0, -1),
      files: g.files,
      base: g.path,
    })),
    ...(rest.length > 0
      ? [{ name: 'Everything else', files: rest, base: '' }]
      : []),
  ];
}

const wrap = (text: string, width: number, most: number): string[] => {
  const out = [''];
  for (const word of text.split(/\s+/)) {
    const line = `${out.at(-1)} ${word}`.trim();
    if (line.length > width && out.at(-1) !== '') out.push(word);
    else out[out.length - 1] = line;
  }
  return out.slice(0, most);
};
/** Whole days between two midnights, also over a change of the clock. */
const daysFrom = (first: Date, at: number) => {
  const d = new Date(at * 1000);
  return Math.round((dayStart(d).getTime() - first.getTime()) / (DAY * 1000));
};
/** A change's title without the number that stands beside it. */
const titleOf = (title: string) =>
  title.replace(/ \(#\d+\)$/, '').replace(/^Merged PR \d+: /, '');

const WHO: Record<LiveWho, string> = {
  you: 'You',
  colleagues: 'Colleagues',
  bots: 'Bots',
};
/** As many tiles as the calendar takes; the oldest go. */
const TILES = 3000;

const num = (n: number) => n.toLocaleString('en-GB');
const perMinute = (n: Now, p: LivePulse) =>
  n.times / Math.max(1, (p.to - p.from) / 60);

/** Why there is no code under a service; nothing when there is. */
function noCode({ code }: RunningService): Lid['rows'] {
  switch (code.is) {
    case 'unknown':
      return [{ text: 'Its code: nobody said yet', tone: 'wait' }];
    case 'not-ours':
      return [{ text: 'Not our code', tone: 'dim' }];
    case 'repository':
      return code.repoId === null
        ? [{ text: 'Its code is not on this computer', tone: 'dim' }]
        : [];
  }
}

/** The figures of a service: now when they are known, beside what is usual. */
function serviceLid(
  s: RunningService,
  p: LivePulse | null,
  isSlow: boolean,
): Lid {
  if (!s.usual)
    return {
      big: '',
      stripe: 'dim',
      unit: s.logs ? 'No requests seen' : 'It has no log',
      rows: [
        ...(s.calls.length > 0
          ? [
              {
                text: `It calls ${plural(s.calls.length, 'other', 'others')}`,
                tone: 'dim' as const,
              },
            ]
          : []),
        ...noCode(s),
      ],
    };
  const u = s.usual;
  const usual = `${about(u.perDay)} a day`;
  const n = p?.services[s.key];
  if (!p || !n)
    return {
      big: about(u.perDay),
      stripe: u.quiet ? 'dim' : 'plain',
      unit: 'requests a day',
      rows: [
        ...(u.quiet
          ? [{ text: 'Not seen lately', tone: 'wait' as const }]
          : []),
        {
          text: [u.ms === null ? null : took(u.ms), `${percent(u.fails)} fail`]
            .filter(Boolean)
            .join(', '),
          tone: 'dim',
        },
        ...noCode(s),
      ],
    };
  const isBad = isWorse(n, u);
  return {
    isBad,
    stripe: n.times === 0 ? 'dim' : isSlow ? 'wait' : 'good',
    big: about(perMinute(n, p)),
    unit: 'requests a minute',
    rows: [
      ...(n.times > 0
        ? [
            {
              text: `${percent(failsOf(n))} fail${isBad ? `, usually ${percent(u.fails)}` : ''}`,
              tone: isBad ? ('bad' as const) : ('plain' as const),
            },
          ]
        : []),
      ...(n.ms !== null
        ? [
            {
              text: `${took(n.ms)}${u.ms === null ? '' : `, usually ${took(u.ms)}`}`,
              tone: isSlow ? ('wait' as const) : ('dim' as const),
            },
          ]
        : []),
      { text: `Usually ${usual}`, tone: 'dim' },
      ...noCode(s),
    ],
  };
}

/** How a step goes: now, else as usual; what is wrong with it, else what it is. */
function stepLid(s: Step, p: LivePulse | null, where: string): Lid {
  const is = stateOf(s, p);
  const about_ = s.about ? [{ text: s.about, tone: 'dim' as const }] : [];
  const lid = { isBad: is.tone === 'bad', stripe: is.tone, big: '', unit: '' };
  if (s.parts.length === 0)
    return {
      ...lid,
      rows: [{ text: `Nothing of it in ${where}`, tone: 'dim' }, ...about_],
    };
  if (!is.usual)
    return {
      ...lid,
      rows: [{ text: 'It has no log', tone: 'dim' }, ...about_],
    };
  const [fails, ms] = is.now
    ? [failsOf(is.now), is.now.ms]
    : [is.usual.fails, is.usual.ms];
  return {
    ...lid,
    big: about(is.now && p ? perMinute(is.now, p) : is.usual.perDay),
    unit: is.now ? 'requests a minute' : 'requests a day',
    rows: is.why
      ? [{ text: is.why, tone: is.tone }]
      : [
          {
            text: [ms === null ? null : took(ms), `${percent(fails)} fail`]
              .filter(Boolean)
              .join(', '),
            tone: 'dim',
          },
          ...about_,
        ],
  };
}

function routesLid(s: RunningService, p: LivePulse | null): Lid {
  const now = (name: string) => p?.routes[partKey(s.key, name)];
  const size = (r: RunningService['routes'][number]) =>
    p ? (now(r.name)?.times ?? 0) : r.perDay;
  const most = Math.max(1e-9, ...s.routes.map(size));
  return {
    big: '',
    unit: '',
    routes: s.routes.map((r) => {
      const n = now(r.name);
      const isBad = n !== undefined && isWorse(n, r);
      const [rate, ms, fails] =
        p && n
          ? [`${about(perMinute(n, p))} a minute`, n.ms, failsOf(n)]
          : [`${about(r.perDay)} a day`, r.ms, r.fails];
      return {
        name: r.name,
        text: [
          rate,
          ms === null ? null : took(ms),
          fails > 0 || isBad ? `${percent(fails)} fail` : null,
        ]
          .filter(Boolean)
          .join(', '),
        share: size(r) / most,
        tone: isBad ? 'bad' : r.quiet || (n && n.times === 0) ? 'dim' : 'plain',
      };
    }),
    rows:
      s.otherRoutes > 0
        ? [
            {
              text: `and ${plural(s.otherRoutes, 'other route')}`,
              tone: 'dim',
            },
          ]
        : [],
  };
}

type Cut = Split & { repo: LiveRepo; key: string; lines: number };
type Stage = Pick<
  Scene,
  | 'x'
  | 'z'
  | 'below'
  | 'way'
  | 'plates'
  | 'home'
  | 'notes'
  | 'calls'
  | 'steps'
  | 'services'
  | 'panes'
> & {
  blocks: Rect[];
  left: Rect[];
  right: Rect[];
};

/** The code in the middle: of a project of which nothing is known that runs. */
function codeStage(cuts: readonly Cut[], whos: readonly LiveWho[]): Stage {
  const at = places({
    blocks: cuts,
    left: whos.length,
    right: 2,
    below: calendarSize(LIVE.weeks),
  });
  const [first, end] = [at.blocks[0], at.blocks.at(-1)];
  return {
    ...at,
    way: routes({
      blocks: cuts.map((c, i) => ({ key: c.key, rect: at.blocks[i]! })),
      cards: [
        ...whos.map((key, i) => ({ key, rect: at.left[i]! })),
        { key: 'failed', rect: at.right[0]! },
        { key: 'releases', rect: at.right[1]! },
      ],
      below: at.below,
      lane: at.lane,
    }),
    plates: [
      { rect: at.below, deep: true },
      ...(first && end
        ? [
            {
              rect: [
                first[0] - 22,
                first[1] - 46,
                end[0] + end[2] - first[0] + 44,
                at.z[1] - first[1] + 68,
              ] satisfies Rect,
              deep: false,
            },
          ]
        : []),
    ],
    home: [...at.blocks, ...at.left, ...at.right, at.below],
    notes: [],
    calls: [],
    steps: [],
    services: [],
    panes: cuts.map((c, i) => ({
      key: c.key,
      look: 'block',
      rect: at.blocks[i]!,
      name: null,
      stays: false,
    })),
  };
}

/** A step, or last of all the services that are in none. */
type StepBox = {
  key: string;
  name: string;
  services: string[];
  isStep: boolean;
};
const OUTSIDE = 'step none';

/** What runs above, each service on its code, and the work below. */
function runningStage(
  running: LiveRunning,
  cuts: readonly Cut[],
  whos: readonly LiveWho[],
  hasWork: boolean,
  steps: readonly StepBox[],
): Stage {
  const by = new Map(running.services.map((s) => [s.key, s]));
  const homeOf = (s: RunningService) => {
    const id = s.code.is === 'repository' ? s.code.repoId : null;
    return cuts.find((c) => c.repo.id === id)?.key ?? null;
  };
  const houses = new Map<
    string,
    { key: string; services: string[]; code: boolean }
  >();
  const calls = running.services.flatMap((s) =>
    s.calls.map((c) => ({ from: s.key, ...c })),
  );
  const stepAt = (key: string) => {
    const i = steps.findIndex((s) => s.services.includes(key));
    return i < 0 ? steps.length : i;
  };
  // Under their steps, and in a step who calls before who is called.
  for (const key of callOrder([...by.keys()], calls).toSorted(
    (a, b) => stepAt(a) - stepAt(b),
  )) {
    const code = homeOf(by.get(key)!);
    const id = code ?? key;
    const h = houses.get(id) ?? { key: id, services: [], code: code !== null };
    houses.set(id, h);
    h.services.push(key);
  }
  /** Under the service that uses it. */
  const callerAt = new Map<string, number>();
  const order = [...houses.values()].flatMap((h) => h.services);
  for (const c of calls)
    if (!by.has(c.to))
      callerAt.set(
        c.to,
        Math.min(callerAt.get(c.to) ?? Infinity, order.indexOf(c.from)),
      );
  const whereOf = (key: string) => callerAt.get(key) ?? 1e6;
  const g = gridOf({
    steps: hasWork ? [] : steps.map((s) => s.key),
    houses: [...houses.values()],
    systems: running.systems
      .map((s) => s.key)
      .toSorted((a, b) => whereOf(a) - whereOf(b)),
    others: cuts.filter((c) => !houses.has(c.key)).map((c) => c.key),
    left: [...whos],
    right: ['failed', 'releases'],
    below: calendarSize(LIVE.weeks),
  });
  const at = (key: string) => g.at.get(key)!;
  const [bx, bz, bw, bh] = g.below;
  return {
    ...g,
    ...(hasWork
      ? {}
      : {
          way: () => null,
          x: [
            Math.min(g.runs[0], g.steps?.[0] ?? Infinity),
            Math.max(
              g.runs[0] + g.runs[2],
              g.steps ? g.steps[0] + g.steps[2] : -Infinity,
            ),
          ],
          z: [g.steps?.[1] ?? g.runs[1], g.runs[1] + g.runs[3]],
        }),
    steps: !g.steps
      ? []
      : steps.map((s, i) => {
          const rect = at(s.key);
          const next = steps[i + 1];
          const middle = rect[1] + rect[3] / 2;
          return {
            key: s.key,
            rect,
            to: s.isStep
              ? s.services.flatMap((key) => {
                  const way = g.way(s.key, key, null);
                  return way ? [{ key, way }] : [];
                })
              : [],
            next:
              s.isStep && next?.isStep
                ? wayOf([
                    [rect[0] + rect[2], middle],
                    [at(next.key)[0], middle],
                  ])
                : null,
          };
        }),
    blocks: cuts.map((c) => at(c.key)),
    left: whos.map(at),
    right: [at('failed'), at('releases')],
    plates: [
      ...(hasWork ? [{ rect: g.below, deep: true }] : []),
      ...running.services
        .filter((s) => homeOf(s) === null)
        .map((s) => ({ rect: at(s.key), deep: true })),
      {
        rect: [g.runs[0] - 34, g.runs[1] - 34, g.runs[2] + 68, g.runs[3] + 68],
        deep: false,
      },
      ...(hasWork
        ? [
            {
              rect: [bx - 22, bz - 22, bw + 44, bh + 44] satisfies Rect,
              deep: false,
            },
          ]
        : []),
    ],
    home: hasWork
      ? [g.below, ...[...whos, 'failed', 'releases'].map(at)]
      : [g.runs, ...(g.steps ? [g.steps] : [])],
    notes:
      g.othersTop === null
        ? []
        : [
            {
              text: running.services.some((s) => s.code.is === 'unknown')
                ? 'Code: nobody said yet in which service it runs'
                : 'Code that runs nowhere we know of',
              x: g.runs[0] + CELL.w * 0.6,
              z: g.othersTop - 40,
            },
          ],
    calls: calls.flatMap(({ from, to, ...usual }) => {
      const way = g.way(from, to, null);
      return way ? [{ key: partKey(from, to), from, to, way, usual }] : [];
    }),
    services: running.services.map((s) => ({
      rect: at(s.key),
      name: s.name,
      code: s.code,
      hasCode: homeOf(s) !== null,
    })),
    panes: [
      ...(g.steps
        ? steps.map((s) => ({
            key: s.key,
            look: 'step' as const,
            rect: at(s.key),
            name: s.name,
            stays: true,
          }))
        : []),
      ...running.services.flatMap((s): Pane[] => {
        const isBare = homeOf(s) === null;
        const hasRoutes = s.routes.length > 0;
        const rect = at(s.key);
        return [
          // First, so that the figures lie over it while one makes way for the other.
          ...(hasRoutes
            ? [
                {
                  key: s.key,
                  look: 'routes' as const,
                  rect,
                  name: s.name,
                  stays: isBare,
                },
              ]
            : []),
          {
            key: s.key,
            look: 'service',
            rect,
            name: s.name,
            stays: isBare && !hasRoutes,
          },
        ];
      }),
      ...running.systems.map((s) => ({
        key: s.key,
        look: 'small' as const,
        rect: at(s.key),
        name: s.name,
        stays: true,
      })),
    ],
  };
}

export function sceneOf(
  facts: LiveFacts,
  runs: LiveRunning | null = null,
  /** What people and bots did, beside what runs. Without anything that runs it is always there. */
  asksWork = false,
  /** What an agent said the app does, in steps. */
  recipe: LiveRecipe | null = null,
): Scene {
  const running = runs && withNames(runs, recipe);
  const steps: Step[] = running && recipe ? stepsOf(running, recipe) : [];
  const outside = running && recipe ? outsideOf(running, recipe) : [];
  const boxes: StepBox[] = [
    ...steps.map((s) => ({
      key: s.key,
      name: s.name,
      services: s.parts.map((p) => p.service.key),
      isStep: true,
    })),
    ...(outside.length > 0
      ? [
          {
            key: OUTSIDE,
            name: 'Not in a step',
            services: outside.map((s) => s.key),
            isStep: false,
          },
        ]
      : []),
  ];
  const hasWork = asksWork || running === null;
  const start = facts.readAt - LIVE.days * DAY;
  const span = LIVE.days * DAY;

  // The blocks: a repository each, or one repository in its largest folders.
  const cuts: Cut[] = facts.repos.flatMap((repo) =>
    (facts.repos.length === 1 && !running
      ? splitRepo(repo.name, repo.files)
      : [{ name: repo.name, files: repo.files.map((_, i) => i), base: '' }]
    ).map((s, i) => ({
      ...s,
      repo,
      key: `${repo.id}:${i}`,
      lines: s.files.reduce((n, f) => n + repo.files[f]![1], 0),
    })),
  );
  const whos = (['you', 'colleagues', 'bots'] as const).filter(
    (w) =>
      w === 'you' ||
      facts.pulls.some((p) => p.who === w) ||
      facts.repos.some((r) =>
        r.changes.some((c) => c.who === w && c.at >= start),
      ),
  );
  const at = running
    ? runningStage(running, cuts, whos, hasWork, boxes)
    : codeStage(cuts, whos);
  const blocks: Block[] = [];
  const sheets: SceneSheet[] = [];
  const marks: Uint8Array[] = [];
  let lines = 0;
  /** Of a repository, by the file's place in it: its sheet and its block. */
  const placeOf = new Map<string, { sheet: number; block: string }[]>();
  const offsets = new Map(
    facts.repos.map((r) => {
      let n = 0;
      return [
        r.id,
        r.files.map(([, l]) => {
          const from = n;
          n += l;
          return from;
        }),
      ];
    }),
  );
  cuts.forEach((c, i) => {
    const own = c.files.map((f) => ({
      path: c.repo.files[f]![0].slice(c.base.length),
      lines: c.repo.files[f]![1],
    }));
    const laid = codeBlock(at.blocks[i]!, own);
    blocks.push({
      key: c.key,
      name: c.name,
      repoId: c.repo.id,
      rect: at.blocks[i]!,
      files: c.files.length,
      lines: c.lines,
      folders: laid.folders,
    });
    const known = placeOf.get(c.repo.id) ?? [];
    placeOf.set(c.repo.id, known);
    c.files.forEach((f, k) => {
      known[f] = { sheet: sheets.length, block: c.key };
      const n = own[k]!.lines;
      const from = offsets.get(c.repo.id)![f]! * 4;
      marks.push(c.repo.marks.subarray(from, from + n * 4));
      sheets.push({
        ...laid.sheets[k]!,
        kind: 'file',
        path: c.repo.files[f]![0],
        label: own[k]!.path,
        repoId: c.repo.id,
        block: c.key,
        lines: n,
        from: lines,
        text: null,
        old: false,
      });
      lines += n;
    });
  });

  // The calendar: a tile per change, the weeks from Monday to Sunday.
  const today = new Date(facts.readAt * 1000);
  const first = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7) - (LIVE.weeks - 1) * 7,
  );
  const changes = facts.repos
    .flatMap((repo) => repo.changes.map((c) => ({ ...c, repo })))
    .filter(
      (c) =>
        daysFrom(first, c.at) >= 0 && daysFrom(first, c.at) < LIVE.weeks * 7,
    )
    .toSorted((a, b) => a.at - b.at)
    .slice(-TILES);
  const tileOf = new Map<LiveChange, number>();
  const spots = calendarTiles(changes.map((c) => daysFrom(first, c.at)));
  if (hasWork)
    changes.forEach((c, i) => {
      const [x, z, w, h] = spots[i]!;
      const recent = c.at >= start;
      const number = c.pull ? `#${c.pull}` : c.id;
      const text = recent
        ? [`${number}  ${hhmm(c.at * 1000)}`, ...wrap(titleOf(c.title), 26, 4)]
        : [number, shortDate(c.at * 1000)];
      tileOf.set(c, sheets.length);
      const own = new Uint8Array(text.length * 4);
      text.forEach((l, k) =>
        own.set([0, Math.min(100, l.length), 1, 0], k * 4),
      );
      marks.push(own);
      sheets.push({
        ...sheetFor([at.below[0] + x, at.below[1] + z, w, h], text.length, {
          width: 27,
          biggest: 2,
          lift: 0.2,
        }),
        kind: 'tile',
        path: number,
        label: `${number}, ${titleOf(c.title)}`,
        repoId: c.repo.id,
        block: null,
        lines: text.length,
        from: lines,
        text,
        old: !recent,
      });
      lines += text.length;
    });

  // The pulses. Each is one thing that happened, and nothing happens without one.
  const streams = new Map<string, Stream>();
  const add = (from: string, to: string, color: Pale, e: SceneEvent) => {
    const id = `${from}>${to}`;
    const s = streams.get(id) ?? { id, from, to, color, events: [] };
    streams.set(id, s);
    s.events.push(e);
  };
  const inside = (t: number) => t >= start && t <= facts.readAt;
  const largest = (repoId: string) =>
    blocks
      .filter((b) => b.repoId === repoId)
      .toSorted((a, b) => b.lines - a.lines)[0]?.key;
  /** The block a change is mostly in. */
  const blockOf = (c: LiveChange, repoId: string): string | undefined => {
    const n = new Map<string, number>();
    for (const f of c.files) {
      const b = placeOf.get(repoId)?.[f]?.block;
      if (b) n.set(b, (n.get(b) ?? 0) + 1);
    }
    return [...n].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? largest(repoId);
  };
  const ofPull = new Map<string, string>();
  for (const c of changes) {
    if (!inside(c.at)) continue;
    const block = blockOf(c, c.repo.id);
    if (!block) continue;
    if (c.pull) ofPull.set(`${c.repo.id}#${c.pull}`, block);
    const e: SceneEvent = {
      t: c.at - start,
      sheets: c.files.flatMap((f) => placeOf.get(c.repo.id)?.[f]?.sheet ?? []),
      tile: tileOf.get(c) ?? null,
      words: titleOf(c.title),
    };
    add(block, 'below', c.who === 'bots' ? 'green' : 'pale', e);
    add(`merged:${c.who}`, '', 'pale', { ...e, sheets: [] });
  }
  for (const p of facts.pulls) {
    const block = ofPull.get(`${p.repoId}#${p.id}`) ?? largest(p.repoId);
    if (!inside(p.opened) || !block) continue;
    add(p.who, block, p.who === 'bots' ? 'green' : 'pale', {
      t: p.opened - start,
      sheets: [],
      tile: null,
      words: p.title,
    });
  }
  // Which code a check or a tag was of is not told: it comes from the last block, or the largest under what runs.
  const last = (
    running ? blocks.toSorted((a, b) => b.lines - a.lines)[0] : blocks.at(-1)
  )?.key;
  if (last) {
    for (const f of facts.failed)
      if (inside(f.at))
        add(last, 'failed', 'red', {
          t: f.at - start,
          sheets: [],
          tile: null,
          words: f.name,
        });
    for (const r of facts.repos)
      for (const t of r.tags)
        if (inside(t.at))
          add(last, 'releases', 'green', {
            t: t.at - start,
            sheets: [],
            tile: null,
            words: t.name,
          });
  }
  for (const s of streams.values()) s.events.sort((a, b) => a.t - b.t);
  const older = facts.repos
    .flatMap((r) => r.tags)
    .filter((t) => t.at < start)
    .toSorted((a, b) => b.at - a.at)[0];

  const all = new Uint8Array(lines * 4);
  let to = 0;
  for (const m of marks) {
    all.set(m, to);
    to += m.length;
  }
  const list = [...streams.values()];
  const fileAt = new Map(
    sheets.flatMap((s, i) =>
      s.kind === 'file' ? [[`${s.repoId}/${s.path}`, i] as const] : [],
    ),
  );
  const hasPulls = facts.pulls.length > 0;

  /** Whether a bot writes in a block of code. */
  const isWritten = (key: string | undefined, m: Moment) =>
    m.branches?.some(
      (b) =>
        b.building &&
        b.files.some(
          (f) =>
            sheets[fileAt.get(`${b.repoId}/${f.path}`) ?? -1]?.block === key,
        ),
    ) ?? false;
  let known: { pulse: LivePulse | null; health: Health } | null = null;
  /** Asked for every frame, and made once for each answer. */
  const health: Scene['health'] = (pulse) => {
    if (!running) return null;
    if (known?.pulse !== pulse || known === null)
      known = {
        pulse,
        health: withSteps(healthOf(running, pulse), steps, pulse),
      };
    return known.health;
  };
  const lid: Scene['lid'] = ({ key, look }, m) => {
    if (look === 'step') {
      const step = steps.find((s) => s.key === key);
      return step
        ? stepLid(step, m.pulse, running!.name)
        : {
            big: '',
            unit: '',
            stripe: 'dim',
            rows: [
              { text: outside.map((s) => s.name).join(', '), tone: 'dim' },
            ],
          };
    }
    const service = running?.services.find((s) => s.key === key);
    if (service) {
      if (look === 'routes') return routesLid(service, m.pulse);
      return {
        ...serviceLid(service, m.pulse, health(m.pulse)!.slow.has(key)),
        ...(service.logName ? { under: service.logName } : {}),
      };
    }
    const system = running?.systems.find((s) => s.key === key);
    if (system)
      return {
        big: '',
        unit: '',
        icon: system.kind,
        rows: [{ text: system.kind, tone: 'dim' }],
      };
    const block = blocks.find((b) => b.key === key);
    if (block) {
      const n = m.count((s) => s.from === key && s.to === 'below');
      const bot = isWritten(key, m);
      return {
        big: num(n),
        unit: n === 1 ? 'change merged' : 'changes merged',
        rows: [
          ...(bot
            ? [{ text: 'A bot is writing here', tone: 'good' as const }]
            : []),
          {
            text: `${num(block.files)} ${block.files === 1 ? 'file' : 'files'}`,
            tone: 'dim',
          },
          { text: `${num(block.lines)} lines`, tone: 'dim' },
        ],
      };
    }
    if (key === 'failed') {
      const mine = (s: Stream) => s.to === 'failed';
      const n = m.count(mine);
      return {
        big: num(n),
        unit: 'failed',
        isBad: m.fresh(mine) !== null,
        rows: [
          { text: m.last(mine)?.words ?? 'None', tone: n ? 'bad' : 'dim' },
        ],
      };
    }
    if (key === 'releases') {
      const mine = (s: Stream) => s.to === 'releases';
      const n = m.count(mine);
      const newest = m.last(mine)?.words ?? older?.name;
      return {
        big: num(n),
        unit: n === 1 ? 'release' : 'releases',
        rows: [
          { text: newest ? `Newest: ${newest}` : 'No tags yet', tone: 'dim' },
        ],
      };
    }
    const merged = m.count((s) => s.id === `merged:${key}>`);
    if (!hasPulls)
      return {
        big: num(merged),
        unit: merged === 1 ? 'change' : 'changes',
        rows: [],
      };
    const n = m.count((s) => s.from === key);
    return {
      big: num(n),
      unit: n === 1 ? 'pull request' : 'pull requests',
      rows: [{ text: `${num(merged)} merged`, tone: 'dim' }],
    };
  };

  const traffic: Scene['traffic'] = ({ key, usual }, { pulse }) => {
    const n = pulse?.calls[key];
    const h = health(pulse)!;
    return {
      isSlow: h.slow.has(key),
      isHot: h.path.has(key),
      heat: h.heat.get(key) ?? 0,
      ms: n?.times ? n.ms : usual.ms,
      isBad: n !== undefined && isWorse(n, usual),
      isStill: usual.quiet || n?.times === 0,
      every: pulse && n?.times ? (pulse.to - pulse.from) / n.times : null,
      fails: n?.times ? n.failed / n.times : 0,
    };
  };

  const status = (m: Moment): { text: string; tone: Tone } => {
    const how = health(m.pulse);
    if (how && !hasWork) return how.says;
    const failed = m.fresh((s) => s.to === 'failed');
    if (failed) return { text: `A check failed: ${failed.words}`, tone: 'bad' };
    const released = m.fresh((s) => s.to === 'releases');
    if (released) return { text: `Released: ${released.words}`, tone: 'good' };
    const merged = m.fresh((s) => s.to === 'below');
    if (merged) return { text: `Merged: ${merged.words}`, tone: 'plain' };
    if (how?.says.tone === 'bad') return how.says;
    const bot = m.branches?.find((b) => b.building);
    if (bot) return { text: `A bot works on: ${bot.title}`, tone: 'good' };
    const waiting = m.branches?.filter((b) => b.waiting).length ?? 0;
    if (waiting > 0)
      return {
        text:
          waiting === 1
            ? 'One branch waits for a person.'
            : `${waiting} branches wait for a person.`,
        tone: 'wait',
      };
    const open = m.branches?.length ?? 0;
    if (open > 0)
      return {
        text: `${plural(open, 'open branch', 'open branches')}.`,
        tone: 'plain',
      };
    return { text: m.branches ? 'Nothing goes on.' : ' ', tone: 'dim' };
  };

  const cards: Card[] = !hasWork
    ? []
    : [
        ...whos.map((w, i) => ({
          key: w,
          name: WHO[w],
          side: 'left' as const,
          rect: at.left[i]!,
        })),
        {
          key: 'failed',
          name: 'Failed checks',
          side: 'right',
          rect: at.right[0]!,
        },
        {
          key: 'releases',
          name: 'Releases',
          side: 'right',
          rect: at.right[1]!,
        },
      ];
  return {
    start,
    span,
    clock: clockOf(
      span,
      list.flatMap((s) => (s.to ? s.events.map((e) => e.t) : [])),
    ),
    blocks,
    panes: [
      ...at.panes,
      ...cards.map((c) => ({
        key: c.key,
        look: 'card' as const,
        rect: c.rect,
        name: c.name,
        stays: true,
      })),
    ],
    cards,
    sheets,
    fileAt,
    marks: all,
    below: at.below,
    belowName: hasWork ? `Every change of ${LIVE.weeks} weeks, day by day` : '',
    weekNames: Array.from({ length: hasWork ? LIVE.weeks : 0 }, (_, i) => ({
      text: shortDate(dayStart(first, i * 7)),
      z: CALENDAR.edge + (i + 0.4) * CALENDAR.day[1],
    })),
    plates: at.plates,
    calls: at.calls,
    steps: at.steps,
    services: at.services,
    notes: at.notes,
    home: at.home,
    place: running
      ? `${running.slug}${hasWork ? '/work' : ''}${recipe ? `/${recipe.at}` : ''}`
      : '',
    way: at.way,
    x: at.x,
    z: at.z,
    streams: list,
    lid,
    traffic,
    status,
    health,
    hasWork,
  };
}
