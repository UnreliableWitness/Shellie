import { useEffect, useMemo } from 'react';
import { AZURE_WORDS, GITHUB_WORDS } from '../../../shared/trackers';
import type {
  Connection,
  StartSettings,
  WorkItemTypeMeta,
} from '../../../shared/types';
import { useWorkItemTypes } from '../../workItemTypes';
import { SettingRow } from './SettingRow';

/** A project's work item types from the session cache, loaded while `active`; null while loading or without a project. */
export function useProjectTypes(
  connectionId: string | null,
  active: boolean,
): WorkItemTypeMeta[] | null {
  const load = useWorkItemTypes((s) => s.load);
  const entry = useWorkItemTypes((s) =>
    connectionId ? s.byConnection[connectionId] : undefined,
  );
  useEffect(() => {
    if (active && connectionId) load(connectionId);
  }, [active, connectionId, load]);
  return useMemo(
    () => (active && entry?.status === 'ok' ? [...entry.types.values()] : null),
    [active, entry],
  );
}

/** What the start rows need of a GitHub project: whether its board has a Status field; null for Azure DevOps. */
export const githubStart = (
  c: Pick<Connection, 'provider' | 'github'>,
): { status: boolean } | null =>
  c.provider === 'github' ? { status: !!c.github?.board?.statusFieldId } : null;

/**
 * The three "work items on start" controls, shared by the Project scope (the default) and the Repository scope
 * (an override). Reset goes back to the app default. `types` null means still loading; `disabled` greys the
 * controls and shows `hint` in their place. Row ids are `<scope>-workitems-*`. For a GitHub project (`github`) the
 * states are the board's Status options: any but done can be chosen, and without a Status field there is nothing
 * to move, so the move and state rows are hidden.
 */
export function StartSettingsRows({
  value,
  onChange,
  types,
  scope,
  category,
  disabled = false,
  hint,
  github = null,
}: {
  /** Set for a GitHub project: whether its board has a Status field. */
  github?: { status: boolean } | null;
  value: StartSettings;
  onChange(next: StartSettings): void;
  types: WorkItemTypeMeta[] | null;
  scope: 'project' | 'repo';
  category: string;
  disabled?: boolean;
  hint?: string;
}) {
  const idPrefix = `${scope}-workitems`;
  const choose = (type: string, state: string) => {
    const { [type]: _removed, ...rest } = value.stateOverrides;
    onChange({
      ...value,
      stateOverrides: state ? { ...rest, [type]: state } : rest,
    });
  };

  const hintLine = hint ? <div className="muted small">{hint}</div> : null;
  const overridden = Object.keys(value.stateOverrides).length > 0;
  const canMove = !github || github.status;
  // A GitHub project says issue where Azure DevOps says work item.
  const noun = (github ? GITHUB_WORDS : AZURE_WORDS).item;
  const choosable = (category: string | null) =>
    github ? category !== 'done' : category === 'doing';

  return (
    <>
      {canMove && (
        <SettingRow
          id={`${idPrefix}-move`}
          scope={scope}
          category={category}
          title="Move to In Progress"
          description={
            github
              ? 'Start moves the issue to In Progress on the board.'
              : "Start moves the work item to its type's In Progress state."
          }
          keywords={['Move the work item to In Progress on start', 'state']}
          modified={!value.moveToInProgress}
          onReset={() => onChange({ ...value, moveToInProgress: true })}
        >
          <label className="checkbox">
            <input
              type="checkbox"
              disabled={disabled}
              checked={value.moveToInProgress}
              onChange={(e) =>
                onChange({ ...value, moveToInProgress: e.target.checked })
              }
            />{' '}
            Move the {noun} to In Progress on start
          </label>
          {hintLine}
        </SettingRow>
      )}
      <SettingRow
        id={`${idPrefix}-assign`}
        scope={scope}
        category={category}
        title="Assign to me"
        description={`Start assigns an unassigned ${noun} to you.`}
        keywords={['Assign it to me if unassigned']}
        modified={!value.assignToMe}
        onReset={() => onChange({ ...value, assignToMe: true })}
      >
        <label className="checkbox">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.assignToMe}
            onChange={(e) =>
              onChange({ ...value, assignToMe: e.target.checked })
            }
          />{' '}
          Assign it to me if unassigned
        </label>
        {hintLine}
      </SettingRow>
      {canMove && (
        <SettingRow
          id={`${idPrefix}-states`}
          scope={scope}
          category={category}
          title="In Progress state per type"
          description={
            github
              ? 'The board status Start moves each issue type to; Default is the status named In Progress.'
              : "The state Start moves each work item type to; Default is the type's first In Progress state."
          }
          keywords={['type', 'state', 'override']}
          modified={overridden}
          onReset={() => onChange({ ...value, stateOverrides: {} })}
        >
          {disabled ? (
            hintLine
          ) : types === null ? (
            <div className="muted small">Loading&hellip;</div>
          ) : (
            types.map((t) => (
              <div key={t.name} className="small" style={{ marginTop: 4 }}>
                <span>{t.name}</span>{' '}
                <select
                  className="field"
                  aria-label={`In Progress state for ${t.name}`}
                  value={value.stateOverrides[t.name] ?? ''}
                  onChange={(e) => choose(t.name, e.target.value)}
                >
                  <option value="">Default</option>
                  {t.states
                    .filter((s) => choosable(s.category))
                    .map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
            ))
          )}
        </SettingRow>
      )}
    </>
  );
}
