import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../shared/errors';
import { useStore } from '../store';

/** How long a button says "Copied". */
const COPIED_MS = 2000;

/**
 * Copies text to the clipboard: `copied` is the key given with the last copy ('' when
 * none was given) for a moment, else null. A failed copy is a notice.
 */
export function useCopied(): {
  copied: string | null;
  copy: (text: string, key?: string) => Promise<void>;
} {
  const notify = useStore((s) => s.notify);
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (text: string, key = '') =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(key);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(null), COPIED_MS);
      },
      (e: unknown) => notify('error', errorMessage(e)),
    );
  return { copied, copy };
}
