import type { TeamBrain } from '../../../shared/addProject';
import { andList } from '../../../shared/text';
import { useStore, type Screen } from '../../store';
import { ProjectMap } from '../projectMap/ProjectMap';
import { roleNote } from './choice';
import { SetUpPage } from './SetUpPage';

/** The join of a team's project, from this page. */
export const joinOf = (
  joinLink: string,
  from?: 'get-started',
  back?: Screen,
): Extract<Screen, { kind: 'brain-join' }> => ({
  kind: 'brain-join',
  link: joinLink,
  via: 'card',
  ...(from && { from }),
  ...(back && { back }),
});

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];

function repositoriesInWords(b: TeamBrain): string {
  const of = (work: boolean) =>
    b.repositories
      .filter((r) => (r.role === 'work') === work)
      .map((r) => r.name);
  const work = of(true);
  const read = of(false);
  return [
    work.length && `${andList(work)}, which you change`,
    read.length && `${andList(read)} to read`,
  ]
    .filter(Boolean)
    .join(', and ');
}

function Has({ brain }: { brain: TeamBrain }) {
  const n = brain.repositories.length;
  const lines = [
    [
      `${COUNTS[n] ?? n} ${n === 1 ? 'repository' : 'repositories'}`,
      repositoriesInWords(brain),
    ],
    ['Their settings and commands', 'You say yes before anything runs'],
    ['What your team knows', 'Every task you start gets it'],
  ];
  return (
    <ul className="card set-up-list">
      {lines.map(([what, detail]) => (
        <li key={what} data-state="done">
          <span className="set-up-badge" aria-hidden="true">
            ✓
          </span>
          <span>
            <strong>{what}</strong>
            <br />
            <span className="muted">{detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The repository that was picked is in a project of the team: join that first, or start one apart from it. */
export function TeamHasIt({
  name,
  brains,
  onAlone,
  onBack,
}: {
  name: string;
  brains: TeamBrain[];
  onAlone: () => void;
  onBack: () => void;
}) {
  const go = useStore((s) => s.go);
  const from = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.from : undefined,
  );
  const join = (b: TeamBrain) => () =>
    go(joinOf(b.joinLink, from, useStore.getState().screen));
  const one = brains.length === 1 ? brains[0] : null;
  return (
    <SetUpPage
      title={`${name} is part of ${one ? one.project : brains.length === 2 ? 'two projects' : `${brains.length} projects`}`}
      sub={
        one
          ? 'Your team already works on it in Shellie. Join, and you get all of it.'
          : 'Your team already works on it in Shellie. Ask a colleague which one you need.'
      }
      map={
        <ProjectMap
          name={brains[0].project}
          repositories={brains[0].repositories.map((r) => ({
            name: r.name,
            note: r.name === name ? 'you picked this' : roleNote(r.role),
            role: r.role,
            here: false,
          }))}
        />
      }
      actions={
        <>
          {one && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={join(one)}
            >
              Join {one.project}
            </button>
          )}
          <button type="button" className="btn" onClick={onBack}>
            Back
          </button>
        </>
      }
    >
      {one ? (
        <Has brain={one} />
      ) : (
        <ul className="card set-up-list">
          {brains.map((b) => (
            <li key={b.joinLink}>
              <span className="grow">
                <strong>{b.project}</strong>
                <br />
                <span className="muted">{repositoriesInWords(b)}</span>
              </span>
              <button type="button" className="btn" onClick={join(b)}>
                Join {b.project}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        <button type="button" className="link" onClick={onAlone}>
          Start a separate project anyway
        </button>
        . Your team will not see it.
      </p>
    </SetUpPage>
  );
}
