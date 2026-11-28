import { type RefObject, useEffect, useRef } from 'react';

/**
 * The text selected inside `scope` (and not inside `except`, the ask's own box), cut at `max` characters, as what an
 * ask is about. A click in the box can clear the selection before the box has the focus, so the last selection seen
 * is kept for it. Returns the function the box calls on mouse down and focus; it hands the quote to `take`.
 */
export function useSelectedQuote(
  scope: RefObject<HTMLElement | null>,
  except: RefObject<HTMLElement | null>,
  max: number,
  take: (quote: string) => void,
): () => void {
  const selected = (): string | null => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const at = sel.getRangeAt(0).commonAncestorContainer;
    if (!scope.current?.contains(at) || except.current?.contains(at))
      return null;
    return sel.toString().trim().slice(0, max).trimEnd() || null;
  };
  const last = useRef<string | null>(null);
  const now = useRef(selected);
  useEffect(() => {
    now.current = selected;
  });
  useEffect(() => {
    const onChange = () => {
      const quote = now.current();
      if (quote) last.current = quote;
      else if (!except.current?.contains(document.activeElement))
        last.current = null;
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, [except]);
  return () => {
    const quote = selected() ?? last.current;
    last.current = null;
    if (quote) take(quote);
  };
}
