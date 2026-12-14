import type {
  OntologyKind,
  OntologyLine,
  OntologyMap,
} from '../../../../shared/brainOntologyMap';
import { plural } from '../../../../shared/text';
import type {
  MapArrow,
  MapCard,
  MapFrame,
  MapLayout,
} from '../system/systemLayout';

/**
 * Where everything on the Ontology tab goes (design/mockups/brain-ontology/Main.dc.html): the kinds in three frames
 * (core pages, core facts inside pages, the brain's own module) on one grid of up to six columns, relations as
 * arrows, or, inside a kind, one card per page that holds it. Pure: the view draws what this returns.
 */

/** Inside a kind (its name), or the map of kinds (null). */
export type OntologyLevel = { inside: string | null };

/** What a person chose for a proposed kind. */
export type OntologyDecision = 'keep' | 'drop' | 'same';

/** A candidate's first choice: the same as the kind it looks like, else keep. */
export const firstDecision = (k: OntologyKind): OntologyDecision =>
  k.sameAs ? 'same' : 'keep';

/** The mock's map width: frames 1120 wide at 40 from the left, six cards of 168 with 16 between. */
export const MAP_WIDTH = 1200;
const MARGIN = 40;
/** Cards are the mock's 168 wide; they shrink to `least` before a column goes, and grow to `max` with room to spare. */
const CARD = { min: 168, least: 150, max: 240, h: 88 };
const MAX_COLS = 6;
const LEAST_COLS = 3;
/** A gutter holds its runs 8px apart and 8px from the cards: one run in the mock's 16. */
const TRACK = 8;
const GUTTER = 2 * TRACK;
/**
 * The first frame's top: below the proposal's line when one waits. The questions row stands above the canvas (it wraps
 * in a narrow window), so it takes no room here.
 */
const TOP_WITH_PROPOSAL = 70;
const TOP = MARGIN;
/** A frame's label room above its first row of cards. */
const FRAME_LABEL = 40;
/** Lanes under a row: the first 12 below the cards, then 10 apart; the frame closes 22 below the cards at least. */
const UNDER_FIRST = 12;
const LANE = 10;
const UNDER_LEAST = 22;
/** Lanes between two frames: the first 16 below the upper one, the next frame 30 below it at least. */
const BETWEEN_FIRST = 16;
const BETWEEN_LEAST = 30;
const BETWEEN_LAST = 4;
/** Between two rows in one frame. */
const ROW_GAP = 52;
const ROW_LAST = 14;
/** An arrow's tip stops this far from the card it enters. */
const TIP = 3;
const LABEL_W = 200;
const LABEL_H = 16;
/** A kind's relation to itself is a short loop its label would hide: the label stands this far below the loop, in two lanes kept free for it. */
const SELF_LABEL_GAP = 2;
const SELF_LANES = 2;
/** Look inside: four cards of 220 to a row, 255 apart, rows 140 apart, in one frame. */
const INSIDE = {
  frameY: 56,
  x0: 100,
  y0: 140,
  w: 220,
  pitchX: 255,
  pitchY: 140,
  perRow: 4,
  least: 560,
};

/** `decidedIn` → `decided in`: a relation's name in words. */
export function relationWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
}

/** Which frame a kind stands in. */
export const familyOf = (k: OntologyKind): 'page' | 'record' | 'own' =>
  k.own ? 'own' : k.kind;

/** A kind's count on its card: `8 pages`, `23 on 3 pages`. */
export function countWords(k: OntologyKind): string {
  return k.kind === 'page'
    ? plural(k.count, 'page')
    : `${k.count} on ${plural(k.pages, 'page')}`;
}

/** `A, B and C`. */
const listWords = (xs: string[]) =>
  xs.length < 2
    ? xs.join('')
    : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

// ---------------------------------------------------------------- the order of kinds in a frame

