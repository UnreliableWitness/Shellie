import { useState, type ReactNode } from 'react';
import {
  trackerWords,
  type RepositoryRole,
} from '../../../../shared/projectPages';
import type {
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { lastPart } from '../guide/TeamsParts';
import { isLeftOut } from './leftOut';
import { ROLE_PHRASE } from './partWords';
import { SaveRefused } from './SaveRefused';
import type { FirstTimePick } from './useProjectEditor';

const ROLES: RepositoryRole[] = ['work', 'reference', 'sample'];

/**
 * The first time: no project page in the brain and every repository only found on this computer. A project Shellie
 * cannot propose (no connection here) or with nothing found shows the every-day screen, which says why or offers the
 * project's form alone.
 */
export const isFirstTime = (view: ProjectView): boolean =>
  view.ready &&
  view.project.state === 'proposed' &&
  view.project.facts !== null &&
  view.repositories.length > 0 &&
  view.repositories.every((r) => r.state === 'proposed' && r.facts !== null);

/** The words under the button: why it is off, or that nothing is final. */
export function firstTimeHint(
  ticked: { name: string; role: RepositoryRole | null }[],
): { blocked: boolean; hint: string } {
  if (ticked.length === 0) return { blocked: true, hint: 'Tick at least one.' };
  const ask = ticked.find((t) => !t.role);
  return ask
    ? { blocked: true, hint: `First say what you do with ${ask.name}.` }
    : { blocked: false, hint: 'You can change all of this later.' };
}

/**
 * What Shellie found, ticked unless left out here earlier, with a choice of what the team does with each (preset from
 * the proposal's role), and one button that saves the project page and every ticked repository in one save. The ticks
 * and choices live here: a refused save keeps them as they are. Folders that cannot be added are listed under it.
 */
export function ProjectFirstTime({
  view,
  repositories,
  leftOut,
  busy,
  error,
  onSave,
  onAddRepository,
  addAsk,
  onPartByPart,
}: {
  view: ProjectView;
  /** The repositories as they are shown, with the names that tell two alike apart. */
  repositories: ProjectViewRepository[];
  leftOut: Set<string>;
  busy: boolean;
  /** The save's refusal, in main's words. */
  error: string | null;
  onSave: (picks: FirstTimePick[], unticked: ProjectViewRepository[]) => void;
  /** Add a part, told whether a tick or a choice was changed (the screen asks before that is left). */
  onAddRepository: (changed: boolean) => void;
  /** The question asked before Add a part leaves the changes, under its button. */
  addAsk?: ReactNode;
  /** The every-day screen instead: the project page alone, a repository left out or added one by one, the suggest pass. */
  onPartByPart: () => void;
}) {
  // What the person changed, by page path; the rest follows the view and the list left out (read after the first render).
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [roles, setRoles] = useState<Record<string, RepositoryRole>>({});
  const facts = view.project.facts;
  const name = facts?.name ?? 'this project';
  const isTicked = (r: ProjectViewRepository) =>
    ticks[r.path] ?? !isLeftOut(r, leftOut);
  const roleOf = (r: ProjectViewRepository) =>
    roles[r.path] ?? r.facts?.role ?? null;
  const on = repositories.filter(isTicked);
  // A tick or a choice that differs from what Shellie proposed.
  const changed = repositories.some(
    (r) =>
      (r.path in ticks && ticks[r.path] !== !isLeftOut(r, leftOut)) ||
      (r.path in roles && roles[r.path] !== (r.facts?.role ?? null)),
  );
  const { blocked, hint } = firstTimeHint(
    on.map((r) => ({ name: r.name, role: roleOf(r) })),
  );
  const label =
    on.length === 1
      ? 'Add 1 part to the project'
      : `Add ${on.length} parts to the project`;

  return (
    <section className="brain-first-time" aria-labelledby="brain-first-time-h">
      <div className="brain-first-time-head">
        <h2 id="brain-first-time-h">Which code belongs to {name}?</h2>
        <p className="muted">
          Shellie found these parts on your computer. Each part is a repository:
          a folder of code with its own history. Tick the ones that belong, and
          say what you do with each. Colleagues who join get the same set.
        </p>
      </div>
      <div className="brain-first-time-list">
        {repositories.map((r) => {
          const ticked = isTicked(r);
          const role = roleOf(r);
          return (
            <div
              key={r.path}
              role="group"
              aria-label={`Part ${r.name}`}
              className="brain-first-time-row"
            >
              <label className="brain-first-time-tick">
                <input
                  type="checkbox"
                  checked={ticked}
                  disabled={busy}
                  aria-label={r.name}
                  onChange={() =>
                    setTicks((t) => ({ ...t, [r.path]: !ticked }))
                  }
                />
                <span>
                  <strong>{r.name}</strong>
                  <br />
                  <span className="muted">
                    {r.summary.trim() || 'Shellie found no description.'}
                  </span>
                </span>
              </label>
              {ticked ? (
                <div
                  role="radiogroup"
                  aria-label={`What do you do with ${r.name}?`}
                  className="brain-first-time-roles"
                >
                  {ROLES.map((id) => (
                    <label
                      key={id}
                      className={
                        role === id
                          ? 'brain-first-time-role chosen'
                          : 'brain-first-time-role'
                      }
                    >
                      <input
                        type="radio"
                        name={`first-time-${r.path}`}
                        checked={role === id}
                        disabled={busy}
                        onChange={() =>
                          setRoles((x) => ({ ...x, [r.path]: id }))
                        }
                      />
                      <span>{ROLE_PHRASE[id].we}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <span className="brain-first-time-off muted">
                  Not part of this project
                </span>
              )}
            </div>
          );
        })}
        <div className="brain-first-time-more muted">
          Something missing?{' '}
          <button
            type="button"
            className="link"
            onClick={() => onAddRepository(changed)}
          >
            Add a part
          </button>
          {addAsk}
        </div>
      </div>
      <div className="brain-first-time-foot">
        <button
          type="button"
          className="btn btn-primary"
          disabled={blocked || busy}
          onClick={() =>
            onSave(
              on.map((r) => ({ r, role: roleOf(r)!, label: r.name })),
              repositories.filter((r) => !isTicked(r)),
            )
          }
        >
          {busy ? 'Adding…' : label}
        </button>
        <span role="status">{hint}</span>
        {facts && (
          <span className="brain-first-time-tracker muted">
            Work items come from{' '}
            {trackerWords(facts.tracker, view.project.boardTitle)}. That is
            already set up.
          </span>
        )}
      </div>
      <p className="brain-first-time-skip small">
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={onPartByPart}
        >
          Add only the project, or set it up part by part
        </button>
      </p>
      {error && <SaveRefused text={`${error} Nothing was saved.`} />}
      {view.notProposed.length > 0 && (
        <section className="brain-project-card" aria-label="Not proposed">
          <h3>Not proposed</h3>
          <p className="muted small">
            These folders of the project could not be proposed.
          </p>
          <ul className="brain-project-not small">
            {view.notProposed.map((n) => (
              <li key={n.folder}>
                <span>{lastPart(n.folder)}</span>
                <span className="muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
