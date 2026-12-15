import type { AgentsDetected } from '../shared/agents';
import type { DefaultTerminals } from '../shared/terminals';
import type { AppSettings } from '../shared/usage';

/** The first found of Claude Code, OpenCode, Copilot is ticked; the shell always. */
export function pretick(detected: AgentsDetected): DefaultTerminals {
  const first = (['claude', 'opencode', 'copilot'] as const).find(
    (id) => detected.agents[id].found,
  );
  return {
    claude: first === 'claude',
    copilot: first === 'copilot',
    opencode: first === 'opencode',
    shell: true,
  };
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
