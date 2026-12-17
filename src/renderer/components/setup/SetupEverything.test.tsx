import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AgentId } from '../../../shared/agents';
import type {
  SetupCheck,
  SetupFix,
  SetupReport,
  SetupWay,
} from '../../../shared/setup';
import { SetupEverything } from './SetupEverything';

const line = (
  id: SetupCheck['id'],
  state: SetupCheck['state'],
  needed: boolean,
  detail: string | null = null,
): SetupCheck => ({ id, state, detail, needed });

const report = (checks: SetupCheck[]): SetupReport => ({
  checkedAt: '2026-12-12T10:00:00.000Z',
  checks,
});

const way = (id: SetupWay['id'], commandLine: string): SetupWay => ({
  id,
  label: id,
  commandLine,
});

const AGENTS = ['claude', 'opencode', 'copilot'];

/** An install fix; an agent's carries its sign-in, as main gives it. */
const install = (checkId: SetupCheck['id'], ...ways: SetupWay[]): SetupFix => ({
  checkId,
  kind: 'install',
  ways,
  manualUrl: 'https://example.com',
  ...(AGENTS.includes(checkId)
    ? { thenSignIn: way('login', `${checkId} login`) }
    : {}),
});

const BARE = report([
  line('git', 'missing', true),
  line('claude', 'missing', true),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'missing', false),
]);

const MAC_FIXES: SetupFix[] = [
  install('git', way('xcode', 'xcode-select --install')),
  install('claude', way('script', 'claude-install.sh')),
  install('opencode', way('npm', 'npm i -g opencode-ai')),
  install('copilot', way('brew', 'brew install --cask copilot-cli')),
  install('node', way('brew', 'brew install node')),
];

function show(
  r: SetupReport,
  fixes: SetupFix[],
  agents?: AgentId[],
  disabled = false,
) {
  const onRun = vi.fn();
  render(
    <SetupEverything
      report={r}
      fixes={fixes}
      agents={agents}
      disabled={disabled}
      onRun={onRun}
    />,
  );
  return { onRun };
}

const open = () =>
  userEvent.click(screen.getByRole('button', { name: 'Set up everything' }));

const confirmation = () =>
  screen.getByRole('dialog', {
    name: 'Shellie will run these, one after another:',
  });

const items = () =>
  within(confirmation())
    .getAllByRole('listitem')
    .map((li) => li.textContent);

