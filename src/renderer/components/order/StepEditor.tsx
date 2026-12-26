import type { ReactNode } from 'react';

export type Option = {
  value: string;
  label: string;
  /** Why it cannot be picked. */
  off?: string;
};

/** More than this many do not fit in a row of buttons. */
const MAX_BUTTONS = 10;

export function Choice({
  label,
  options,
  value,
  busy,
  onPick,
}: {
  label: string;
  options: Option[];
  value: string | null;
  busy: boolean;
  onPick: (value: string) => void;
}) {
  if (options.length > MAX_BUTTONS)
    return (
      <label className="order-choice">
        <span className="muted">{label}</span>
        <select
          className="field"
          value={value ?? ''}
          disabled={busy}
          onChange={(e) => onPick(e.target.value)}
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
      </label>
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
