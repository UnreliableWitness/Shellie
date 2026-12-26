import { useEffect, useRef, useState } from 'react';

/**
 * A setting that saves by itself: once the person leaves the field, presses Enter, or leaves the page. `check` says
 * why a value cannot be kept; it then stays in the field, unsaved, with that sentence.
 */
export function useSavedField<T>({
  saved,
  check,
  save,
}: {
  saved: T;
  check: (draft: T) => string | null;
  save: (draft: T) => Promise<boolean>;
}): {
  draft: T;
  set: (draft: T) => void;
  commit: () => void;
  error: string | null;
  /** The last change was kept. */
  kept: boolean;
} {
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const key = JSON.stringify(saved);
  // Saved elsewhere (a reset, the cost server): the field follows.
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setDraft(saved);
    setError(null);
  }
  const live = useRef(true);
  const commit = () => {
    if (JSON.stringify(draft) === key) return setError(null);
    const why = check(draft);
    setError(why);
    if (why === null)
      void save(draft).then((ok) => live.current && setKept(ok));
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      latest.current();
    };
  }, []);
  return {
    draft,
    set: (d) => {
      setDraft(d);
      setKept(false);
    },
    commit,
    error,
    kept,
  };
}
