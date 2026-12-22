import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { RepositoryRole } from '../../../../shared/projectPages';
import { cardTitles } from '../sky/cardTitles';
import { partColumns } from '../sky/parts';
import type { Link } from './partLinks';
import { RELATION_PHRASE, type Relation } from './partWords';

/** A part as its card on the map shows it. */
export type MapPart = {
  /** Its page path: the key. */
  path: string;
  name: string;
  /** One line: what it does. */
  line: string;
  role: RepositoryRole | null;
  /** Its one flag in words, or null. */
  flag: string | null;
};

/** Above this many parts the columns scroll as one. */
export const MANY_PARTS = 12;

/** A line that only looks at the other part is dashed; one it needs to work is solid. */
const LOOKS: ReadonlySet<Relation> = new Set([
  'usesRepositoryAsReference',
  'showsHowToUseRepository',
]);

type Column = {
  key: 'left' | 'middle' | 'right';
  title: string;
  paths: string[];
};

/** The map's columns, each with its heading; empty ones are left out. */
function columnsOf(
  parts: readonly MapPart[],
  links: readonly Link[],
): Column[] {
  const counts = new Map<string, number>();
  for (const l of links)
    for (const p of [l.from, l.to]) counts.set(p, (counts.get(p) ?? 0) + 1);
  const { left, middle, right } = partColumns(
    parts.map((p) => ({
      path: p.path,
      role: p.role,
      relations: links
        .filter((l) => l.from === p.path)
        .map((l) => ({ kind: l.relation, to: l.to })),
    })),
    counts,
  );
  const columns: Column[] = [
    {
      key: 'left',
      title: links.length ? 'People use these' : 'We work on these',
      paths: left,
    },
    { key: 'middle', title: 'These do the work behind them', paths: middle },
    { key: 'right', title: 'We look things up in these', paths: right },
  ];
  return columns.filter((c) => c.paths.length > 0);
}

/** The parts in the map's order: column by column, top to bottom. */
export const mapOrder = (
  parts: readonly MapPart[],
  links: readonly Link[],
): string[] => columnsOf(parts, links).flatMap((c) => c.paths);

/**
 * The lines drawn for the chosen part: those that touch it, one per pair of parts. Of two relations between a pair
 * the one that is not a looks one wins (so the line is solid), else the first.
 */
export function pairLinks(
  links: readonly Link[],
  chosen: string | null,
): Link[] {
  if (chosen === null) return [];
  const byPair = new Map<string, Link>();
  for (const l of links) {
    if (l.from !== chosen && l.to !== chosen) continue;
    const key = [l.from, l.to].sort().join('\n');
    const was = byPair.get(key);
    if (!was || (LOOKS.has(was.relation) && !LOOKS.has(l.relation)))
      byPair.set(key, l);
  }
  return [...byPair.values()];
}

/** How a part relates to the chosen one, in words ("web gets its data from it"), or null when it does not. */
export function relationTag(
  links: readonly Link[],
  chosen: string | null,
  path: string,
  nameOf: (path: string) => string,
): string | null {
  if (chosen === null || path === chosen) return null;
  const link = pairLinks(
    links.filter((l) => l.from === path || l.to === path),
    chosen,
  )[0];
  if (!link) return null;
  const phrase = RELATION_PHRASE[link.relation];
  return link.from === chosen
    ? `${nameOf(chosen)} ${phrase} it`
    : `It ${phrase} ${nameOf(chosen)}`;
}

/** A line in words: "web gets its data from api". */
export const linkSentence = (l: Link, nameOf: (path: string) => string) =>
  `${nameOf(l.from)} ${RELATION_PHRASE[l.relation]} ${nameOf(l.to)}`;

type Box = { x: number; y: number; w: number; h: number; column: number };
type Point = { x: number; y: number };

