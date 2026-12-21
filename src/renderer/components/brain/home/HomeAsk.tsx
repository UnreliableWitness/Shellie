import { Search20Regular } from '@fluentui/react-icons';
import { useId, useState, type RefObject } from 'react';
import type { HomeResults } from './homeResults';
import { enterTakes } from './homeResults';
import { SEARCH_MIN } from '../useBrainSearch';

/** The row that asks, among the rows that are pages by their path. */
const ASK = 'ask';

/**
 * Home's one box: typing finds pages and sources under it without AI. Enter on one word takes the first of them; the
 * last row, the button, or Enter on a text with a space or a "?" asks the brain. What is typed is the caller's, so it lives as long as Home does.
 */
export function HomeAsk({
  name,
  query,
  onQuery,
  found,
  pending,
  failed,
  asking,
  hasEarlier,
  boxRef,
  onChoose,
  onAsk,
  onQuestions,
  onLeave,
}: {
  /** The brain's name. */
  name: string;
  query: string;
  onQuery(text: string): void;
  found: HomeResults['results'];
  /** The text of the pages is still being searched. */
  pending: boolean;
  /** Searching the text failed. */
  failed: boolean;
  /** An answer is being worked on: one at a time. */
  asking: boolean;
  /** Questions were asked before. */
  hasEarlier: boolean;
  boxRef: RefObject<HTMLInputElement | null>;
  onChoose(path: string): void;
  onAsk(): void;
  /** Shows the questions asked, and the answer under way. */
  onQuestions(): void;
  /** Escape with nothing left to close or clear. */
  onLeave(): void;
}) {
  const [open, setOpen] = useState(false);
  /** The row the arrow keys point at: a path, or `ask`. */
  const [at, setAt] = useState<string | null>(null);
  const id = useId();
  const q = query.trim();
  const long = q.length >= SEARCH_MIN;
  const showing = open && long;
  const rows = [...found.map((r) => r.path), ...(asking ? [] : [ASK])];
  // A row that is gone is no longer pointed at.
  const marked = showing && at !== null && rows.includes(at) ? at : null;
  const rowId = (row: string) => `${id}-${rows.indexOf(row)}`;

  const ask = () => {
    if (long && !asking) onAsk();
  };
  const take = (row: string) => {
    setOpen(false);
    if (row === ASK) ask();
    else onChoose(row);
  };
  const step = (by: number) => {
    setOpen(true);
    if (!long || rows.length === 0) return;
    const now = marked === null ? (by > 0 ? -1 : 0) : rows.indexOf(marked);
    setAt(rows[(now + by + rows.length) % rows.length]);
  };
  const option = (row: string) => ({
    id: rowId(row),
    role: 'option' as const,
    'aria-selected': row === marked,
    className: 'bhome-hit',
    // The box keeps the cursor: a click is no leaving it.
    onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: () => take(row),
  });

  return (
    <div className="bhome-ask">
      <h2>
        <label htmlFor={id}>What do you want to know about {name}?</label>
      </h2>
      <div className="bhome-ask-box">
        <div className="bhome-ask-field">
          <Search20Regular aria-hidden="true" />
          <input
            ref={boxRef}
            id={id}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-expanded={showing}
            aria-controls={showing ? `${id}-list` : undefined}
            aria-activedescendant={marked === null ? undefined : rowId(marked)}
            placeholder="Type a word to find a page, or ask a question"
            value={query}
            onChange={(e) => {
              onQuery(e.target.value);
              setAt(null);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              // The Enter that ends a composition is not one of ours.
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                step(e.key === 'ArrowDown' ? 1 : -1);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                // One word never asks: only a space or a "?", the button or the Ask row do.
                const row = marked ?? enterTakes(query, found);
                if (row === 'ask') ask();
                else if (row !== null) take(row);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                if (showing) setOpen(false);
                else if (query) onQuery('');
                else onLeave();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!long || asking}
            onClick={ask}
          >
            Ask
          </button>
        </div>
        {showing && (
          <div className="bhome-hits">
            <ul id={`${id}-list`} role="listbox" aria-label="What was found">
              {found.map((r) => (
                <li key={r.path} {...option(r.path)}>
                  <strong>{r.title}</strong>
                  {r.line && <span className="muted">{r.line}</span>}
                </li>
              ))}
              {!asking && (
                <li {...option(ASK)}>
                  <strong>Ask “{q}”</strong>
                  <span className="muted">
                    Shellie reads the pages and writes an answer
                  </span>
                </li>
              )}
            </ul>
            <p className="bhome-hits-note muted" role="status">
              {failed
                ? 'The text of the pages could not be searched.'
                : found.length === 0 && !pending
                  ? 'No page has exactly these words.'
                  : ''}
            </p>
          </div>
        )}
      </div>
      {asking ? (
        <p className="bhome-ask-note" role="status">
          Shellie is still working on your last question.{' '}
          <button type="button" className="link" onClick={onQuestions}>
            See it
          </button>
        </p>
      ) : (
        hasEarlier && (
          <p className="bhome-ask-note">
            <button type="button" className="link" onClick={onQuestions}>
              Your earlier questions
            </button>
          </p>
        )
      )}
    </div>
  );
}
