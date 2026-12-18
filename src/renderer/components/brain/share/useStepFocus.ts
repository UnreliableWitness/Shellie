import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The focus of a guide: after the person's own press (`pressed`) opened another step it goes to that step's first
 * control, or to the guide itself when the step has none. A step that ticks by itself never moves it, nor does a press
 * when the person went elsewhere meanwhile. `entered`: the guide was opened by a press.
 */
export function useStepFocus(openId: string | undefined, entered: boolean) {
  const guide = useRef<HTMLDivElement>(null);
  const [presses, setPresses] = useState(0);
  const before = useRef<{ openId?: string; presses: number }>({
    presses: entered ? -1 : 0,
  });
  useEffect(() => {
    const was = before.current;
    before.current = { openId, presses };
    if (was.presses === presses || was.openId === openId) return;
    const root = guide.current;
    const at = document.activeElement;
    if (!root || (at && at !== document.body && !root.contains(at))) return;
    const first = root.querySelector<HTMLElement>(
      '[aria-current="step"] :is(button, input, select, textarea):enabled',
    );
    (first ?? root).focus();
  }, [openId, presses]);
  const pressed = useCallback(() => setPresses((n) => n + 1), []);
  return { guide, pressed };
}
