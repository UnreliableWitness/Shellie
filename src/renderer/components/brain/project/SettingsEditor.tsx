import { useId } from 'react';
import { AGENT_IDS } from '../../../../shared/agents';
import {
  SETTINGS_KEYS,
  type PageSettings,
} from '../../../../shared/projectPages';
import { hasHidden } from '../../../../shared/visibleText';
import { PlainText, settingWords, type SettingKey } from './SettingValue';
import type { SettingsDraft } from './settingsDraft';

/** What a field starts with when a person sets it on the project. */
const FIRST: Required<SettingsDraft> = {
  baseBranch: '',
  branchName: '',
  copyFiles: [''],
  copyAgentConfig: true,
  setupCommands: [''],
  runCommands: [{ name: '', command: '' }],
  agentPackages: [...AGENT_IDS],
  reviewCollapse: [''],
};

/** Under a field whose text holds a character that cannot be seen: the text with it shown. */
function AsWritten({ text }: { text: string }) {
  return hasHidden(text) ? (
    <span className="small">
      As written: <PlainText text={text} />
    </span>
  ) : null;
}

/** A command as text over as many lines as it has; a character that cannot be seen is shown under it. */
function CommandInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="project-settings-command">
      <textarea
        className="field mono"
        aria-label={label}
        rows={Math.max(1, value.split('\n').length)}
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <AsWritten text={value} />
    </div>
  );
}

function RowsEditor({
  label,
  add,
  items,
  onChange,
}: {
  label: string;
  add: string;
  items: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="project-settings-rows" role="group" aria-label={label}>
      {items.map((v, i) => (
        <div key={i} className="project-settings-row">
          <CommandInput
            label={`${label} ${i + 1}`}
            value={v}
            onChange={(x) => onChange(items.map((y, j) => (j === i ? x : y)))}
          />
          <button
            type="button"
            className="btn btn-sm"
            aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => onChange([...items, ''])}
      >
        {add}
      </button>
    </div>
  );
}

/** One field's control, for a field that is set. */
function FieldControl({
  k,
  draft,
  start,
  set,
}: {
  k: SettingKey;
  draft: SettingsDraft;
  start: PageSettings | null;
  set: (over: Partial<SettingsDraft>) => void;
}) {
  const label = settingWords(k);
  switch (k) {
    case 'baseBranch':
    case 'branchName':
      return (
        <input
          className="field mono"
          aria-label={label}
          value={draft[k] ?? ''}
          onChange={(e) => set({ [k]: e.target.value })}
        />
      );
    case 'copyFiles':
    case 'reviewCollapse':
    case 'setupCommands':
      return (
        <RowsEditor
          label={label}
          add={k === 'setupCommands' ? 'Add a command' : 'Add a line'}
          items={draft[k] ?? []}
          onChange={(next) => set({ [k]: next })}
        />
      );
    case 'copyAgentConfig':
      return (
        <select
          className="field"
          aria-label={label}
          value={draft.copyAgentConfig ? 'yes' : 'no'}
          onChange={(e) => set({ copyAgentConfig: e.target.value === 'yes' })}
        >
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
    case 'runCommands': {
      const rows = draft.runCommands ?? [];
      const change = (i: number, over: Partial<(typeof rows)[number]>) =>
        set({
          runCommands: rows.map((r, j) => (j === i ? { ...r, ...over } : r)),
        });
      return (
        <div className="project-settings-rows" role="group" aria-label={label}>
          {rows.map((r, i) => (
            <div key={i} className="project-settings-row is-run">
              <div className="project-settings-command">
                <input
                  className="field"
                  aria-label={`Run command name ${i + 1}`}
                  placeholder="Name, such as dev"
                  value={r.name}
                  onChange={(e) => change(i, { name: e.target.value })}
                />
                <AsWritten text={r.name} />
              </div>
              <CommandInput
                label={`Run command ${i + 1}`}
                value={r.command}
                onChange={(command) => change(i, { command })}
              />
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Remove run command ${i + 1}`}
                onClick={() =>
                  set({ runCommands: rows.filter((_, j) => j !== i) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              set({ runCommands: [...rows, { name: '', command: '' }] })
            }
          >
            Add a run command
          </button>
        </div>
      );
    }
    case 'agentPackages': {
      const chosen = draft.agentPackages || [];
      // A name on the page that Shellie does not know stays in the list to see and to untick.
      const names = [
        ...new Set<string>([
          ...AGENT_IDS,
          ...(start?.agentPackages || []),
          ...chosen,
        ]),
      ];
      return (
        <div className="project-settings-ticks" role="group" aria-label={label}>
          {names.map((n) => (
            <label key={n} className="checkbox">
              <input
                type="checkbox"
                checked={chosen.includes(n)}
                onChange={(e) => {
                  const next = names.filter((x) =>
                    x === n ? e.target.checked : chosen.includes(x),
                  );
                  // None ticked is Off, as in Settings.
                  set({ agentPackages: next.length > 0 ? next : false });
                }}
              />
              <PlainText text={n} />
            </label>
          ))}
          {draft.agentPackages === false && (
            <span className="muted small">Off</span>
          )}
        </div>
      );
    }
  }
}

/** Every setting a repository's page can hold, each ticked when the project sets it. */
export function SettingsEditor({
  draft,
  start,
  onChange,
}: {
  draft: SettingsDraft;
  /** The page's settings when the edit started. */
  start: PageSettings | null;
  onChange: (next: SettingsDraft) => void;
}) {
  const id = useId();
  return (
    <div className="project-settings-editor small">
      <p className="muted">
        A setting that is not ticked keeps Shellie&rsquo;s default.
      </p>
      {SETTINGS_KEYS.map((k) => {
        const on = draft[k] !== undefined;
        return (
          <div key={k} className="project-settings-edit">
            <label className="checkbox" htmlFor={`${id}-${k}`}>
              <input
                id={`${id}-${k}`}
                type="checkbox"
                checked={on}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    [k]: e.target.checked ? FIRST[k] : undefined,
                  })
                }
              />
              {settingWords(k)}
            </label>
            {on && (
              <FieldControl
                k={k}
                draft={draft}
                start={start}
                set={(over) => onChange({ ...draft, ...over })}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
