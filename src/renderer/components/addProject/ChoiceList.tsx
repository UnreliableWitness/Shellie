import type { TeamBrain } from '../../../shared/addProject';
import type { RepositoryRole } from '../../../shared/projectPages';
import { andList } from '../../../shared/text';
import type { Connection } from '../../../shared/types';
import { ROLES, type Group, type Pick, type Reached } from './choice';

/** What a row may say instead of a tick. */
export type RowState = {
  /** The project here that has it. */
  project?: Connection;
  /** It is in the project that is added to. */
  already?: boolean;
  /** The team's projects that work on it. */
  teams: TeamBrain[];
  /** Why it cannot be ticked now. */
  off?: string;
};

type Does = {
  onTick: (r: Reached, on: boolean) => void;
  onRole: (key: string, role: RepositoryRole) => void;
  onOpen: (c: Connection) => void;
  onTeams: (r: Reached) => void;
  onJoin: (r: Reached) => void;
};

function Row({
  r,
  pick,
  state,
  ...does
}: { r: Reached; pick: Pick | undefined; state: RowState } & Does) {
  const { name } = r.choice;
  const kind = r.choice.private ? 'private' : 'public';
  const words = (said: string) => (
    <span className="grow">
      <strong>{name}</strong> <span className="muted">{said}</span>
    </span>
  );
  if (r.choice.brain)
    return (
      <li className="choice-row is-off">
        {words('a brain')}
        <button
          type="button"
          className="link"
          onClick={() => does.onJoin(r)}
          aria-label={`Join ${name}`}
        >
          Join
        </button>
      </li>
    );
  if (state.already)
    return <li className="choice-row is-off">{words('in it already')}</li>;
  if (state.project)
    return (
      <li className="choice-row is-off">
        {words(`in your project ${state.project.project}`)}
        <button
          type="button"
          className="link"
          onClick={() => does.onOpen(state.project!)}
        >
          Open {state.project.project}
        </button>
      </li>
    );
  const teams = state.teams;
  const has = teams.length > 0 && !pick?.alone;
  const see = has && (
    <button type="button" className="link" onClick={() => does.onTeams(r)}>
      See{' '}
      {teams.length === 1
        ? teams[0].project
        : teams.length === 2
          ? 'both'
          : 'all'}
    </button>
  );
  const teamSaid = `your team has it in ${andList(teams.map((t) => t.project))}`;
  if (has && !pick)
    return (
      <li className="choice-row is-off">
        {words(teamSaid)}
        {see}
      </li>
    );
  if (state.off && !pick)
    return (
      <li className="choice-row is-off" title={state.off}>
        {words(kind)}
      </li>
    );
  return (
    <li className="choice-row" data-picked={pick ? true : undefined}>
      <label className="grow">
        <input
          type="checkbox"
          checked={pick !== undefined}
          onChange={(e) => does.onTick(r, e.target.checked)}
        />
        <span>
          <strong>{name}</strong>{' '}
          <span className="muted">{has ? teamSaid : kind}</span>
        </span>
      </label>
      {see}
      {pick && (
        <select
          className="field"
          aria-label={`What is ${name} for?`}
          value={pick.role}
          onChange={(e) =>
            does.onRole(pick.key, e.target.value as RepositoryRole)
          }
        >
          {ROLES.map((x) => (
            <option key={x.role} value={x.role}>
              {x.label}
            </option>
          ))}
        </select>
      )}
    </li>
  );
}

/** The repositories by owner, one list each. Once one is ticked the other owners' are off, and say why. */
export function ChoiceList({
  groups,
  picks,
  stateOf,
  ...does
}: {
  groups: Group[];
  picks: readonly Pick[];
  stateOf: (r: Reached) => RowState;
} & Does) {
  const first = picks[0]?.choice;
  return (
    <>
      {groups.map((g) => {
        const other =
          first && first.owner.toLowerCase() !== g.owner.toLowerCase();
        const logins = [
          ...new Set(g.rows.flatMap((r) => r.ways.map((w) => w.login ?? ''))),
        ].filter(Boolean);
        return (
          <section key={g.owner} aria-label={`${g.owner} on GitHub`}>
            <div className="choice-owner muted">
              <h2>
                {g.owner} <span>on GitHub</span>
              </h2>
              {logins.length > 0 && <span>Signed in as {andList(logins)}</span>}
            </div>
            {other && (
              <p className="muted">
                A project’s repositories have one owner. Untick{' '}
                {picks.length === 1 ? first.name : 'the others'} to choose here.
              </p>
            )}
            <ul className="card choice-rows">
              {g.rows.map((r) => (
                <Row
                  key={r.key}
                  r={r}
                  pick={picks.find((p) => p.key === r.key)}
                  state={stateOf(r)}
                  {...does}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** Rows that are still to come. */
export function ChoiceSkeleton() {
  return (
    <ul className="card choice-rows" aria-hidden="true">
      {[120, 160, 96, 140].map((w) => (
        <li key={w} className="choice-row">
          <span className="choice-bar" style={{ width: 16 }} />
          <span className="choice-bar" style={{ width: w }} />
        </li>
      ))}
    </ul>
  );
}
