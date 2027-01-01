/**
 * The tiles of a project's map, in the icons' own colours ("Syntax", assets/ART.md) on either theme. Drawn in a 64 by
 * 64 box.
 */
import type { ReactNode } from 'react';
import {
  BLUE,
  BrainSymbol,
  EDGE,
  GREY,
  JADE,
  Stroke,
  TILE,
  WHITE,
} from '../ui/tileParts';

export type TileSymbol = 'brain' | 'work' | 'read' | 'person';

const SYMBOLS: Record<TileSymbol, (on: boolean) => ReactNode> = {
  brain: () => <BrainSymbol />,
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
