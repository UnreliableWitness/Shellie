import {
  reportSummary,
  type ProjectReport,
  type ReportLine,
} from '../../shared/projectReport';
import type { SetupFix, SetupReport } from '../../shared/setup';

/** Report lines as main builds them, for the window's "This computer" tests. */
export const API = 'github.com/acme/api';
export const WEB = 'github.com/acme/web';

export const line = (
  over: Partial<ReportLine> & { id: string },
): ReportLine => ({
  about: 'pages',
  state: 'ok',
  text: over.id,
  fix: null,
  ...over,
});

const repoLine = (
  name: string,
  identity: string,
  over: Partial<ReportLine>,
): ReportLine =>
  line({
    id: `repo:${identity}`,
    about: 'repository',
    repository: name,
    identity,
    ...over,
  });

export const pages = line({
  id: 'pages',
  text: 'The project page and its 2 repository pages fit their form.',
});
export const signIn = line({
  id: 'sign-in',
  about: 'sign-in',
  text: 'Signed in to acme/Shop on Azure DevOps.',
});
export const apiHere = repoLine('api', API, { text: 'api is here.' });
export const webMissing = repoLine('web', WEB, {
  state: 'missing',
  text: 'web is not on this computer.',
  fix: { kind: 'fetch', identity: WEB },
});
/** Pinned against main's builder in src/main/projects/projectReport.test.ts ("not here … fetch"). */
export const webWaiting = repoLine('web', WEB, {
  state: 'fetching',
  text: 'web waits to be fetched.',
});
export const webFetching = repoLine('web', WEB, {
  state: 'fetching',
  text: 'web is being fetched.',
});
export const webFailed = repoLine('web', WEB, {
  state: 'missing',
  // Main's sentence: the reason is the fetch row's (said once, under the line).
  text: 'web is not on this computer.',
  fix: { kind: 'fetch', identity: WEB },
});
/** Pinned against main's builder in src/main/projects/projectReport.test.ts ("the commands that wait for a yes"). */
export const apiCommands = line({
  id: 'commands:r-api',
  about: 'commands',
  repository: 'api',
  identity: API,
  repoIds: ['r-api'],
  state: 'refused',
  text: "api's commands changed.",
  fix: { kind: 'review-commands', repoId: 'r-api' },
});
/** Pinned against main's builder in src/main/projects/projectReport.test.ts ("the local files a repository still needs"). */
export const apiEnv = line({
  id: 'local-file:r-api:.env',
  about: 'local-file',
  repository: 'api',
  identity: API,
  repoIds: ['r-api'],
  state: 'missing',
  text: 'api needs .env: choose the file',
  fix: {
    kind: 'choose-file',
    repoId: 'r-api',
    entry: '.env',
    folder: false,
  },
});
export const apiFork = repoLine('api', API, {
  state: 'refused',
  text: 'api is in your own folder, but its address is github.com/me/api, not github.com/acme/api.',
  fix: { kind: 'confirm-fork', repoId: 'r-api', identity: 'github.com/me/api' },
});

const need = (
  tool: string,
  over: Partial<ReportLine> & { text: string },
): ReportLine =>
  line({
    id: `need:${API}:${tool}`,
    about: 'need',
    repository: 'api',
    identity: API,
    state: 'missing',
    ...over,
  });
export const apiNode = need('node', {
  need: { tool: 'Node', toolId: 'node', range: '>=20', found: null },
  text: 'api needs Node 20 or newer. Node is not on this computer.',
  fix: { kind: 'setup-fix', checkId: 'node' },
});
export const apiGo = need('go', {
  need: { tool: 'Go', toolId: 'go', range: '>=1.22', found: null },
  text: 'api needs Go 1.22 or newer. Go is not on this computer.',
  fix: { kind: 'get-tool', toolId: 'go' },
});
export const apiMaven = need('maven', {
  need: { tool: 'maven', toolId: null, range: '3.9', found: null },
  state: 'self-check',
  text: 'Check this yourself: maven 3.9.',
});
export const agent = line({
  id: 'agent',
  about: 'agent',
  text: 'Claude Code is installed and signed in.',
});
export const botsWait = line({
  id: 'bots',
  about: 'bots',
  text: 'The bot the project expects waits for you to look at it.',
  fix: { kind: 'bots', expected: 1, botId: 'triage' },
});
export const botsOn = line({
  id: 'bots',
  about: 'bots',
  text: 'Both bots the project expects are set up here.',
});

/** A report of brain b1 as main builds it: the summary by the one rule. */
export const reportOf = (lines: ReportLine[]): ProjectReport => ({
  connectionId: 'c1',
  brainId: 'b1',
  at: '2026-12-21T10:00:00.000Z',
  lines,
  summary: reportSummary(lines),
});
export const allOk = reportOf([pages, signIn, apiHere, agent]);
/** Three things need the person (web, Node, Go); maven and the bots are theirs to look at. */
export const missing = reportOf([
  pages,
  signIn,
  apiHere,
  webMissing,
  apiNode,
  apiGo,
  apiMaven,
  agent,
  botsWait,
]);

export const NODE_FIX = {
  checkId: 'node',
  kind: 'install',
  ways: [{ id: 'brew', label: 'Homebrew', commandLine: 'brew install node' }],
  manualUrl: 'https://nodejs.org',
} as SetupFix;
export const SETUP_WITH_NODE_MISSING: SetupReport = {
  checkedAt: '2026-12-21T10:00:00.000Z',
  checks: [
    { id: 'git', state: 'ok', detail: '2.45.0', needed: true },
    { id: 'node', state: 'missing', detail: null, needed: false },
  ],
};
