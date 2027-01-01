import type { ReactNode } from 'react';
import { Link, Tile } from '../projectMap/symbols';
import { EDGE, GREY, JADE, Stroke, TILE } from '../ui/tileParts';
import { SetUpPage } from './SetUpPage';

function Panel({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={8}
      fill={TILE}
      stroke={EDGE}
      strokeWidth={1.5}
    />
  );
}

const STEPS: { title: string; text: string; picture: ReactNode }[] = [
  {
    title: 'You pick an issue',
    text: 'The project’s brain tells the agent what your team already knows about it.',
    picture: (
      <>
        <Panel x={30} y={30} w={96} h={60} />
        <circle cx={48} cy={50} r={6} fill={JADE} />
        <Stroke d="M62 50H112M44 72H98" color={GREY} width={5} />
        <Link from={[126, 60]} to={[196, 60]} />
        <Tile symbol="brain" on x={230} y={60} />
      </>
    ),
  },
  {
    title: 'Your agent works on a copy',
    text: 'Each task has a branch and folder of its own. Your own work is not touched.',
    picture: (
      <>
        <Tile symbol="work" on x={70} y={60} />
        <Link from={[104, 60]} to={[160, 60]} />
        <Panel x={160} y={22} w={112} h={76} />
        <Stroke d="M176 44L186 54L176 64" color={JADE} width={5} />
        <Stroke d="M196 64H240M176 82H226" color={GREY} width={5} />
      </>
    ),
  },
  {
    title: 'You check and finish',
    text: 'You read the change and open the pull request. What was learned goes into the brain.',
    picture: (
      <>
        <Panel x={30} y={26} w={104} h={68} />
        <Stroke d="M46 46H98M46 62H86" color={GREY} width={5} />
        <Stroke d="M92 72L102 82L120 60" color={JADE} width={6} />
        <Link from={[134, 60]} to={[196, 60]} />
        <Tile symbol="brain" on x={230} y={60} />
      </>
    ),
  },
];

/** What Shellie does, in three pictures, for who wants to look before they start. */
export function HowATaskGoes({
  onStart,
  onBack,
}: {
  onStart: () => void;
  onBack: () => void;
}) {
  return (
    <SetUpPage
      title="How a task goes in Shellie"
      sub="From an issue to merged code, and you stay in charge."
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={onStart}>
            Add your project
          </button>
          <button type="button" className="btn" onClick={onBack}>
            Back
          </button>
        </>
      }
    >
      <ol className="tour">
        {STEPS.map((s, i) => (
          <li key={s.title} className="card start-way">
            <div className="start-way-picture">
              <svg
                className="project-picture"
                viewBox="0 0 300 120"
                aria-hidden="true"
              >
                {s.picture}
              </svg>
            </div>
            <div className="start-way-body">
              <h3>
                {i + 1}. {s.title}
              </h3>
              <p className="muted">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </SetUpPage>
  );
}
