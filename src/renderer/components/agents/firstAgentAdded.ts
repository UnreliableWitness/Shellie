import { firstAgent, taskLine, withRole } from '../../../shared/agentRoles';
import { isAgentKind } from '../../../shared/agents';
import {
  agentsHere,
  isProblem,
  type SetupFixState,
} from '../../../shared/setup';
import { api, saveSettings } from '../../api';

/**
 * The first agent a person adds goes first, wherever they added it: without it a new task would open nothing. Not when
 * another one is ready, and not after "Sign in again": then going first is theirs to choose.
 */
export async function firstAgentAdded(state: SetupFixState): Promise<void> {
  const id = state.checkId;
  if (state.outcome !== 'ok' || !id || !isAgentKind(id)) return;
  try {
    const [report, status] = await Promise.all([
      api().invoke('setup:cached'),
      api().invoke('setup:fixStatus'),
    ]);
    if (!report || status?.steps.some((s) => s.checkId === id && s.again))
      return;
    const here = agentsHere(report);
    const ready = report.checks.some(
      (c) =>
        c.id !== id &&
        isAgentKind(c.id) &&
        here.includes(c.id) &&
        !isProblem(c.state),
    );
    if (!here.includes(id) || ready) return;
    await saveSettings((fresh) => {
      const first = firstAgent(fresh.defaultTerminals);
      if (first && here.includes(first)) return {};
      const { defaultTerminals, taskOrder, agentModels } = withRole(
        taskLine(null, fresh),
        fresh,
        id,
        'first',
      );
      return { defaultTerminals, taskOrder, agentModels };
    });
  } catch (e) {
    console.error('[agents] the first agent was not put first', e);
  }
}