/** A path through `points` with rounded corners. */
export function roundedPath(points: readonly Point[], r = 8): string {
  const pts = points.filter(
    (p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y,
  );
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p0, p, p1] = [pts[i - 1], pts[i], pts[i + 1]];
    const din = Math.hypot(p.x - p0.x, p.y - p0.y);
    const dout = Math.hypot(p1.x - p.x, p1.y - p.y);
    const rr = Math.min(r, din / 2, dout / 2);
    const before = {
      x: p.x - ((p.x - p0.x) / din) * rr,
      y: p.y - ((p.y - p0.y) / din) * rr,
    };
    const after = {
      x: p.x + ((p1.x - p.x) / dout) * rr,
      y: p.y + ((p1.y - p.y) / dout) * rr,
    };
    d += ` L${before.x} ${before.y} Q${p.x} ${p.y} ${after.x} ${after.y}`;
  }
  if (pts.length > 1) d += ` L${pts.at(-1)!.x} ${pts.at(-1)!.y}`;
  return d;
}

/** Where a column's cards stand: its left and right edge, and each card's top and bottom. */
type ColumnSpan = { left: number; right: number; rows: [number, number][] };

/** The columns' spans from the measured cards, by column index. */
function spansOf(boxes: readonly Box[]): Map<number, ColumnSpan> {
  const spans = new Map<number, ColumnSpan>();
  for (const b of boxes) {
    const s = spans.get(b.column) ?? {
      left: b.x,
      right: b.x + b.w,
      rows: [],
    };
    s.left = Math.min(s.left, b.x);
    s.right = Math.max(s.right, b.x + b.w);
    s.rows.push([b.y, b.y + b.h]);
    spans.set(b.column, s);
  }
  return spans;
}

/** Room around a card that a line keeps free. */
const CLEAR = 6;

/**
 * The height at which a line crosses the columns between its ends: above their cards, below them, or through a gap
 * between two cards, whichever bends the line least.
 */
function crossingY(spans: ColumnSpan[], ay: number, by: number): number {
  const rows = spans
    .flatMap((s) => s.rows)
    .map(([t, b]) => [t - CLEAR, b + CLEAR] as [number, number])
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const r of rows) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  if (merged.length === 0) return (ay + by) / 2;
  const ys = [merged[0][0], merged.at(-1)![1]];
  for (let i = 1; i < merged.length; i++)
    ys.push((merged[i - 1][1] + merged[i][0]) / 2);
  const cost = (y: number) => Math.abs(y - ay) + Math.abs(y - by);
  return ys.reduce((best, y) => (cost(y) < cost(best) ? y : best));
}

type Side = 'left' | 'right';

/** Whether a side of a column is the map's outer edge, with only the field's padding beyond it. */
const isOuter = (column: number, side: Side, last: number) =>
  side === 'left' ? column === 0 : column === last;

/**
 * The sides of its cards each line leaves (`a`) and reaches (`b`). Between columns: the sides that face each other.
 * Within one column: the side where fewer of its cards' other lines run, so it does not cross them; on a tie, away
 * from the map's outer edge (left in the last column, else right).
 */
function sidesOf(
  links: readonly Link[],
  at: Record<string, Box>,
  last: number,
): Map<Link, { a: Side; b: Side }> {
  const box = (path: string) => at[path] ?? NO_BOX;
  /** How many lines between columns leave a card on each side. */
  const across = (path: string) => {
    const n = { left: 0, right: 0 };
    for (const l of links) {
      if (l.from !== path && l.to !== path) continue;
      const other = box(l.from === path ? l.to : l.from).column;
      const self = box(path).column;
      if (other > self) n.right++;
      else if (other < self) n.left++;
    }
    return n;
  };
  const out = new Map<Link, { a: Side; b: Side }>();
  for (const l of links) {
    const a = box(l.from);
    const b = box(l.to);
    if (a.column !== b.column) {
      const right = b.column > a.column;
      out.set(l, { a: right ? 'right' : 'left', b: right ? 'left' : 'right' });
      continue;
    }
    const x = across(l.from);
    const y = across(l.to);
    const left = x.left + y.left;
    const right = x.right + y.right;
    const side: Side =
      left < right
        ? 'left'
        : right < left
          ? 'right'
          : a.column === last && last > 0
            ? 'left'
            : 'right';
    out.set(l, { a: side, b: side });
  }
  return out;
}

