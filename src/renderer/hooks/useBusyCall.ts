import { useState } from 'react';
import { errorMessage } from '../../shared/errors';

/**
 * A call under way, by key (`busy`), and the last one's failure (`error`). `call` marks the key busy, clears the
 * error, runs, keeps a failure's message, and unmarks the key unless another call took over meanwhile.
 */
export function useBusyCall() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const call = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy((b) => (b === key ? null : b));
    }
  };
  return { busy, setBusy, error, setError, call };
}