/**
 * The kinds of one frame in the order they stand: kinds joined by relations inside the frame as a cluster in the
 * middle (the most connected in its centre, each neighbour beside the kind it is joined to), the others in the
 * modules' order around it, the first of them on the left.
 */
function frameOrder(kinds: OntologyKind[], lines: OntologyLine[]): string[] {
  const names = kinds.map((k) => k.name);
  const inFrame = new Set(names);
  const near = new Map<string, string[]>(names.map((n) => [n, []]));
  for (const l of lines)
    if (l.from !== l.to && inFrame.has(l.from) && inFrame.has(l.to)) {
      if (!near.get(l.from)!.includes(l.to)) near.get(l.from)!.push(l.to);
      if (!near.get(l.to)!.includes(l.from)) near.get(l.to)!.push(l.from);
    }
  const placed = new Set<string>();
  const clusters: string[][] = [];
  const degree = (n: string) => near.get(n)!.length;
  for (;;) {
    const left = names.filter((n) => !placed.has(n) && degree(n) > 0);
    if (!left.length) break;
    // The hub: most joined, first in the modules' order on a tie.
    const hub = left.reduce((a, b) => (degree(b) > degree(a) ? b : a));
    const row = [hub];
    placed.add(hub);
    const queue = [hub];
    let toLeft = true;
    while (queue.length) {
      const at = queue.shift()!;
      for (const n of near.get(at)!) {
        if (placed.has(n)) continue;
        placed.add(n);
        queue.push(n);
        const i = row.indexOf(at);
        const side =
          at === hub
            ? toLeft
            : i === 0
              ? true
              : i === row.length - 1
                ? false
                : i < row.length / 2;
        if (at === hub) toLeft = !toLeft;
        if (side) row.splice(i, 0, n);
        else row.splice(i + 1, 0, n);
      }
    }
    clusters.push(row);
  }
  clusters.sort((a, b) => b.length - a.length);
  const cluster = clusters.flat();
  const loose = names.filter((n) => !placed.has(n));
  const at = Math.floor((names.length - cluster.length) / 2);
  return [...loose.slice(0, at), ...cluster, ...loose.slice(at)];
}

// ---------------------------------------------------------------- the map of kinds

type Cell = { kind: OntologyKind; row: number; col: number };
type Row = { band: number; cells: Cell[] };
type Band = { kinds: OntologyKind[]; label: string; dashed: boolean };

/** A horizontal run of an arrow: in the zone under a row (`u`) or between row `k` and `k + 1` (`b`). */
type Run = { zone: string; x0: number; x1: number; lane: number };

type Plan = {
  line: OntologyLine;
  key: string;
  index: number;
  s: Cell;
  t: Cell;
  /** Which edge each end is on. */
  sEdge: 'top' | 'bottom';
  tEdge: 'top' | 'bottom';
  /** Runs, in the order the arrow takes them. */
  runs: { zone: string; run: Run | null }[];
  gutter: number | null;
  track: number;
  sx: number;
  tx: number;
  gx: number;
};

function bandsOf(map: OntologyMap): Band[] {
  const pages = map.kinds.filter((k) => !k.own && k.kind === 'page');
  const records = map.kinds.filter((k) => !k.own && k.kind === 'record');
  const own = map.kinds.filter((k) => k.own);
  const hidden = map.hiddenCoreKinds.map((n) => n.toUpperCase());
  const ownModules = [
    ...new Set(own.filter((k) => !k.proposed).map((k) => k.module)),
  ];
  return [
    {
      kinds: pages,
      label:
        'PAGES · CORE, IN EVERY BRAIN' +
        (hidden.length
          ? ` · ${listWords(hidden).toUpperCase()} NOT SHOWN`
          : ''),
      dashed: false,
    },
    { kinds: records, label: 'FACTS INSIDE PAGES · CORE', dashed: false },
    {
      kinds: own,
      label: ownModules.length
        ? `THIS BRAIN’S OWN · ${ownModules.join(', ').toUpperCase()}`
        : 'PROPOSED FOR THIS BRAIN',
      dashed: ownModules.length === 0,
    },
  ];
}

