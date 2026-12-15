import { Fragment, useEffect, useState, type ReactNode, type Ref } from 'react';
import { KindIcon } from '../system/KindIcon';
import type { MapArrow, MapCard, MapLayout } from '../system/systemLayout';

/** The map's width before the first measure (and in tests, where nothing is measured). */
const FALLBACK_WIDTH = 960;

/** The map area's width, from the window: `ref` goes on the element `MapCanvas` gets as `mapRef`. */
export function useMapWidth() {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  return { ref: setBox, width: width > 0 ? width : FALLBACK_WIDTH };
}

/** A card's name with a break allowed between camel-case words (`field|Mapping`), so a long name wraps between words. */
function wordBreaks(name: string): ReactNode {
  const parts = name.split(/(?<=[a-z0-9])(?=[A-Z])/);
  return parts.map((p, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {p}
    </Fragment>
  ));
}

/** How a card is drawn: its icon (a 24 × 24 stroked path) and the colour family that tints it. */
export type CardLook = { icon: string; family: string };

/**
 * A flat map of a layout: frames with their labels, cards with an icon, dashed arrows with the hot ones' names.
 * Knows nothing of what the cards stand for: `look` gives a card's icon and colour, the callbacks what a click does.
 * `children` are drawn on the canvas above the rest (in the layout's coordinates).
 */
export function MapCanvas({
  layout,
  selected,
  look,
  onPick,
  onOpen,
  onSelectFrame,
  mapRef,
  canvasRef,
  above,
  wordBreaks: breakWords = false,
  children,
}: {
  layout: MapLayout;
  /** A card or frame id. */
  selected: string | null;
  look: (card: MapCard) => CardLook;
  /** A click on a card. */
  onPick: (card: MapCard) => void;
  /** Enter on a card that opens: a level in. */
  onOpen: (card: MapCard) => void;
  /** A click on the label of a frame that has an id. */
  onSelectFrame: (id: string) => void;
  mapRef: Ref<HTMLDivElement>;
  canvasRef: Ref<HTMLDivElement>;
  /** Drawn in the map's scroll area above the canvas, as wide as the map shows (so it can wrap). */
  above?: ReactNode;
  /** Lets a camel-case card name wrap between its words (`<wbr>`); off, a name is drawn as it is. */
  wordBreaks?: boolean;
  children?: ReactNode;
}) {
  // The selected card's arrows last, so they lie on top.
  const arrows = [
    ...layout.arrows.filter((a) => !a.hot),
    ...layout.arrows.filter((a) => a.hot),
  ];
  const arrowClass = (a: MapArrow) =>
    [
      'brain-system-arrow',
      `is-${a.kind}`,
      a.hot ? 'is-hot' : (a.dim ?? selected !== null) ? 'is-dim' : '',
    ]
      .filter(Boolean)
      .join(' ');
  const labels = layout.arrows.filter(
    (a) => a.label && (a.hot || a.kind === 'between-groups'),
  );

  return (
    <div className="brain-system-map" ref={mapRef}>
      {above}
      <div
        ref={canvasRef}
        className="brain-system-canvas"
        style={{ width: layout.width, height: layout.height }}
      >
        <svg
          className="brain-system-arrows"
          aria-hidden="true"
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
        >
          {arrows.map((a) => (
            <path key={a.key} className={arrowClass(a)} d={a.d} />
          ))}
        </svg>
        {layout.frames.map((f, i) => {
          const id = f.id;
          return (
            <div key={id ?? `frame-${i}`}>
              <div
                className={[
                  'brain-system-frame',
                  id !== null && id === selected ? 'is-selected' : '',
                  f.dashed ? 'is-dashed' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ left: f.x, top: f.y, width: f.w, height: f.h }}
              />
              {id !== null ? (
                <button
                  type="button"
                  className="brain-system-frame-label"
                  style={{ left: f.x + 12, top: f.y + 6 }}
                  aria-pressed={id === selected}
                  onClick={() => onSelectFrame(id)}
                >
                  {f.label}
                </button>
              ) : (
                <span
                  className="brain-system-frame-label"
                  style={{ left: f.x + 12, top: f.y + 6 }}
                >
                  {f.label}
                </span>
              )}
            </div>
          );
        })}
        {layout.cards.map((c) => {
          const { icon, family } = look(c);
          return (
            <button
              key={c.id}
              type="button"
              data-card={c.id}
              className={[
                'brain-system-card',
                `is-${family}`,
                c.outside ? 'is-outside' : '',
                c.bundle ? 'is-bundle' : '',
                c.dashed ? 'is-dashed' : '',
                c.faded ? 'is-faded' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ left: c.x, top: c.y, width: c.w, height: c.h }}
              aria-pressed={c.bundle ? undefined : c.id === selected}
              aria-expanded={c.bundle ? false : undefined}
              onClick={() => onPick(c)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && c.opens) {
                  e.preventDefault();
                  onOpen(c);
                }
              }}
            >
              <KindIcon path={icon} size={28} className="brain-system-icon" />
              <span className="brain-system-card-text">
                <b>{breakWords ? wordBreaks(c.name) : c.name}</b>{' '}
                <span className="brain-system-card-sub">{c.sub}</span>
                {c.warn && (
                  <span className="brain-system-card-warn">{c.warn}</span>
                )}
              </span>
            </button>
          );
        })}
        {labels.map((a) => (
          <div
            key={a.key}
            className={`brain-system-label${a.hot ? ' is-hot' : ''}`}
            style={{
              left: Math.max(0, Math.min(a.lx - a.lw / 2, layout.width - a.lw)),
              top: a.ly - 9,
              width: a.lw,
            }}
          >
            <span>{a.label}</span>
          </div>
        ))}
        {children}
      </div>
    </div>
  );
}

/** The legend line under a map: one item per `[key, words]` (styled by `is-<key>`), then `children` in the same row. */
export function MapLegend({
  items,
  children,
}: {
  items: readonly (readonly [string, string])[];
  children?: ReactNode;
}) {
  return (
    <div className="brain-system-foot muted small">
      <div className="brain-system-legend">
        {items.map(([k, words]) => (
          <span key={k} className={`brain-system-legend-item is-${k}`}>
            {words}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
}
