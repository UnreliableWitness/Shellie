import {
  BOT_AGENTS,
  botAgentOf,
  defaultModelOf,
  NEW_BOT,
} from '../../../shared/bots';
import type { BotCard, BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { track } from '../../telemetry';
import { ModelChoice } from '../models/ModelChoice';
import { botError } from './useBotActions';

/** What the picker says of a hold that comes from the agent or model; null for one that does not. */
const HOLD_SAYS: Record<NonNullable<BotCard['hold']>['why'], string | null> = {
  'no-model': 'No agent chosen yet',
  // The picker reads the list itself, and says so.
  'models-unread': null,
  'model-gone': 'OpenCode does not list this model now.',
  'agent-off': 'Switched off here after failing. Test it again.',
  'agent-waits':
    'It failed the last times and waits. Test it again to carry on now.',
  'no-price': 'Your limit is in euros and Shellie has no price for this model.',
  'bot-limit': null,
  budget: null,
  'budget-today': null,
  'plan-limit': null,
  'repository-unread': null,
};

/** The agent and model of one bot on this computer, or of this computer's default (`botId` null). */
export function AgentPicker({
  project,
  view,
  botId,
  from,
  onTest,
}: {
  project: string;
  view: BotsView;
  /** Null: the default, for bots without a choice of their own. */
  botId: string | null;
  from: 'cockpit' | 'new-bot' | 'allow' | 'default';
  /** A test began; it settles when the test is done, kept or not. */
  onTest?: (going: Promise<void>) => void;
}) {
  const s = view.settings;
  const standard = defaultModelOf(s);
  // What holds the default holds every bot that follows it.
  const card =
    botId === null
      ? view.bots.find((b) => b.agent.own === null)
      : botId === NEW_BOT
        ? view.making
        : view.bots.find((b) => b.bot.id === botId);

  const pick = async (model: string, own: boolean) => {
    let problem: string | null = null;
    try {
      const r =
        own && botId !== null
          ? await api().invoke('bot:test', project, model, botId)
          : await api().invoke('bot:test', project, model);
      if (!r.ok) problem = r.message;
    } catch (e) {
      problem = botError(e);
    }
    track('bot.agent', {
      agent: botAgentOf(model),
      from,
      ok: problem === null,
    });
    return problem;
  };
  return (
    <ModelChoice
      offered={BOT_AGENTS}
      saved={botId === null ? s.model : (card?.agent.own ?? null)}
      follow={
        botId === null
          ? undefined
          : {
              label: 'This computer’s default',
              model: standard,
              choose: () =>
                api()
                  .invoke('bot:useDefault', project, botId)
                  .then(() => null, botError),
            }
      }
      status={() => {
        if (botId === null && standard === null)
          return { tone: 'warn', text: 'Not tested yet' };
        const why = card?.hold?.why;
        const text = why ? HOLD_SAYS[why] : null;
        return text
          ? {
              tone: 'warn',
              text,
              ...(why === 'no-price' ? { limit: true } : {}),
            }
          : null;
      }}
      onPick={pick}
      onTest={onTest}
    />
  );
}
