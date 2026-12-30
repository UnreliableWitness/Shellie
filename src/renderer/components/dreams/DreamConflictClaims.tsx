import { useId } from 'react';
import type { DreamConflict } from '../../../shared/dreams';
import { shortDate } from '../../../shared/time';

/** A conflict the dream found, in place of a diff: the question and the two claims, each with its page. */
export function DreamConflictClaims({ conflict }: { conflict: DreamConflict }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="dream-detail-part">
      <h3 id={id}>What disagrees</h3>
      <p className="dream-detail-why">{conflict.question}</p>
      <div className="dream-quotes">
        {[conflict.claims.a, conflict.claims.b].map((c, i) => (
          <figure key={i} className="dream-quote">
            <blockquote>{`“${c.quote}”`}</blockquote>
            <figcaption className="muted small">
              <span className="mono">{c.page}</span>
              {c.date && <span>{shortDate(c.date)}</span>}
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="muted small">Goes to Settle in the brain when added</p>
    </section>
  );
}
