import {
  BRAIN_PAGE_TYPES,
  type BrainBook,
  type BrainPageRow,
  type BrainPageType,
} from '../../../../shared/brain';
import { TYPE_LABELS } from '../brainTree';
import { partColumns, type PartInput } from './parts';

/** At most this many pages are drawn; a bigger brain shows its most linked pages. */
const SKY_MAX_STARS = 2000;

/** At most this many repositories stand in the middle; `Sky.moreParts` counts the rest. */
const MAX_PARTS = 8;
/** From one card to the next, in card units: columns, and rows inside a column. */
const COLUMN_STEP = 188;
const ROW_STEP = 74;
/** More cards than this above each other do not fit a small window. */
const MAX_ROWS = 4;

/** The ring of chapters around the parts: never closer to the middle than this, and this much room between two. */
const RING_RADIUS = 84;
const RING_GAP = 14;
/** How far each chapter of the ring lies above or below the middle, in turn, so the ring looks less drawn. */
const RING_RISE = [6, -5, 8, -4, 3];

/** A star's colour by page type on the dark page: light, drawn as light added to the background. */
export const SKY_TYPE_COLOR: Record<BrainPageType, string> = {
  shellieProject: '#f2f5ff',
  shellieRepository: '#6fb1ff',
  subject: '#5fe0c2',
  account: '#f2f5ff',
  scope: '#b79bff',
  component: '#6fb1ff',
  shellieService: '#4fd3ea',
  shellieSystem: '#8f9cff',
  glossary: '#9fb0c8',
  decision: '#ffc45c',
  meeting: '#ff86b8',
  lesson: '#ff9a6b',
  way: '#a9dc6c',
  digest: '#9fb0c8',
  other: '#9fb0c8',
};

/** The same types on the light page: deep colours, drawn as ink over the background. */
export const SKY_TYPE_COLOR_LIGHT: Record<BrainPageType, string> = {
  shellieProject: '#3b4252',
  shellieRepository: '#0b6fd1',
  subject: '#0b8f76',
  account: '#3b4252',
  scope: '#6a45d6',
  component: '#0b6fd1',
  shellieService: '#00788f',
  shellieSystem: '#4653c4',
  glossary: '#5c6b82',
  decision: '#b87400',
  meeting: '#c8286f',
  lesson: '#cf5a1e',
  way: '#4b8512',
  digest: '#5c6b82',
  other: '#5c6b82',
};

/** One page as a star. */
type Star = {
  path: string;
  title: string;
  type: BrainPageType;
  /** Index into `Sky.clusters`. */
  cluster: number;
  x: number;
  y: number;
  z: number;
  /** Bigger the more pages and parts it is linked with. */
  size: number;
  /** Brighter the more recently updated, a little more when a person verified it. */
  bright: number;
  /** Days since `last_updated`; `UNDATED_DAYS` without one. */
  ageDays: number;
  isNew: boolean;
  /** The stars it is linked with, either way, each once. */
  links: number[];
  /** The parts it is about or linked with, as indexes into `Sky.parts`, each once. */
  parts: number[];
};

/** A repository of the project, as a card in the middle of the sky. */
export type SkyPart = {
  path: string;
  title: string;
  summary: string;
  role: PartInput['role'];
  /** Another part gets data from it or depends on it. */
  needed: boolean;
  /** The stars it is linked with, each once. */
  links: number[];
  /** The card's centre from the middle of the sky, in card units, y down. */
  at: { x: number; y: number };
};

/** A chapter (or, without a book, a page type) as a place in space. */
type Cluster = {
  title: string;
  /** The chapter's number from 1; 0 for a cluster that has none. */
  number: number;
  x: number;
  y: number;
  z: number;
  r: number;
};

export type Sky = {
  stars: Star[];
  /** Each linked pair once, as star indexes. */
  links: [number, number][];
  /**
   * The lines a chapter is drawn with at rest: per cluster a spanning set of its own links, shortest first, so it
   * reads as a constellation. At most one fewer than its stars; none for a chapter without links inside it.
   */
  innerLinks: [number, number][];
  clusters: Cluster[];
  /** The repositories shown, by column from the left and down each column. */
  parts: SkyPart[];
  /** Each linked pair of parts once, as part indexes. */
  partLinks: [number, number][];
  /** Repositories there was no room for. */
  moreParts: number;
  /** All pages, drawn or not. */
  total: number;
  /** What the repository and project pages add to the figures, as they are no stars; absent without such pages. */
  apart?: { links: number; ages: number[] };
};

const DAY = 864e5;
/** A page without a date counts as this old. */
const UNDATED_DAYS = 200;
const GOLDEN_ANGLE = 2.399963;
const BACK_OF_BOOK = 'Back of the book';

