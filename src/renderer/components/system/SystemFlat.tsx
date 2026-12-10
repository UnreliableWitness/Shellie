import type { SceneHandlers, SceneView } from './sceneTypes';

const PAD = 48;

/**
 * The map without a graphics card: the same boxes and lines, placed flat. It is also what the 3D map falls back to
 * when its context is lost, so everything the map can do is here too: select a box or a line, open a box.
 */
export function SystemFlat({
  view,
  handlers,
}: {
  view: SceneView;
  handlers: Pick<SceneHandlers, 'onPick' | 'onOpen'>;
}) {
  const right = Math.max(0, ...view.boxes.map((b) => b.x + b.w));
  const bottom = Math.max(0, ...view.boxes.map((b) => b.y + b.h));
  return (
    <div
      className="system-flat"
      role="group"
      aria-label="Map"
      onClick={(e) => {
        if (e.target === e.currentTarget) handlers.onPick(null);
      }}
    >
      <div
        className="system-flat-plane"
        style={{ width: right + PAD * 2, height: bottom + PAD * 2 }}
      >
        <svg
          className="system-flat-lines"
          width={right + PAD * 2}
          height={bottom + PAD * 2}
          aria-hidden="true"
        >
          <defs>
            <marker
              id="system-flat-head"
              orient="auto"
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
            >
              <path d="M0 0 L7 3.5 L0 7 Z" fill="context-stroke" />
            </marker>
          </defs>
          {view.routes.map((r) => {
            const d = r.points
              .map(([x, y], i) => `${i ? 'L' : 'M'} ${x + PAD} ${y + PAD}`)
              .join(' ');
            return (
              <g key={r.id}>
                <path
                  d={d}
                  className={`system-flat-line${r.inferred ? ' is-inferred' : ''}${r.selected ? ' is-selected' : ''}`}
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
          // On the middle stretch of a bent line, else halfway.
          const m = Math.floor((r.points.length - 1) / 2);
          const [a, b] = [r.points[m], r.points[m + 1]];
          return (
            <span
              key={r.id}
              className="system-flat-label"
              style={{
                left: (a[0] + b[0]) / 2 + PAD,
                top: (a[1] + b[1]) / 2 + PAD,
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
            className={`system-box${b.selected ? ' is-selected' : ''}${b.inferred ? ' is-inferred' : ''}${b.faded ? ' is-faded' : ''}`}
            style={{
              left: b.x + PAD,
              top: b.y + PAD,
              width: b.w,
              height: b.h,
              ['--tone' as string]: b.color,
            }}
            aria-pressed={b.selected}
            onClick={() => handlers.onPick({ kind: 'component', id: b.id })}
            onDoubleClick={() => handlers.onOpen(b.id)}
          >
            <span className="system-box-dot" aria-hidden="true" />
            <span className="system-box-text">
              <strong>{b.title}</strong>
              <span className="system-box-sub">{b.subtitle}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
