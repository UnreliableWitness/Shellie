// src/renderer/components/ui/ConfirmBar.tsx
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
} from 'react';

/**
 * An in-page confirmation for an action that cannot be undone: the question, the action and Cancel.
 * Cancel has the focus, so Enter never confirms by accident; Escape cancels too. Focus goes back to
 * where it was when the bar closes, if that element is still on the page and nothing else took it meanwhile.
 *
 * Also for a question that is no warning (`calm`), and one with a field of its own, which then has the focus first.
 */
export function ConfirmBar({
  message,
  details,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  confirmDisabled = false,
  calm = false,
  keepFocus = false,
  field,
  children,
  second,
  onConfirm,
  onCancel,
}: {
  message: string;
  /** More about what the action does, under the question. */
  details?: ReactNode;
  confirmLabel: string;
  /** The way back's words; Cancel by default. */
  cancelLabel?: string;
  busy?: boolean;
  /** The action waits (Cancel stays usable), e.g. while what it would lose is being checked. */
  confirmDisabled?: boolean;
  /** The action takes nothing away: it is the main button, on a plain ground. */
  calm?: boolean;
  /** It was open before and is only shown again: the focus stays where it is. */
  keepFocus?: boolean;
  /** The field in `children`. */
  field?: RefObject<HTMLElement | null>;
  /** What is filled in or read before the answer, between the question and the buttons. */
  children?: ReactNode;
  /** Another way to say yes, beside the action; it waits when the action does. */
  second?: { label: string; onClick: () => void };
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!keepFocus) (field?.current ?? cancel.current)?.focus();
    return () => {
      // What had it in the bar went with it; else the person, or the next question, has it elsewhere.
      if (before?.isConnected && document.activeElement === document.body)
        before.focus();
    };
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className={calm ? 'confirm-bar is-calm' : 'confirm-bar'}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <span id={id} className="confirm-bar-text">
        {message}
        {details && <span className="confirm-bar-details">{details}</span>}
      </span>
      {children}
      <span className="confirm-bar-actions">
        <button
          type="button"
          className={`btn ${calm ? 'btn-primary' : 'btn-danger'} btn-sm`}
          disabled={busy || confirmDisabled}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        {second && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || confirmDisabled}
            onClick={second.onClick}
          >
            {second.label}
          </button>
        )}
        <button
          ref={cancel}
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={onCancel}
        >
          {cancelLabel}
        </button>
      </span>
    </div>
  );
}
