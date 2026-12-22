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

/** Above this many parts the columns scroll as one, and only the chosen part's lines are drawn. */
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

/** A line in words: "web gets its data from api". */
export const linkSentence = (l: Link, nameOf: (path: string) => string) =>
  `${nameOf(l.from)} ${RELATION_PHRASE[l.relation]} ${nameOf(l.to)}`;

type Box = { x: number; y: number; w: number; h: number; column: number };

/** The curve of a line between two cards: side to side, or around a side within one column. */
function curve(a: Box, b: Box, last: number): string {
  const ay = a.y + a.h / 2;
  const by = b.y + b.h / 2;
  if (a.column === b.column) {
    // Out into the gap beside the column: left of the last one, right of the others.
    const left = a.column === last && last > 0;
    const x = left ? a.x : a.x + a.w;
    const out = left ? x - 36 : x + 36;
    return `M${x} ${ay} C${out} ${ay} ${out} ${by} ${x} ${by}`;
  }
  const right = b.column > a.column;
  const ax = right ? a.x + a.w : a.x;
  const bx = right ? b.x : b.x + b.w;
  const mid = (ax + bx) / 2;
  return `M${ax} ${ay} C${mid} ${ay} ${mid} ${by} ${bx} ${by}`;
}

const NO_BOX: Box = { x: 0, y: 0, w: 0, h: 0, column: 0 };

/**
 * The flat map of the project's parts in three columns (`partColumns`, the rule Home's cards follow): people use
 * these, these do the work behind them, we look things up in these. Each card is a button that chooses the part; the
 * arrow keys move between them. Lines join parts that relate: solid when one needs the other to work, dashed when it
 * only looks at it, the words on hover and, for a screen reader, as a list of sentences. More than twelve parts: the
 * columns scroll as one and only the chosen part's lines are drawn.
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
  const drawn = many
    ? links.filter((l) => l.from === chosen || l.to === chosen)
    : links;

  // Where each card stands in the field, measured after layout and again on each resize.
  const field = useRef<HTMLDivElement>(null);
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
  }, []);
  const shape = parts.map((p) => `${p.path} ${p.name} ${p.flag}`).join('|');
  useLayoutEffect(() => {
    measure();
  }, [measure, shape, links.length]);
  useLayoutEffect(() => {
    const f = field.current;
    if (!f || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => measure());
    watch.observe(f);
    return () => watch.disconnect();
  }, [measure]);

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
    <div className={`part-map${many ? ' is-many' : ''}`}>
      <div className="part-map-field" ref={field}>
        <svg
          className="part-map-lines"
          aria-hidden="true"
          width={boxes.w}
          height={boxes.h}
        >
          <defs>
            {['', 'on'].map((k) => (
              <marker
                key={k}
                id={`${id}-arrow${k}`}
                className={`part-map-arrow${k ? ' is-on' : ''}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M0 0 L10 5 L0 10 z" />
              </marker>
            ))}
          </defs>
          {drawn.map((l) => {
            const on = l.from === chosen || l.to === chosen;
            const d = curve(
              boxes.at[l.from] ?? NO_BOX,
              boxes.at[l.to] ?? NO_BOX,
              columns.length - 1,
            );
            return (
              <g key={`${l.from} ${l.relation} ${l.to}`}>
                <title>{linkSentence(l, nameOf)}</title>
                <path
                  className={`part-map-line${LOOKS.has(l.relation) ? ' is-looks' : ''}${on ? ' is-on' : ''}`}
                  d={d}
                  markerEnd={`url(#${id}-arrow${on ? 'on' : ''})`}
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
              return (
                <button
                  key={path}
                  type="button"
                  className="part-map-card"
                  data-path={path}
                  data-column={ci}
                  aria-label={p.name}
                  aria-describedby={
                    p.flag ? `${words}-line ${words}-flag` : `${words}-line`
                  }
                  aria-pressed={path === chosen}
                  title={p.name}
                  onClick={() => onPick(path)}
                  onKeyDown={(e) => move(e, ci, ri)}
                >
                  <span className="part-map-title">
                    <span>{title.head}</span>
                    {title.tail && <span>{title.tail}</span>}
                  </span>
                  <span id={`${words}-line`} className="part-map-line-words">
                    {p.line}
                  </span>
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
          </div>
        </>
      ) : (
        <p className="muted small">Nothing written down yet.</p>
      )}
    </div>
  );
}
