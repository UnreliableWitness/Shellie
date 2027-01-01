import { WORKER_AGENTS } from '../shared/agentModel';
import { codexOff, type AgentsDetected } from '../shared/agents';
import type { BrainAgent } from '../shared/brain';

/** Why an agent cannot be picked on this computer, in a few words; null when it can. */
export function offHere(
  agent: BrainAgent,
  detected: AgentsDetected | null,
): string | null {
  const probe = detected?.agents[agent] ?? null;
  if (agent === 'codex') return codexOff(probe);
  return probe && !probe.found ? 'not on this computer' : null;
}

/** The agent a bot or a new brain starts on: the first that can run here, else Claude Code (`found` false). */
export function defaultBrainAgent(detected: AgentsDetected | null): {
  agent: BrainAgent;
  found: boolean;
} {
  const agent = WORKER_AGENTS.find(
    (a) => detected?.agents[a].found && offHere(a, detected) === null,
  );
  return { agent: agent ?? 'claude', found: agent !== undefined };
}