describe('Set up everything', () => {
  it('lists git, then the agents as checkboxes (only Claude Code ticked when no agent is installed), then their sign-ins; node only when a ticked agent uses npm', async () => {
    const { onRun } = show(BARE, MAC_FIXES);
    await open();
    expect(items()).toEqual([
      'xcode-select --install',
      'Claude Code: claude-install.sh',
      'GitHub Copilot CLI: brew install --cask copilot-cli',
      'OpenCode: npm i -g opencode-ai',
      'Sign in to Claude Code: claude login',
    ]);
    const box = (name: string) =>
      within(confirmation()).getByRole('checkbox', { name: new RegExp(name) });
    expect(box('Claude Code')).toBeChecked();
    expect(box('OpenCode')).not.toBeChecked();
    expect(box('Copilot')).not.toBeChecked();
    await userEvent.click(box('OpenCode'));
    expect(items()).toEqual([
      'xcode-select --install',
      'brew install node',
      'Claude Code: claude-install.sh',
      'GitHub Copilot CLI: brew install --cask copilot-cli',
      'OpenCode: npm i -g opencode-ai',
      'Sign in to Claude Code: claude login',
      'Sign in to OpenCode: opencode login',
    ]);
    // Unticking an agent takes its install and its sign-in out.
    await userEvent.click(box('Claude Code'));
    expect(items()).not.toContain('Sign in to Claude Code: claude login');
    await userEvent.click(
      within(confirmation()).getByRole('button', { name: 'Run them' }),
    );
    expect(onRun).toHaveBeenCalledWith([
      { checkId: 'git', wayId: 'xcode' },
      { checkId: 'node', wayId: 'brew' },
      { checkId: 'opencode', wayId: 'npm' },
      { checkId: 'opencode', wayId: 'login' },
    ]);
  });

  it('ticks the agents an invite names instead', async () => {
    const { onRun } = show(BARE, MAC_FIXES, ['copilot']);
    await open();
    await userEvent.click(
      within(confirmation()).getByRole('button', { name: 'Run them' }),
    );
    expect(onRun).toHaveBeenCalledWith([
      { checkId: 'git', wayId: 'xcode' },
      { checkId: 'copilot', wayId: 'brew' },
      { checkId: 'copilot', wayId: 'login' },
    ]);
  });

  it('puts sign-ins last, and ticks no agent install when one is installed', async () => {
    const { onRun } = show(
      report([
        line('git', 'missing', true),
        line('claude', 'signed-out', true, '2.1.0'),
        line('opencode', 'missing', false),
        line('copilot', 'missing', false),
      ]),
      [
        install('git', way('xcode', 'xcode-select --install')),
        {
          checkId: 'claude',
          kind: 'sign-in',
          ways: [way('login', 'claude auth login')],
          manualUrl: null,
        },
        install('opencode', way('brew', 'brew install opencode')),
      ],
    );
    await open();
    expect(items()).toEqual([
      'xcode-select --install',
      'OpenCode: brew install opencode',
      'Sign in to Claude Code: claude auth login',
    ]);
    expect(
      within(confirmation()).getByRole('checkbox', { name: /OpenCode/ }),
    ).not.toBeChecked();
    await userEvent.click(
      within(confirmation()).getByRole('button', { name: 'Run them' }),
    );
    expect(onRun).toHaveBeenCalledWith([
      { checkId: 'git', wayId: 'xcode' },
      { checkId: 'claude', wayId: 'login' },
    ]);
  });

  it('is not shown for fewer than two items', () => {
    show(report([line('git', 'missing', true), line('claude', 'ok', false)]), [
      install('git', way('xcode', 'xcode-select --install')),
    ]);
    expect(screen.queryByRole('button', { name: 'Set up everything' })).toBe(
      null,
    );
  });

  it('counts an unticked agent install: git plus one optional agent shows it, the agent unticked', async () => {
    const { onRun } = show(
      report([
        line('git', 'missing', true),
        line('claude', 'ok', false),
        line('opencode', 'missing', false),
      ]),
      [
        install('git', way('xcode', 'xcode-select --install')),
        install('opencode', way('brew', 'brew install opencode')),
      ],
    );
    expect(
      screen.getByRole('button', { name: 'Set up everything' }),
    ).toHaveClass('btn-primary');
    await open();
    expect(
      within(confirmation()).getByRole('checkbox', { name: /OpenCode/ }),
    ).not.toBeChecked();
    await userEvent.click(
      within(confirmation()).getByRole('button', { name: 'Run them' }),
    );
    expect(onRun).toHaveBeenCalledWith([{ checkId: 'git', wayId: 'xcode' }]);
  });

  it('Cancel closes the confirmation without running', async () => {
    const { onRun } = show(BARE, MAC_FIXES);
    await open();
    await userEvent.click(
      within(confirmation()).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBe(null);
    expect(onRun).not.toHaveBeenCalled();
  });

  it('is disabled while a fix runs', () => {
    show(BARE, MAC_FIXES, undefined, true);
    expect(
      screen.getByRole('button', { name: 'Set up everything' }),
    ).toBeDisabled();
  });

  it('says Windows may ask for permission only when a step uses winget', async () => {
    show(BARE, MAC_FIXES);
    await open();
    expect(
      screen.queryByText('Windows may ask for permission during an install.'),
    ).toBe(null);
  });

  it('shows the Windows note for winget steps', async () => {
    show(BARE, [
      install(
        'git',
        way('winget', 'winget install --id Git.Git -e --source winget'),
      ),
      install(
        'claude',
        way('script', 'irm https://claude.ai/install.ps1 | iex'),
      ),
    ]);
    await open();
    expect(
      screen.getByText('Windows may ask for permission during an install.'),
    ).toBeTruthy();
  });
});
