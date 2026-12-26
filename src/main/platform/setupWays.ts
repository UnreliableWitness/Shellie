import { INSTALL_COMMANDS, type AgentId } from '../../shared/agents';
import type { SetupWay } from '../../shared/setup';

/** What each agent's sign-in runs (interactive: run in a visible terminal). */
const SIGN_IN: Record<AgentId, string> = {
  claude: 'claude auth login',
  opencode: 'opencode auth login',
  copilot: 'copilot login',
  codex: 'codex login',
};

export const signInWay = (agent: AgentId): SetupWay => ({
  id: 'login',
  label: 'Sign in',
  commandLine: SIGN_IN[agent],
});

/** The Azure CLI's sign-in: opens the browser, so it runs in the visible setup terminal. */
export const azSignInWay: SetupWay = {
  id: 'login',
  label: 'Sign in',
  commandLine: 'az login',
};

export const wingetWay = (id: string): SetupWay => ({
  id: 'winget',
  label: 'With winget',
  commandLine: `winget install --id ${id} -e --source winget --accept-package-agreements --accept-source-agreements`,
});

export const brewWay = (formula: string, cask = false): SetupWay => ({
  id: 'brew',
  label: 'With Homebrew',
  commandLine: `brew install ${cask ? '--cask ' : ''}${formula}`,
});

export const scriptWay = (commandLine: string): SetupWay => ({
  id: 'script',
  label: "With the vendor's installer",
  commandLine,
});

/** The npm way for OpenCode, Codex and Copilot (Copilot's needs Node 22 or later); Claude Code's vendor script is used instead. */
export const npmWay = (
  agent: 'opencode' | 'copilot' | 'codex',
  has: { npm: boolean; node22: boolean },
): SetupWay[] =>
  has.npm && (agent !== 'copilot' || has.node22)
    ? [{ id: 'npm', label: 'With npm', commandLine: INSTALL_COMMANDS[agent] }]
    : [];
