import { type RefObject, useEffect } from 'react';
import { useStore } from '../../store';

/**
 * Puts the cursor in `box` when the ask box of thread `key` is asked for (`focusAsk`, Mod+L), also when the box
 * shows only after it was asked for (a tab or a view that opens for it). A request is used once: coming back to
 * the box later leaves the cursor where it is.
 */
export function useAskFocus(
  key: string,
  box: RefObject<HTMLTextAreaElement | null>,
): void {
  const asked = useStore((s) => (s.askFocus?.key === key ? s.askFocus.n : 0));
  useEffect(() => {
    if (asked === 0 || !box.current) return;
    box.current.focus();
    // Used: no later mount of this box takes the cursor for it.
    useStore.setState((s) =>
      s.askFocus?.key === key && s.askFocus.n === asked
        ? { askFocus: null }
        : {},
    );
  }, [asked, box, key]);
}
