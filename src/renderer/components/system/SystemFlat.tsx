import { useEffect, useRef, useState } from 'react';
import type { SceneHandlers, SceneView } from './sceneTypes';
import { SystemIcon } from './SystemIcon';

const PAD = 56;
/** Smaller than this the cards stop being readable: the map scrolls instead. */
const SMALLEST = 0.6;
const LEGEND = 40;
/** The room a label has beside an upright line before the next card. */
const BESIDE = 120;

/**
 * The map: each part a card with its icon, each flow an arrow that moves in the flow's direction (an inferred one
 * is dashed and stands still). Drawn at the design's size and made smaller to fit the window. A card or a line is
 * selected with a click, a card opened with a double click.
 */
export function SystemFlat({
  view,
  handlers,
}: {
  view: SceneView;
  handlers: SceneHandlers;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(() =>
      // The legend lies over the foot of the map: the map stays clear of it.
      setRoom({ w: el.clientWidth, h: el.clientHeight - LEGEND }),
    );
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const left = Math.min(
    0,
    ...view.routes.flatMap((r) => r.points.map((p) => p[0])),
  );
  const top = Math.min(
    0,
    ...view.routes.flatMap((r) => r.points.map((p) => p[1])),
  );
  const right = Math.max(0, ...view.boxes.map((b) => b.x + b.w));
  const bottom = Math.max(0, ...view.boxes.map((b) => b.y + b.h));
  const ox = PAD - left;
  const oy = PAD - top;
  const w = right - left + PAD * 2;
  const h = bottom - top + PAD * 2;
  const scale = room
    ? Math.max(SMALLEST, Math.min(1, room.w / w, room.h / h))
    : 1;

  return (
    <div
      ref={host}
      className="system-flat"
      role="group"
      aria-label="Map"
      onClick={(e) => {
        if (!(e.target as Element).closest('button, .system-flat-hit'))
          handlers.onPick(null);
      }}
    >
      <div
        className="system-flat-fit"
        style={{ width: w * scale, height: h * scale }}
      >
        <div
          className="system-flat-plane"
          style={{ width: w, height: h, transform: `scale(${scale})` }}
        >
          {view.frame && (
            <div className="system-flat-frame">
              <span>{view.frame}</span>
            </div>
          )}
          <svg
            className="system-flat-lines"
            width={w}
            height={h}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="system-flat-head"
                orient="auto"
                markerWidth="5"
                markerHeight="5"
                refX="3.4"
                refY="2"
                overflow="visible"
              >
                <path
                  d="M0 0 L4 2 L0 4 Z"
                  fill="context-stroke"
                  stroke="none"
                />
              </marker>
            </defs>
            {view.routes.map((r) => {
              const d = r.points
                .map(([x, y], i) => `${i ? 'L' : 'M'} ${x + ox} ${y + oy}`)
                .join(' ');
              return (
                <g
                  key={r.id}
                  data-flow={r.id}
                  data-from={r.from}
                  data-to={r.to}
                  className={`system-flat-flow${r.inferred ? ' is-inferred' : ''}${r.selected ? ' is-selected' : ''}`}
                >
                  <path
                    d={d}
                    className="system-flat-line"
                    markerEnd="url(#system-flat-head)"
                  />
                  {/* A wide, unseen line to click. */}
                  <path
                    d={d}
                    className="system-flat-hit"
                    onClick={() => handlers.onPick({ kind: 'flow', id: r.id })}
                  />
                </g>
              );
            })}
          </svg>
          {view.routes.map((r) => {
            if (!r.label) return null;
            // Along the longest level stretch, where there is room above the line; a line that only goes up and
            // down has its label beside its middle.
            let m = Math.floor((r.points.length - 1) / 2);
            let longest = 0;
            for (let i = 0; i + 1 < r.points.length; i++) {
              const [p, q] = [r.points[i], r.points[i + 1]];
              const len = p[1] === q[1] ? Math.abs(q[0] - p[0]) : 0;
              if (len > longest) {
                longest = len;
                m = i;
              }
            }
            const [a, b] = [r.points[m], r.points[m + 1]];
            const upright = a[0] === b[0];
            return (
              <span
                key={r.id}
                className={`system-flat-label${upright ? ' is-beside' : ''}${r.selected ? ' is-selected' : ''}`}
                title={r.label}
                style={{
                  left: (a[0] + b[0]) / 2 + ox,
                  top: (a[1] + b[1]) / 2 + oy,
                  // Along a level stretch: never longer than it, so it does not run over the cards at its ends.
                  // Beside an upright one: the room up to the next column.
                  maxWidth: upright
                    ? BESIDE
                    : Math.max(64, Math.abs(b[0] - a[0]) - 16),
                }}
              >
                {r.label}
                {r.inferred ? ' · inferred' : ''}
              </span>
            );
          })}
          {view.boxes.map((b) => (
            <button
              key={b.id}
              type="button"
              data-id={b.id}
              className={`system-box${b.selected ? ' is-selected' : ''}${b.inferred ? ' is-inferred' : ''}${b.faded ? ' is-faded' : ''}${b.outside ? ' is-outside' : ''}`}
              style={{ left: b.x + ox, top: b.y + oy, width: b.w, height: b.h }}
              aria-pressed={b.selected}
              onClick={() => handlers.onPick({ kind: 'component', id: b.id })}
              onDoubleClick={() => handlers.onOpen(b.id)}
            >
              <SystemIcon kind={b.kind} />
              <span className="system-box-text">
                <strong>{b.title}</strong>
                <span className="system-box-sub">{b.subtitle}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
