import type { DayMark } from '../../../../shared/brainRuns';

/** The days of a strip in words: "changed on 3, failed on 1". */
function daysInWords(marks: DayMark[]): string {
  const count = (m: DayMark) => marks.filter((x) => x === m).length;
  const parts = [
    ['changed', count('changed')],
    ['checked with no change', count('nothing')],
    ['failed', count('failed')],
  ] as const;
  const said = parts.filter(([, n]) => n > 0).map(([w, n]) => `${w} on ${n}`);
  return said.length ? said.join(', ') : 'nothing ran';
}

/**
 * A source's last 14 days as small bars, oldest first. The bars are for the eye; a screen reader hears one sentence
 * that starts with `label` ("Last 14 days: changed on 3, failed on 1"). Nothing when `marks` is null.
 */
export function SourceStrip({
  marks,
  label,
}: {
  marks: DayMark[] | null;
  label: string;
}) {
  if (!marks) return null;
  return (
    <>
      <span className="brain-sources-strip" aria-hidden="true">
        {marks.map((m, i) => (
          <span key={i} className={`brain-sources-mark is-${m}`} />
        ))}
      </span>
      <span className="visually-hidden">
        {`${label}: ${daysInWords(marks)}`}
      </span>
    </>
  );
}
