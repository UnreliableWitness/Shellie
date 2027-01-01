import type { AgentTool } from './agentTools';

/** The choice in a task's setup that opens an agent's tab. Stored with every task, so a name never changes. */
export type AgentSetupFlag =
  | 'startClaude'
  | 'openCopilot'
  | 'openOpencode'
  | 'openCodex';

/** What Shellie knows about one agent. The app reads this instead of asking which agent it is. */
export type AgentCard = {
  /** Its name in usage, time and cost records. */
  tool: AgentTool;
  /** Its full name. */
  label: string;
  /** Its name on a tab and in figures. */
  tab: string;
  /** Its shortest name (a chart bin, a legend's "(Copilot)"). */
  short: string;
  /** The program that runs. */
  command: string;
  color: string;
  /** The npm command that installs it. */
  npm: string;
  /** What to do when its program is not there, up to ", then Restart." */
  installHint: string;
  setupFlag: AgentSetupFlag;
  /** Where its tokens are read, in Settings' words. */
  countedBy: string;
  /** It starts with the work item and the brain, so its tab is always started through `agentLaunch`. */
  briefed: boolean;
  /** How it says that it works, waits or is done: `terminal` (OSC 7501), `plugin` (Shellie's own), or only the bell. */
  signals: 'terminal' | 'plugin' | 'bell';
  /** How a person signs in to it, before the first time. */
  signInHint: string;
  /** The button that signs in once more. */
  signInAgain: string;
  /** What it is paid from, where that is no single budget. */
  paidFrom?: string;
  /** What is worth knowing before a task runs on it. */
  note?: string;
  /** The command that goes on with a session; null when a recorded session cannot be gone on with. */
  resume: ((sessionId: string) => string) | null;
};

/**
 * One card per agent, in the order tabs open. A new agent starts here: the type checker then names the places that
 * need something of its own (how it is started, how its tokens are read).
 */
export const AGENTS = {
  claude: {
    tool: 'claude-code',
    label: 'Claude Code',
    tab: 'Claude Code',
    short: 'Claude',
    command: 'claude',
    color: 'var(--chart-claude)',
    npm: 'npm i -g @anthropic-ai/claude-code',
    installHint:
      'Install Claude Code (https://docs.claude.com/en/docs/claude-code/setup) so `claude` runs in a terminal',
    setupFlag: 'startClaude',
    countedBy: 'Per task, via OpenTelemetry',
    briefed: true,
    signInHint: 'With your own account, in the browser.',
    signInAgain: 'Sign in again',
    signals: 'terminal',
    resume: (id) => `claude --resume ${id}`,
  },
  copilot: {
    tool: 'copilot-cli',
    label: 'GitHub Copilot CLI',
    tab: 'Copilot CLI',
    short: 'Copilot',
    command: 'copilot',
    color: 'var(--chart-copilot)',
    npm: 'npm i -g @github/copilot',
    installHint:
      'Install GitHub Copilot CLI (npm install -g @github/copilot) so `copilot` runs in a terminal',
    setupFlag: 'openCopilot',
    countedBy: 'Per task, via its log',
    briefed: false,
    signInHint: 'With your own account, in the browser.',
    signInAgain: 'Sign in again',
    signals: 'bell',
    resume: null,
  },
  opencode: {
    tool: 'opencode',
    label: 'OpenCode',
    tab: 'OpenCode',
    short: 'OpenCode',
    command: 'opencode',
    color: 'var(--chart-opencode)',
    npm: 'npm i -g opencode-ai',
    installHint:
      'Install OpenCode (https://opencode.ai, or npm install -g opencode-ai) so `opencode` runs in a terminal',
    setupFlag: 'openOpencode',
    countedBy: 'Per task, from its database',
    briefed: true,
    signInHint: 'Pick a provider and sign in, in OpenCode’s own window.',
    signInAgain: 'Add a provider',
    paidFrom: 'The budget of the provider its model comes from.',
    signals: 'plugin',
    resume: (id) => `opencode --session ${id}`,
  },
  codex: {
    tool: 'codex',
    label: 'Codex CLI',
    tab: 'Codex',
    short: 'Codex',
    command: 'codex',
    color: 'var(--chart-codex)',
    npm: 'npm i -g @openai/codex',
    installHint:
      'Install Codex (npm install -g @openai/codex) so `codex` runs in a terminal',
    setupFlag: 'openCodex',
    countedBy: 'Per task, from its session files',
    briefed: true,
    signInHint: 'With your own account, in the browser.',
    signInAgain: 'Sign in again',
    note: 'In a task it cannot read secret files, so full access becomes the normal level there.',
    signals: 'terminal',
    // A session keeps the name of its task's permissions, which are gone with the task: name one that is always there.
    resume: (id) => `codex resume ${id} -c default_permissions=:workspace`,
  },
} as const satisfies Record<string, AgentCard>;

