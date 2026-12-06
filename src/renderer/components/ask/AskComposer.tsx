import { Dismiss12Regular } from '@fluentui/react-icons';
import { type Ref, type TextareaHTMLAttributes, useId } from 'react';

const MIN_ROWS = 2;
const MAX_ROWS = 8;

/**
 * The box an ask is written in, the same wherever Shellie takes one: Enter sends, Shift+Enter starts a new line,
 * and the box grows with its lines. While a run is under way (`waiting`) it stays usable and sends nothing, so
 * what is typed is kept; `off` disables it with the reason.
 */
export function AskComposer({
  value,
  onChange,
  onSend,
  label,
  placeholder,
  hint = null,
  quote = null,
  onQuoteRemove,
  off = null,
  waiting = null,
  sending = false,
  queued = null,
  onQueue,
  onUnqueue,
  maxLength,
  primary = false,
  sendLabel = 'Ask',
  boxRef,
  boxProps,
}: {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  /** The box's name, and its placeholder unless `placeholder` is given. */
  label: string;
  placeholder?: string;
  /** Shown under an empty box. */
  hint?: string | null;
  /** The selected text the ask is about. */
  quote?: string | null;
  onQuoteRemove?: () => void;
  /** Why nothing can be asked here now. */
  off?: string | null;
  /** A run is under way: the sentence that says so. */
  waiting?: string | null;
  /** The send call is in flight. */
  sending?: boolean;
  /** The ask that waits for the run under way to be done. */
  queued?: string | null;
  /** Keeps what is in the box as the next ask; given by a surface that takes one while a run is under way. */
  onQueue?: () => void;
  onUnqueue?: () => void;
  maxLength?: number;
  /** The button is the page's primary one. */
  primary?: boolean;
  /** The send button's word, where "Ask" is not what it does. */
  sendLabel?: string;
  boxRef?: Ref<HTMLTextAreaElement>;
  boxProps?: Pick<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    'onMouseDown' | 'onFocus'
  >;
}) {
  const id = useId();
  // While a run is under way a surface that keeps a next ask takes one: it is sent when the run is done.
  const queueing = off === null && waiting !== null && onQueue !== undefined;
  const under =
    off ??
    (queueing
      ? queued
        ? 'One ask waits already'
        : 'Sent when this one is done'
      : (waiting ?? (value === '' ? hint : null)));
  const blocked = off !== null || waiting !== null || sending;
  const canSend = !blocked && value.trim() !== '';
  const canQueue = queueing && !queued && !sending && value.trim() !== '';
  const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, value.split('\n').length));

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && quote && onQuoteRemove) {
      e.preventDefault();
      e.stopPropagation();
      onQuoteRemove();
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (canSend) onSend();
    else if (canQueue) onQueue?.();
  };

  return (
    <div className="ask-box">
      {queued && (
        <p className="small ask-chip">
          <span className="ask-chip-text">{`Next: ${queued}`}</span>
          <button
            type="button"
            className="ibtn ask-chip-x"
            aria-label="Take the waiting ask back"
            onClick={onUnqueue}
          >
            <Dismiss12Regular aria-hidden="true" />
          </button>
        </p>
      )}
      {quote && (
        <p className="small ask-chip">
          <span className="ask-chip-text">{`About: “${quote}”`}</span>
          <button
            type="button"
            className="ibtn ask-chip-x"
            aria-label="Remove the selected text from the ask"
            onClick={onQuoteRemove}
          >
            <Dismiss12Regular aria-hidden="true" />
          </button>
        </p>
      )}
      <textarea
        ref={boxRef}
        className="ask-box-text"
        rows={rows}
        aria-label={label}
        aria-describedby={under ? `${id}-under` : undefined}
        placeholder={placeholder ?? label}
        maxLength={maxLength}
        disabled={off !== null}
        readOnly={sending}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        {...boxProps}
      />
      <div className="ask-box-foot">
        <span id={`${id}-under`} className="muted small">
          {under}
        </span>
        <button
          type="button"
          className={primary ? 'btn btn-primary' : 'btn'}
          disabled={queueing ? !canQueue : !canSend}
          onClick={queueing ? onQueue : onSend}
        >
          {queueing ? 'Ask next' : sendLabel}
        </button>
      </div>
    </div>
  );
}
