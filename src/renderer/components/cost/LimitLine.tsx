import type { DayLimit, Used } from '../../../shared/dayLimit';
import { useStore } from '../../store';
import { amount, usedOfLimit } from './limitWords';

/** A daily limit where it used to be set: today's use of it, and the way to the page that changes it. */
export function LimitLine({
  label = 'Daily limit',
  limit,
  used,
  none = 'none',
  bare = false,
}: {
  label?: string;
  limit: { kind: 'none' } | DayLimit | null;
  /** Null while it is not known: then only the limit is said. */
  used: Used | null;
  /** What it says without a limit. */
  none?: string;
  /** The label stands beside it already. */
  bare?: boolean;
}) {
  const go = useStore((s) => s.go);
  const says =
    !limit || limit.kind === 'none'
      ? none
      : used
        ? `${usedOfLimit(limit, used)} used today`
        : `${amount(limit.kind, limit.perDay)} a day`;
  return (
    <span className="limit-line small">
      {!bare && <span>{label}: </span>}
      <span className="muted">{says}</span>{' '}
      <button
        type="button"
        className="link"
        aria-label={`Change ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
        onClick={() => go({ kind: 'cost', tab: 'limits' })}
      >
        Change
      </button>
    </span>
  );
}
