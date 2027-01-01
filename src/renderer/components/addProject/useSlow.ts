import { useEffect, useState } from 'react';

/** After this a wait also says what else the person can do. */
const SLOW_MS = 10_000;

/** Whether what is waited for takes long. */
export function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  return slow;
}
