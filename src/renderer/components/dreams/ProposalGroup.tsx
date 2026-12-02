import { useId, type KeyboardEvent, type ReactNode } from 'react';
import type { DreamProposal } from '../../../shared/dreams';
import { proposalLine } from './dreamWords';

/**
 * One side of a dream's result in the list (spec section 5): its head with how many are kept, its own actions (or the
 * one line that says how it ended), and its proposals.
 */
export function ProposalGroup({
  title,
  listLabel,
  proposals,
  chosenId,
  adjustingId,
  rowId,
  onChoose,
  onUndo,
  undoOff,
  onListKey,
  actions,
  done,
  waits,
}: {
  /** "Skills and rules · 2 kept" */
  title: string;
  listLabel: string;
  proposals: DreamProposal[];
  chosenId: string | null;
  /** The proposal an ask is being worked on for. */
  adjustingId: string | null;
  rowId: (p: DreamProposal) => string;
  onChoose: (p: DreamProposal) => void;
  onUndo: (p: DreamProposal) => void;
  undoOff: (p: DreamProposal) => boolean;
  onListKey: (e: KeyboardEvent) => void;
  actions: ReactNode;
  /** How this side ended, once it did: shown instead of the actions. */
  done: string | null;
  /** What the actions wait for (an ask under way). */
  waits: string | null;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-head`} className="dream-group">
      <h2 id={`${id}-head`} className="dream-group-title">
        {title}
      </h2>
      {done ? (
        <p className="muted small dream-group-done">{done}</p>
      ) : (
        <>
          <div className="dream-group-actions">{actions}</div>
          {waits && (
            <p className="muted small" role="status">
              {waits}
            </p>
          )}
        </>
      )}
      <ul
        aria-label={listLabel}
        className="dream-proposals"
        onKeyDown={onListKey}
      >
        {proposals.map((p, i) => (
          <li key={p.id} className="dream-proposal">
            <button
              type="button"
              id={rowId(p)}
              className="dream-proposal-pick"
              aria-current={p.id === chosenId ? 'true' : undefined}
              onClick={() => onChoose(p)}
            >
              <span className="mono small muted">{i + 1}</span>
              <span className="dream-proposal-text">
                <span
                  id={`${rowId(p)}-title`}
                  className={
                    p.dropped
                      ? 'dream-proposal-dropped'
                      : 'dream-proposal-title'
                  }
                >
                  {p.title}
                </span>
                <span className="muted small">
                  {proposalLine(p, adjustingId === p.id)}
                </span>
              </span>
              {adjustingId === p.id && (
                <span
                  className="dot dream-proposal-dot"
                  role="img"
                  aria-label="A change is being made"
                />
              )}
            </button>
            {p.dropped && !done && (
              <button
                type="button"
                className="btn btn-sm"
                aria-describedby={`${rowId(p)}-title`}
                disabled={undoOff(p)}
                onClick={() => onUndo(p)}
              >
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