/** A small seeded generator (mulberry32), so the same brain always gives the same sky. */
function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pairs of pages, each once whichever way it points, without a page paired with itself or one that is gone. */
function distinctPairs(
  rows: BrainPageRow[],
  linksOf: (row: BrainPageRow) => string[],
): [string, string][] {
  const known = new Set(rows.map((r) => r.path));
  const pairs = new Map<string, [string, string]>();
  for (const r of rows)
    for (const other of linksOf(r)) {
      if (other === r.path || !known.has(other)) continue;
      const pair: [string, string] =
        other < r.path ? [other, r.path] : [r.path, other];
      pairs.set(pair.join('\n'), pair);
    }
  return [...pairs.values()];
}

/** How many of `pairs` each path is in. */
function countByPath(pairs: [string, string][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pair of pairs)
    for (const path of pair) counts.set(path, (counts.get(path) ?? 0) + 1);
  return counts;
}

function ageInDays(row: BrainPageRow, today: number): number {
  const time = row.lastUpdated ? Date.parse(row.lastUpdated) : NaN;
  return Number.isNaN(time)
    ? UNDATED_DAYS
    : Math.max(0, Math.round((today - time) / DAY));
}

type PartRow = BrainPageRow & {
  repository: NonNullable<BrainPageRow['repository']>;
};

const isPart = (row: BrainPageRow): row is PartRow => row.repository !== null;

/** What the project works on comes first; a repository nobody gave a role comes last. */
const roleRank = (role: PartInput['role']) =>
  role === 'work' ? 0 : role === null ? 2 : 1;

/** A column as card columns side by side, filled in order and as even in height as possible; none when empty. */
function cardColumns(column: string[]): string[][] {
  const count = Math.ceil(column.length / MAX_ROWS);
  const out: string[][] = [];
  let from = 0;
  for (let c = 0; c < count; c++) {
    const to = from + Math.ceil((column.length - from) / (count - c));
    out.push(column.slice(from, to));
    from = to;
  }
  return out;
}

/**
 * The parts to show and where their cards stand, by column. A column without parts takes no room, so the cards stay
 * around the middle.
 */
function placeParts(
  rows: PartRow[],
  lines: ReadonlyMap<string, number>,
): SkyPart[] {
  const of = (row: PartRow) => lines.get(row.path) ?? 0;
  const shown = [...rows]
    .sort(
      (a, b) =>
        roleRank(a.repository.role) - roleRank(b.repository.role) ||
        of(b) - of(a) ||
        a.title.localeCompare(b.title) ||
        (a.path < b.path ? -1 : 1),
    )
    .slice(0, MAX_PARTS);
  const byPath = new Map(shown.map((r) => [r.path, r]));
  const { left, middle, right } = partColumns(
    shown.map((r) => ({ path: r.path, ...r.repository })),
    lines,
  );
  const columns = [left, middle, right].flatMap(cardColumns);
  return columns.flatMap((column, c) =>
    column.map((path, k) => {
      const row = byPath.get(path)!;
      return {
        path,
        title: row.title,
        summary: row.summary,
        role: row.repository.role,
        needed: middle.includes(path),
        links: [],
        at: {
          x: (c - (columns.length - 1) / 2) * COLUMN_STEP,
          y: (k - (column.length - 1) / 2) * ROW_STEP,
        },
      };
    }),
  );
}

/** The radius at which clusters of these sizes, evenly spread, keep clear of the middle and of each other. */
function ringRadius(sizes: number[]): number {
  let radius = RING_RADIUS + Math.max(0, ...sizes);
  sizes.forEach((a, i) => {
    for (let j = i + 1; j < sizes.length; j++) {
      const chord = 2 * Math.sin((Math.PI * (j - i)) / sizes.length);
      radius = Math.max(radius, (a + sizes[j] + RING_GAP) / chord);
    }
  });
  return radius;
}

/** The links in page text and the ages of the pages that are no stars, so the figures still count them. */
function apartFigures(
  rows: BrainPageRow[],
  apart: BrainPageRow[],
  stars: ReadonlyMap<string, number>,
  today: number,
): NonNullable<Sky['apart']> {
  const paths = new Set(apart.map((r) => r.path));
  const counted = distinctPairs(rows, (r) => r.linkedFrom).filter(
    (pair) =>
      pair.some((path) => paths.has(path)) &&
      pair.every((path) => paths.has(path) || stars.has(path)),
  );
  return {
    links: counted.length,
    ages: apart.map((r) => ageInDays(r, today)),
  };
}

