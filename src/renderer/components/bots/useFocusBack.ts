import { type RefObject, useEffect, useRef } from 'react';

/**
 * For a button that makes place for its question: when the person takes the question back, the button is there again
 * and has the focus again. The question itself cannot do that, as the button was away while it stood there.
 */
export function useFocusBack(isAsking: boolean): {
  button: RefObject<HTMLButtonElement | null>;
  /** Called as the question is taken back. */
  takenBack: () => void;
} {
  const button = useRef<HTMLButtonElement>(null);
  const isTakenBack = useRef(false);
  useEffect(() => {
    if (isTakenBack.current && !isAsking) button.current?.focus();
    isTakenBack.current = false;
  }, [isAsking]);
  return { button, takenBack: () => (isTakenBack.current = true) };
}
