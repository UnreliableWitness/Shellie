import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useBrainChanged } from '../../hooks/useBrains';

/**
 * One brain file's text, read again when the brain changes; `null` while loading or after a failed read (then
 * `error` says why). Only the answer for the path shown lands: a slow read of the previous page must not show
 * under this header. With `blank` the file is not read and its text is ''. `load` reads it again.
 */
export function useBrainFile(
  brainId: string,
  path: string,
  blank = false,
): { text: string | null; error: string | null; load: () => void } {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(path);
  shown.current = path;
  const load = useCallback(() => {
    const p = path;
    setError(null);
    if (blank) {
      setText('');
      return;
    }
    api()
      .invoke('brain:read', brainId, p)
      .then(
        (r) => {
          if (shown.current === p) setText(r.text);
        },
        (e: unknown) => {
          if (shown.current !== p) return;
          setText(null);
          setError(errorMessage(e));
        },
      );
  }, [brainId, path, blank]);
  useEffect(() => {
    setText(null);
    load();
  }, [load]);
  useBrainChanged(brainId, load);
  return { text, error, load };
}
