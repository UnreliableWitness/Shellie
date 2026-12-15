import type {
  SystemEnvironment,
  SystemLine,
  SystemPart,
  SystemResource,
} from '../../../../shared/brainSystemMap';
import { FAMILY_ORDER, type Family, kindCount, kindOf } from './systemKinds';

/**
 * Where everything on the System map goes, for one level: the overview of an environment's resource groups, one
 * group's resources, or one resource's parts. Pure: the view draws what this returns.
 */

/** `resource` is a resource key. */
export type Level = { group: string | null; resource: string | null };

export type MapCard = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  sub: string;
  /** A resource type or part kind, for `kindOf`. */
  kindKey: string;
  /** A resource of another group that something here connects to. */
  outside: boolean;
  /** A second click goes a level in. */
  opens: boolean;
  /** Several resources of one type drawn as one card. */
  bundle?: { kind: string; count: number };
  /** Drawn with a dashed border (the Ontology tab: a proposed kind). */
  dashed?: boolean;
  /** Drawn faint: not part of what is lit (the Ontology tab: a chosen question). */
  faded?: boolean;
  /** A third line in the warning colour (the Ontology tab: how many miss something). */
  warn?: string;
};

/** `id` is the host resource's key, so the frame can be selected; null when it selects nothing. */
export type MapFrame = {
  id: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  /** Drawn with a dashed border. */
  dashed?: boolean;
};

export type MapArrow = {
  /** '<from id>|<to id>|<kind>|<text>' */
  key: string;
  /** Right angles only, then the arrowhead as its own `M`. */
  d: string;
  /** `relation`: a relation between two kinds on the Ontology tab. */
  kind: SystemLine['kind'] | 'between-groups' | 'relation';
  /** One of its ends is selected. */
  hot: boolean;
  label: string;
  /** The label's box: centred on `lx`, its first line's middle at `ly`, `lw` wide and `lh` high. */
  lx: number;
  ly: number;
  lw: number;
  lh: number;
  aria: string;
  /** Drawn faint; when absent, every arrow that is not hot is faint while something is selected. */
  dim?: boolean;
};

export type MapLayout = {
  cards: MapCard[];
  frames: MapFrame[];
  arrows: MapArrow[];
  width: number;
  height: number;
};

/** The id of a group's card on the overview. */
export function groupId(name: string): string {
  return `group:${name}`;
}

const GROUP_TYPE = 'microsoft.resources/resourcegroups';

/** Card sizes: the least a card may be, and how far it grows when a row has room to spare. */
const GROUP_CARD = { min: 280, max: 320, h: 110 };
/** Between two group cards, room for the label of the straight arrows that cross it. */
const GROUP_GAP = { min: 60, max: 160 };
const RESOURCE_CARD = { min: 200, max: 260, h: 88 };
/** Below this width resource cards may shrink to `SMALL_CARD`, so three columns still fit. */
const SMALL_FROM = 700;
const SMALL_CARD = 180;
const OUTSIDE_CARD = { min: 190, max: 230 };
const PART_CARD = { w: 220, h: 88 };

/** Room around the map, and the least room between rows (for lanes) and columns (gutters). */
const MARGIN = 40;
const ROW_GAP = 64;
const GUTTER = 40;
/** The room left and right of the grid: small, so three columns fit the smallest window; it grows when lanes run there. */
const EDGE = 10;
/** Lanes in one gap are this far apart; a gap carrying more than four grows by as much per lane. */
const LANE = 10;
/** Gutter tracks squeezed this close only when nothing else fits the width. */
const TIGHT_LANE = 8;
const ROW_PAD = (ROW_GAP - 3 * LANE) / 2;
const GUTTER_PAD = (GUTTER - 3 * LANE) / 2;

/** A frame's room for its label above its cards, below them, and at the sides. */
const FRAME_TOP = 40;
const FRAME_BOTTOM = 20;
const FRAME_SIDE = 8;

/** Outside cards in the right column, from this width on; below it they go in a last row. */
const RIGHT_COLUMN_FROM = 1000;
const RIGHT_SPACE = 32;

/** An arrow label: as wide as this, lines this high, this far from its card and from the next label. */
const LABEL_W = 200;
const LABEL_LINE = 16;
const LABEL_GAP = 2;

/** The two heights the straight arrows between group cards side by side run at (the mock's, on a 110 high card). */
const SIDE_UPPER = 36;
const SIDE_LOWER = 78;

/** "1 resource", "8 resources". */
export const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The height a label of `text` takes at `width`: 30 characters a line at 200px. */
export function labelHeight(text: string, width: number): number {
  const perLine = Math.max(1, Math.floor((width * 30) / LABEL_W));
  return LABEL_LINE * Math.max(1, Math.ceil(text.length / perLine));
}

