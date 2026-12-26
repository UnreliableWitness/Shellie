import { AGENT_PICK_ORDER, type AgentsDetected } from '../shared/agents';
import { onlyAgent, type DefaultTerminals } from '../shared/terminals';
import type { AppSettings } from '../shared/usage';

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
