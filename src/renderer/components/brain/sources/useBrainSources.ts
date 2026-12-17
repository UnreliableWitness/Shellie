import { useCallback, useEffect, useRef, useState } from 'react';
import { BOTS_NOT_YET, botsAvailable } from '../../../../shared/bots';
import type { BotsView } from '../../../../shared/botView';
import type { BrainView } from '../../../../shared/brain';
import type { AzureStatus } from '../../../../shared/brainAzure';
import type { BrainRunsView } from '../../../../shared/brainRuns';
import type { DreamView } from '../../../../shared/dreams';
import { api } from '../../../api';
import { useBrainChanged } from '../../../hooks/useBrains';
import { useStore } from '../../../store';
import type { Loaded } from './sourcesModel';

type Answers = {
  /** The brain these answers belong to: answers of another brain are never shown. */
  brainId: string;
  runs: Loaded<BrainRunsView>;
  dreams: Loaded<DreamView>;
  bots: Loaded<BotsView>;
  azure: Loaded<AzureStatus>;
};

const settled = <T>(r: PromiseSettledResult<T>): Loaded<T> =>
  r.status === 'fulfilled' ? { ok: true, value: r.value } : { ok: false };

/**
 * The four inputs of the Sources page, fetched together when the tab is shown (`active`) and again when the
 * brain changes, an Azure read starts (its first progress, so the row says it reads) or ends. `null` is still
 * loading; an input that failed is `{ ok: false }`.
 */
export function useBrainSources(brain: BrainView | null, active: boolean) {
  const [answers, setAnswers] = useState<Answers | null>(null);
  const asked = useRef(0);
  /** An Azure read of this brain is under way and was already fetched for. */
  const reading = useRef(false);
  const brainId = brain?.id ?? null;
  const connectionId = brain?.connectionId ?? null;
  const on = active && brainId !== null && connectionId !== null;
  // A GitHub project has no bots yet: not asked, and its row says so.
  const noBots = useStore((s) => {
    const c = s.connections.find((x) => x.id === connectionId);
    return c !== undefined && !botsAvailable(c);
  });

  const load = useCallback(() => {
    if (brainId === null || connectionId === null) return;
    const n = ++asked.current;
    // A GitHub project's bots are not asked: the answer is already known.
    const bots: Promise<Loaded<BotsView>> = noBots
      ? Promise.resolve({ ok: false, why: BOTS_NOT_YET })
      : api()
          .invoke('bot:get', connectionId)
          .then(
            (value) => ({ ok: true, value }),
            () => ({ ok: false }),
          );
    void Promise.allSettled([
      api().invoke('brain:runs', brainId),
      api().invoke('dream:get', connectionId),
      bots,
      api().invoke('brain:azure:status', brainId, false),
    ]).then(([runs, dreams, botsLoaded, azure]) => {
      if (n !== asked.current) return;
      setAnswers({
        brainId,
        runs: settled(runs),
        dreams: settled(dreams),
        // `bots` never rejects.
        bots:
          botsLoaded.status === 'fulfilled' ? botsLoaded.value : { ok: false },
        azure: settled(azure),
      });
    });
  }, [brainId, connectionId, noBots]);

  useEffect(() => {
    if (!on) {
      // Anything still on its way is no longer wanted.
      asked.current++;
      return;
    }
    reading.current = false;
    load();
    const off = api().on('brain:azure:progress', (e) => {
      if (e.id !== brainId) return;
      if (e.progress && reading.current) return;
      reading.current = Boolean(e.progress);
      load();
    });
    return () => {
      off();
      asked.current++;
    };
  }, [on, brainId, load]);

  // Null would mean every brain: the hook listens to this brain, and does nothing while the page is not on.
  useBrainChanged(brainId, () => {
    if (on) load();
  });

  const mine = on && answers?.brainId === brainId ? answers : null;
  return {
    runs: mine?.runs ?? null,
    dreams: mine?.dreams ?? null,
    bots: mine?.bots ?? null,
    azure: mine?.azure ?? null,
    reload: load,
  };
}
