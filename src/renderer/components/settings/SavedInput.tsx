import { type InputHTMLAttributes, useId } from 'react';
import { useSavedField } from './useSavedField';

/** Under a field that saves by itself: why it did not, or that it did. */
export function SavedNote({
  id,
  error,
  kept,
}: {
  id?: string;
  error: string | null;
  kept: boolean;
}) {
  return error ? (
    <div id={id} role="alert" className="conn-status-bad">
      {error}
    </div>
  ) : (
    <span role="status" className="small muted">
      {kept ? 'Saved' : ''}
    </span>
  );
}

/** A text or number setting that saves by itself. */
export function SavedInput({
  value,
  check,
  onSave,
  ...input
}: {
  value: string;
  check: (value: string) => string | null;
  onSave: (value: string) => Promise<boolean>;
} & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'onBlur' | 'onKeyDown'
>) {
  const { draft, set, commit, error, kept } = useSavedField({
    saved: value,
    check,
    save: onSave,
  });
  const note = useId();
  return (
    <>
      <input
        {...input}
        className="field mono"
        value={draft}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? note : undefined}
        onChange={(e) => set(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />{' '}
      <SavedNote id={note} error={error} kept={kept} />
    </>
  );
}
