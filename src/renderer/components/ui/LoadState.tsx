import { type ReactNode, useEffect, useState } from 'react';

/** Before this, a load says nothing: most answer quicker, and a flash of "Reading…" is noise. */
const LOADING_DELAY_MS = 400;

const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** "14:05" today; "28 Nov 14:05" on another day, so data read days ago does not read as today's. */
const when = (d: Date) =>
  d.toDateString() === new Date().toDateString()
    ? hhmm(d)
    : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${hhmm(d)}`;

/** A load under way: nothing for a moment, then one quiet line. */
export function Loading({
  text = 'Reading…',
  delayMs = LOADING_DELAY_MS,
}: {
  text?: string;
  delayMs?: number;
}) {
  const [shown, setShown] = useState(delayMs <= 0);
  useEffect(() => {
    if (delayMs <= 0) return;
    const t = setTimeout(() => setShown(true), delayMs);
    return () => clearTimeout(t);
  }, [delayMs]);
  if (!shown) return null;
  return (
    <p className="load-line muted small" aria-live="polite">
      {text}
    </p>
  );
}

/** Nothing to show: why, and the next step (`children` are its actions). */
export function Empty({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <div className="load-state">
      <span>{title}</span>
      {note && <span className="muted small">{note}</span>}
      {children && <div className="load-state-actions">{children}</div>}
    </div>
  );
}

/** The raw text behind a failure, for a bug report: hidden until asked for, with Copy. */
function Details({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="link small"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Details
      </button>
      {open && (
        <div className="load-details">
          <code className="mono small muted">{text}</code>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void navigator.clipboard?.writeText(text)}
          >
            Copy details
          </button>
        </div>
      )}
    </>
  );
}

/** A read that failed: what could not be read in plain words, Try again, and the raw text behind Details. */
export function Failed({
  what,
  note,
  details,
  onRetry,
  busy = false,
}: {
  what: string;
  /** A reason worth reading as it is (main's own words for a person, e.g. a missing token scope). */
  note?: string | null;
  details?: string | null;
  onRetry?: () => void;
  busy?: boolean;
}) {
  return (
    <div className="load-state" role="alert">
      <span className="load-state-what">
        <span className="load-dot is-failed" aria-hidden="true" />
        {what}
      </span>
      {note && <span className="muted small">{note}</span>}
      {(onRetry || details) && (
        <div className="load-state-actions">
          {onRetry && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={onRetry}
            >
              {busy ? 'Trying again…' : 'Try again'}
            </button>
          )}
          {details && <Details text={details} />}
        </div>
      )}
    </div>
  );
}

/** Data shown before a refresh that failed: it stays, and says from when. */
export function Stale({
  what,
  at,
  onRetry,
  busy = false,
}: {
  what: string;
  at: Date;
  onRetry: () => void;
  busy?: boolean;
}) {
  return (
    <div className="load-stale" role="status">
      <span className="load-dot is-stale" aria-hidden="true" />
      <span className="load-stale-text">{`Showing ${what} as of ${when(at)}. It could not be read again.`}</span>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={onRetry}
      >
        {busy ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  );
}

/**
 * What a band shows from a read (`useLiveQuery`'s `{ value, error, reload }`): Failed when nothing was read, the
 * quiet loading line while reading, the content with a Stale line when a refresh failed, `empty` when there is
 * nothing, else the content. A failure never shows as empty.
 */
export function LoadState<T>({
  query,
  what,
  stale,
  details,
  loading,
  isEmpty,
  empty,
  children,
}: {
  query: { value: T | null; error: boolean; reload: () => void };
  /** The Failed sentence, e.g. "The log could not be read." */
  what: string;
  /** What Stale names, e.g. "the log". */
  stale: string;
  details?: string | null;
  loading?: string;
  isEmpty?: (value: T) => boolean;
  empty?: ReactNode;
  children: (value: T) => ReactNode;
}) {
  const { value, error, reload } = query;
  // When the shown value was read; a failed refresh says this time.
  const [readAt, setReadAt] = useState<Date>(() => new Date());
  useEffect(() => {
    if (value !== null && !error) setReadAt(new Date());
  }, [value, error]);
  if (value === null)
    return error ? (
      <Failed what={what} details={details} onRetry={reload} />
    ) : (
      <Loading text={loading} />
    );
  const body = isEmpty?.(value) ? empty : children(value);
  return (
    <>
      {error && <Stale what={stale} at={readAt} onRetry={reload} />}
      {body}
    </>
  );
}