/** The rows of every band at `cols` columns; a row that is not full stands in the middle. */
function rowsOf(bands: Band[], lines: OntologyLine[], cols: number): Row[] {
  const rows: Row[] = [];
  bands.forEach((band, b) => {
    if (!band.kinds.length) return;
    const byName = new Map(band.kinds.map((k) => [k.name, k]));
    const order = frameOrder(band.kinds, lines).map((n) => byName.get(n)!);
    for (let i = 0; i < order.length; i += cols) {
      const chunk = order.slice(i, i + cols);
      const start = Math.floor((cols - chunk.length) / 2);
      const row = rows.length;
      rows.push({
        band: b,
        cells: chunk.map((kind, j) => ({ kind, row, col: start + j })),
      });
    }
  });
  return rows;
}

/** Greedy lanes: runs sorted by where they start, each on the first lane where it keeps 8px from the others. */
function assignLanes(runs: Run[]): number {
  const ends: number[] = [];
  for (const r of [...runs].sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1)) {
    let lane = ends.findIndex((end) => end + TRACK <= r.x0);
    if (lane < 0) {
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = r.x1;
    r.lane = lane;
  }
  return ends.length;
}

function placeKinds(
  map: OntologyMap,
  cols: number,
  width: number,
  force: boolean,
): {
  cards: Map<string, { cell: Cell; x: number; y: number; w: number }>;
  frames: MapFrame[];
  plans: Plan[];
  laneY: (zone: string, lane: number) => number;
  gutterX: (g: number, track: number) => number;
  mapW: number;
  height: number;
} | null {
  const bands = bandsOf(map);
  const rows = rowsOf(bands, map.lines, cols);
  const cellOf = new Map<string, Cell>();
  for (const r of rows) for (const c of r.cells) cellOf.set(c.kind.name, c);

  // Plans: which edges, which zones, and whether a gutter is needed (rows more than one apart).
  const seen = new Set<string>();
  const plans: Plan[] = [];
  map.lines.forEach((line, index) => {
    const s = cellOf.get(line.from);
    const t = cellOf.get(line.to);
    const key = `${line.from}|${line.to}|relation|${line.name}`;
    if (!s || !t || seen.has(key)) return;
    seen.add(key);
    const up = t.row < s.row;
    const down = t.row > s.row;
    const sEdge = up ? 'top' : 'bottom';
    const tEdge = down ? 'top' : 'bottom';
    const zones: string[] =
      !up && !down
        ? [`u${s.row}`]
        : up
          ? t.row === s.row - 1
            ? [`b${t.row}`]
            : [`b${s.row - 1}`, `b${t.row}`]
          : t.row === s.row + 1
            ? [`b${s.row}`]
            : [`b${s.row}`, `b${t.row - 1}`];
    plans.push({
      line,
      key,
      index,
      s,
      t,
      sEdge,
      tEdge,
      runs: zones.map((zone) => ({ zone, run: null })),
      gutter: null,
      track: 0,
      sx: 0,
      tx: 0,
      gx: 0,
    });
  });

  // Gutters: g is left of column g. A run takes the first free track of the gutter that adds the least detour.
  const nominal = (col: number) =>
    MARGIN + GUTTER + col * (CARD.min + GUTTER) + CARD.min / 2;
  const nominalGutter = (g: number) =>
    MARGIN + GUTTER / 2 + g * (CARD.min + GUTTER);
  const tracks: [number, number][][][] = Array.from(
    { length: cols + 1 },
    () => [],
  );
  for (const p of plans) {
    if (p.runs.length < 2) continue;
    const span: [number, number] = [
      Math.min(p.s.row, p.t.row),
      Math.max(p.s.row, p.t.row),
    ];
    const free = (g: number) =>
      tracks[g].findIndex((t) =>
        t.every(([a, b]) => span[1] < a || b < span[0]),
      );
    const cost = (g: number) =>
      Math.abs(nominalGutter(g) - nominal(p.s.col)) +
      Math.abs(nominalGutter(g) - nominal(p.t.col)) +
      (free(g) < 0 && tracks[g].length > 0 ? 3 * GUTTER : 0);
    let best = 0;
    // On a tie, the gutter on the right (as the mock runs it).
    for (let g = 1; g <= cols; g++) if (cost(g) <= cost(best)) best = g;
    let i = free(best);
    if (i < 0) {
      i = tracks[best].length;
      tracks[best].push([]);
    }
    tracks[best][i].push(span);
    p.gutter = best;
    p.track = i;
  }

  // Columns: each gutter as wide as its tracks need; cards grow into room to spare.
  const gutterW = tracks.map((t) => Math.max(GUTTER, TRACK * (t.length + 1)));
  const fixed = 2 * MARGIN + gutterW.reduce((a, b) => a + b, 0);
  if (fixed + cols * CARD.least > width && !force) return null;
  const cw = Math.max(
    CARD.least,
    Math.min(CARD.max, Math.floor((width - fixed) / cols)),
  );
  const colX: number[] = [];
  const gutterLeft: number[] = [];
  let x = MARGIN;
  for (let c = 0; c <= cols; c++) {
    gutterLeft.push(x);
    x += gutterW[c];
    if (c < cols) {
      colX.push(x);
      x += cw;
    }
  }
  const frameX = MARGIN;
  const frameW = x - MARGIN;
  const mapW = Math.max(width, x + MARGIN);
  const gutterX = (g: number, track: number) =>
    gutterLeft[g] + TRACK + track * TRACK;

  // Ports: spread along an edge, ordered by where the arrow goes next. The bottom edge of a card and the top edge
  // of the card below it in the same column share one list: their stubs meet in the gap between the rows, and on
  // one x they would draw a connection that does not exist.
  const ports = new Map<
    string,
    { p: Plan; end: 's' | 't'; toward: number }[]
  >();
  const cardX = (c: Cell) => colX[c.col];
  const centre = (c: Cell) => cardX(c) + cw / 2;
  for (const p of plans) {
    const next = (to: Cell) =>
      p.gutter !== null ? gutterX(p.gutter, p.track) : centre(to);
    const add = (c: Cell, edge: string, end: 's' | 't', toward: number) => {
      const k = `${c.col}|${edge === 'bottom' ? c.row : c.row - 1}`;
      ports.set(k, [...(ports.get(k) ?? []), { p, end, toward }]);
    };
    const self = p.s === p.t;
    add(p.s, p.sEdge, 's', self ? centre(p.s) - 1 : next(p.t));
    add(p.t, p.tEdge, 't', self ? centre(p.t) + 1 : next(p.s));
  }
  for (const list of ports.values()) {
    list.sort((a, b) => a.toward - b.toward || a.p.index - b.p.index);
    list.forEach((u, i) => {
      const c = u.end === 's' ? u.p.s : u.p.t;
      const px = cardX(c) + Math.round((cw * (i + 1)) / (list.length + 1));
      if (u.end === 's') u.p.sx = px;
      else u.p.tx = px;
    });
  }

  // Runs and their lanes.
  const zoneRuns = new Map<string, Run[]>();
  for (const p of plans) {
    if (p.gutter !== null) p.gx = gutterX(p.gutter, p.track);
    const xs =
      p.runs.length === 1
        ? [[p.sx, p.tx]]
        : [
            [p.sx, p.gx],
            [p.gx, p.tx],
          ];
    p.runs.forEach((r, i) => {
      const run: Run = {
        zone: r.zone,
        x0: Math.min(xs[i][0], xs[i][1]),
        x1: Math.max(xs[i][0], xs[i][1]),
        lane: 0,
      };
      r.run = run;
      zoneRuns.set(r.zone, [...(zoneRuns.get(r.zone) ?? []), run]);
    });
  }
  const laneCount = new Map<string, number>();
  for (const [zone, runs] of zoneRuns) laneCount.set(zone, assignLanes(runs));
  for (const p of plans)
    if (p.s === p.t) {
      const zone = p.runs[0].zone;
      laneCount.set(zone, (laneCount.get(zone) ?? 0) + SELF_LANES);
    }
  const lanes = (zone: string) => laneCount.get(zone) ?? 0;

  // Rows top to bottom: frames, cards, the lanes under each row and between rows.
  const top = map.proposal !== null ? TOP_WITH_PROPOSAL : TOP;
  const rowY: number[] = [];
  const firstLane = new Map<string, number>();
  const frameBox = new Map<number, [number, number]>();
  let y = top;
  rows.forEach((row, r) => {
    const opens = r === 0 || rows[r - 1].band !== row.band;
    if (opens) {
      frameBox.set(row.band, [y, 0]);
      y += FRAME_LABEL;
    }
    rowY.push(y);
    const bottom = y + CARD.h;
    const nu = lanes(`u${r}`);
    const nb = lanes(`b${r}`);
    firstLane.set(`u${r}`, bottom + UNDER_FIRST);
    const last = r === rows.length - 1;
    const closes = last || rows[r + 1].band !== row.band;
    if (closes) {
      const frameBottom =
        bottom + Math.max(UNDER_LEAST, UNDER_FIRST + LANE * nu);
      frameBox.get(row.band)![1] = frameBottom;
      y = frameBottom;
      if (!last) {
        firstLane.set(`b${r}`, y + BETWEEN_FIRST);
        y += Math.max(
          BETWEEN_LEAST,
          BETWEEN_FIRST + LANE * Math.max(nb - 1, 0) + BETWEEN_LAST,
        );
      }
    } else {
      firstLane.set(`b${r}`, bottom + UNDER_FIRST + LANE * nu);
      y =
        bottom +
        Math.max(ROW_GAP, UNDER_FIRST + LANE * (nu + nb - 1) + ROW_LAST);
    }
  });
  const laneY = (zone: string, lane: number) =>
    (firstLane.get(zone) ?? 0) + lane * LANE;

  const cards = new Map<
    string,
    { cell: Cell; x: number; y: number; w: number }
  >();
  for (const row of rows)
    for (const c of row.cells)
      cards.set(c.kind.name, {
        cell: c,
        x: colX[c.col],
        y: rowY[c.row],
        w: cw,
      });
  const frames: MapFrame[] = [];
  bands.forEach((band, b) => {
    const box = frameBox.get(b);
    if (!box) return;
    frames.push({
      id: null,
      x: frameX,
      y: box[0],
      w: frameW,
      h: box[1] - box[0],
      label: band.label,
      ...(band.dashed ? { dashed: true } : {}),
    });
  });
  const lowest = frames.length
    ? Math.max(...frames.map((f) => f.y + f.h))
    : top;
  return {
    cards,
    frames,
    plans,
    laneY,
    gutterX,
    mapW,
    height: lowest + MARGIN,
  };
}