/**
 * A brain as a sky. A cluster per chapter of the book, in the book's order along a slow helix, so a place in space
 * is a place in the book; the pages no chapter lists form "Back of the book". Without a book, a cluster per page
 * type. Inside a cluster the most linked pages sit near the middle. Over `max` pages the most linked are kept
 * (ties by title), counted on the whole brain.
 *
 * Repository pages are no stars: they are the parts in the middle, and the clusters then lie on a ring around them,
 * still in the book's order. The project page is neither.
 */
export function skyLayout(
  rows: BrainPageRow[],
  book: BrainBook | null,
  newPaths: ReadonlySet<string>,
  today: number,
  max = SKY_MAX_STARS,
): Sky {
  const partRows = rows.filter(isPart);
  const apart = rows.filter((r) => isPart(r) || r.type === 'shellieProject');
  const drawn = rows.filter((r) => r.type !== 'shellieProject');
  const pages = drawn.filter((r) => !isPart(r));
  // Links in page text, what a page says it is about, and relations between repositories.
  const pairs = distinctPairs(drawn, (r) => [
    ...r.linkedFrom,
    ...r.repositories,
    ...(r.repository?.relations.map((x) => x.to) ?? []),
  ]);
  const degreeOf = countByPath(pairs);
  const kept =
    pages.length <= max
      ? pages
      : [...pages]
          .sort(
            (a, b) =>
              (degreeOf.get(b.path) ?? 0) - (degreeOf.get(a.path) ?? 0) ||
              a.title.localeCompare(b.title),
          )
          .slice(0, max);
  const index = new Map(kept.map((r, i) => [r.path, i]));
  const partPaths = new Set(partRows.map((r) => r.path));
  const parts = placeParts(
    partRows,
    // Lines to a page that is not drawn do not count.
    countByPath(
      pairs.filter((pair) =>
        pair.every((path) => index.has(path) || partPaths.has(path)),
      ),
    ),
  );
  const partIndex = new Map(parts.map((part, i) => [part.path, i]));
  const links: [number, number][] = [];
  const partLinks: [number, number][] = [];
  const linked: number[][] = kept.map(() => []);
  const partsOf: number[][] = kept.map(() => []);
  for (const [a, b] of pairs) {
    const ia = index.get(a);
    const ib = index.get(b);
    const pa = partIndex.get(a);
    const pb = partIndex.get(b);
    if (ia !== undefined && ib !== undefined) {
      links.push([ia, ib]);
      linked[ia].push(ib);
      linked[ib].push(ia);
    } else if (pa !== undefined && pb !== undefined) {
      partLinks.push([pa, pb]);
    } else {
      const star = ia ?? ib;
      const part = pa ?? pb;
      if (star === undefined || part === undefined) continue;
      partsOf[star].push(part);
      parts[part].links.push(star);
    }
  }
  const middle = {
    parts,
    partLinks,
    moreParts: partRows.length - parts.length,
    total: rows.length,
    ...(apart.length > 0 && {
      apart: apartFigures(rows, apart, index, today),
    }),
  };

  // Which cluster each star is in, and the clusters' names.
  const clusterOf = kept.map(() => -1);
  let named: { title: string; number: number }[] = [];
  if (book) {
    book.chapters.forEach((chapter, c) => {
      named.push({ title: chapter.title, number: c + 1 });
      for (const path of chapter.pages) {
        const i = index.get(path);
        if (i !== undefined && clusterOf[i] < 0) clusterOf[i] = c;
      }
    });
    if (clusterOf.includes(-1)) {
      named.push({ title: BACK_OF_BOOK, number: 0 });
      clusterOf.forEach((c, i) => {
        if (c < 0) clusterOf[i] = named.length - 1;
      });
    }
  } else {
    for (const type of BRAIN_PAGE_TYPES) {
      if (!kept.some((r) => r.type === type)) continue;
      named.push({ title: TYPE_LABELS[type], number: 0 });
      kept.forEach((r, i) => {
        if (r.type === type) clusterOf[i] = named.length - 1;
      });
    }
  }
  if (kept.length === 0)
    return { stars: [], links: [], innerLinks: [], clusters: [], ...middle };

  let members: number[][] = named.map(() => []);
  clusterOf.forEach((c, i) => members[c].push(i));
  if (parts.length > 0) {
    // A chapter that only lists repository pages has no stars left: it would be a gap in the ring.
    named = named.filter((_, c) => members[c].length > 0);
    members = members.filter((ids) => ids.length > 0);
    members.forEach((ids, c) => ids.forEach((i) => (clusterOf[i] = c)));
  }
  const n = named.length;
  const wide = n > 5;
  const sizes = members.map((ids) => 7 + Math.sqrt(ids.length) * 4.2);
  const ring = parts.length > 0 ? ringRadius(sizes) : 0;
  const clusters: Cluster[] = named.map((name, i) => {
    if (parts.length > 0) {
      const angle = (i / n) * 2 * Math.PI + 0.35;
      return {
        ...name,
        x: Math.cos(angle) * ring,
        y: RING_RISE[i % RING_RISE.length],
        z: Math.sin(angle) * ring,
        r: sizes[i],
      };
    }
    const angle = i * 0.95 - 0.6;
    const radius = wide ? 96 : 46;
    return {
      ...name,
      x: Math.cos(angle) * radius,
      y: (i - (n - 1) / 2) * (wide ? 11 : 8),
      z: Math.sin(angle) * radius,
      r: sizes[i],
    };
  });

  const degrees = linked.map((l, i) => l.length + partsOf[i].length);
  const maxDegree = Math.max(1, ...degrees);
  const random = seeded(kept.length * 31 + 5);
  const stars: Star[] = kept.map((r, i) => {
    const ageDays = ageInDays(r, today);
    return {
      path: r.path,
      title: r.title,
      type: r.type,
      cluster: clusterOf[i],
      x: 0,
      y: 0,
      z: 0,
      size: 6.5 + 9 * Math.sqrt(degrees[i] / maxDegree),
      bright: 0.32 + 0.68 * Math.exp(-ageDays / 70) + (r.verified ? 0.12 : 0),
      ageDays,
      isNew: newPaths.has(r.path),
      links: linked[i],
      parts: partsOf[i],
    };
  });
  members.forEach((ids, c) => {
    const cluster = clusters[c];
    ids.forEach((id, k) => {
      const star = stars[id];
      // A Fibonacci sphere: evenly spread, and no two stars in one place.
      const up = 1 - (2 * (k + 0.5)) / ids.length;
      const ring = Math.sqrt(1 - up * up);
      const turn = k * GOLDEN_ANGLE + c;
      const out =
        cluster.r *
        (0.25 + 0.75 * (1 - 0.7 * (degrees[id] / maxDegree))) *
        (0.75 + 0.25 * random());
      star.x = cluster.x + Math.cos(turn) * ring * out;
      star.y = cluster.y + up * out * 0.8;
      star.z = cluster.z + Math.sin(turn) * ring * out;
    });
  });
  return {
    stars,
    links,
    innerLinks: innerLinks(stars, links),
    clusters,
    ...middle,
  };
}

