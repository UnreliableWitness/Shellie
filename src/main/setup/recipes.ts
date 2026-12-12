import type { AgentId } from '../../shared/agents';
import { AGENT_IDS } from '../../shared/agents';
import {
  isProblem,
  type SetupCheck,
  type SetupFix,
  type SetupReport,
} from '../../shared/setup';
import type { Platform } from '../platform/Platform';

export type Installers = {
  winget: boolean;
  brew: boolean;
  npm: boolean;
  /** The Node check's version is 22 or later. */
  node22: boolean;
};

/** The vendors' own pages, for when no way can run here (read 2026-12-12). */
export const MANUAL_URLS: Record<'git' | 'node' | AgentId, string> = {
  git: 'https://git-scm.com/downloads',
  node: 'https://nodejs.org/en/download',
  claude: 'https://code.claude.com/docs/en/setup',
  opencode: 'https://opencode.ai/docs/',
  copilot:
    'https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli',
};

const isAgent = (id: string): id is AgentId =>
  (AGENT_IDS as string[]).includes(id);

function fixFor(
  c: SetupCheck,
  has: Installers,
  platform: Platform,
): SetupFix | null {
  const id = c.id;
  if (c.state === 'unknown') {
    // Copilot has no status command, so an installed agent of unknown sign-in can still be signed in.
    const way = isAgent(id) && c.detail !== null && platform.signInWay(id);
    return way
      ? { checkId: id, kind: 'sign-in', ways: [way], manualUrl: null }
      : null;
  }
  if (!isProblem(c.state)) return null;
  if (id === 'git-identity') {
    return { checkId: id, kind: 'identity', ways: [], manualUrl: null };
  }
  if (id.startsWith('ado:')) {
    return { checkId: id, kind: 'token', ways: [], manualUrl: null };
  }
  if (id === 'git' || id === 'node' || isAgent(id)) {
    if (c.state === 'signed-out') {
      const way = isAgent(id) ? platform.signInWay(id) : null;
      return {
        checkId: id,
        kind: 'sign-in',
        ways: way ? [way] : [],
        manualUrl: null,
      };
    }
    const signIn = isAgent(id) ? platform.signInWay(id) : null;
    return {
      checkId: id,
      kind: 'install',
      ways: platform.installWays(id, has),
      manualUrl: MANUAL_URLS[id],
      ...(signIn ? { thenSignIn: signIn } : {}),
    };
  }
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