/** Whether a relation's words centred on `at` would stand on a card: about 7px a letter and 6px padding each side. */
function onACard(
  [x, y]: [number, number],
  words: string,
  cards: Iterable<{ x: number; y: number; w: number }>,
): boolean {
  const half = (words.length * 7 + 12) / 2;
  for (const c of cards)
    if (
      x + half > c.x &&
      x - half < c.x + c.w &&
      y + LABEL_H / 2 > c.y &&
      y - LABEL_H / 2 < c.y + CARD.h
    )
      return true;
  return false;
}

function kindsLayout(
  map: OntologyMap,
  selected: string | null,
  question: number | null,
  decisions: Record<string, OntologyDecision>,
  width: number,
): MapLayout {
  let placed: ReturnType<typeof placeKinds> = null;
  for (let cols = MAX_COLS; cols >= LEAST_COLS && !placed; cols--)
    placed = placeKinds(map, cols, width, cols === LEAST_COLS);
  const { cards: boxes, frames, plans, laneY, mapW, height } = placed!;
  const q = question !== null ? (map.questions[question] ?? null) : null;
  const lit = q ? new Set(q.kinds) : null;
  const decision = (k: OntologyKind): OntologyDecision =>
    decisions[k.name] ?? firstDecision(k);
  const dropped = (k: OntologyKind) => k.proposed && decision(k) !== 'keep';

  const cards: MapCard[] = [];
  for (const { cell, x, y, w } of boxes.values()) {
    const k = cell.kind;
    const d = decision(k);
    cards.push({
      id: k.name,
      x,
      y,
      w,
      h: CARD.h,
      name: k.name,
      sub: k.proposed
        ? d === 'keep'
          ? `about ${k.count} found`
          : d === 'drop'
            ? 'dropped'
            : `same as ${k.sameAs ?? '…'}`
        : countWords(k),
      kindKey: k.name,
      outside: false,
      opens: !k.proposed && k.inside.length > 0,
      ...(k.proposed ? { dashed: true } : {}),
      ...(dropped(k) || (lit && !lit.has(k.name)) ? { faded: true } : {}),
      ...(!k.proposed && k.missing > 0 ? { warn: `${k.missing} missing` } : {}),
    });
  }
  const byName = new Map(map.kinds.map((k) => [k.name, k]));

  const arrows: MapArrow[] = plans.map((p) => {
    const s = boxes.get(p.s.kind.name)!;
    const t = boxes.get(p.t.kind.name)!;
    const sy = p.sEdge === 'top' ? s.y : s.y + CARD.h;
    const ty = p.tEdge === 'top' ? t.y - TIP : t.y + CARD.h + TIP;
    const pts: [number, number][] = [[p.sx, sy]];
    const ys = p.runs.map((r) => laneY(r.zone, r.run!.lane));
    pts.push([p.sx, ys[0]]);
    if (p.gutter !== null) pts.push([p.gx, ys[0]], [p.gx, ys[1]]);
    pts.push([p.tx, ys[ys.length - 1]], [p.tx, ty]);
    const route = pts.filter(
      (pt, i) => i === 0 || pt[0] !== pts[i - 1][0] || pt[1] !== pts[i - 1][1],
    );
    let d = `M ${route[0][0]} ${route[0][1]}`;
    for (let i = 1; i < route.length; i++)
      d +=
        route[i][1] === route[i - 1][1]
          ? ` H ${route[i][0]}`
          : ` V ${route[i][1]}`;
    const back = p.tEdge === 'top' ? -8 : 8;
    d += ` M ${p.tx - 5} ${ty + back} L ${p.tx} ${ty} L ${p.tx + 5} ${ty + back}`;
    const words = relationWords(p.line.name);
    // The label on the middle of the longest stretch where its words stand on no card; the longest when none is free.
    const len = (i: number) =>
      Math.abs(route[i][0] - route[i - 1][0]) +
      Math.abs(route[i][1] - route[i - 1][1]);
    const middle = (i: number): [number, number] => [
      (route[i - 1][0] + route[i][0]) / 2,
      (route[i - 1][1] + route[i][1]) / 2,
    ];
    const stretches = route
      .map((_, i) => i)
      .slice(1)
      .sort((i, j) => len(j) - len(i));
    const [mx, my] = middle(
      stretches.find((i) => !onACard(middle(i), words, boxes.values())) ??
        stretches[0],
    );
    const from = byName.get(p.line.from)!;
    const to = byName.get(p.line.to)!;
    // A dropped candidate's arrows stay faded, its own card selected or not.
    const gone = dropped(from) || dropped(to);
    const hot =
      !gone &&
      (q
        ? q.lines.includes(p.line.name) &&
          lit!.has(p.line.from) &&
          lit!.has(p.line.to)
        : selected !== null &&
          (selected === p.line.from || selected === p.line.to));
    const self = p.s === p.t;
    return {
      key: p.key,
      d,
      kind: 'relation',
      hot,
      label: words,
      lx: mx,
      ly: self ? route[1][1] + SELF_LABEL_GAP + LABEL_H / 2 : my,
      lw: LABEL_W,
      lh: LABEL_H,
      aria: `${p.line.from} ${words} ${p.line.to}`,
      dim: gone || (q !== null && !hot),
    };
  });
  for (const a of arrows)
    a.lx = Math.min(Math.max(a.lx, a.lw / 2), mapW - a.lw / 2);

  return { cards, frames, arrows, width: mapW, height };
}

