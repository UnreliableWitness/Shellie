import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupCheck, SetupReport } from '../../../shared/setup';
import type { AppSettings } from '../../../shared/usage';
import { defaultSettings } from '../../../shared/usage';
import { Shell } from '../../App';
import '../../test-helpers/pagesFirst';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { SetupList } from './SetupList';
import { setupLine } from './setupWords';

vi.mock('../TerminalView', () => ({ TerminalView: () => null }));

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

const ALL_OK = report([
  line('git', 'ok', true, '2.45.0'),
  line('git-identity', 'ok', true, 'Ann <ann@example.com>'),
  line('claude', 'ok', false, 'ann@example.com'),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'ok', false, 'Node 22.0.0'),
]);

const GIT_MISSING = report([
  line('git', 'missing', true),
  line('claude', 'ok', false, '2.1.307'),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'ok', false, 'Node 22.0.0'),
]);

const GIT_AND_CLAUDE_MISSING = report([
  line('git', 'missing', true),
  line('claude', 'missing', true),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'ok', false),
]);

const CLAUDE_SIGNED_OUT = report([
  line('git', 'ok', true, '2.45.0'),
  line('git-identity', 'ok', true, 'Ann <ann@example.com>'),
  line('claude', 'signed-out', true),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'ok', false),
]);

const ONLY_OPTIONAL = report([
  line('git', 'ok', true, '2.45.0'),
  line('git-identity', 'ok', true, 'Ann <ann@example.com>'),
  line('claude', 'ok', false),
  line('opencode', 'missing', false),
  line('copilot', 'missing', false),
  line('node', 'missing', false),
]);

const settings = (
  onboarding: Partial<AppSettings['onboarding']> = {},
): AppSettings => ({
  ...defaultSettings(),
  defaultTerminals: {
    claude: false,
    copilot: false,
    opencode: true,
    codex: false,
    shell: true,
  },
  onboarding: {
    ...defaultSettings().onboarding,
    agentsCheckedAt: '2026-10-22T09:00:00.000Z',
    ...onboarding,
  },
});

beforeEach(() => {
  installFakeApi();
  useStore.setState({
    repos: [],
    tasks: [],
    connections: [],
    connectionId: null,
    notices: [],
    selectedTaskId: null,
    previous: null,
    settings: settings(),
    screen: { kind: 'home' },
  });
});

describe('setupLine', () => {
  it.each<[SetupCheck, string, string]>([
    [line('git', 'ok', true, '2.45.0'), 'Git', 'Ready · 2.45.0'],
    [line('node', 'ok', false), 'Node.js', 'Ready'],
    [line('git', 'missing', true), 'Git', 'Not installed'],
    [
      line('git-identity', 'missing', true),
      'Your name and email in git',
      'Not set',
    ],
    [line('claude', 'signed-out', true), 'Claude Code', 'Signed out'],
    [
      line('copilot', 'unknown', false, 'installed'),
      'GitHub Copilot CLI',
      'Installed, sign-in not checked',
    ],
    [
      line('copilot', 'unknown', false),
      'GitHub Copilot CLI',
      'Could not check',
    ],
    [line('node', 'unknown', false), 'Node.js', 'Could not check'],
    [
      line('opencode', 'unknown', false, '1.19.3'),
      'OpenCode',
      'Installed, sign-in not checked',
    ],
    [
      line('ado:c1', 'refused', false, 'uw/Shellie'),
      'Azure DevOps: uw/Shellie',
      'Token refused',
    ],
    [
      line('ado:c1', 'unreachable', false, 'uw/Shellie'),
      'Azure DevOps: uw/Shellie',
      'Could not reach it',
    ],
    [
      { ...line('ado:g1', 'ok', false, 'acme/Board'), provider: 'github' },
      'GitHub: acme/Board',
      'Ready',
    ],
    [
      {
        ...line('ado:g1', 'refused', false, 'acme/Board'),
        provider: 'github',
        hint: {
          kind: 'sso',
          text: 'Authorise this token for acme.',
          url: null,
        },
      },
      'GitHub: acme/Board',
      'Not authorised',
    ],
    [
      {
        ...line('ado:g1', 'refused', false, 'acme/Board'),
        provider: 'github',
        hint: {
          kind: 'scopes',
          text: 'The token is missing these scopes: project.',
          url: null,
        },
      },
      'GitHub: acme/Board',
      'Missing scopes',
    ],
  ])('%o reads %s: %s', (check, title, state) => {
    const l = setupLine(check);
    expect(l.title).toBe(title);
    expect(l.state).toBe(state);
    expect(l.why).toBeTruthy();
  });

  it('an Azure DevOps line says why with the connection', () => {
    expect(setupLine(line('ado:c1', 'ok', false, 'uw/Shellie')).why).toBe(
      "Shellie reads the sprint and opens pull requests with this connection's token.",
    );
  });
});

