import { formatDuration } from '../../shared/time';

/** Time against the item's estimate, in words and as a bar; amber past it. */
export function EstimateBar({
  seconds,
  estimateSeconds,
}: {
  seconds: number;
  /** More than 0. */
  estimateSeconds: number;
}) {
  const pct = (seconds / estimateSeconds) * 100;
  return (
    <div className="time-est">
      <span className="small">{`${formatDuration(seconds)} of ${formatDuration(estimateSeconds)} estimate`}</span>
      <div
        className={pct > 100 ? 'time-bar over' : 'time-bar'}
        data-testid="time-bar"
      >
        <i style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}
