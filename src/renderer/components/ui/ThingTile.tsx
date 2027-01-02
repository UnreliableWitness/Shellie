import type { ReactNode } from 'react';
import {
  BLUE,
  BrainSymbol,
  CORAL,
  CYAN,
  EDGE,
  JADE,
  Stroke,
  TILE,
  WHITE,
  YELLOW,
} from './tileParts';

/** The things of Shellie that have a tile. A small control (add, close, a chevron) has a line icon instead. */
export type Thing =
  | 'work'
  | 'home'
  | 'sprint'
  | 'brain'
  | 'bots'
  | 'settings'
  | 'review'
  | 'dream'
  | 'answer'
  | 'alert'
  | 'cost'
  | 'docs'
  | 'changes';

const DRAWN: Record<Thing, ReactNode> = {
  // A list with its checks.
  work: (
    <>
      <Stroke d="M13 21L19 27L28 15" color={JADE} width={6} />
      <Stroke d="M37 21H51" color={WHITE} width={6} />
      <Stroke d="M13 43L19 49L28 37" color={JADE} width={6} />
      <Stroke d="M37 43H51" width={6} />
    </>
  ),
  home: (
    <>
      <Stroke d="M19 30V51H45V30" width={6} />
      <Stroke d="M12 31L32 13L52 31" color={WHITE} width={6} />
      <Stroke d="M32 50V41" color={BLUE} width={8} />
    </>
  ),
  // The columns of a board.
  sprint: (
    <>
      <Stroke d="M16 16V48" width={9} />
      <Stroke d="M32 16V38" color={WHITE} width={9} />
      <Stroke d="M48 16V27" color={YELLOW} width={9} />
    </>
  ),
  brain: <BrainSymbol />,
  // The Implementer's prompt: work that is typed by itself.
  bots: (
    <>
      <Stroke d="M15 19L28 32L15 45" color={WHITE} width={7} />
      <Stroke d="M34 46H50" color={JADE} width={7} />
    </>
  ),
  settings: (
    <>
      <Stroke d="M12 21H52M12 43H52" width={5.5} />
      <circle cx={40} cy={21} r={8} fill={WHITE} />
      <circle cx={23} cy={43} r={8} fill={BLUE} />
    </>
  ),
  // A pull request.
  review: (
    <>
      <Stroke d="M19 20V44" width={5.5} />
      <Stroke d="M45 42V29Q45 19 35 19H32" color={BLUE} width={5.5} />
      <circle cx={19} cy={17} r={7} fill={WHITE} />
      <circle cx={19} cy={47} r={7} fill={WHITE} />
      <circle cx={45} cy={47} r={7} fill={BLUE} />
    </>
  ),
  dream: (
    <>
      <path d="M36 12A21 21 0 1 0 52 42A18 18 0 0 1 36 12Z" fill={WHITE} />
      <circle cx={49} cy={19} r={5} fill={CORAL} />
    </>
  ),
  // What was asked, with its answer.
  answer: (
    <>
      <Stroke d="M14 15H50V41H31L20 51V41H14Z" color={WHITE} width={5.5} />
      <Stroke d="M25 28H39" color={CYAN} width={6} />
    </>
  ),
  alert: (
    <>
      <Stroke d="M32 14V35" color={YELLOW} width={9} />
      <circle cx={32} cy={49} r={5.5} fill={WHITE} />
    </>
  ),
  // A bar per day.
  cost: (
    <>
      <Stroke d="M17 48V36" width={9} />
      <Stroke d="M32 48V26" color={WHITE} width={9} />
      <Stroke d="M47 48V16" color={CYAN} width={9} />
    </>
  ),
  docs: (
    <>
      <path
        d="M18 11H38L47 20V53H18Z"
        fill={WHITE}
        stroke={WHITE}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <Stroke d="M26 29H39M26 41H35" color={TILE} width={5} />
    </>
  ),
  // A line in, a line out.
  changes: (
    <>
      <Stroke d="M32 12V34M21 23H43" color={JADE} width={7} />
      <Stroke d="M21 49H43" color={CORAL} width={7} />
    </>
  ),
};

/** The tile of a thing. Decoration: the thing's name is always beside it, or on the button it is in. */
export function ThingTile({
  thing,
  size = 24,
}: {
  thing: Thing;
  size?: 16 | 20 | 24 | 40;
}) {
  return (
    <svg
      className="thing-tile"
      data-thing={thing}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <rect
        x={0.75}
        y={0.75}
        width={62.5}
        height={62.5}
        rx={13}
        fill={TILE}
        stroke={EDGE}
        strokeWidth={1.5}
      />
      {DRAWN[thing]}
    </svg>
  );
}