describe('SetupList', () => {
  it('a hint whose address is not on github.com shows no link', () => {
    render(
      <SetupList
        report={report([
          ...ALL_OK.checks,
          {
            ...line('ado:g1', 'refused', true, 'acme/Board'),
            provider: 'github',
            hint: {
              kind: 'sso',
              text: 'Authorise this token for acme.',
              url: 'https://evil.example/sso',
            },
          },
        ])}
        checking={false}
        onAgain={() => {}}
      />,
    );
    const row = screen.getByRole('listitem', { name: 'GitHub: acme/Board' });
    expect(row).toHaveTextContent('Authorise this token for acme.');
    expect(within(row).queryByRole('link')).toBeNull();
  });

  it('a GitHub line refused by single sign-on says what to do, with its link, and offers no Update token', () => {
    render(
      <SetupList
        report={report([
          ...ALL_OK.checks,
          {
            ...line('ado:g1', 'refused', true, 'acme/Board'),
            provider: 'github',
            hint: {
              kind: 'sso',
              text: 'Authorise this token for acme.',
              url: 'https://github.com/orgs/acme/sso',
            },
          },
        ])}
        checking={false}
        onAgain={() => {}}
      />,
    );
    const row = screen.getByRole('listitem', { name: 'GitHub: acme/Board' });
    expect(row).toHaveTextContent('Authorise this token for acme.');
    expect(within(row).queryByText('Token refused')).toBeNull();
    expect(
      within(row).getByRole('link', { name: /Authorise on GitHub/ }),
    ).toHaveAttribute('href', 'https://github.com/orgs/acme/sso');
    expect(within(row).queryByRole('button', { name: /token/i })).toBeNull();
  });

  it('groups Needed and Optional, each line with its state', () => {
    render(
      <SetupList report={GIT_MISSING} checking={false} onAgain={() => {}} />,
    );
    const needed = screen.getByRole('region', { name: 'Needed' });
    const optional = screen.getByRole('region', { name: 'Optional' });
    const gitRow = within(needed).getByRole('listitem', { name: 'Git' });
    expect(within(gitRow).getByText('Not installed')).toBeTruthy();
    expect(gitRow).toHaveClass('is-problem');
    expect(
      within(optional).getByRole('listitem', { name: 'Node.js' }),
    ).toBeTruthy();
    expect(
      within(optional).getByRole('listitem', { name: 'Claude Code' }),
    ).toBeTruthy();
  });

  it('an optional missing line is not styled as a problem', () => {
    render(
      <SetupList report={ONLY_OPTIONAL} checking={false} onAgain={() => {}} />,
    );
    const node = screen.getByRole('listitem', { name: 'Node.js' });
    expect(within(node).getByText('Not installed')).toBeTruthy();
    expect(node).not.toHaveClass('is-problem');
  });

  it('unknown reads Could not check and is not a problem', () => {
    render(
      <SetupList
        report={report([
          line('git', 'unknown', true),
          line('claude', 'ok', false),
        ])}
        checking={false}
        onAgain={() => {}}
      />,
    );
    const git = screen.getByRole('listitem', { name: 'Git' });
    expect(within(git).getByText('Could not check')).toBeTruthy();
    expect(git).not.toHaveClass('is-problem');
  });
});

