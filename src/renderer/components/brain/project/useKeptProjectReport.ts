import { useCallback } from 'react';
import type { ProjectReport } from '../../../../shared/projectReport';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/**
 * The project report main has kept for a connection's project brain (`projectBrainOf`; the report names the brain),
 * read again on each `project:reportChanged` of that connection. Never waits for one: null while there is none (or
 * nothing is read yet), and a failed read is the same as none. `connectionId` null: nothing is read.
 */
export function useKeptProjectReport(
  connectionId: string | null,
): ProjectReport | null {
  const load = useCallback(
    () =>
      api()
        .invoke('project:report', connectionId!, { kept: true })
        .then((report) => ({ report }))
        .catch(() => ({ report: null })),
    [connectionId],
  );
  const { value } = useLiveQuery(
    connectionId ? load : null,
    (refetch) =>
      api().on('project:reportChanged', (e) => {
        if (e.connectionId === connectionId) refetch();
      }),
    [connectionId],
  );
  return value?.report ?? null;
}
