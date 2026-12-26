import { AGENT_LABELS, isAgentKind, type AgentId } from './agents';

export type SetupCheckId =
  | 'git'
  | 'git-identity'
  | AgentId
  | 'node'
  /** The Azure CLI: listed only when a brain has Azure environments, and never needed. */
  | 'az'
  | `ado:${string}`;

export type SetupState =
  | 'ok'
  | 'missing'
  | 'signed-out'
  | 'refused'
  | 'unreachable'
  | 'unknown';

export type SetupCheck = {
  id: SetupCheckId;
  state: SetupState;
  /** Version, account or connection name shown on the line; never sent as telemetry. */
  detail: string | null;
  /** A connection's line for a GitHub project (an Azure DevOps one has none). */
  provider?: 'github';
  /**
   * Set on a refused connection whose token is fine but not enough: the organization's single sign-on wants it
   * authorised (`url` goes there), or it lacks scopes. `text` says what to do.
   */
  hint?: { kind: 'sso' | 'scopes'; text: string; url: string | null };
  needed: boolean;
};

export type SetupReport = { checkedAt: string; checks: SetupCheck[] };

/** `unsure`: it is here, and nobody can say whether it is signed in. `unknown`: not even whether it is here. */
export type AgentStand =
  | 'ready'
  | 'unsure'
  | 'signed-out'
  | 'missing'
  | 'unknown';

/** How an agent stands, from its check: an installed one always has a detail, its version or "installed". */
export function agentStand(c: SetupCheck | undefined): AgentStand {
  if (!c || c.state === 'missing') return 'missing';
  if (c.state === 'ok') return 'ready';
  if (c.state === 'signed-out') return 'signed-out';
  return c.detail === null ? 'unknown' : 'unsure';
}

/** The agents on this computer, signed in or not. */
export const agentsHere = (r: SetupReport): AgentId[] =>
  r.checks.flatMap((c) =>
    isAgentKind(c.id) && !['missing', 'unknown'].includes(agentStand(c))
      ? [c.id]
      : [],
  );

/**
 * The agents on this computer that were not here before, and all that were ever seen. `known` is null on the first
 * look: what is there then is not news. An agent that could not be looked for says nothing.
 */
export function newAgents(
  r: SetupReport,
  known: AgentId[] | null,
): { fresh: AgentId[]; known: AgentId[] } {
  const here = agentsHere(r);
  const fresh = here.filter((id) => !known?.includes(id));
  return { fresh: known ? fresh : [], known: [...(known ?? []), ...fresh] };
}

export type SetupSummary =
  | { kind: 'ok' }
  | { kind: 'fix'; ids: SetupCheckId[] }
  /** No needed check fails, but git, the identity or every agent that might work could not be checked. */
  | { kind: 'unsure'; ids: SetupCheckId[] }
  | { kind: 'optional'; ids: SetupCheckId[] };

/** Whether a state is a problem to fix: missing, signed-out, refused. `unknown` and `unreachable` are not. */
export const isProblem = (s: SetupState): boolean =>
  s === 'missing' || s === 'signed-out' || s === 'refused';

/** Marks `needed`: git, git-identity, and the agents as a group. `node`, `az` and `ado:*` are never needed. */
export function withNeeded(checks: Omit<SetupCheck, 'needed'>[]): SetupCheck[] {
  const agents = checks.filter((c) => isAgentKind(c.id));
  const installed = agents.filter((c) => c.state !== 'missing');
  const agentWorks = installed.some(
    (c) => c.state === 'ok' || c.state === 'unknown',
  );
  const neededAgents = new Set<SetupCheckId>();
  if (agents.length > 0 && !agentWorks) {
    if (installed.length === 0) neededAgents.add('claude');
    for (const c of installed) {
      if (c.state === 'signed-out') neededAgents.add(c.id);
    }
  }
  return checks.map((c) => ({
    ...c,
    needed:
      c.id === 'git' ||
      c.id === 'git-identity' ||
      (isAgentKind(c.id) && neededAgents.has(c.id)),
  }));
}

