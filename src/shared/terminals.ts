import { z } from 'zod';
import {
  AGENT_IDS,
  AGENTS,
  type AgentId,
  type AgentSetupFlag,
  isAgentKind,
} from './agents';

/** The tabs a new task opens when nothing else is chosen (Start, and New task's pre-ticked boxes). */
export const DefaultTerminalsSchema = z.object({
  claude: z.boolean().default(true),
  copilot: z.boolean().default(false),
  opencode: z.boolean().default(false),
  codex: z.boolean().default(false),
  shell: z.boolean().default(true),
});
export type DefaultTerminals = z.infer<typeof DefaultTerminalsSchema>;
export const defaultTerminals = (): DefaultTerminals =>
  DefaultTerminalsSchema.parse({});

/** Which tabs a task opens, as its setup keeps them. */
export type SetupTabs = Record<AgentSetupFlag | 'openShell', boolean>;

/** The task setup flags for a default-terminals choice. */
export const setupTabsFrom = (d: DefaultTerminals): SetupTabs => ({
  ...(Object.fromEntries(
    AGENT_IDS.map((id) => [AGENTS[id].setupFlag, d[id]]),
  ) as Record<AgentSetupFlag, boolean>),
  openShell: d.shell,
});

/** The default-terminals choice with one agent as its only agent. */
export const onlyAgent = (
  agent: AgentId | undefined,
  shell: boolean,
): DefaultTerminals => ({
  ...(Object.fromEntries(AGENT_IDS.map((id) => [id, id === agent])) as Record<
    AgentId,
    boolean
  >),
  shell,
});

/**
 * A reopened task's tabs when Reopen names an agent: the tabs it had, with that agent as its only agent. The
 * agent's own tabs stay (so its sessions resume), the other agents' tabs go, and when it had none a new tab from
 * `make` takes the place of the first agent tab (the front when there was none).
 */
export function tabsWithAgent<T extends { kind: string }>(
  defs: T[],
  agent: AgentId,
  make: () => T,
): T[] {
  if (defs.some((d) => d.kind === agent))
    return defs.filter((d) => d.kind === agent || !isAgentKind(d.kind));
  const at = defs.findIndex((d) => isAgentKind(d.kind));
  const rest = defs.filter((d) => !isAgentKind(d.kind));
  rest.splice(Math.max(at, 0), 0, make());
  return rest;
}