/** Per cluster the shortest links that join its stars without a loop (Kruskal). */
function innerLinks(
  stars: Star[],
  links: [number, number][],
): [number, number][] {
  const length = ([a, b]: [number, number]) =>
    Math.hypot(
      stars[a].x - stars[b].x,
      stars[a].y - stars[b].y,
      stars[a].z - stars[b].z,
    );
  const root = stars.map((_, i) => i);
  const find = (i: number): number =>
    root[i] === i ? i : (root[i] = find(root[i]));
  return links
    .filter(([a, b]) => stars[a].cluster === stars[b].cluster)
    .map((link) => ({ link, length: length(link) }))
    .sort((x, y) => x.length - y.length)
    .flatMap(({ link: [a, b] }) => {
      const [ra, rb] = [find(a), find(b)];
      if (ra === rb) return [];
      root[ra] = rb;
      return [[a, b] as [number, number]];
    });
}

/** The chapters a part's pages are in, with how many of its pages each has; only chapters that have some. */
export function partThreads(
  sky: Sky,
  part: number,
): { cluster: number; pages: number }[] {
  const counts = new Map<number, number>();
  for (const star of sky.parts[part]?.links ?? []) {
    const c = sky.stars[star].cluster;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => a - b)
    .map(([cluster, pages]) => ({ cluster, pages }));
}

/** The brain in two figures, for Read's sky preview: every page and link in page text, parts included. */
export function skyFacts(sky: Sky): { pages: number; links: number } {
  return {
    pages: sky.total,
    links: sky.links.length + (sky.apart?.links ?? 0),
  };
}

/**
 * The stars whose page matches `query` in its title, summary or type (any case), best first: a title that starts
 * with the query, then the most linked.
 */
export function skyMatches(
  rows: BrainPageRow[],
  sky: Sky,
  query: string,
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const starts = (i: number) =>
    sky.stars[i].title.toLowerCase().startsWith(q) ? 1 : 0;
  return sky.stars
    .map((s, i) => i)
    .filter((i) => {
      const s = sky.stars[i];
      const summary = byPath.get(s.path)?.summary ?? '';
      return `${s.title}\n${summary}\n${s.type}`.toLowerCase().includes(q);
    })
    .sort(
      (a, b) =>
        starts(b) - starts(a) ||
        sky.stars[b].links.length - sky.stars[a].links.length ||
        sky.stars[a].title.localeCompare(sky.stars[b].title),
    );
}
