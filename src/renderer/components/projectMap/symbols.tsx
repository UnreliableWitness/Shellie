/**
 * The tiles of a project's map, in the icons' own colours ("Syntax", assets/ART.md) on either theme. Drawn in a 64 by
 * 64 box.
 */
import type { ReactNode } from 'react';

export type TileSymbol = 'brain' | 'work' | 'read' | 'person';

export const TILE = '#22262f';
export const EDGE = '#3d4452';
const WHITE = '#f3f5f8';
export const GREY = '#8b94a5';
const PURPLE = '#c49bff';
const BLUE = '#6cb6ff';
export const JADE = '#4fd1a5';

export function Stroke({
  d,
  color = GREY,
  width,
}: {
  d: string;
  color?: string;
  width: number;
}) {
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

const KNOTS = [
  [32, 13],
  [51, 26.8],
  [43.7, 49.1],
  [20.2, 49.1],
  [12.9, 26.8],
] as const;

const SYMBOLS: Record<TileSymbol, (on: boolean) => ReactNode> = {
  // The Brain keeper's icon, assets/bots/snail.svg.
  brain: () => (
    <>
      <Stroke
        d="M32 13L51 26.8L43.8 49.2L20.2 49.2L13 26.8ZM32 33V13M32 33L51 26.8M32 33L43.7 49.1M32 33L20.2 49.1M32 33L12.9 26.8"
        width={3.4}
      />
      {KNOTS.map(([x, y]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={5.6} fill={WHITE} />
      ))}
      <circle cx={32} cy={33} r={7.5} fill={PURPLE} />
    </>
  ),
  // A branch: code that is changed.
  work: (on) => {
    const [trunk, branch] = on ? [WHITE, BLUE] : [GREY, GREY];
    return (
      <>
        <Stroke d="M21 20V44" color={trunk} width={5.5} />
        <Stroke d="M21 38Q43 38 43 24" color={branch} width={5.5} />
        <circle cx={21} cy={16} r={6.5} fill={trunk} />
        <circle cx={21} cy={48} r={6.5} fill={trunk} />
        <circle cx={43} cy={18} r={6.5} fill={branch} />
      </>
    );
  },
  read: (on) => (
    <>
      <path
        d="M19 12H38L47 21V52H19Z"
        fill={on ? WHITE : GREY}
        stroke={on ? WHITE : GREY}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <Stroke d="M26 30H40M26 38H40M26 46H34" color={TILE} width={3.4} />
    </>
  ),
  person: () => (
    <>
      <circle cx={32} cy={22} r={9} fill={WHITE} />
      <Stroke d="M15 50Q15 38 32 38Q49 38 49 50" color={JADE} width={5.5} />
    </>
  ),
};

/** One tile with its middle at `x`, `y`. `on` false: not on this computer yet, in grey with a dashed edge. */
export function Tile({
  symbol,
  on,
  x = 32,
  y = 32,
  size = 64,
}: {
  symbol: TileSymbol;
  on: boolean;
  x?: number;
  y?: number;
  size?: number;
}) {
  return (
    <g
      data-tile={symbol}
      transform={`translate(${x - size / 2} ${y - size / 2}) scale(${size / 64})`}
    >
      <rect
        x={0.75}
        y={0.75}
        width={62.5}
        height={62.5}
        rx={13}
        fill={TILE}
        stroke={on ? EDGE : GREY}
        strokeWidth={1.5}
        strokeDasharray={on ? undefined : '4 4'}
      />
      {SYMBOLS[symbol](on)}
    </g>
  );
}

/** An empty place with a dashed edge: with a plus there is room for one, with dots there are more. */
export function Room({
  x,
  y,
  size,
  sign,
}: {
  x: number;
  y: number;
  size: number;
  sign?: 'plus' | 'dots';
}) {
  return (
    <g data-tile={sign === 'dots' ? 'more' : 'room'}>
      <rect
        className="map-room"
        x={x - size / 2}
        y={y - size / 2}
        width={size}
        height={size}
        rx={size / 5}
        stroke={GREY}
        strokeWidth={1.5}
        strokeDasharray="4 4"
      />
      {sign === 'plus' && (
        <Stroke
          d={`M${x - 7} ${y}H${x + 7}M${x} ${y - 7}V${y + 7}`}
          width={3}
        />
      )}
      {sign === 'dots' &&
        [-10, 0, 10].map((dx) => (
          <circle key={dx} cx={x + dx} cy={y} r={3} fill={GREY} />
        ))}
    </g>
  );
}

export function Link({
  from,
  to,
  on = true,
}: {
  from: readonly [number, number];
  to: readonly [number, number];
  on?: boolean;
}) {
  return (
    <line
      x1={from[0]}
      y1={from[1]}
      x2={to[0]}
      y2={to[1]}
      stroke={GREY}
      strokeWidth={3}
      strokeLinecap="round"
      strokeDasharray={on ? undefined : '1 8'}
    />
  );
}
