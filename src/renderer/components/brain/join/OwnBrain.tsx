import type { JoinProject } from '../../../../shared/brainShare';
import { andList } from '../../../../shared/text';
import { roleNote } from '../../addProject/choice';
import { ProjectMap } from '../../projectMap/ProjectMap';

/**
 * The team has a project for what the person set up alone: what stays, what changes and what is archived when theirs
 * takes its place. Nothing happens before the switch.
 */
export function OwnBrain({
  page,
  own,
  team,
  error,
  busy,
  onSwitch,
  onKeep,
}: {
  page: JoinProject;
  own: NonNullable<JoinProject['ownBrain']>;
  /** The team's name for the project. */
  team: string;
  /** Why the last switch did not work. */
  error: string | null;
  busy: boolean;
  onSwitch: () => void;
  onKeep: () => void;
}) {
  const fresh = page.repositories
    .filter((r) => !r.here && r.problems.length === 0)
    .map((r) => r.name);
  const changes = [
    // Two projects of one name cannot be told apart: with the team's name taken, this one keeps its own.
    ...(own.project !== team && !page.alsoHere.includes(team)
      ? [`the name becomes ${team}`]
      : []),
    ...(fresh.length > 0 ? [`you get ${andList(fresh)} too`] : []),
  ].join(', and ');
  return (
    <div className="own-brain">
      <div className="own-brain-text">
        <h2>Switch to your team’s project?</h2>
        <p className="muted">
          You have a project of your own, {own.project}. Your team has one for
          the same code, called {team}.
        </p>
        <dl className="card own-brain-list">
          <div>
            <dt>Stays</dt>
            <dd>Your tasks, hours and costs.</dd>
          </div>
          <div>
            <dt>Changes</dt>
            <dd>
              {changes && `${changes[0].toUpperCase()}${changes.slice(1)}. `}
              Your tasks use the team’s brain.
            </dd>
          </div>
          <div>
            <dt>Archived</dt>
            <dd>
              Your own brain. Your team does not see it, and you can restore it.
            </dd>
          </div>
        </dl>
        {page.alsoHere.map((name) => (
          <p key={name}>
            Your project {name} has a repository of {team} too. It stays as it
            is.
          </p>
        ))}
        {error && (
          <p role="alert" className="conn-status-bad">
            {error}
          </p>
        )}
        <div className="share-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={onSwitch}
          >
            Switch to {team}
          </button>
          <button type="button" className="btn" onClick={onKeep}>
            Keep my own
          </button>
        </div>
        <p className="muted">
          When you keep your own, nothing changes. You can switch later.
        </p>
      </div>
      <ProjectMap
        name={team}
        repositories={page.repositories.map((r) => ({
          name: r.name,
          role: r.role ?? 'work',
          note: r.here
            ? 'here'
            : r.role === 'work'
              ? 'new for you'
              : roleNote(r.role ?? 'work'),
          here: r.here,
        }))}
      />
    </div>
  );
}
