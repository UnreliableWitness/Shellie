import { useCallback, useEffect, useState } from 'react';
import type { SetupReport } from '../../../shared/setup';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';

/**
 * The setup check's last report, kept current by `setup:changed`; `again` forces a fresh check. With `run` the open
 * asks for a report (a check runs when main has none: the This computer page and Settings); without it only main's
 * cached report is read and no check starts (Home and the Get started cards, so the launch check stays the one run).
 */
export function useSetup({ run }: { run: boolean }): {
  report: SetupReport | null;
  checking: boolean;
  /** The question on opening failed: nothing is known, and no report is on its way. */
  failed: boolean;
  again(): void;
} {
  const notify = useStore((s) => s.notify);
  const [report, setReport] = useState<SetupReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  // Answers can cross (a `setup:changed` before the first answer): the newer report wins.
  const keepNewer = useCallback(
    (r: SetupReport) =>
      setReport((prev) => (prev && prev.checkedAt > r.checkedAt ? prev : r)),
    [],
  );

  useEffect(() => {
    let live = true;
    const off = api().on('setup:changed', keepNewer);
    (run ? api().invoke('setup:check', false) : api().invoke('setup:cached'))
      .then((r) => {
        if (live && r) keepNewer(r);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      off();
    };
  }, [keepNewer, run]);

  const again = useCallback(() => {
    setChecking(true);
    void tryInvoke(() => api().invoke('setup:check', true), notify).then(
      (r) => {
        if (r) keepNewer(r);
        setChecking(false);
      },
    );
  }, [notify, keepNewer]);

  return { report, checking, failed, again };
}
