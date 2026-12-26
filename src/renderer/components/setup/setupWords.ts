import { isAgentKind } from '../../../shared/agents';
import {
  SETUP_TITLES,
  SETUP_WHY,
  type SetupCheck,
  type SetupCheckId,
  type SetupFix,
  type SetupFixOutcome,
  type SetupReport,
} from '../../../shared/setup';

const isAdo = (id: SetupCheckId): id is `ado:${string}` =>
  id.startsWith('ado:');

/** The summary when no needed check fails. */
export const ALL_HERE = 'Everything Shellie needs is here.';

const ADO_WHY =
  "Shellie reads the sprint and opens pull requests with this connection's token.";

function title(c: SetupCheck): string {
  if (isAdo(c.id))
    return `${c.provider === 'github' ? 'GitHub' : 'Azure DevOps'}: ${c.detail ?? c.id.slice(4)}`;
  return SETUP_TITLES[c.id as keyof typeof SETUP_TITLES];
}

function state(c: SetupCheck): string {
  switch (c.state) {
    case 'ok':
      // An Azure DevOps line has its name in the title already.
      return c.detail && !isAdo(c.id) ? `Ready · ${c.detail}` : 'Ready';
    case 'missing':
      return c.id === 'git-identity' ? 'Not set' : 'Not installed';
    case 'signed-out':
      return 'Signed out';
    case 'refused':
      // GitHub took the token but wants it authorised for single sign-on, or wants more scopes.
      return c.hint?.kind === 'sso'
        ? 'Not authorised'
        : c.hint?.kind === 'scopes'
          ? 'Missing scopes'
          : 'Token refused';
    case 'unreachable':
      return 'Could not reach it';
    case 'unknown':
      // An installed agent's line always has a detail (its version, or "installed"); without one its detection failed.
      return isAgentKind(c.id) && c.detail
        ? 'Installed, sign-in not checked'
        : 'Could not check';
  }
}

/** One line of the list in words: what it is, how it stands, why Shellie needs it. */
export function setupLine(c: SetupCheck): {
  title: string;
  state: string;
  why: string;
} {
  return {
    title: title(c),
    state: state(c),
    why: isAdo(c.id) ? ADO_WHY : SETUP_WHY[c.id as keyof typeof SETUP_WHY],
  };
}

const list = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The agents in one line: those that are ready, else what is in the way. */
export function agentsLine(checks: SetupCheck[]): {
  state: string;
  problem: boolean;
  ready: boolean;
} {
  const of = (...states: SetupCheck['state'][]) =>
    list(checks.filter((c) => states.includes(c.state)).map(title));
  const problem = checks.some((c) => c.needed);
  const ready = of('ok');
  if (ready) return { state: `Ready · ${ready}`, problem, ready: true };
  const installed = list(
    checks.filter((c) => c.state === 'unknown' && c.detail).map(title),
  );
  if (installed)
    return {
      state: `${installed}, sign-in not checked`,
      problem,
      ready: false,
    };
  const out = of('signed-out');
  if (out) return { state: `Signed out · ${out}`, problem, ready: false };
  return {
    state: checks.some((c) => c.state === 'unknown')
      ? 'Could not check'
      : 'None yet',
    problem,
    ready: false,
  };
}

/** What could not be checked, in a sentence: "Shellie could not check Git and Claude Code." */
export function unsureText(report: SetupReport, ids: SetupCheckId[]): string {
  const titles = report.checks
    .filter((c) => ids.includes(c.id))
    // Mid-sentence, "Your name and email in git" starts lower case.
    .map((c) =>
      c.id === 'git-identity' ? 'your name and email in git' : title(c),
    );
  return `Shellie could not check ${list(titles)}.`;
}

/**
 * The failing needed checks (missing or signed out; only optional lines can be refused) in a sentence: "Git and Claude Code are missing." With `here`, the missing part says
 * "on this computer" (Home's line).
 */
export function fixText(
  report: SetupReport,
  ids: SetupCheckId[],
  here = false,
): string {
  const checks = report.checks.filter((c) => ids.includes(c.id));
  const titles = (pick: (c: SetupCheck) => boolean) =>
    checks.filter(pick).map(title);
  const are = (n: number) => (n === 1 ? 'is' : 'are');
  const missing = titles(
    (c) => c.state === 'missing' && c.id !== 'git-identity',
  );
  const signedOut = titles((c) => c.state === 'signed-out');
  const parts = [
    missing.length &&
      `${list(missing)} ${are(missing.length)} missing${here ? ' on this computer' : ''}.`,
    checks.some((c) => c.id === 'git-identity' && c.state === 'missing') &&
      'Your name and email in git are not set.',
    signedOut.length &&
      `${list(signedOut)} ${are(signedOut.length)} signed out.`,
  ].filter((p): p is string => typeof p === 'string');
  return parts.join(' ');
}

/** The button that starts a line's fix (an identity line shows its form instead, with Save). */
export const FIX_LABEL: Record<
  Exclude<SetupFix['kind'], 'identity'>,
  string
> = {
  install: 'Install',
  'sign-in': 'Sign in',
  token: 'Update token',
};

/** A line without a way that can run here: only the download page is left. */
export const NO_WAY = "Shellie can't install this by itself on this computer.";

/** How a fix ended, as the panel says it; an ok needs no words (the line turns Ready). */
export const OUTCOME_TEXT: Record<Exclude<SetupFixOutcome, 'ok'>, string> = {
  failed: "That didn't work.",
  'not-found': "Installed, but Shellie can't find it yet.",
  // Only macOS' command line tools are hands-off: their installer goes on in Apple's own window.
  'handed-off': "Finish Apple's installer window, then Check again.",
  cancelled: 'Stopped.',
};

/** After a second not-found: the last resort. */
export const REOPEN = 'Quit and reopen Shellie.';

/** A run's confirmation. */
export const EVERYTHING_TITLE = 'Shellie will run these, one after another:';
export const WINDOWS_ASKS = 'Windows may ask for permission during an install.';