const familyRank = (f: Family) => FAMILY_ORDER.indexOf(f);

/** One thing to place in the grid; its size comes from the grid. */
type Item = Omit<MapCard, 'x' | 'y' | 'w' | 'h'> & { family: Family };

function byFamilyThenName(a: Item, b: Item): number {
  return (
    familyRank(a.family) - familyRank(b.family) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Items laid out in rows of the grid's width; `frame` draws a frame around those rows. */
type Band = { items: Item[]; frame?: { id: string; label: string } };

type Edge = {
  from: string;
  to: string;
  kind: MapArrow['kind'];
  text: string;
  label: string;
  aria: string;
};

type Box = { x: number; y: number; w: number; h: number };

/** A thing an arrow can start or end on, by its place in the grid. */
type Node = {
  id: string;
  row0: number;
  row1: number;
  col0: number;
  col1: number;
  /** Index in the right column, or -1 for the grid. */
  right: number;
  frame: boolean;
  box: Box;
};

type Plan = {
  edge: Edge;
  index: number;
  s: Node;
  t: Node;
  /** Overview only: straight between neighbours, side by side or one above the other. */
  straight: 'side' | 'down' | 'up' | null;
  /** Gap (by index: 0 above the first row) the arrow runs in after leaving, and before entering. */
  gapA: number | null;
  gapB: number | null;
  /** The gutters it may run in, best first; one once chosen. */
  gutters: number[];
  laneA: number;
  laneB: number;
  laneG: number;
};

/**
 * Where a label stands: above a card's top edge, below its bottom edge, or (right column) above the card. Labels
 * at one spot stack; `key` is the card whose selection shows them, so only labels of one key are ever seen together.
 */
type Spot = { node: Node; side: 'top' | 'bottom'; key: string };

type GridSpec = {
  bands: Band[];
  right: Item[];
  edges: Edge[];
  h: number;
  card: { min: number; max: number };
  outside: { min: number; max: number };
  /** Between two columns: at least, and as wide as it grows before the cards do. */
  gutter: { min: number; max: number };
  overview: boolean;
  selected: string | null;
};

const laneRoom = (n: number, least: number, pad: number, lane = LANE) =>
  n === 0 ? least : Math.max(least, (n - 1) * lane + 2 * pad);

/** Positions along an edge for `n` ports: never at a third, where the straight overview arrows run. */
const spread = (i: number, n: number, length: number) =>
  Math.round(((i + 0.5) * length) / n);

/**
 * Cards in a grid of `cols` columns, frames around the bands that have one, outside cards in a right column, and
 * arrows routed only through the gaps between rows and the gutters between columns: leave the source's bottom, run
 * in the gap below it, take a gutter next to the target, run in the gap above the target, enter its top. An outside
 * card in the right column is left and entered on its left edge, from the last gutter. On the overview, group cards
 * side by side or one above the other get straight arrows. Labels stand at an arrow's far end (from the selected
 * card), in room kept for them above and below each row; on the overview, at the target, or in the gap between two
 * cards side by side. Null when it does not fit `width`.
 */
function placeGrid(
  spec: GridSpec,
  cols: number,
  width: number,
  force: boolean,
  track = LANE,
): MapLayout | null {
  const { h } = spec;
  // Rows.
  const cells = new Map<string, { row: number; col: number; item: Item }>();
  const frameRows: { row0: number; row1: number; id: string; label: string }[] =
    [];
  let rows = 0;
  for (const band of spec.bands) {
    if (!band.items.length) continue;
    const row0 = rows;
    band.items.forEach((item, i) => {
      cells.set(item.id, {
        row: row0 + Math.floor(i / cols),
        col: i % cols,
        item,
      });
    });
    rows += Math.ceil(band.items.length / cols);
    if (band.frame) frameRows.push({ row0, row1: rows - 1, ...band.frame });
  }
  const hasRight = spec.right.length > 0;
  const isEdge = (g: number) => g === 0 || (g === cols && !hasRight);

  const nodes = new Map<string, Node>();
  const none = { x: 0, y: 0, w: 0, h: 0 };
  const node = (n: Omit<Node, 'box'>) => nodes.set(n.id, { ...n, box: none });
  for (const [id, c] of cells)
    node({
      id,
      row0: c.row,
      row1: c.row,
      col0: c.col,
      col1: c.col,
      right: -1,
      frame: false,
    });
  for (const f of frameRows)
    node({
      id: f.id,
      row0: f.row0,
      row1: f.row1,
      col0: 0,
      col1: cols - 1,
      right: -1,
      frame: true,
    });
  spec.right.forEach((item, i) =>
    node({
      id: item.id,
      row0: -1,
      row1: -1,
      col0: cols,
      col1: cols,
      right: i,
      frame: false,
    }),
  );

  // Plans: the gaps each arrow runs in. Its gutter is chosen once the rows have their heights.
  const gapUse: { plan: Plan; end: 'A' | 'B'; order: number }[][] = Array.from(
    { length: rows + 1 },
    () => [],
  );
  const plans: Plan[] = [];
  spec.edges.forEach((edge, index) => {
    const s = nodes.get(edge.from);
    const t = nodes.get(edge.to);
    if (!s || !t) return;
    const plan: Plan = {
      edge,
      index,
      s,
      t,
      straight: null,
      gapA: null,
      gapB: null,
      gutters: [],
      laneA: 0,
      laneB: 0,
      laneG: 0,
    };
    plans.push(plan);
    if (spec.overview && s.row0 === t.row0 && Math.abs(s.col0 - t.col0) === 1) {
      plan.straight = 'side';
      return;
    }
    if (spec.overview && s.col0 === t.col0 && Math.abs(s.row0 - t.row0) === 1) {
      plan.straight = t.row0 > s.row0 ? 'down' : 'up';
      return;
    }
    if (s.right >= 0) {
      plan.gutters = [cols];
      plan.gapB = t.row0;
    } else if (t.right >= 0) {
      plan.gapA = s.row1 + 1;
      plan.gutters = [cols];
    } else if (s.row1 + 1 === t.row0) {
      plan.gapA = t.row0;
    } else {
      plan.gapA = s.row1 + 1;
      plan.gapB = t.row0;
      const sc = (s.col0 + s.col1) / 2;
      const near =
        sc - (t.col0 - 0.5) <= t.col1 + 0.5 - sc
          ? [t.col0, t.col1 + 1]
          : [t.col1 + 1, t.col0];
      // The target's own gutters first, one between columns before the grid's edge, then the others by distance.
      const own =
        isEdge(near[0]) && !isEdge(near[1]) ? [near[1], near[0]] : near;
      const from = (g: number) =>
        Math.min(Math.abs(g - t.col0), Math.abs(g - t.col1 - 1));
      plan.gutters = [
        ...own,
        ...Array.from({ length: cols + 1 }, (_, g) => g)
          .filter((g) => !own.includes(g))
          .sort((a, b) => from(a) - from(b) || a - b),
      ];
    }
    // In a gap, lanes that leave come first, then those that cross straight over, then those that enter, so the
    // short runs from a card to its lane do not lie on one another.
    const direct = plan.gapB === null && !plan.gutters.length;
    if (plan.gapA !== null)
      gapUse[plan.gapA].push({ plan, end: 'A', order: direct ? 1 : 0 });
    if (plan.gapB !== null)
      gapUse[plan.gapB].push({ plan, end: 'B', order: 2 });
  });

  // Between two group cards: as wide as the width allows, up to the mock's 160, before the cards grow.
  const inner =
    cols > 1
      ? Math.max(
          spec.gutter.min,
          Math.min(
            spec.gutter.max,
            Math.floor((width - 2 * EDGE - cols * spec.card.min) / (cols - 1)),
          ),
        )
      : spec.gutter.min;
  const sideLabelW = inner - 8;

  // Label spots, and the room each needs: the most any one selection stacks there.
  const spotsOf = (p: Plan): Spot[] => {
    const entry = (key: string): Spot => ({
      node: p.t,
      side: p.t.right >= 0 || p.straight !== 'up' ? 'top' : 'bottom',
      key,
    });
    if (spec.overview) return p.straight === 'side' ? [] : [entry('')];
    const exit: Spot = {
      node: p.s,
      side: p.s.right >= 0 ? 'top' : 'bottom',
      key: p.t.id,
    };
    return [entry(p.s.id), exit];
  };
  const spotKey = (s: Spot) => `${s.node.id}\n${s.side}`;
  const stacked = new Map<string, Map<string, number>>();
  for (const p of plans)
    for (const s of spotsOf(p)) {
      const byKey = stacked.get(spotKey(s)) ?? new Map<string, number>();
      byKey.set(
        s.key,
        (byKey.get(s.key) ?? 0) +
          labelHeight(p.edge.label, LABEL_W) +
          LABEL_GAP,
      );
      stacked.set(spotKey(s), byKey);
    }
  const need = (n: Node, side: Spot['side']) =>
    Math.max(0, ...(stacked.get(`${n.id}\n${side}`)?.values() ?? []));
  const above: number[] = Array(rows).fill(0);
  const below: number[] = Array(rows).fill(0);
  for (const n of nodes.values()) {
    if (n.frame || n.right >= 0) continue;
    above[n.row0] = Math.max(above[n.row0], need(n, 'top'));
    below[n.row0] = Math.max(below[n.row0], need(n, 'bottom'));
  }
  for (const p of plans)
    if (p.straight === 'side') {
      // A label in the gap may reach past the card's top (upper arrow) or bottom (lower arrow).
      const lh = labelHeight(p.edge.label, sideLabelW);
      const r = p.s.row0;
      if (p.s.col0 < p.t.col0)
        above[r] = Math.max(above[r], lh + 3 - SIDE_UPPER);
      else below[r] = Math.max(below[r], SIDE_LOWER + 3 + lh - h);
    }
  const frameAt = new Map(frameRows.map((f) => [f.row0, nodes.get(f.id)!]));
  const frameEnd = new Map(frameRows.map((f) => [f.row1, nodes.get(f.id)!]));

  // Rows, each gap as high as its lanes need, each row with its labels' room above and below.
  const gapH = gapUse.map((u, r) =>
    laneRoom(u.length, r === 0 || r === rows ? MARGIN : ROW_GAP, ROW_PAD),
  );
  const gapTop: number[] = [];
  const rowY: number[] = [];
  const frameY = new Map<string, [number, number]>();
  let y = 0;
  for (let r = 0; r <= rows; r++) {
    gapTop.push(y);
    y += gapH[r];
    if (r === rows) break;
    const opens = frameAt.get(r);
    if (opens) {
      y += need(opens, 'top');
      frameY.set(opens.id, [y, 0]);
      y += FRAME_TOP;
    }
    y += above[r];
    rowY.push(y);
    y += h + below[r];
    const closes = frameEnd.get(r);
    if (closes) {
      y += FRAME_BOTTOM;
      frameY.get(closes.id)![1] = y;
      y += need(closes, 'bottom');
    }
  }
  gapUse.forEach((uses, r) => {
    const first =
      gapTop[r] + Math.round((gapH[r] - (uses.length - 1) * LANE) / 2);
    [...uses]
      .sort((a, b) => a.order - b.order || a.plan.index - b.plan.index)
      .forEach((u, i) => {
        if (u.end === 'A') u.plan.laneA = first + i * LANE;
        else u.plan.laneB = first + i * LANE;
      });
  });
  const rightY: number[] = [];
  let ry = gapH[0];
  for (const item of spec.right) {
    ry += need(nodes.get(item.id)!, 'top');
    rightY.push(ry);
    ry += h + RIGHT_SPACE;
  }

  // Gutters: a run takes the first track that is free over its height, in the gutter where that adds the least
  // width (four tracks fit any gutter between columns as it is); on a tie, the first in the plan's order.
  const base = (g: number) => (isEdge(g) ? EDGE : inner);
  const tracks: [number, number][][][] = Array.from(
    { length: cols + 1 },
    () => [],
  );
  const trackFor = (g: number, [a, b]: [number, number]) => {
    const i = tracks[g].findIndex((t) =>
      t.every(([c, d]) => b + LANE <= c || d + LANE <= a),
    );
    return i < 0 ? tracks[g].length : i;
  };
  for (const p of plans) {
    if (!p.gutters.length) continue;
    const ends: number[] = [];
    for (const n of [p.s, p.t])
      if (n.right >= 0) ends.push(rightY[n.right], rightY[n.right] + h);
    if (p.gapA !== null) ends.push(p.laneA);
    if (p.gapB !== null) ends.push(p.laneB);
    const span: [number, number] = [Math.min(...ends), Math.max(...ends)];
    const room = (g: number, n: number) =>
      laneRoom(n, base(g), GUTTER_PAD, track);
    const cost = (g: number) =>
      room(g, Math.max(tracks[g].length, trackFor(g, span) + 1)) -
      room(g, tracks[g].length);
    let g = p.gutters[0];
    for (const other of p.gutters) if (cost(other) < cost(g)) g = other;
    const i = trackFor(g, span);
    if (i === tracks[g].length) tracks[g].push([]);
    tracks[g][i].push(span);
    p.gutters = [g];
    p.laneG = i;
  }

  // Columns: each gutter as wide as its tracks need; room to spare goes to the cards, then to the outside cards.
  const gutterW = tracks.map((t, g) =>
    laneRoom(t.length, base(g), GUTTER_PAD, track),
  );
  const fixed = gutterW.reduce((a, b) => a + b, 0) + (hasRight ? EDGE : 0);
  const least =
    fixed + cols * spec.card.min + (hasRight ? spec.outside.min : 0);
  if (least > width && !force) return null;
  let spare = Math.max(0, width - least);
  const cw = Math.min(spec.card.max, spec.card.min + Math.floor(spare / cols));
  spare -= cols * (cw - spec.card.min);
  const ow = Math.min(spec.outside.max, spec.outside.min + spare);
  const colX: number[] = [];
  let x = gutterW[0];
  for (let c = 0; c < cols; c++) {
    colX.push(x);
    x += cw + gutterW[c + 1];
  }
  const rightX = x;
  const needed = hasRight ? rightX + ow + EDGE : x;
  for (const p of plans)
    if (p.gutters.length) {
      const g = p.gutters[0];
      const left = g === 0 ? 0 : colX[g - 1] + cw;
      p.laneG =
        left +
        Math.round((gutterW[g] - (tracks[g].length - 1) * track) / 2) +
        p.laneG * track;
    }

  // Cards and frames.
  const cards: MapCard[] = [];
  const put = (id: string, item: Item, box: Box) => {
    const { family: _family, ...rest } = item;
    cards.push({ ...rest, ...box });
    nodes.get(id)!.box = box;
  };
  for (const [id, c] of cells)
    put(id, c.item, {
      x: colX[c.col],
      y: rowY[c.row],
      w: c.item.outside ? Math.min(spec.outside.max, cw - 10) : cw,
      h,
    });
  spec.right.forEach((item, i) =>
    put(item.id, item, { x: rightX, y: rightY[i], w: ow, h }),
  );
  const frames: MapFrame[] = frameRows.map((f) => {
    const [top, bottom] = frameY.get(f.id)!;
    const frame = {
      id: f.id,
      x: colX[0] - FRAME_SIDE,
      y: top,
      w: colX[cols - 1] + cw + 2 * FRAME_SIDE - colX[0],
      h: bottom - top,
      label: f.label,
    };
    nodes.get(f.id)!.box = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
    return frame;
  });

  // Ports: spread along an edge, ordered by where the other end is.
  const ports = new Map<
    string,
    { plan: Plan; end: 's' | 't'; toward: number }[]
  >();
  const along = (n: Node) => (n.col0 + n.col1) / 2;
  for (const p of plans) {
    if (p.straight) continue;
    const add = (n: Node, side: string, end: 's' | 't', other: Node) => {
      const k = `${n.id}|${side}`;
      const list = ports.get(k) ?? [];
      list.push({
        plan: p,
        end,
        toward: n.right >= 0 ? other.row0 : along(other),
      });
      ports.set(k, list);
    };
    add(p.s, p.s.right >= 0 ? 'left' : 'bottom', 's', p.t);
    add(p.t, p.t.right >= 0 ? 'left' : 'top', 't', p.s);
  }
  const at = new Map<string, number>();
  for (const [k, list] of ports) {
    list.sort((a, b) => a.toward - b.toward || a.plan.index - b.plan.index);
    const left = k.endsWith('|left');
    list.forEach((u, i) => {
      const b = (u.end === 's' ? u.plan.s : u.plan.t).box;
      at.set(
        `${u.plan.index}${u.end}`,
        left
          ? b.y + spread(i, list.length, b.h)
          : b.x + spread(i, list.length, b.w),
      );
    });
  }

  // Labels stack at their spot in plan order.
  const offsets = new Map<string, number>();
  const labelBox = (
    p: Plan,
    spot: Spot,
    anchor: number,
  ): { lx: number; ly: number; lw: number; lh: number } => {
    const n = spot.node.box;
    const lh = labelHeight(p.edge.label, LABEL_W);
    const k = `${spotKey(spot)}\n${spot.key}`;
    const offset = offsets.get(k) ?? 0;
    offsets.set(k, offset + lh + LABEL_GAP);
    const lx =
      LABEL_W >= n.w
        ? n.x + n.w / 2
        : Math.min(
            Math.max(anchor, n.x + LABEL_W / 2),
            n.x + n.w - LABEL_W / 2,
          );
    const top =
      spot.side === 'top'
        ? n.y - LABEL_GAP - offset - lh
        : n.y + n.h + LABEL_GAP + offset;
    return { lx, ly: top + 9, lw: LABEL_W, lh };
  };

  const arrows: MapArrow[] = plans.map((p) => {
    const s = p.s.box;
    const t = p.t.box;
    let d: string;
    let label: { lx: number; ly: number; lw: number; lh: number };
    if (p.straight === 'side') {
      const ltr = s.x < t.x;
      const yy = s.y + (ltr ? SIDE_UPPER : SIDE_LOWER);
      const x1 = ltr ? s.x + s.w : s.x;
      const x2 = ltr ? t.x : t.x + t.w;
      const back = ltr ? -8 : 8;
      d = `M ${x1} ${yy} H ${x2} M ${x2 + back} ${yy - 5} L ${x2} ${yy} L ${x2 + back} ${yy + 5}`;
      const lw = Math.abs(x2 - x1) - 8;
      const lh = labelHeight(p.edge.label, lw);
      const top = ltr ? yy - 3 - lh : yy + 3;
      label = { lx: (x1 + x2) / 2, ly: top + 9, lw, lh };
    } else if (p.straight) {
      const down = p.straight === 'down';
      const xx = s.x + Math.round(((down ? 1 : 2) * s.w) / 3);
      const y1 = down ? s.y + s.h : s.y;
      const y2 = down ? t.y : t.y + t.h;
      const back = down ? -8 : 8;
      d = `M ${xx} ${y1} V ${y2} M ${xx - 5} ${y2 + back} L ${xx} ${y2} L ${xx + 5} ${y2 + back}`;
      label = labelBox(p, spotsOf(p)[0], xx);
    } else {
      const pts: [number, number][] = [];
      const sp = at.get(`${p.index}s`)!;
      const tp = at.get(`${p.index}t`)!;
      let head: string;
      if (p.s.right >= 0) pts.push([s.x, sp], [p.laneG, sp]);
      else pts.push([sp, s.y + s.h]);
      if (p.gapA !== null) pts.push([pts[pts.length - 1][0], p.laneA]);
      if (p.t.right >= 0) {
        pts.push([p.laneG, pts[pts.length - 1][1]], [p.laneG, tp], [t.x, tp]);
        head = ` M ${t.x - 8} ${tp - 5} L ${t.x} ${tp} L ${t.x - 8} ${tp + 5}`;
      } else {
        if (p.gutters.length && p.s.right < 0)
          pts.push([p.laneG, pts[pts.length - 1][1]]);
        if (p.gapB !== null) pts.push([pts[pts.length - 1][0], p.laneB]);
        pts.push([tp, pts[pts.length - 1][1]], [tp, t.y]);
        head = ` M ${tp - 5} ${t.y - 8} L ${tp} ${t.y} L ${tp + 5} ${t.y - 8}`;
      }
      const route = pts.filter(
        (q, i) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1],
      );
      d = `M ${route[0][0]} ${route[0][1]}`;
      for (let i = 1; i < route.length; i++)
        d +=
          route[i][1] === route[i - 1][1]
            ? ` H ${route[i][0]}`
            : ` V ${route[i][1]}`;
      d += head;
      const [entry, exit] = spotsOf(p);
      const atExit = !spec.overview && spec.selected === p.t.id;
      label = atExit
        ? labelBox(p, exit, p.s.right >= 0 ? s.x + s.w / 2 : route[0][0])
        : labelBox(p, entry, p.t.right >= 0 ? t.x + t.w / 2 : tp);
    }
    return {
      key: `${p.edge.from}|${p.edge.to}|${p.edge.kind}|${p.edge.text}`,
      d,
      kind: p.edge.kind,
      hot: false,
      label: p.edge.label,
      ...label,
      aria: p.edge.aria,
    };
  });

  // Labels stay inside the map.
  const mapW = Math.max(width, needed);
  for (const a of arrows)
    a.lx = Math.min(Math.max(a.lx, a.lw / 2), mapW - a.lw / 2);

  const lowest = Math.max(
    gapTop[rows],
    ...cards.map((c) => c.y + c.h),
    ...frames.map((f) => f.y + f.h),
  );
  return {
    cards,
    frames,
    arrows,
    width: mapW,
    height: Math.max(
      lowest + MARGIN,
      gapTop[rows] + gapH[rows],
      ...arrows.map((a) => a.ly - 9 + a.lh + EDGE),
    ),
  };
}

/**
 * Tries the most columns first, down to `least`, then `least` with the gutter tracks closer together; that last try
 * is placed even when it is wider than `width`.
 */
function fitGrid(spec: GridSpec, width: number, least: number): MapLayout {
  const most = Math.max(least, ...spec.bands.map((b) => b.items.length));
  for (let cols = most; cols >= least; cols--) {
    const got = placeGrid(spec, cols, width, false);
    if (got) return got;
  }
  return placeGrid(spec, least, width, true, TIGHT_LANE)!;
}

const byLine = (a: SystemLine, b: SystemLine) => {
  for (const k of ['kind', 'from', 'to', 'text'] as const)
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return 0;
};

function overview(env: SystemEnvironment, width: number): MapLayout {
  const groups = [...env.groups].sort();
  const count = new Map<string, number>();
  const groupOf = new Map<string, string>();
  for (const r of env.resources) {
    count.set(r.group, (count.get(r.group) ?? 0) + 1);
    groupOf.set(r.key, r.group);
  }
  const kind = kindOf(GROUP_TYPE);
  const items: Item[] = groups.map((g) => ({
    id: groupId(g),
    name: g,
    sub: plural(count.get(g) ?? 0, 'resource', 'resources'),
    kindKey: GROUP_TYPE,
    outside: false,
    opens: true,
    family: kind.family,
  }));

  const crossing = new Map<
    string,
    { from: string; to: string; texts: Map<string, number> }
  >();
  for (const l of [...env.lines].sort(byLine)) {
    const a = groupOf.get(l.from);
    const b = groupOf.get(l.to);
    if (a === undefined || b === undefined || a === b) continue;
    const k = `${a}\n${b}`;
    const c = crossing.get(k) ?? {
      from: a,
      to: b,
      texts: new Map<string, number>(),
    };
    c.texts.set(l.text, (c.texts.get(l.text) ?? 0) + 1);
    crossing.set(k, c);
  }
  const edges: Edge[] = [...crossing.values()]
    .sort((p, q) =>
      p.from === q.from ? (p.to < q.to ? -1 : 1) : p.from < q.from ? -1 : 1,
    )
    .map((c) => {
      const label = [...c.texts]
        .map(([t, n]) => (n > 1 ? `${n} × ${t}` : t))
        .join(', ');
      return {
        from: groupId(c.from),
        to: groupId(c.to),
        kind: 'between-groups',
        text: '',
        label,
        aria: `${c.from} to ${c.to}: ${label}`,
      };
    });
  return fitGrid(
    {
      bands: [{ items }],
      right: [],
      edges,
      h: GROUP_CARD.h,
      card: GROUP_CARD,
      outside: GROUP_CARD,
      gutter: GROUP_GAP,
      overview: true,
      selected: null,
    },
    width,
    1,
  );
}

function resourceItem(r: SystemResource, outside: boolean): Item {
  const k = kindOf(r.type);
  return {
    id: r.key,
    name: r.name,
    sub: outside ? `${k.label} · in ${r.group}` : k.label,
    kindKey: r.type,
    outside,
    opens: !outside && r.parts.length > 0,
    family: k.family,
  };
}

function groupLevel(
  env: SystemEnvironment,
  group: string,
  width: number,
  expanded: ReadonlySet<string>,
  selected: string | null,
): MapLayout {
  const byKey = new Map(env.resources.map((r) => [r.key, r]));
  const mine = env.resources.filter((r) => r.group === group);
  const inGroup = new Set(mine.map((r) => r.key));
  const lines = env.lines
    .filter(
      (l) =>
        byKey.has(l.from) &&
        byKey.has(l.to) &&
        (inGroup.has(l.from) || inGroup.has(l.to)),
    )
    .sort(byLine);

  // Hosts: resources others in this group run in.
  const hostOf = new Map<string, string>();
  for (const l of lines)
    if (
      l.kind === 'runs-in' &&
      inGroup.has(l.from) &&
      inGroup.has(l.to) &&
      !hostOf.has(l.from)
    )
      hostOf.set(l.from, l.to);
  const hosts = new Set([...hostOf.values()].filter((h) => !hostOf.has(h)));
  for (const [m, h] of hostOf)
    if (!hosts.has(h) || hosts.has(m)) hostOf.delete(m);

  // Bundles: in a big group, a type with four or more resources outside frames.
  const loose = mine.filter((r) => !hosts.has(r.key) && !hostOf.has(r.key));
  const bundleOf = new Map<string, string>();
  const bundles: Item[] = [];
  if (mine.length > 12) {
    const byType = new Map<string, SystemResource[]>();
    for (const r of loose)
      byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
    for (const [type, rs] of byType) {
      if (rs.length < 4 || expanded.has(type)) continue;
      const id = `bundle:${type}`;
      for (const r of rs) bundleOf.set(r.key, id);
      const k = kindOf(type);
      bundles.push({
        id,
        name: kindCount(rs.length, type),
        sub: k.label,
        kindKey: type,
        outside: false,
        opens: false,
        bundle: { kind: type, count: rs.length },
        family: k.family,
      });
    }
  }

  const bands: Band[] = [...hosts]
    .map((h) => resourceItem(byKey.get(h)!, false))
    .sort(byFamilyThenName)
    .map((host) => {
      const members = mine
        .filter((r) => hostOf.get(r.key) === host.id)
        .map((r) => resourceItem(r, false))
        .sort(byFamilyThenName);
      return {
        items: members,
        frame: {
          id: host.id,
          label: `${host.name} · ${host.sub} · ${plural(members.length, 'app runs', 'apps run')} in it`,
        },
      };
    });
  bands.push({
    items: [
      ...loose
        .filter((r) => !bundleOf.has(r.key))
        .map((r) => resourceItem(r, false)),
      ...bundles,
    ].sort(byFamilyThenName),
  });
  const outsideKeys = new Set(
    lines.flatMap((l) => [l.from, l.to]).filter((k) => !inGroup.has(k)),
  );
  const outside = [...outsideKeys]
    .map((k) => resourceItem(byKey.get(k)!, true))
    .sort(byFamilyThenName);
  const wide = width >= RIGHT_COLUMN_FROM;
  if (!wide) bands.push({ items: outside });

  const nodeOf = (k: string) => bundleOf.get(k) ?? k;
  const nameOf = (id: string) =>
    byKey.get(id)?.name ?? bundles.find((b) => b.id === id)?.name ?? id;
  const edges = new Map<string, Edge>();
  for (const l of lines) {
    if (l.kind === 'runs-in' && hostOf.get(l.from) === l.to) continue;
    const from = nodeOf(l.from);
    const to = nodeOf(l.to);
    if (from === to) continue;
    const a = nameOf(from);
    const b = nameOf(to);
    const aria =
      l.kind === 'may'
        ? `${a} may use ${b} as ${l.text}`
        : l.kind === 'runs-in'
          ? `${a} runs in ${b}`
          : `${a} ${l.text} ${b}`;
    const edge: Edge = {
      from,
      to,
      kind: l.kind,
      text: l.text,
      label: l.text,
      aria,
    };
    edges.set(`${from}|${to}|${l.kind}|${l.text}`, edge);
  }
  return fitGrid(
    {
      bands,
      right: wide ? outside : [],
      edges: [...edges.values()],
      h: RESOURCE_CARD.h,
      card: {
        min: width < SMALL_FROM ? SMALL_CARD : RESOURCE_CARD.min,
        max: RESOURCE_CARD.max,
      },
      outside: OUTSIDE_CARD,
      gutter: { min: GUTTER, max: GUTTER },
      overview: false,
      selected,
    },
    width,
    2,
  );
}

function resourceLevel(r: SystemResource, width: number): MapLayout {
  const flat: { part: SystemPart; id: string; parent: SystemPart | null }[] =
    [];
  const walk = (
    parts: SystemPart[],
    prefix: string,
    parent: SystemPart | null,
  ) =>
    parts.forEach((part, i) => {
      const id = `${r.key}#${prefix}${i}`;
      flat.push({ part, id, parent });
      walk(part.parts, `${prefix}${i}.`, part);
    });
  walk(r.parts, '', null);

  const gap = { x: 32, y: 52 };
  const pad = { x: 24, top: 56, bottom: 32 };
  const cols = Math.max(
    2,
    Math.floor(
      (width - 2 * MARGIN - 2 * pad.x + gap.x) / (PART_CARD.w + gap.x),
    ),
  );
  const x0 = MARGIN + pad.x;
  const y0 = MARGIN + pad.top;
  const cards: MapCard[] = flat.map(({ part, id, parent }, i) => {
    const label = kindOf(part.kind).label;
    return {
      id,
      x: x0 + (i % cols) * (PART_CARD.w + gap.x),
      y: y0 + Math.floor(i / cols) * (PART_CARD.h + gap.y),
      w: PART_CARD.w,
      h: PART_CARD.h,
      name: part.name,
      sub: parent ? `${label} · in ${parent.name}` : label,
      kindKey: part.kind,
      outside: false,
      opens: false,
    };
  });
  const rows = Math.ceil(flat.length / cols);
  const used =
    Math.min(cols, Math.max(flat.length, 1)) * (PART_CARD.w + gap.x) - gap.x;
  const n = flat.length;
  const frame: MapFrame = {
    id: null,
    x: MARGIN,
    y: MARGIN,
    w: Math.max(width - 2 * MARGIN, used + 2 * pad.x),
    h:
      pad.top + rows * PART_CARD.h + Math.max(rows - 1, 0) * gap.y + pad.bottom,
    label: `${r.name.toUpperCase()} · ${n} ${n === 1 ? 'PART THAT WAS' : 'PARTS THAT WERE'} READ`,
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
 * The cards, frames and arrows of one level at `width`. `selected` (a card or frame id) makes its arrows hot;
 * `expanded` holds the types whose bundle is shown one card per resource. The same input gives the same layout.
 */
export function layoutMap(
  env: SystemEnvironment,
  level: Level,
  selected: string | null,
  width: number,
  expanded: ReadonlySet<string>,
): MapLayout {
  let layout: MapLayout;
  if (level.group === null) layout = overview(env, width);
  else if (level.resource !== null) {
    const r = env.resources.find((x) => x.key === level.resource);
    layout = r
      ? resourceLevel(r, width)
      : { cards: [], frames: [], arrows: [], width, height: 2 * MARGIN };
  } else layout = groupLevel(env, level.group, width, expanded, selected);
  for (const a of layout.arrows) {
    const [from, to] = a.key.split('|');
    a.hot = selected !== null && (selected === from || selected === to);
  }
  return layout;
}
