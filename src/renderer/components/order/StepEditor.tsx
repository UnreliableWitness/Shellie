import { type ReactNode, useId, useState } from 'react';

export type Option = {
  value: string;
  label: string;
  /** Why it cannot be picked. */
  off?: string;
};

/** More than this many do not fit in a row of buttons. */
const MAX_BUTTONS = 10;

type ChoiceProps = {
  label: string;
  options: Option[];
  value: string | null;
  busy: boolean;
  onPick: (value: string) => void;
};

/** A long list. A pick asks the model a question, so walking the list with the arrow keys must not pick each one. */
function LongChoice({ label, options, value, busy, onPick }: ChoiceProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  return (
    <div className="order-choice">
      <label className="muted" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="field"
        value={draft ?? ''}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
      >
        {value === null && (
          <option value="" disabled>
            Choose a model
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {draft !== null && draft !== value && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => onPick(draft)}
        >
          Use this one
        </button>
      )}
    </div>
  );
}

export function Choice({ label, options, value, busy, onPick }: ChoiceProps) {
  if (options.length > MAX_BUTTONS)
    return (
      <LongChoice key={value} {...{ label, options, value, busy, onPick }} />
    );
  return (
    <div className="order-choice" role="group" aria-label={label}>
      <span className="muted">{label}</span>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="order-option"
          aria-pressed={o.value === value}
          disabled={busy || o.off !== undefined}
          title={o.off}
          onClick={() => onPick(o.value)}
        >
          {o.label}
          {o.off && <span className="small"> ({o.off})</span>}
        </button>
      ))}
    </div>
  );
}

/** Changes one card: its agent, its model, its place. */
export function StepEditor({
  title,
  agents,
  agent,
  onAgent,
  models,
  model,
  onModel,
  busy = false,
  onEarlier,
  onRemove,
  onClose,
  children,
}: {
  title: string;
  agents: Option[];
  agent: string | null;
  onAgent: (value: string) => void;
  /** Null while there is nothing to choose; `children` says why. */
  models: Option[] | null;
  model: string | null;
  onModel: (value: string) => void;
  busy?: boolean;
  /** Absent for the first card. */
  onEarlier?: () => void;
  /** Absent for the only card. */
  onRemove?: () => void;
  onClose: () => void;
  /** What there is to say: a test that runs or failed. */
  children?: ReactNode;
}) {
  return (
    <div className="order-edit" role="group" aria-label={title}>
      <Choice
        label="Agent"
        options={agents}
        value={agent}
        busy={busy}
        onPick={onAgent}
      />
      {models && (
        <Choice
          label="Model"
          options={models}
          value={model}
          busy={busy}
          onPick={onModel}
        />
      )}
      {children}
      <div className="order-edit-foot">
        {onEarlier && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onEarlier}
          >
            Move earlier
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onRemove}
          >
            Remove
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