/**
 * The curve of a line between two cards: side to side, or around `side` within one column (less far out on the map's
 * outer edge, where only the field's padding is). A line whose ends are not in neighbouring columns never runs under
 * a card: it goes into the gap beside its first column, crosses the columns between above, below or between their
 * cards, and comes down the gap beside the last one. `ay`, `by`: the heights where it leaves and reaches its cards,
 * spread so arrows on one side of a card do not meet.
 */
function curve(
  a: Box,
  b: Box,
  last: number,
  spans: Map<number, ColumnSpan>,
  ay = a.y + a.h / 2,
  by = b.y + b.h / 2,
  side: Side = a.column === last && last > 0 ? 'left' : 'right',
): string {
  if (a.column === b.column) {
    const left = side === 'left';
    const x = left ? a.x : a.x + a.w;
    const reach = isOuter(a.column, side, last) ? 22 : 30;
    const out = left ? x - reach : x + reach;
    return `M${x} ${ay} C${out} ${ay} ${out} ${by} ${x} ${by}`;
  }
  const right = b.column > a.column;
  const ax = right ? a.x + a.w : a.x;
  const bx = right ? b.x : b.x + b.w;
  const between: ColumnSpan[] = [];
  for (
    let c = Math.min(a.column, b.column) + 1;
    c < Math.max(a.column, b.column);
    c++
  ) {
    const s = spans.get(c);
    if (s) between.push(s);
  }
  if (between.length === 0) {
    const mid = (ax + bx) / 2;
    return `M${ax} ${ay} C${mid} ${ay} ${mid} ${by} ${bx} ${by}`;
  }
  // The gaps beside the first and the last column crossed.
  const first = right ? between[0] : between.at(-1)!;
  const end = right ? between.at(-1)! : between[0];
  const g1 = right ? (ax + first.left) / 2 : (ax + first.right) / 2;
  const g2 = right ? (end.right + bx) / 2 : (end.left + bx) / 2;
  const y = crossingY(between, ay, by);
  return roundedPath([
    { x: ax, y: ay },
    { x: g1, y: ay },
    { x: g1, y },
    { x: g2, y },
    { x: g2, y: by },
    { x: bx, y: by },
  ]);
}

/** How far apart, at most, the ends of lines on one side of a card are. */
const END_STEP = 20;

/**
 * The heights where each line leaves and reaches its cards: lines on one side of a card are spread around its middle,
 * in the order of the heights of the cards at their other ends, so they leave without crossing and two arrowheads
 * never land on one point.
 */
function endHeights(
  links: readonly Link[],
  at: Record<string, Box>,
  sides: Map<Link, { a: Side; b: Side }>,
): Map<Link, { ay: number; by: number }> {
  const box = (path: string) => at[path] ?? NO_BOX;
  const middle = (path: string) => box(path).y + box(path).h / 2;
  const groups = new Map<
    string,
    { link: Link; end: 'a' | 'b'; other: number }[]
  >();
  const add = (key: string, link: Link, end: 'a' | 'b', other: number) =>
    groups.set(key, [...(groups.get(key) ?? []), { link, end, other }]);
  for (const l of links) {
    const side = sides.get(l)!;
    add(`${l.from} ${side.a}`, l, 'a', middle(l.to));
    add(`${l.to} ${side.b}`, l, 'b', middle(l.from));
  }
  const out = new Map<Link, { ay: number; by: number }>();
  for (const l of links) out.set(l, { ay: middle(l.from), by: middle(l.to) });
  for (const [key, ends] of groups) {
    if (ends.length < 2) continue;
    const b = box(key.slice(0, key.lastIndexOf(' ')));
    const step = Math.min(END_STEP, Math.max(0, b.h - 16) / (ends.length - 1));
    [...ends]
      .sort((x, y) => x.other - y.other)
      .forEach(({ link, end }, i) => {
        const y = b.y + b.h / 2 + (i - (ends.length - 1) / 2) * step;
        const o = out.get(link)!;
        out.set(link, end === 'a' ? { ...o, ay: y } : { ...o, by: y });
      });
  }
  return out;
}

