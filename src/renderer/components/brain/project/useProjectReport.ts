import { useCallback, useState } from 'react';
import type { ProjectReport } from '../../../../shared/projectReport';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/**
 * A connection's project report (`project:report`), read again on each `project:reportChanged` of that connection.
 * `report` is undefined until the first answer, null when the connection has no brain here or no project page.
 * `again` asks for a fresh report (the tools' versions read again); the lines shown stay until it arrives.
 * `connectionId` null: nothing is read.
 */
export function useProjectReport(connectionId: string | null): {
  report: ProjectReport | null | undefined;
  failed: boolean;
  checking: boolean;
  again: () => void;
} {
  const load = useCallback(
    () =>
      api()
        .invoke('project:report', connectionId!)
        // A box, so that "no report" (null) differs from "not read yet".
        .then((report) => ({ report })),
    [connectionId],
  );
  const { value, error, reload } = useLiveQuery(
    connectionId ? load : null,
    (refetch) =>
      api().on('project:reportChanged', (e) => {
        if (e.connectionId === connectionId) refetch();
      }),
    [connectionId],
  );
  const [checking, setChecking] = useState(false);
  const again = useCallback(() => {
    if (!connectionId) return;
    setChecking(true);
    void api()
      .invoke('project:report', connectionId, { fresh: true })
      .catch(() => undefined)
      .finally(() => {
        setChecking(false);
        reload();
      });
  }, [connectionId, reload]);
  return {
    report: value ? value.report : undefined,
    failed: error && !value,
    checking,
    again,
  };
}
