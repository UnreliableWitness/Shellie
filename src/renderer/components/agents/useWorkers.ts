import { botAgentOf, type BotAgent } from '../../../shared/agentModel';
import { botModelOf } from '../../../shared/bots';
import { api } from '../../api';
import { useBrains } from '../../hooks/useBrains';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useStore } from '../../store';

/** The brains and bots that run on each agent first, by name. Each project's bots are read while `active`. */
export function useWorkers(active: boolean): Record<BotAgent, string[]> {
  const brains = useBrains().filter((b) => !b.archived);
  const ids = useStore((s) => s.connections.map((c) => c.id).join(' '));
  const views = useLiveQuery(
    active
      ? () =>
          Promise.all(
            ids
              .split(' ')
              .filter(Boolean)
              .map((id) =>
                api()
                  .invoke('bot:get', id)
                  // One project that cannot be read hides only its own bots.
                  .catch(() => null),
              ),
          )
      : null,
    (refetch) => api().on('bot:changed', refetch),
    [ids, active],
    { throttleMs: 2000 },
  ).value;
  const all: { agent: BotAgent; name: string }[] = [
    ...brains.map((b) => ({
      agent: b.options.agent,
      name: `the brain ${b.name}`,
    })),
    ...(views ?? []).flatMap((v) =>
      v?.settings.enabled
        ? v.bots.flatMap(({ bot }) => {
            const model = botModelOf(v.settings, bot.id);
            return model ? [{ agent: botAgentOf(model), name: bot.name }] : [];
          })
        : [],
    ),
  ];
  // Two projects can have a bot of the same name.
  const of = (agent: BotAgent) => [
    ...new Set(all.filter((x) => x.agent === agent).map((x) => x.name)),
  ];
  return {
    claude: of('claude'),
    opencode: of('opencode'),
    codex: of('codex'),
  };
}
