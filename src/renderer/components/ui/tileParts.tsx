/** What every tile is drawn with ("Syntax", assets/ART.md): a 64 by 64 box, in these colours on either theme. */
export const TILE = '#22262f';
export const EDGE = '#3d4452';
export const WHITE = '#f3f5f8';
export const YELLOW = '#ffc857';
export const CORAL = '#ff8f6b';
export const CYAN = '#4dd4e6';
export const GREY = '#8b94a5';
export const PURPLE = '#c49bff';
export const BLUE = '#6cb6ff';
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

/** The Brain keeper's icon, assets/bots/snail.svg. */
export function BrainSymbol() {
  return (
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
  );
}
