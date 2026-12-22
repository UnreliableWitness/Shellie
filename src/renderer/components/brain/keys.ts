/** Whether a key went to a terminal, a field, or a menu or dialog laid over the view: there it is not ours. */
export function typing(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      '.brain-terminal, input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]',
    ) !== null
  );
}

/** Whether a key press belongs to something the user is typing in, reading or operating. */
export function busy(target: EventTarget | null, also = ''): boolean {
  if (typing(target)) return true;
  return (
    (target instanceof Element &&
      target.closest(`.brain-page-body${also}`) !== null) ||
    document.querySelector('.brain-lightbox') !== null
  );
}

/** Whether this key press asks for the search box of the view in front: "/" or Mod+K. */
export function wantsSearch(e: KeyboardEvent): boolean {
  if (e.altKey || e.defaultPrevented) return false;
  const mod = e.metaKey || e.ctrlKey;
  return (
    (e.key === '/' && !mod && !busy(e.target)) ||
    (e.key.toLowerCase() === 'k' && mod && !e.shiftKey && !typing(e.target))
  );
}