describe('SetupList unsure', () => {
  it('names what could not be checked, next to Check again', () => {
    render(
      <SetupList
        report={report([
          line('git', 'ok', true, '2.45.0'),
          line('git-identity', 'unknown', true),
          line('claude', 'unknown', false),
          line('opencode', 'missing', false),
          line('copilot', 'missing', false),
          line('node', 'missing', false),
        ])}
        checking={false}
        onAgain={() => {}}
      />,
    );
    expect(
      screen.getByText(
        'Shellie could not check your name and email in git and Claude Code.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(screen.queryByText(/Everything Shellie needs/)).toBeNull();
  });
});

describe('This computer in Settings', () => {
  it('lists the checks and Check again asks for a fresh check, showing Checking…', async () => {
    let finish: (r: SetupReport) => void = () => {};
    const { calls } = installFakeApi({
      'setup:check': (force) =>
        force
          ? new Promise<SetupReport>((resolve) => {
              finish = resolve;
            })
          : ALL_OK,
    });
    useStore.setState({
      screen: { kind: 'settings', section: 'user-computer' },
    });
    render(<Shell />);
    const section = await screen.findByRole('region', {
      name: 'This computer',
    });
    expect(
      await within(section).findByRole('listitem', { name: 'Git' }),
    ).toBeTruthy();
    expect(within(section).getByText('Ready · 2.45.0')).toBeTruthy();
    await userEvent.click(
      within(section).getByRole('button', { name: 'Check again' }),
    );
    expect(
      within(section).getByRole('button', { name: 'Checking…' }),
    ).toBeDisabled();
    expect(
      calls.filter((c) => c.channel === 'setup:check').map((c) => c.args),
    ).toContainEqual([true]);
    await act(async () => finish(GIT_MISSING));
    expect(
      within(within(section).getByRole('listitem', { name: 'Git' })).getByText(
        'Not installed',
      ),
    ).toBeTruthy();
    expect(
      within(section).getByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
  });

  it('follows setup:changed', async () => {
    const { emit } = installFakeApi({ 'setup:check': () => ALL_OK });
    useStore.setState({
      screen: { kind: 'settings', section: 'user-computer' },
    });
    render(<Shell />);
    const section = await screen.findByRole('region', {
      name: 'This computer',
    });
    await within(section).findByText('Ready · 2.45.0');
    act(() => emit('setup:changed', GIT_MISSING));
    expect(await within(section).findByText('Git is missing.')).toBeTruthy();
  });
});

describe('useSetup', () => {
  it('keeps a newer setup:changed report over an older first answer', async () => {
    let answer: (r: SetupReport) => void = () => {};
    const { emit } = installFakeApi({
      'setup:check': () =>
        new Promise<SetupReport>((resolve) => {
          answer = resolve;
        }),
    });
    useStore.setState({
      screen: { kind: 'settings', section: 'user-computer' },
    });
    render(<Shell />);
    const section = await screen.findByRole('region', {
      name: 'This computer',
    });
    act(() =>
      emit('setup:changed', {
        ...GIT_MISSING,
        checkedAt: '2026-12-12T11:00:00.000Z',
      }),
    );
    expect(await within(section).findByText('Git is missing.')).toBeTruthy();
    await act(async () => answer(ALL_OK));
    expect(within(section).getByText('Git is missing.')).toBeTruthy();
    expect(within(section).queryByText('Ready · 2.45.0')).toBeNull();
  });
});

describe('Get started card 1', () => {
  const open = (s: AppSettings) =>
    useStore.setState({ screen: { kind: 'get-started' }, settings: s });
  const card = () => screen.getByRole('region', { name: 'This computer' });

  it.each([
    [GIT_AND_CLAUDE_MISSING, 'Git and Claude Code are missing.'],
    [CLAUDE_SIGNED_OUT, 'Claude Code is signed out.'],
    [
      ALL_OK,
      'Everything Shellie needs is here. New tasks open OpenCode and a shell.',
    ],
    [
      ONLY_OPTIONAL,
      'Everything Shellie needs is here. New tasks open OpenCode and a shell.',
    ],
    [
      report([
        line('git', 'unknown', true),
        line('claude', 'ok', false),
        line('opencode', 'missing', false),
        line('copilot', 'missing', false),
      ]),
      'Shellie could not check Git.',
    ],
  ])('reads the summary (%#)', async (r, text) => {
    open(settings());
    installFakeApi({ 'setup:cached': () => r });
    render(<Shell />);
    expect(await within(card()).findByText(text)).toBeTruthy();
  });

  it('shows its neutral line without a report and never starts a check', async () => {
    open(settings());
    const { calls } = installFakeApi({ 'setup:cached': () => null });
    render(<Shell />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:cached')).toBe(true),
    );
    expect(
      within(card()).getByText(
        'See what Shellie needs on this computer and pick the tabs a new task opens.',
      ),
    ).toBeTruthy();
    expect(calls.some((c) => c.channel === 'setup:check')).toBe(false);
  });

  it('its button opens the This computer page', async () => {
    open(settings({ agentsCheckedAt: null }));
    installFakeApi();
    render(<Shell />);
    await userEvent.click(within(card()).getByRole('button', { name: 'Open' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'computer',
      from: 'get-started',
    });
  });
});

describe('This computer page', () => {
  it('keeps one primary button: Continue steps back while Set up everything shows', async () => {
    useStore.setState({ screen: { kind: 'computer', from: 'home' } });
    const way = (id: 'xcode' | 'script', commandLine: string) => ({
      id,
      label: id,
      commandLine,
    });
    installFakeApi({
      'setup:check': () => GIT_AND_CLAUDE_MISSING,
      'setup:fixes': () => [
        {
          checkId: 'git',
          kind: 'install',
          ways: [way('xcode', 'xcode-select --install')],
          manualUrl: null,
        },
        {
          checkId: 'claude',
          kind: 'install',
          ways: [way('script', 'claude-install.sh')],
          manualUrl: null,
        },
      ],
    });
    render(<Shell />);
    expect(
      await screen.findByRole('button', { name: 'Set up everything' }),
    ).toHaveClass('btn-primary');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Continue' })).not.toHaveClass(
        'btn-primary',
      ),
    );
  });

  it('has the step strip, links to the tabs, and Continue saves agentsCheckedAt and goes on', async () => {
    useStore.setState({
      screen: { kind: 'computer', from: 'get-started' },
      previous: { kind: 'get-started' },
      settings: settings({ agentsCheckedAt: null }),
    });
    const saved: AppSettings[] = [];
    let current = settings({ agentsCheckedAt: null });
    const { tracked } = installFakeApi({
      'setup:check': () => GIT_MISSING,
      'settings:get': () => current,
      'settings:save': (s) => {
        saved.push(s);
        current = s;
        return s;
      },
    });
    render(<Shell />);
    const strip = screen.getByRole('list', { name: 'Setup steps' });
    expect(within(strip).getByText('This computer')).toBeTruthy();
    expect(await screen.findByRole('listitem', { name: 'Git' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Choose the tabs a new task opens' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'connect',
        from: 'get-started',
      }),
    );
    expect(saved.at(-1)?.onboarding.agentsCheckedAt).toEqual(
      expect.any(String),
    );
    expect(useStore.getState().settings?.onboarding.agentsCheckedAt).toEqual(
      expect.any(String),
    );
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'agents', outcome: 'continued' },
    });
  });

  it('Continue is disabled and says Checking… while the agents are detected', async () => {
    useStore.setState({
      screen: { kind: 'computer', from: 'home' },
      previous: { kind: 'home' },
    });
    let detected: (v: never) => void = () => {};
    installFakeApi({
      'setup:check': () => ALL_OK,
      'agents:detect': () =>
        new Promise<never>((resolve) => {
          detected = resolve;
        }),
    });
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await act(async () => detected(null as never));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'home' }),
    );
  });

  it('the tabs link opens the Agents page', async () => {
    useStore.setState({ screen: { kind: 'computer', from: 'get-started' } });
    installFakeApi();
    render(<Shell />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Choose the tabs a new task opens' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'agents',
      from: 'get-started',
    });
  });
});

