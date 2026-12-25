import { useCallback, useState } from 'react';
import { api } from '../../api';
import { useStore } from '../../store';
import { NEW_BRAIN_SECTION } from '../../screens/settings/BrainsSection';
import type { BotAction } from './botWords';

const said = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/**
 * What the action of a state line does, wherever the line is shown. One at a time: a second click while one runs
 * does nothing. `error` is what the last one failed with, in the handler's own words.
 */
export function useBotActions(project: string | null) {
  const go = useStore((s) => s.go);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (fn: () => Promise<unknown>): Promise<boolean> => {
      if (busy) return false;
      setBusy(true);
      setError(null);
      try {
        await fn();
        return true;
      } catch (e) {
        setError(said(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );
  const act = useCallback(
    (kind: BotAction, botId?: string) => {
      if (project === null) return;
      switch (kind) {
        case 'new-brain':
          return go({
            kind: 'settings',
            scope: 'project',
            connectionId: project,
            section: NEW_BRAIN_SECTION,
          });
        case 'share-brain':
          return go({
            kind: 'settings',
            scope: 'project',
            connectionId: project,
            section: 'project-brains',
          });
        case 'add':
          return void run(() => api().invoke('bot:add', project));
        // The bots with an OK given earlier start again; one that is new or changed keeps waiting for its own.
        case 'turn-on':
          return void run(() => api().invoke('bot:switchOn', project, {}));
        case 'bots':
          return go({ kind: 'bots' });
        case 'change-limit':
          return go({ kind: 'cost', tab: 'limits' });
        case 'open-cost':
          return go({ kind: 'cost', tab: 'limits' });
        case 'carry-on':
          return void run(() => api().invoke('bot:pause', project, false));
        case 'resume-team':
          return void run(() => api().invoke('bot:teamPause', project, null));
        case 'open-bot':
          return go(botId ? { kind: 'bot', botId } : { kind: 'bots' });
        case 'stop':
          return void run(() => api().invoke('bot:stop', project));
      }
    },
    [go, project, run],
  );
  return { act, run, busy, error, setError };
}

export { said as botError };
