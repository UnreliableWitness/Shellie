import { useCallback, useEffect, useState } from 'react';
import type { SetupReport } from '../../../shared/setup';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';

/** The setup check's last report (main's cached one on open), kept current by `setup:changed`; `again` forces a fresh check. */
export function useSetup(): {
  report: SetupReport | null;
  checking: boolean;
  again(): void;
} {
  const notify = useStore((s) => s.notify);
  const [report, setReport] = useState<SetupReport | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let live = true;
    const off = api().on('setup:changed', (r) => setReport(r));
    api()
      .invoke('setup:check', false)
      .then((r) => {
        if (live) setReport(r);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);

  const again = useCallback(() => {
    setChecking(true);
    void tryInvoke(() => api().invoke('setup:check', true), notify).then(
      (r) => {
        if (r) setReport(r);
        setChecking(false);
      },
    );
  }, [notify]);

  return { report, checking, again };
}
