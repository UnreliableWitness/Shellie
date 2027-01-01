import {
  AGENT_PICK_ORDER,
  type AgentId,
  type AgentsDetected,
} from '../shared/agents';
import { onlyAgent, type DefaultTerminals } from '../shared/terminals';
import type { AppSettings } from '../shared/usage';
import { api, saveSettings } from './api';

/** The first found of Claude Code, OpenCode, Copilot, Codex is ticked; the shell always. */
export function pretick(detected: AgentsDetected): DefaultTerminals {
  return onlyAgent(
    AGENT_PICK_ORDER.find((id) => detected.agents[id].found),
    true,
  );
}

/**
 * The agents step's one-time save: the found agent's tab ticked (when Shellie looked) and `agentsCheckedAt` set.
 * Null once the step is done, so tabs chosen since are never ticked over.
 */
export function agentsCheckedPatch(
  settings: Pick<AppSettings, 'onboarding'>,
  detected: AgentsDetected | undefined,
): Partial<AppSettings> | null {
  if (settings.onboarding.agentsCheckedAt !== null) return null;
  return {
    ...(detected ? { defaultTerminals: pretick(detected) } : {}),
    onboarding: {
      ...settings.onboarding,
      agentsCheckedAt: new Date().toISOString(),
    },
  };
}

/** The agents step is done: the person has seen what this computer has, on a page of Shellie's. */
export async function markAgentsChecked(): Promise<void> {
  const detected = await api()
    .invoke('agents:detect', false)
    .catch(() => undefined);
  await saveSettings((f) => agentsCheckedPatch(f, detected) ?? {});
}

/** The person chose this agent: from now on a task opens it. */
export const chooseAgent = (id: AgentId): Promise<AppSettings> =>
  saveSettings((f) => ({
    defaultTerminals: onlyAgent(id, f.defaultTerminals.shell),
    onboarding: {
      ...f.onboarding,
      agentsCheckedAt: f.onboarding.agentsCheckedAt ?? new Date().toISOString(),
    },
  }));
