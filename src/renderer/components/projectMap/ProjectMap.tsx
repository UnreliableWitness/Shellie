/** A project drawn: its brain in the middle and its repositories around it, all equal. */
import type { RepositoryRole } from '../../../shared/projectPages';
import { andList } from '../../../shared/text';
import { MAP_PLACES, MAP_WIDTH, mapLayout, type Place } from './layout';
import { GREY, Stroke } from '../ui/tileParts';
import { Link, Room, Tile } from './symbols';

export type MapRepository = {
  name: string;
  /** What the map says under its name: what it is for, or how far its download is. */
  note: string;
  role: RepositoryRole;
  /** On this computer; else drawn in grey with dashes. */
  here: boolean;
};

const NAME_MAX = 18;

function Words({
  x,
  y,
  name,
  note,
}: {
  x: number;
  y: number;
  name: string;
  note: string;
}) {
  const long = name.length > NAME_MAX;
  return (
    <>
      <text className="map-name" x={x} y={y}>
        {long && <title>{name}</title>}
        {long ? `${name.slice(0, NAME_MAX - 1)}…` : name}
      </text>
      <text className="map-note" x={x} y={y + 16}>
        {note}
      </text>
    </>
  );
}

function inWords(name: string, repositories: MapRepository[]): string {
  const names = andList(repositories.map((r) => r.name));
  const away = repositories.filter((r) => !r.here).map((r) => r.name);
  if (repositories.length === 0) return `${name}, without repositories yet.`;
  if (away.length === 0) return `${name}, with ${names}.`;
  return `${name}, with ${names}. ${andList(away)} ${away.length === 1 ? 'is' : 'are'} not on this computer yet.`;
}

/** `room`: one empty place beside them, as more can be added. */
export function ProjectMap({
  name,
  repositories,
  room = false,
}: {
  name: string;
  repositories: MapRepository[];
  room?: boolean;
}) {
  const count = repositories.length + (room ? 1 : 0);
  const { brain, places, height } = mapLayout(count);
  const shown =
    count > MAP_PLACES ? repositories.slice(0, MAP_PLACES - 1) : repositories;
  const more = repositories.length - shown.length;
  const last: Place | undefined = places[shown.length];
  /** A line down the middle starts under the project's name. */
  const from = (p: Place) =>
    [
      brain.x,
      p.x === brain.x && p.y > brain.y ? brain.y + 86 : brain.y,
    ] as const;
  return (
    <svg
      className="project-map"
      viewBox={`0 0 ${MAP_WIDTH} ${height}`}
      role="img"
      aria-label={inWords(name, repositories)}
    >
      {shown.map((r, i) => (
        <Link
          key={r.name}
          from={from(places[i])}
          to={[places[i].x, places[i].y]}
          on={r.here}
        />
      ))}
      {last && <Link from={from(last)} to={[last.x, last.y]} on={false} />}
      <Tile symbol="brain" on x={brain.x} y={brain.y} size={88} />
      <Words x={brain.x} y={brain.y + 64} name={name} note="brain" />
      {shown.map((r, i) => (
        <g key={r.name}>
          <Tile
            symbol={r.role === 'work' ? 'work' : 'read'}
            on={r.here}
            x={places[i].x}
            y={places[i].y}
            size={56}
          />
          <Words
            x={places[i].x}
            y={places[i].label}
            name={r.name}
            note={r.note}
          />
        </g>
      ))}
      {last && (
        <>
          <Room
            x={last.x}
            y={last.y}
            size={56}
            sign={more > 0 ? 'dots' : 'plus'}
          />
          <Words
            x={last.x}
            y={last.label}
            name={more > 0 ? `and ${more} more` : 'add more'}
            note={more > 0 ? '' : 'if you like'}
          />
        </>
      )}
    </svg>
  );
}

/** The map before anything is chosen. */
export function EmptyMap() {
  return (
    <div className="project-map-empty">
      <svg
        className="project-map"
        viewBox="0 0 360 250"
        role="img"
        aria-label="An empty map: your project will be drawn here"
      >
        <Link from={[180, 170]} to={[80, 60]} on={false} />
        <Link from={[180, 170]} to={[280, 60]} on={false} />
        <Tile symbol="brain" on x={180} y={170} size={88} />
        <Room x={80} y={60} size={56} />
        <Room x={280} y={60} size={56} />
      </svg>
      <p className="muted">Your project is drawn here as you go.</p>
    </div>
  );
}

const SIDE = [
  [410, 46],
  [458, 100],
  [410, 154],
] as const;

/** Joining: a person, and a brain that has everything already. */
export function JoinPicture() {
  return (
    <svg
      className="project-picture"
      viewBox="0 0 520 200"
      role="img"
      aria-label="You, connected to a brain that already has its repositories"
    >
      <Link from={[70, 100]} to={[300, 100]} />
      <Stroke d="M196 90L206 100L196 110" color={GREY} width={3} />
      {SIDE.map((to) => (
        <Link key={to[1]} from={[300, 100]} to={to} />
      ))}
      <Tile symbol="person" on x={70} y={100} />
      <Tile symbol="brain" on x={300} y={100} size={88} />
      {SIDE.map(([x, y], i) => (
        <Tile
          key={y}
          symbol={i === 2 ? 'read' : 'work'}
          on
          x={x}
          y={y}
          size={48}
        />
      ))}
    </svg>
  );
}

const ROOMS = [
  [392, 46],
  [440, 100],
  [392, 154],
] as const;

/** Starting: one repository with a new brain. */
export function NewPicture() {
  return (
    <svg
      className="project-picture"
      viewBox="0 0 520 200"
      role="img"
      aria-label="One repository with a new brain, and room for more"
    >
      <Link from={[150, 100]} to={[280, 100]} />
      {ROOMS.map((to) => (
        <Link key={to[1]} from={[280, 100]} to={to} on={false} />
      ))}
      <Tile symbol="work" on x={150} y={100} />
      <Tile symbol="brain" on x={280} y={100} size={88} />
      {ROOMS.map(([x, y]) => (
        <Room key={y} x={x} y={y} size={48} sign="plus" />
      ))}
    </svg>
  );
}
