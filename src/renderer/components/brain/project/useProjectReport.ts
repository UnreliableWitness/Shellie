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
  /** The last Check again failed: the report shown is the one before it. */
  againFailed: boolean;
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
  // Kept per connection: a Check again still running for another project never shows here.
  const [checking, setChecking] = useState<string | null>(null);
  const [againFailed, setAgainFailed] = useState<string | null>(null);
  const again = useCallback(() => {
    if (!connectionId) return;
    setChecking(connectionId);
    setAgainFailed(null);
    void api()
      .invoke('project:report', connectionId, { fresh: true })
      .then(
        () => undefined,
        () => setAgainFailed(connectionId),
      )
      .finally(() => {
        setChecking((c) => (c === connectionId ? null : c));
        reload();
      });
  }, [connectionId, reload]);
  return {
    report: value ? value.report : undefined,
    failed: error && !value,
    checking: checking !== null && checking === connectionId,
    againFailed: againFailed !== null && againFailed === connectionId,
    again,
  };
}