// ---------------------------------------------------------------- inside a kind

function insideLayout(kind: OntologyKind, width: number): MapLayout {
  const fit = Math.floor(
    (width - 2 * INSIDE.x0 + (INSIDE.pitchX - INSIDE.w)) / INSIDE.pitchX,
  );
  const perRow = Math.max(2, Math.min(INSIDE.perRow, fit));
  const cards: MapCard[] = kind.inside.map((p, i) => ({
    id: p.page,
    x: INSIDE.x0 + (i % perRow) * INSIDE.pitchX,
    y: INSIDE.y0 + Math.floor(i / perRow) * INSIDE.pitchY,
    w: INSIDE.w,
    h: CARD.h,
    name: p.title,
    sub:
      kind.kind === 'page' ? `type: ${kind.name}` : `${p.count} on this page`,
    kindKey: kind.name,
    outside: false,
    opens: false,
    ...(p.missing > 0 ? { warn: `${p.missing} missing` } : {}),
  }));
  const rows = Math.max(1, Math.ceil(kind.inside.length / perRow));
  const used =
    INSIDE.x0 -
    MARGIN +
    (perRow - 1) * INSIDE.pitchX +
    INSIDE.w +
    INSIDE.x0 -
    MARGIN;
  const frame: MapFrame = {
    id: null,
    x: MARGIN,
    y: INSIDE.frameY,
    w: Math.max(width - 2 * MARGIN, used),
    h: Math.max(INSIDE.least, INSIDE.y0 - INSIDE.frameY + rows * INSIDE.pitchY),
    label: `${kind.name.toUpperCase()} · ${
      kind.kind === 'page'
        ? plural(kind.count, 'PAGE', 'PAGES')
        : `${kind.count} ON ${plural(kind.pages, 'PAGE', 'PAGES')}`
    }`,
  };
  return {
    cards,
    frames: [frame],
    arrows: [],
    width: Math.max(width, frame.x + frame.w + MARGIN),
    height: frame.y + frame.h + MARGIN,
  };
}

/**
 * The cards, frames and arrows of the Ontology tab at `width`. On the map of kinds `selected` (a kind's name) lights
 * its arrows; a chosen `question` (its index) lights its kinds and lines and fades the rest instead. `decisions` are
 * the choices made on proposed kinds (`firstDecision` when absent). Inside a kind, one card per page that holds it.
 */
export function layoutOntology(
  map: OntologyMap,
  level: OntologyLevel,
  selected: string | null,
  question: number | null,
  decisions: Record<string, OntologyDecision>,
  width: number = MAP_WIDTH,
): MapLayout {
  if (level.inside !== null) {
    const kind = map.kinds.find((k) => k.name === level.inside);
    return kind
      ? insideLayout(kind, width)
      : { cards: [], frames: [], arrows: [], width, height: 2 * MARGIN };
  }
  return kindsLayout(map, selected, question, decisions, width);
}
