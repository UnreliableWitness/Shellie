import { useCallback, useState } from 'react';
import type { ProjectReport } from '../../../../shared/projectReport';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/**
 * A brain's project report (`project:report`), read again on each `project:reportChanged` of that brain. `report` is
 * undefined until the first answer, null when the brain is not one of the connection's here or has no project page.
 * `again` asks for a fresh report (the tools' versions read again); the lines shown stay until it arrives.
 * `connectionId` null: nothing is read.
 */
export function useProjectReport(
  connectionId: string | null,
  brainId: string,
): {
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
        .invoke('project:report', connectionId!, { brainId })
        // A box, so that "no report" (null) differs from "not read yet".
        .then((report) => ({ report })),
    [connectionId, brainId],
  );
  const { value, error, reload } = useLiveQuery(
    connectionId ? load : null,
    (refetch) =>
      api().on('project:reportChanged', (e) => {
        if (e.brainId === brainId) refetch();
      }),
    [connectionId, brainId],
  );
  // Kept per connection: a Check again still running for another project never shows here.
  const [checking, setChecking] = useState<string | null>(null);
  const [againFailed, setAgainFailed] = useState<string | null>(null);
  const again = useCallback(() => {
    if (!connectionId) return;
    setChecking(connectionId);
    setAgainFailed(null);
    void api()
      .invoke('project:report', connectionId, { fresh: true, brainId })
      .then(
        () => undefined,
        () => setAgainFailed(connectionId),
      )
      .finally(() => {
        setChecking((c) => (c === connectionId ? null : c));
        reload();
      });
  }, [connectionId, brainId, reload]);
  return {
    // Only this brain's: another's is never shown as this one's.
    report: value
      ? value.report && value.report.brainId !== brainId
        ? null
        : value.report
      : undefined,
    failed: error && !value,
    checking: checking !== null && checking === connectionId,
    againFailed: againFailed !== null && againFailed === connectionId,
    again,
  };
}