const NO_BOX: Box = { x: 0, y: 0, w: 0, h: 0, column: 0 };

/**
 * The flat map of the project's parts in three columns (`partColumns`, the rule Home's cards follow): people use
 * these, these do the work behind them, we look things up in these. Each card is a button that chooses the part; the
 * arrow keys move between them. Lines join parts that relate: solid when one needs the other to work, dashed when it
 * only looks at it, the words on hover and, for a screen reader, as a list of sentences. More than twelve parts: the
 * columns scroll as one. Only the chosen part's lines are drawn, one per pair, and the cards related to it say how.
 */
export function PartMap({
  parts,
  links,
  chosen,
  onPick,
}: {
  parts: readonly MapPart[];
  links: readonly Link[];
  chosen: string | null;
  onPick: (path: string) => void;
}) {
  const id = useId();
  const columns = columnsOf(parts, links);
  const byPath = new Map(parts.map((p) => [p.path, p]));
  const nameOf = (path: string) => byPath.get(path)?.name ?? path;
  const cut = cardTitles(parts.map((p) => p.name));
  const titles = new Map(parts.map((p, i) => [p.path, cut[i]]));
  const many = parts.length > MANY_PARTS;
  const drawn = pairLinks(links, chosen);

  // Where each card stands in the field, measured after layout and again on each resize.
  const field = useRef<HTMLDivElement>(null);
  // Many parts: whether more of the field is below what shows (a fade at its bottom says so).
  const [more, setMore] = useState(false);
  const seeMore = () => {
    const f = field.current;
    if (f) setMore(f.scrollTop + f.clientHeight < f.scrollHeight - 4);
  };
  const [boxes, setBoxes] = useState<{
    w: number;
    h: number;
    at: Record<string, Box>;
  }>({ w: 0, h: 0, at: {} });
  const measure = useCallback(() => {
    const f = field.current;
    if (!f) return;
    const origin = f.getBoundingClientRect();
    const at: Record<string, Box> = {};
    for (const el of f.querySelectorAll<HTMLElement>('[data-path]')) {
      const r = el.getBoundingClientRect();
      at[el.dataset.path!] = {
        x: r.left - origin.left + f.scrollLeft,
        y: r.top - origin.top + f.scrollTop,
        w: r.width,
        h: r.height,
        column: Number(el.dataset.column),
      };
    }
    setBoxes((was) => {
      const next = { w: f.scrollWidth, h: f.scrollHeight, at };
      return JSON.stringify(was) === JSON.stringify(next) ? was : next;
    });
    seeMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seeMore` reads only the field
  }, []);
  // What moves the cards: their names, words and flags, the column each stands in, the lines (which decide the
  // columns) and the chosen part (whose related cards get a tag, the others none).
  const shape = [
    parts.map((p) => `${p.path} ${p.name} ${p.line} ${p.flag}`).join('|'),
    columns.map((c) => `${c.key}:${c.paths.join(',')}`).join('|'),
    links.map((l) => `${l.from} ${l.relation} ${l.to}`).join('|'),
    chosen ?? '',
  ].join('#');
  useLayoutEffect(() => {
    measure();
  }, [measure, shape]);
  // The field and each card: a card that grows or shrinks moves the others in its column, whatever the field does.
  useLayoutEffect(() => {
    const f = field.current;
    if (!f || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => measure());
    watch.observe(f);
    for (const el of f.querySelectorAll<HTMLElement>('[data-path]'))
      watch.observe(el);
    return () => watch.disconnect();
  }, [measure, shape]);

  const spans = spansOf(Object.values(boxes.at));
  const sides = sidesOf(drawn, boxes.at, columns.length - 1);
  const heights = endHeights(drawn, boxes.at, sides);

  /** The arrow keys: up and down in a column, left and right to the card at about the same height beside it. */
  const move = (e: KeyboardEvent, column: number, row: number) => {
    const step = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }[e.key];
    if (!step) return;
    const c = column + step[0];
    if (c < 0 || c >= columns.length) return;
    const paths = columns[c].paths;
    const r = Math.min(Math.max(row + step[1], 0), paths.length - 1);
    if (step[1] !== 0 && r === row) return;
    e.preventDefault();
    field.current
      ?.querySelector<HTMLElement>(`[data-path="${CSS.escape(paths[r])}"]`)
      ?.focus();
  };

  return (
    <div
      className={`part-map${many ? ' is-many' : ''}${many && more ? ' has-more' : ''}`}
    >
      <div className="part-map-field" ref={field} onScroll={seeMore}>
        <svg
          className="part-map-lines"
          aria-hidden="true"
          width={boxes.w}
          height={boxes.h}
        >
          <defs>
            <marker
              id={`${id}-arrow`}
              className="part-map-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 z" />
            </marker>
          </defs>
          {drawn.map((l) => {
            const end = heights.get(l)!;
            const d = curve(
              boxes.at[l.from] ?? NO_BOX,
              boxes.at[l.to] ?? NO_BOX,
              columns.length - 1,
              spans,
              end.ay,
              end.by,
              sides.get(l)!.a,
            );
            return (
              <g key={`${l.from} ${l.relation} ${l.to}`}>
                <title>{linkSentence(l, nameOf)}</title>
                <path
                  className={`part-map-line${LOOKS.has(l.relation) ? ' is-looks' : ''}`}
                  d={d}
                  markerEnd={`url(#${id}-arrow)`}
                />
                <path className="part-map-hit" d={d} />
              </g>
            );
          })}
        </svg>
        {columns.map((c, ci) => (
          <div
            key={c.key}
            className={`part-map-column is-${c.key}`}
            role="group"
            aria-labelledby={`${id}-${c.key}`}
          >
            <h3 id={`${id}-${c.key}`} className="part-map-heading">
              {c.title}
            </h3>
            {c.paths.map((path, ri) => {
              const p = byPath.get(path)!;
              const title = titles.get(path)!;
              const words = `${id}-${ci}-${ri}`;
              const tag = relationTag(links, chosen, path, nameOf);
              const dim = chosen !== null && path !== chosen && tag === null;
              return (
                <button
                  key={path}
                  type="button"
                  className={`part-map-card${dim ? ' is-dim' : ''}`}
                  data-path={path}
                  data-column={ci}
                  aria-label={p.name}
                  aria-describedby={[
                    `${words}-line`,
                    tag && `${words}-tag`,
                    p.flag && `${words}-flag`,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-pressed={path === chosen}
                  title={p.name}
                  onClick={() => onPick(path)}
                  onKeyDown={(e) => move(e, ci, ri)}
                >
                  <span className="part-map-title">
                    {/* The shared start gives way first; the part's own name stays whole. */}
                    <span>
                      {title.group ? `${title.group} · ` : title.name}
                    </span>
                    {title.group && <span>{title.name}</span>}
                  </span>
                  <span id={`${words}-line`} className="part-map-line-words">
                    {p.line}
                  </span>
                  {tag && (
                    <span id={`${words}-tag`} className="part-map-tag">
                      {tag}
                      <span className="visually-hidden">.</span>
                    </span>
                  )}
                  {p.flag && (
                    <span id={`${words}-flag`} className="part-map-flag">
                      {p.flag}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {links.length > 0 ? (
        <>
          <ul className="visually-hidden" aria-label="How the parts fit">
            {links.map((l) => (
              <li key={`${l.from} ${l.relation} ${l.to}`}>
                {linkSentence(l, nameOf)}
              </li>
            ))}
          </ul>
          <div className="part-map-legend muted small" aria-hidden="true">
            <span>
              <span className="part-map-swatch" />
              needs it to work
            </span>
            <span>
              <span className="part-map-swatch is-looks" />
              only looks at it
            </span>
            <span>Lines show for the chosen part only.</span>
          </div>
        </>
      ) : (
        <p className="muted small">Nothing written down yet.</p>
      )}
    </div>
  );
}
