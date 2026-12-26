import { USAGE_PORT_SECTION } from '../../shared/usage';
import { api, tryInvoke } from '../api';
import { useStore } from '../store';
import type { NeedRow } from './needsYou';

/** Goes to where a row is answered. News opens in place on Home, which handles it itself. */
export function useNeedAct(): (r: NeedRow) => void {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const openTask = useStore((s) => s.openTask);
  const showAsk = useStore((s) => s.showAsk);
  return ({ to }) => {
    switch (to.kind) {
      case 'settings':
        return go(
          to.connectionId
            ? {
                kind: 'settings',
                scope: 'project',
                connectionId: to.connectionId,
              }
            : { kind: 'settings', section: USAGE_PORT_SECTION },
        );
      case 'task':
        return openTask(to.taskId);
      case 'finish':
        return go({ kind: 'finish', taskId: to.taskId });
      case 'url':
        return void tryInvoke(
          () => api().invoke('shell:openExternal', to.url),
          notify,
        );
      case 'dreams':
        return go({ kind: 'dreams' });
      case 'brain':
        return go(to);
      case 'bots':
        return go(to);
      case 'cost':
        return go({ kind: 'cost', tab: to.tab });
      case 'budget-go-on':
        return void tryInvoke(
          () => api().invoke('budget:goOn', to.vendor, true),
          notify,
        );
      case 'bot':
      case 'bot-run':
        return go(to);
      case 'answer':
        return showAsk(to.key);
      case 'computer':
        return go({ kind: 'computer', from: 'home' });
      case 'news':
        return go({ kind: 'home' });
    }
  };
}
