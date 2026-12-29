/** Where everything of the live view sits. Pure: it knows files, lines and boxes, and nothing of a project or the GPU. */

export type Rect = [x: number, z: number, w: number, h: number];

/** One file, tile or page: a sheet with lines of text on it. */
export type Sheet = {
  rect: Rect;
  /** Room around the lines, the height of a line, the width of a column, and the lines in it. */
  margin: number;
  pitch: number;
  column: number;
  rows: number;
  /** How high it lies. */
  lift: number;
};

/** A line may take so many characters before a sheet gets fewer columns. */
const FILE_WIDTH = 44;
const BIGGEST_LINE = 1.2;
/** The width of a character against the height of its line. */
export const CHAR = 0.4;

const lineage = (text: string): number => {
  let n = 0;
  for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) >>> 0;
  return n;
};

/** Puts `lines` lines on a sheet of this size, in as many columns as make them largest. */
export function sheetFor(
  rect: Rect,
  lines: number,
  o: { width?: number; biggest?: number; lift: number },
): Sheet {
  const [, , w, h] = rect;
  const margin = Math.min(w, h) * 0.035 + Math.min(0.03, Math.min(w, h) * 0.05);
  const [inW, inH] = [w - 2 * margin, h - 2 * margin];
  const n = Math.max(1, lines);
  let columns = 1;
  let pitch = 0;
  for (let k = 1; k <= 90; k++) {
    const p = Math.min(
      inW / (k * (o.width ?? FILE_WIDTH)),
      inH / Math.ceil(n / k),
      o.biggest ?? BIGGEST_LINE,
    );
    if (p > pitch) {
      pitch = p;
      columns = k;
    }
  }
  return {
    rect,
    margin,
    pitch,
    column: inW / columns,
    rows: Math.ceil(n / columns),
    lift: o.lift,
  };
}

/** Fills a box with one rectangle per weight, as square as it can. The order of `items` breaks ties, so it is stable. */
export function squarify<T extends { weight: number }>(
  items: readonly T[],
  [x, z, w, h]: Rect,
  put: (item: T, rect: Rect) => void,
): void {
  const list = items.toSorted((a, b) => b.weight - a.weight);
  const total = list.reduce((n, i) => n + i.weight, 0);
  if (total <= 0 || w <= 0 || h <= 0) return;
  const k = (w * h) / total;
  let i = 0;
  while (i < list.length) {
    const side = Math.min(w, h);
    const first = i;
    let sum = 0;
    let worst = Infinity;
    // The largest and the smallest of a row are its first and its last: only they can be the least square.
    while (i < list.length) {
      const next = sum + list[i]!.weight * k;
      const thick = next / side;
      const ratio = (weight: number) => {
        const long = (weight * k) / thick;
        return Math.max(long / thick, thick / long);
      };
      const now = Math.max(ratio(list[first]!.weight), ratio(list[i]!.weight));
      if (now > worst) break;
      worst = now;
      sum = next;
      i++;
    }
    const thick = sum / side;
    let along = 0;
    for (const item of list.slice(first, i)) {
      const long = (item.weight * k) / thick;
      put(
        item,
        w <= h ? [x + along, z, long, thick] : [x, z + along, thick, long],
      );
      along += long;
    }
    if (w <= h) {
      z += thick;
      h -= thick;
    } else {
      x += thick;
      w -= thick;
    }
  }
}

export type FolderBox = {
  path: string;
  name: string;
  rect: Rect;
  depth: number;
};
type Node = {
  name: string;
  path: string;
  weight: number;
  folders: Map<string, Node>;
  files: { index: number; weight: number }[];
};

