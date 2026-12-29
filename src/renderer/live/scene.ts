import {
  LIVE,
  type LiveBranch,
  type LiveChange,
  type LiveFacts,
  type LiveRepo,
  type LiveWho,
} from '../../shared/liveView';
import { plural } from '../../shared/text';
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
import { clockOf, type Clock } from './time';

/**
 * The choices of the view: what of a project's facts is a block, a card, a pulse and a tile, and in which words. A
 * design made for one project (release 2) takes the place of this file; layout and engine stay as they are.
 */

const DAY = 86_400;
export type Tone = 'plain' | 'dim' | 'good' | 'wait' | 'bad';
export type Pale = 'pale' | 'green' | 'blue' | 'red';

export type Block = {
  key: string;
  name: string;
  repoId: string;
  rect: Rect;
  files: number;
  lines: number;
  folders: FolderBox[];
};
export type Card = {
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
  big: string;
  unit: string;
  rows: { text: string; tone: Tone }[];
};
/** What the words are made of: the streams so far, and at Now the open branches. */
export type Moment = {
  count: (stream: (s: Stream) => boolean) => number;
  last: (stream: (s: Stream) => boolean) => SceneEvent | null;
  /** The one that came just now. */
  fresh: (stream: (s: Stream) => boolean) => SceneEvent | null;
  /** Null while an earlier moment is shown. */
  branches: LiveBranch[] | null;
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
  below: Rect;
  belowName: string;
  weekNames: { text: string; z: number }[];
  lane: number;
  x: [number, number];
  z: [number, number];
  streams: Stream[];
  lid: (key: string, m: Moment) => Lid;
  status: (m: Moment) => { text: string; tone: Tone };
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
const two = (n: number) => String(n).padStart(2, '0');
const timeOf = (at: number) => {
  const d = new Date(at * 1000);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const dateOf = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
/** Whole days between two midnights, also over a change of the clock. */
const daysFrom = (first: Date, at: number) => {
  const d = new Date(at * 1000);
  return Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      first.getTime()) /
      (DAY * 1000),
  );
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

export function sceneOf(facts: LiveFacts): Scene {
  const start = facts.readAt - LIVE.days * DAY;
  const span = LIVE.days * DAY;

  // The blocks: a repository each, or one repository in its largest folders.
  const cuts = facts.repos.flatMap((repo) =>
    (facts.repos.length === 1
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
  const at = places({
    blocks: cuts,
    left: whos.length,
    right: 2,
    below: calendarSize(LIVE.weeks),
  });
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
  changes.forEach((c, i) => {
    const [x, z, w, h] = spots[i]!;
    const recent = c.at >= start;
    const number = c.pull ? `#${c.pull}` : c.id;
    const text = recent
      ? [`${number}  ${timeOf(c.at)}`, ...wrap(titleOf(c.title), 26, 4)]
      : [number, dateOf(new Date(c.at * 1000))];
    tileOf.set(c, sheets.length);
    const own = new Uint8Array(text.length * 4);
    text.forEach((l, k) => own.set([0, Math.min(100, l.length), 1, 0], k * 4));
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
      tile: tileOf.get(c)!,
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
  const last = blocks.at(-1)?.key;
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
  const num = (n: number) => n.toLocaleString('en-GB');

  const lid = (key: string, m: Moment): Lid => {
    const block = blocks.find((b) => b.key === key);
    if (block) {
      const n = m.count((s) => s.from === key && s.to === 'below');
      const here = m.branches?.filter((b) => b.repoId === block.repoId) ?? [];
      const has = (b: LiveBranch) =>
        b.files.some(
          (f) =>
            sheets[fileAt.get(`${b.repoId}/${f.path}`) ?? -1]?.block === key,
        );
      const bot = here.some((b) => b.building && has(b));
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

  const status = (m: Moment): { text: string; tone: Tone } => {
    const failed = m.fresh((s) => s.to === 'failed');
    if (failed) return { text: `A check failed: ${failed.words}`, tone: 'bad' };
    const released = m.fresh((s) => s.to === 'releases');
    if (released) return { text: `Released: ${released.words}`, tone: 'good' };
    const merged = m.fresh((s) => s.to === 'below');
    if (merged) return { text: `Merged: ${merged.words}`, tone: 'plain' };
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

  return {
    start,
    span,
    clock: clockOf(
      span,
      list.flatMap((s) => (s.to ? s.events.map((e) => e.t) : [])),
    ),
    blocks,
    cards: [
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
      { key: 'releases', name: 'Releases', side: 'right', rect: at.right[1]! },
    ],
    sheets,
    fileAt,
    marks: all,
    below: at.below,
    belowName: `Every change of ${LIVE.weeks} weeks, day by day`,
    weekNames: Array.from({ length: LIVE.weeks }, (_, i) => ({
      text: dateOf(
        new Date(
          first.getFullYear(),
          first.getMonth(),
          first.getDate() + i * 7,
        ),
      ),
      z: CALENDAR.edge + (i + 0.4) * CALENDAR.day[1],
    })),
    lane: at.lane,
    x: at.x,
    z: at.z,
    streams: list,
    lid,
    status,
  };
}