export function summarize(r: SetupReport): SetupSummary {
  const gitMissing = r.checks.some((c) => c.id === 'git' && isProblem(c.state));
  const fix = r.checks
    .filter((c) => c.needed && isProblem(c.state))
    // Without git there is nothing to configure an identity on.
    .filter((c) => !(gitMissing && c.id === 'git-identity'))
    .map((c) => c.id);
  if (fix.length > 0) return { kind: 'fix', ids: fix };
  const agents = r.checks.filter((c) => isAgentKind(c.id));
  const noAgentOk = !agents.some((c) => c.state === 'ok');
  const unsure = r.checks
    .filter(
      (c) =>
        c.state === 'unknown' &&
        (c.id === 'git' ||
          c.id === 'git-identity' ||
          (isAgentKind(c.id) && noAgentOk)),
    )
    .map((c) => c.id);
  if (unsure.length > 0) return { kind: 'unsure', ids: unsure };
  const optional = r.checks
    .filter((c) => !c.needed && !isAgentKind(c.id) && isProblem(c.state))
    .map((c) => c.id);
  if (optional.length > 0) return { kind: 'optional', ids: optional };
  return { kind: 'ok' };
}

export const SETUP_TITLES: Record<
  'git' | 'git-identity' | AgentId | 'node' | 'az',
  string
> = {
  git: 'Git',
  'git-identity': 'Your name and email in git',
  ...AGENT_LABELS,
  node: 'Node.js',
  az: 'Azure CLI',
};

export const SETUP_WHY: Record<'git' | 'git-identity' | 'node' | 'az', string> =
  {
    git: 'Every task is a git worktree and branch, so Shellie needs git.',
    'git-identity': 'Commits need a name and email to be saved under.',
    node: 'A repository’s setup commands use it, and so does the install of some agents.',
    az: 'A brain reads its Azure environments with it, signed in as you.',
  };

/** How the git-missing error starts (main's `GIT_MISSING`): the renderer adds an Open setup action to it. */
export const GIT_MISSING_START = "Git isn't installed on this computer";

/** Where Settings lists the coding agents. */
export const AGENTS_SECTION = 'user-terminals-default';

/** The owner (task id) of the setup terminal: not a task. */
export const SETUP_OWNER_ID = 'shellie-setup';
/** The one terminal fixes run in. */
export const SETUP_TERMINAL_ID = 'setup-fix';

/** One way to fix a check. `commandLine` is shown before it runs and run as written. */
export type SetupWay = {
  id: 'winget' | 'brew' | 'script' | 'npm' | 'xcode' | 'login';
  /** What the button's "Other ways" list shows. */
  label: string;
  commandLine: string;
  /**
   * The command hands the install to a window of its own and exits at once (macOS `xcode-select --install`): an exit
   * 0 with the line still a problem is `handed-off`, not `not-found`.
   */
  handsOff?: true;
};

export type SetupFix = {
  checkId: SetupCheckId;
  kind: 'install' | 'sign-in' | 'identity' | 'token';
  ways: SetupWay[];
  /** The vendor's download page, for when no way can run here. */
  manualUrl: string | null;
  /** An agent's install: the sign-in Set up everything runs after it. */
  thenSignIn?: SetupWay;
};

/**
 * How a fix step ended: `ok` when the line is fixed afterwards (whatever the exit code), `failed` a non-zero exit with
 * the line still a problem, `not-found` an exit 0 after which the line is still a problem, `handed-off` the same after
 * a hands-off way (its installer's window is still open), `cancelled` stopped.
 */
export type SetupFixOutcome =
  | 'ok'
  | 'failed'
  | 'not-found'
  | 'handed-off'
  | 'cancelled';

/** The fix runner's progress: `step` counts from 1; `outcome` is null while the step runs. */
export type SetupFixState = {
  running: boolean;
  step: number;
  total: number;
  checkId: SetupCheckId | null;
  outcome: SetupFixOutcome | null;
  /** The current (or last) step's command line; null until a step found its way. */
  commandLine: string | null;
};

/** One step of a fix run: a line and the way to fix it with. */
export type SetupStep = {
  checkId: SetupCheckId;
  wayId: string;
  /** An agent's sign-in although it is signed in: another account, or one more provider for OpenCode. */
  again?: true;
};

/** The runner's current run, or the last one's end until it is cleared: what a page opened mid-run shows. */
export type SetupFixStatus = SetupFixState & { steps: SetupStep[] };
