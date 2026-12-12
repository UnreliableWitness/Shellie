import { describe, expect, it } from 'vitest';
import type { SetupCheck, SetupReport } from '../../shared/setup';
import { darwinPlatform } from '../platform/darwin';
import { windowsPlatform } from '../platform/windows';
import { fixesFor, MANUAL_URLS } from './recipes';

const win = windowsPlatform({}, { which: () => null });
const mac = darwinPlatform({ SHELL: '/bin/zsh' });
const none = { winget: false, brew: false, npm: false, node22: false };
const WINGET_GIT =
  'winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements';
const WINGET_NODE =
  'winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements';

const report = (...checks: Omit<SetupCheck, 'needed'>[]): SetupReport => ({
  checkedAt: '2026-12-12T10:00:00Z',
  checks: checks.map((c) => ({ ...c, needed: true })),
});
const c = (
  id: SetupCheck['id'],
  state: SetupCheck['state'],
  detail: string | null = null,
) => ({ id, state, detail });
const lines = (r: SetupReport, has: typeof none, p = win) =>
  fixesFor(r, has, p).map((f) => [f.checkId, f.ways.map((w) => w.commandLine)]);

describe('fixesFor', () => {
  it('gives no fix for ok, unknown without a version, or unreachable lines', () => {
    const r = report(
      c('git', 'ok', '2.50'),
      c('node', 'unknown'),
      c('claude', 'unknown'),
      c('ado:x', 'unreachable'),
    );
    expect(fixesFor(r, none, win)).toEqual([]);
  });

  it('the Azure CLI: winget or Homebrew to install, az login to sign in', () => {
    expect(
      lines(report(c('az', 'missing')), { ...none, winget: true }),
    ).toEqual([
      [
        'az',
        [
          'winget install --id Microsoft.AzureCLI -e --source winget --accept-package-agreements --accept-source-agreements',
        ],
      ],
    ]);
    expect(
      lines(report(c('az', 'missing')), { ...none, brew: true }, mac),
    ).toEqual([['az', ['brew install azure-cli']]]);
    const signIn = fixesFor(report(c('az', 'signed-out')), none, mac);
    expect(signIn).toEqual([
      {
        checkId: 'az',
        kind: 'sign-in',
        ways: [{ id: 'login', label: 'Sign in', commandLine: 'az login' }],
        manualUrl: null,
      },
    ]);
    expect(fixesFor(report(c('az', 'missing')), none, win)[0].manualUrl).toBe(
      MANUAL_URLS.az,
    );
  });

  it('Windows with winget: git and node get their winget lines', () => {
    const r = report(c('git', 'missing'), c('node', 'missing'));
    expect(lines(r, { ...none, winget: true })).toEqual([
      ['git', [WINGET_GIT]],
      ['node', [WINGET_NODE]],
    ]);
    const fix = fixesFor(r, { ...none, winget: true }, win)[0];
    expect(fix).toMatchObject({ kind: 'install', manualUrl: MANUAL_URLS.git });
    expect(fix.ways[0]).toMatchObject({ id: 'winget', label: 'With winget' });
  });

  it('Windows without winget: no ways, and a manual page', () => {
    const fixes = fixesFor(report(c('git', 'missing')), none, win);
    expect(fixes[0].ways).toEqual([]);
    expect(fixes[0].manualUrl).toBe('https://git-scm.com/downloads');
  });

  it('npm ways only show with npm, and Copilot needs Node 22 as well', () => {
    const r = report(c('opencode', 'missing'), c('copilot', 'missing'));
    expect(lines(r, none)).toEqual([
      ['opencode', []],
      ['copilot', []],
    ]);
    expect(lines(r, { ...none, npm: true })).toEqual([
      ['opencode', ['npm i -g opencode-ai']],
      ['copilot', []],
    ]);
    expect(lines(r, { ...none, npm: true, node22: true })[1]).toEqual([
      'copilot',
      ['npm i -g @github/copilot'],
    ]);
  });

  it('Windows claude: vendor script always, winget when present', () => {
    const r = report(c('claude', 'missing'));
    expect(lines(r, none)).toEqual([
      ['claude', ['irm https://claude.ai/install.ps1 | iex']],
    ]);
    expect(lines(r, { ...none, winget: true })[0][1]).toHaveLength(2);
  });

  it('macOS: git is the command line tools, node needs brew', () => {
    const r = report(c('git', 'missing'), c('node', 'missing'));
    expect(lines(r, none, mac)).toEqual([
      ['git', ['xcode-select --install']],
      ['node', []],
    ]);
    expect(lines(r, { ...none, brew: true, winget: true }, mac)[1]).toEqual([
      'node',
      ['brew install node'],
    ]);
    expect(fixesFor(r, none, mac)[0].ways[0].id).toBe('xcode');
  });

  it('macOS claude, opencode and copilot ways in order', () => {
    const r = report(
      c('claude', 'missing'),
      c('opencode', 'missing'),
      c('copilot', 'missing'),
    );
    const has = { winget: false, brew: true, npm: true, node22: true };
    expect(lines(r, has, mac)).toEqual([
      [
        'claude',
        [
          'curl -fsSL https://claude.ai/install.sh | bash',
          'brew install --cask claude-code',
        ],
      ],
      ['opencode', ['brew install opencode', 'npm i -g opencode-ai']],
      [
        'copilot',
        ['brew install --cask copilot-cli', 'npm i -g @github/copilot'],
      ],
    ]);
  });

  it('an agent install carries the sign-in that follows it; git and node do not', () => {
    const r = report(c('git', 'missing'), c('claude', 'missing'));
    const fixes = fixesFor(r, none, mac);
    expect(fixes.find((f) => f.checkId === 'git')?.thenSignIn).toBeUndefined();
    expect(fixes.find((f) => f.checkId === 'claude')?.thenSignIn).toEqual({
      id: 'login',
      label: 'Sign in',
      commandLine: 'claude auth login',
    });
  });

  it('signed-out agents get their login line', () => {
    const r = report(
      c('claude', 'signed-out'),
      c('opencode', 'signed-out'),
      c('copilot', 'signed-out'),
    );
    const fixes = fixesFor(r, none, mac);
    expect(
      fixes.map((f) => [f.kind, f.ways.map((w) => w.commandLine)]),
    ).toEqual([
      ['sign-in', ['claude auth login']],
      ['sign-in', ['opencode auth login']],
      ['sign-in', ['copilot login']],
    ]);
    expect(fixes[0].ways[0]).toMatchObject({ id: 'login', label: 'Sign in' });
  });

  it('an installed agent of unknown sign-in still offers sign-in', () => {
    const fixes = fixesFor(
      report(c('copilot', 'unknown', '1.2.3'), c('claude', 'unknown')),
      none,
      win,
    );
    expect(fixes).toHaveLength(1);
    expect(fixes[0]).toMatchObject({ checkId: 'copilot', kind: 'sign-in' });
  });

  it('identity and token fixes have no ways and no page', () => {
    const fixes = fixesFor(
      report(c('git-identity', 'missing'), c('ado:org', 'refused')),
      none,
      win,
    );
    expect(fixes).toEqual([
      { checkId: 'git-identity', kind: 'identity', ways: [], manualUrl: null },
      { checkId: 'ado:org', kind: 'token', ways: [], manualUrl: null },
    ]);
  });
});
