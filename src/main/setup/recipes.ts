import { isAgentKind, type AgentId } from '../../shared/agents';
import {
  isProblem,
  type SetupCheck,
  type SetupFix,
  type SetupReport,
  type SetupWay,
} from '../../shared/setup';
import { AZ_INSTALL_URL } from '../../shared/brainAzure';
import type { Platform } from '../platform/Platform';
import { azSignInWay, signInWay } from '../platform/setupWays';

export type Installers = {
  winget: boolean;
  brew: boolean;
  npm: boolean;
  /** The Node check's version is 22 or later. */
  node22: boolean;
};

/** The vendors' own pages, for when no way can run here (read 2026-12-12). */
export const MANUAL_URLS: Record<'git' | 'node' | 'az' | AgentId, string> = {
  git: 'https://git-scm.com/downloads',
  node: 'https://nodejs.org/en/download',
  az: AZ_INSTALL_URL,
  claude: 'https://code.claude.com/docs/en/setup',
  opencode: 'https://opencode.ai/docs/',
  codex: 'https://learn.chatgpt.com/docs/codex/cli',
  copilot:
    'https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli',
};

function fixFor(
  c: SetupCheck,
  has: Installers,
  platform: Platform,
): SetupFix | null {
  const id = c.id;
  const fix = (
    kind: SetupFix['kind'],
    ways: SetupWay[] = [],
    manualUrl: string | null = null,
  ): SetupFix => ({ checkId: id, kind, ways, manualUrl });
  const install = (check: 'git' | 'node' | 'az' | AgentId) =>
    fix('install', platform.installWays(check, has), MANUAL_URLS[check]);
  if (isAgentKind(id)) {
    const signIn = signInWay(id);
    // Copilot has no status command, so an installed agent of unknown sign-in can still be signed in.
    if (c.state === 'unknown')
      return c.detail !== null ? fix('sign-in', [signIn]) : null;
    if (c.state === 'signed-out') return fix('sign-in', [signIn]);
    return isProblem(c.state) ? { ...install(id), thenSignIn: signIn } : null;
  }
  if (!isProblem(c.state)) return null;
  if (id === 'git-identity') return fix('identity');
  if (id.startsWith('ado:')) return fix('token');
  if (id === 'az')
    return c.state === 'signed-out'
      ? fix('sign-in', [azSignInWay])
      : install(id);
  if (id === 'git' || id === 'node')
    return c.state === 'signed-out' ? fix('sign-in') : install(id);
  return null;
}

/** One fix per check that is a problem (plus a sign-in for an installed agent whose sign-in is unknown). */
export function fixesFor(
  report: SetupReport,
  has: Installers,
  platform: Platform,
): SetupFix[] {
  return report.checks.flatMap((c) => fixFor(c, has, platform) ?? []);
}
