import { useEffect, useState } from 'react';
import type { PendingRun } from '../../shared/secrets';
import { api } from '../api';

/** The commands agents ask to run on UAT or Production, in every task, that wait for a yes or no. */
export function usePendingRuns(): PendingRun[] {
  const [pending, setPending] = useState<PendingRun[]>([]);
  useEffect(() => {
    let live = true;
    let heard = false;
    const off = api().on('runs:pending', (list) => {
      heard = true;
      setPending(list);
    });
    void api()
      .invoke('runs:pending')
      .then((list) => {
        // An event that came first is newer than this answer.
        if (live && !heard) setPending(list);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);
  return pending;
}