/** A block of code: a box per folder in the box of the one it is in, and a sheet per file. */
export function codeBlock(
  rect: Rect,
  files: readonly { path: string; lines: number }[],
): { folders: FolderBox[]; sheets: Sheet[] } {
  const root: Node = {
    name: '',
    path: '',
    weight: 0,
    folders: new Map(),
    files: [],
  };
  files.forEach((f, index) => {
    // A small file is still something to see.
    const weight = Math.max(12, f.lines + 5);
    const names = f.path.split('/');
    let at = root;
    at.weight += weight;
    for (const name of names.slice(0, -1)) {
      let next = at.folders.get(name);
      if (!next) {
        next = {
          name,
          path: at.path ? `${at.path}/${name}` : name,
          weight: 0,
          folders: new Map(),
          files: [],
        };
        at.folders.set(name, next);
      }
      at = next;
      at.weight += weight;
    }
    at.files.push({ index, weight });
  });
  const folders: FolderBox[] = [];
  const sheets: Sheet[] = [];
  const lay = (node: Node, box: Rect, depth: number) => {
    const [x, z, w, h] = box;
    folders.push({ path: node.path, name: node.name, rect: box, depth });
    const small = Math.min(w, h);
    const pad = Math.min(3, small * 0.025) + Math.min(0.12, small * 0.02);
    squarify<{ weight: number; node?: Node; index?: number }>(
      [
        ...[...node.folders.values()].map((n) => ({
          weight: n.weight,
          node: n,
        })),
        ...node.files,
      ],
      [x + pad, z + pad, w - 2 * pad, h - 2 * pad],
      (item, r) => {
        if (item.node) lay(item.node, r, depth + 1);
        else {
          const f = files[item.index!]!;
          sheets[item.index!] = sheetFor(r, f.lines, {
            lift: 1.5 + ((lineage(f.path) % 100) / 100) * 7,
          });
        }
      },
    );
  };
  lay(root, rect, 1);
  return { folders, sheets };
}

/** The top of the blocks; what is under them starts lower for larger ones. */
export const TOP = -330;
const GAP = 115;
const CARD: [number, number] = [160, 92];

export type Places = {
  blocks: Rect[];
  left: Rect[];
  right: Rect[];
  below: Rect;
  /** Where ways from the blocks to what is below run. */
  lane: number;
  x: [number, number];
  z: [number, number];
};

/** Blocks in the middle, cards left and right of them, and one piece below. */
export function places(o: {
  blocks: readonly { lines: number }[];
  left: number;
  right: number;
  below: [w: number, h: number];
}): Places {
  const n = o.blocks.length;
  // A row of many gets smaller blocks, so it stays a row somebody can take in.
  const shrink = n > 3 ? 3.2 / n : 1;
  const sizes = o.blocks.map(
    (b) => 235 * (Math.max(400, b.lines) / 2000) ** 0.12 * shrink,
  );
  const gap = GAP * Math.max(0.6, shrink);
  let x = 0;
  const blocks = sizes.map((s): Rect => {
    const r: Rect = [x, TOP, s, s * 0.9];
    x += s + gap;
    return r;
  });
  const width = Math.max(x - gap, 200);
  const scale = Math.min(1.5, Math.max(1, width / 600));
  const [w, h] = [CARD[0] * scale, CARD[1] * scale];
  const column = (at: number, count: number): Rect[] =>
    Array.from({ length: count }, (_, i) => [at, TOP + i * (h + 22), w, h]);
  const bottom = TOP + Math.max(180, ...sizes.map((s) => s * 0.9));
  const lane = bottom + 40;
  const below: Rect = [(width - o.below[0]) / 2, lane + 34, ...o.below];
  const left = column(-230 - w, o.left);
  const right = column(width + 120, o.right);
  return {
    blocks,
    left,
    right,
    below,
    lane,
    x: [
      Math.min(-230 - w, below[0]),
      Math.max(width + 120 + w, below[0] + below[2]),
    ],
    z: [TOP, below[1] + below[3]],
  };
}

export const CALENDAR = { day: [46, 27] as const, edge: 8 };
export const calendarSize = (weeks: number): [number, number] => [
  7 * CALENDAR.day[0] + 2 * CALENDAR.edge,
  weeks * CALENDAR.day[1] + 2 * CALENDAR.edge,
];

/** The place of each thing in its day, a week per row. `day`: from 0, the first day of the first week. */
export function calendarTiles(days: readonly number[]): Rect[] {
  const many = new Map<number, number>();
  for (const d of days) many.set(d, (many.get(d) ?? 0) + 1);
  const [dayW, dayH] = [CALENDAR.day[0] - 2.5, CALENDAR.day[1] - 2.5];
  const seen = new Map<number, number>();
  return days.map((d) => {
    const k = seen.get(d) ?? 0;
    seen.set(d, k + 1);
    // A day with very many gets smaller ones: a tile never leaves its day.
    let across = 11;
    while (Math.floor(dayH / ((dayW / across) * 0.5)) * across < many.get(d)!)
      across++;
    const w = dayW / across;
    return [
      CALENDAR.edge + (d % 7) * CALENDAR.day[0] + (k % across) * w + w * 0.03,
      CALENDAR.edge +
        Math.floor(d / 7) * CALENDAR.day[1] +
        Math.floor(k / across) * w * 0.5 +
        w * 0.03,
      w * 0.94,
      w * 0.44,
    ];
  });
}