describe('This computer in Needs you', () => {
  const TEXT = /on this computer\.|is signed out\./;
  const list = () => screen.findByRole('region', { name: 'Needs you' });
  const homeLine = () => screen.queryByText(TEXT)?.closest('li') ?? null;
  const findLine = async () =>
    (await within(await list()).findByText(TEXT)).closest('li')!;

  it('shows for a needed failure, and Fix opens the page', async () => {
    installFakeApi({ 'setup:cached': () => GIT_MISSING });
    render(<Shell />);
    const region = await findLine();
    expect(
      within(region).getByText('Git is missing on this computer.'),
    ).toBeTruthy();
    await userEvent.click(within(region).getByRole('button', { name: 'Fix' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'computer',
      from: 'home',
    });
  });

  it('is hidden when only optional lines fail', async () => {
    const { calls } = installFakeApi({ 'setup:cached': () => ONLY_OPTIONAL });
    render(<Shell />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:cached')).toBe(true),
    );
    await act(async () => {});
    expect(homeLine()).toBeNull();
  });

  it('never starts a check, and shows the line when setup:changed arrives', async () => {
    const { calls, emit } = installFakeApi({ 'setup:cached': () => null });
    render(<Shell />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:cached')).toBe(true),
    );
    await act(async () => {});
    expect(homeLine()).toBeNull();
    act(() => emit('setup:changed', GIT_MISSING));
    expect(
      await screen.findByText('Git is missing on this computer.'),
    ).toBeTruthy();
    expect(calls.some((c) => c.channel === 'setup:check')).toBe(false);
  });

  it('shows nothing when Shellie could not check something', async () => {
    const { calls } = installFakeApi({
      'setup:cached': () =>
        report([line('git', 'unknown', true), line('claude', 'ok', false)]),
    });
    render(<Shell />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:cached')).toBe(true),
    );
    await act(async () => {});
    expect(homeLine()).toBeNull();
  });

  it('Dismiss keeps only the latest 10 dismissed sets', async () => {
    const old = Array.from({ length: 10 }, (_, i) => `k${i}`);
    let current = settings({ setupDismissed: old });
    useStore.setState({ settings: current });
    installFakeApi({
      'setup:cached': () => GIT_MISSING,
      'settings:get': () => current,
      'settings:save': (s) => {
        current = s;
        return s;
      },
    });
    render(<Shell />);
    const region = await findLine();
    await userEvent.click(
      within(region).getByRole('button', { name: /^Put away/ }),
    );
    await waitFor(() => expect(homeLine()).toBeNull());
    expect(current.onboarding.setupDismissed).toEqual([...old.slice(1), 'git']);
  });

  it('Dismiss hides it, and a different failure shows it again', async () => {
    let current = settings();
    const { emit } = installFakeApi({
      'setup:cached': () => GIT_MISSING,
      'settings:get': () => current,
      'settings:save': (s) => {
        current = s;
        return s;
      },
    });
    render(<Shell />);
    const region = await findLine();
    await userEvent.click(
      within(region).getByRole('button', { name: /^Put away/ }),
    );
    await waitFor(() => expect(homeLine()).toBeNull());
    expect(current.onboarding.setupDismissed).toEqual(['git']);
    // The same failure again stays hidden.
    act(() => emit('setup:changed', GIT_MISSING));
    expect(homeLine()).toBeNull();
    act(() => emit('setup:changed', CLAUDE_SIGNED_OUT));
    expect(await screen.findByText('Claude Code is signed out.')).toBeTruthy();
  });
});

describe('Open setup at the point of use', () => {
  it('a git-missing notice offers Open setup, going to Settings › This computer', async () => {
    installFakeApi();
    render(<Shell />);
    act(() =>
      useStore
        .getState()
        .notify(
          'error',
          "Git isn't installed on this computer, or Shellie can't find it. Install git, then quit and reopen Shellie.",
        ),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open setup' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'user-computer',
    });
  });

  it('No agent CLI found offers Open setup', async () => {
    installFakeApi({
      'settings:get': () => settings(),
      'agents:detect': () => ({
        checkedAt: '2026-12-12T10:00:00.000Z',
        agents: {
          claude: { found: false, version: null, path: null },
          copilot: { found: false, version: null, path: null },
          opencode: { found: false, version: null, path: null },
          codex: { found: false, version: null, path: null },
        },
        shell: { label: 'zsh' },
      }),
    });
    useStore.setState({ screen: { kind: 'settings', section: 'terminals' } });
    render(<Shell />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open setup' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'user-computer',
    });
  });
});
