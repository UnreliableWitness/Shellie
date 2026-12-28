import { useEffect, useRef, useState } from 'react';
import { BOT_REFUSALS, type AuditView } from '../../../../shared/botView';
import type { Channels } from '../../../../shared/ipc';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';
import { botError } from '../useBotActions';

/** How soon the audit is asked for again while the bots have not started: nothing tells when they have. */
const STARTING_MS = 3000;

/**
 * The Security auditor's plan and findings, read again when something of the bots changes. `error` is why the last
 * read failed, and `isStarting` that it did because the bots start a little after the window; what was read stays.
 */
export function useAudit(project: string, botId: string) {
  const [why, setWhy] = useState<string | null>(null);
  /** The latest read: only its reason counts, as only its answer does. */
  const latest = useRef(0);
  const { value, error, reload } = useLiveQuery<AuditView>(
    () => {
      const n = ++latest.current;
      const says = (reason: string | null) => {
        if (n === latest.current) setWhy(reason);
      };
      return api()
        .invoke('bot:audit', project, botId)
        .then(
          (v) => {
            says(null);
            return v;
          },
          (e: unknown) => {
            says(botError(e));
            throw e;
          },
        );
    },
    (refetch) => api().on('bot:changed', refetch),
    [project, botId],
  );
  const isStarting = error && why === BOT_REFUSALS.notStarted;
  useEffect(() => {
    if (!isStarting) return;
    const every = setInterval(reload, STARTING_MS);
    return () => clearInterval(every);
  }, [isStarting, reload]);
  return { audit: value, error: error ? why : null, isStarting, reload };
}

/**
 * Keeps a choice of the person about the plan or the rhythm. Not one at a time, as other presses are: a choice made
 * while the last is being kept would be lost unseen.
 */
export function useAuditSet(project: string, botId: string) {
  const [error, setError] = useState<string | null>(null);
  const set = async (to: Channels['bot:auditSet']['args'][2]) => {
    setError(null);
    try {
      await api().invoke('bot:auditSet', project, botId, to);
    } catch (e) {
      setError(botError(e));
    }
  };
  return { set, error };
}
