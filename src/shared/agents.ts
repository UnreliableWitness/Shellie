export type AgentId = 'claude' | 'copilot' | 'opencode';

export type AgentProbe = {
  found: boolean;
  version: string | null;
  path: string | null;
  /** Not found because the probe timed out or could not run before printing a path: it may still be there. */
  timedOut?: boolean;
};

export type AgentsDetected = {
  checkedAt: string;
  agents: Record<AgentId, AgentProbe>;
  shell: { label: string };
};

export const AGENT_IDS: AgentId[] = ['claude', 'copilot', 'opencode'];

/** Whether a terminal kind runs an agent (claude, copilot, opencode) rather than a shell or a command. */
export const isAgentKind = (kind: string): kind is AgentId =>
  (AGENT_IDS as string[]).includes(kind);

/**
 * A chosen `apm` list narrowed to the harnesses a task opens (#327): apm never installs for an agent the task
 * does not run. A task without an agent tab keeps the list as chosen.
 */
export const apmTargetsOfList = (
  listed: string[],
  tabTargets: string[],
): string[] =>
  tabTargets.length > 0 ? listed.filter((t) => tabTargets.includes(t)) : listed;

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: 'Claude Code',
  copilot: 'GitHub Copilot CLI',
  opencode: 'OpenCode',
};

export const INSTALL_COMMANDS: Record<AgentId, string> = {
  claude: 'npm i -g @anthropic-ai/claude-code',
  copilot: 'npm i -g @github/copilot',
  opencode: 'npm i -g opencode-ai',
};

/** The first OpenCode that keeps to Shellie's limits when nobody watches it (tried on 1.17.20 to 1.19.6). */
export const OPENCODE_BUILDS_FROM = '1.17.20';

const isBefore = (version: string, first: string): boolean => {
  const [a, b] = [version, first].map((v) =>
    v.split(/[-+]/)[0].split('.').map(Number),
  );
  const at = b.findIndex((n, i) => a[i] !== n);
  // A test version comes before the version it is named after.
  return at === -1 ? version.includes('-') : !(a[at] > b[at]);
};

/** Why the OpenCode of this computer cannot build, in a sentence; null when it can. `null`: not looked for yet. */
export function whyNoOpencode(probe: AgentProbe | null): string | null {
  if (probe === null) return 'Shellie is still looking for OpenCode.';
  if (!probe.found)
    return probe.timedOut
      ? 'Shellie could not find out whether OpenCode is on this computer.'
      : 'OpenCode is not on this computer.';
  const needs = `Building needs OpenCode ${OPENCODE_BUILDS_FROM} or later`;
  if (probe.version === null)
    return `${needs}, and Shellie cannot tell which version is on this computer.`;
  return isBefore(probe.version, OPENCODE_BUILDS_FROM)
    ? `${needs}, and this computer has ${probe.version}.`
    : null;
}
