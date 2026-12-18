import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The focus of a guide: when the person's own press opens another step it goes to that step's first control (or the
 * result's, or to the guide itself when there is none). A press counts at once (`pressed`), or for as long as what it
 * started runs (`following`). A step that ticks by itself never moves the focus, nor does a press when the person went
 * elsewhere meanwhile. `entered`: the guide was opened by a press.
 */
export function useStepFocus(
  openId: string | undefined,
  entered: boolean,
  following: boolean,
) {
  const guide = useRef<HTMLDivElement>(null);
  const [presses, setPresses] = useState(0);
  const before = useRef<{
    openId: string | undefined | null;
    presses: number;
    following: boolean;
  }>({ openId: null, presses: entered ? -1 : 0, following: false });
  useEffect(() => {
    const was = before.current;
    before.current = { openId, presses, following };
    // What ran can end in the same draw as the step it opens.
    const byPress = was.presses !== presses || was.following;
    if (!byPress || was.openId === openId) return;
    const root = guide.current;
    const at = document.activeElement;
    if (!root || (at && at !== document.body && !root.contains(at))) return;
    const first = root.querySelector<HTMLElement>(
      ':is([aria-current="step"], .share-result) :is(button, input, select, textarea):enabled',
    );
    (first ?? root).focus();
  }, [openId, presses, following]);
  const pressed = useCallback(() => setPresses((n) => n + 1), []);
  return { guide, pressed };
}