export type AgentId = keyof typeof AGENTS;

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

export const AGENT_IDS = Object.keys(AGENTS) as [AgentId, ...AgentId[]];

/** The order Shellie picks a person's agent in, when several are on the computer. */
export const AGENT_PICK_ORDER: AgentId[] = [
  'claude',
  'opencode',
  'copilot',
  'codex',
];

/** The card of an agent as the general type, for what differs between them. */
export const agentCard = (id: AgentId): AgentCard => AGENTS[id];

const perAgent = <T>(of: (card: AgentCard) => T): Record<AgentId, T> =>
  Object.fromEntries(AGENT_IDS.map((id) => [id, of(AGENTS[id])])) as Record<
    AgentId,
    T
  >;

/** Whether a terminal kind runs an agent rather than a shell or a command. */
export const isAgentKind = (kind: string): kind is AgentId =>
  (AGENT_IDS as string[]).includes(kind);

/** Whether a tab runs an agent that starts with the work item and the brain. */
export const isBriefedKind = (kind: string): kind is AgentId =>
  isAgentKind(kind) && AGENTS[kind].briefed;

/**
 * Whether Shellie types into a tab of this agent (a brain's answer, a request for a PR text). Not Codex: it can open a
 * menu by itself, where a digit chooses.
 */
export const isTypedKind = (kind: string): kind is 'claude' | 'opencode' =>
  kind === 'claude' || kind === 'opencode';

/**
 * A chosen `apm` list narrowed to the harnesses a task opens (#327): apm never installs for an agent the task
 * does not run. A task without an agent tab keeps the list as chosen.
 */
export const apmTargetsOfList = (
  listed: string[],
  tabTargets: string[],
): string[] =>
  tabTargets.length > 0 ? listed.filter((t) => tabTargets.includes(t)) : listed;

export const AGENT_LABELS = perAgent((a) => a.label);

export const INSTALL_COMMANDS = perAgent((a) => a.npm);

/** The first OpenCode that keeps to Shellie's limits when nobody watches it (tried on 1.17.20 to 1.19.6). */
const OPENCODE_BUILDS_FROM = '1.17.20';

const isBefore = (version: string, first: string): boolean => {
  const [a, b] = [version, first].map((v) =>
    v.split(/[-+]/)[0].split('.').map(Number),
  );
  const at = b.findIndex((n, i) => a[i] !== n);
  // A test version comes before the version it is named after.
  return at === -1 ? version.includes('-') : !(a[at] > b[at]);
};

/** Why an agent of this computer cannot do some work, in a sentence; null when it can. */
function whyNot(
  probe: AgentProbe | null,
  name: string,
  from: string,
  work: string,
): string | null {
  if (probe === null) return `Shellie is still looking for ${name}.`;
  if (!probe.found)
    return probe.timedOut
      ? `Shellie could not find out whether ${name} is on this computer.`
      : `${name} is not on this computer.`;
  const needs = `${work} needs ${name} ${from} or later`;
  if (probe.version === null)
    return `${needs}, and Shellie cannot tell which version is on this computer.`;
  return isBefore(probe.version, from)
    ? `${needs}, and this computer has ${probe.version}.`
    : null;
}

/** Why the OpenCode of this computer cannot build, in a sentence; null when it can. `null`: not looked for yet. */
export const whyNoOpencode = (probe: AgentProbe | null): string | null =>
  whyNot(probe, AGENTS.opencode.tab, OPENCODE_BUILDS_FROM, 'Building');

/** The first Codex that was seen to keep to the limits of a closed run. */
export const CODEX_CLOSED_FROM = '0.180.0';

/** Why the Codex of this computer cannot work without a person, as `whyNoOpencode`. */
export const whyNoCodex = (probe: AgentProbe | null): string | null =>
  whyNot(probe, AGENTS.codex.tab, CODEX_CLOSED_FROM, 'This');

/**
 * The same in a few words, beside Codex in a list; null when it can be picked. One nobody could look at is not off:
 * a test says what is wrong with it.
 */
export function codexOff(probe: AgentProbe | null): string | null {
  if (probe === null || probe.timedOut || whyNoCodex(probe) === null)
    return null;
  return probe.found
    ? `Needs Codex ${CODEX_CLOSED_FROM} or later`
    : 'not on this computer';
}
