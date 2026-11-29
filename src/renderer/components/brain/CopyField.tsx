import { useCopied } from '../../hooks/useCopied';

/** A value to hand to someone: shown whole in a box that selects itself on click, with Copy beside it. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const { copied, copy } = useCopied();
  return (
    <div className="copy-field">
      <input
        className="field mono"
        aria-label={label}
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        className="btn btn-sm"
        aria-live="polite"
        onClick={() => void copy(value)}
      >
        {copied !== null ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
