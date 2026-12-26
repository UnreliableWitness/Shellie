import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SetupCheck,
  SetupFix,
  SetupFixState,
  SetupReport,
  SetupWay,
} from '../../../shared/setup';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { SetupList } from './SetupList';

vi.mock('../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => (
    <div data-testid="terminal">{terminalId}</div>
  ),
}));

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

const way = (
  id: SetupWay['id'],
  commandLine: string,
  label: string = id,
): SetupWay => ({ id, label, commandLine });

const GIT_CMD = 'xcode-select --install';
const NODE_CMD = 'install node';

const PROBLEMS = report([
  line('git', 'missing', true),
  line('git-identity', 'missing', true),
  line('claude', 'ok', false, '2.1.0'),
  line('node', 'missing', false),
  line('az', 'missing', false),
  line('ado:c1', 'refused', false, 'uw/Shellie'),
]);

const FIXES: SetupFix[] = [
  {
    checkId: 'git',
    kind: 'install',
    ways: [way('xcode', GIT_CMD, 'Apple command line tools')],
    manualUrl: 'https://git-scm.com/downloads',
  },
  { checkId: 'git-identity', kind: 'identity', ways: [], manualUrl: null },
  {
    checkId: 'node',
    kind: 'install',
    ways: [
      way('script', NODE_CMD, 'Installer script'),
      way('brew', 'brew install node', 'Homebrew'),
    ],
    manualUrl: 'https://nodejs.org/en/download',
  },
  {
    checkId: 'az',
    kind: 'install',
    ways: [],
    manualUrl: 'https://example.invalid/az',
  },
  { checkId: 'ado:c1', kind: 'token', ways: [], manualUrl: null },
];

const row = (name: string) => screen.getByRole('listitem', { name });

const state = (s: Partial<SetupFixState>): SetupFixState => ({
  running: false,
  step: 1,
  total: 1,
  checkId: 'git',
  outcome: null,
  commandLine: null,
  ...s,
});

function show(
  r: SetupReport = PROBLEMS,
  handlers: Parameters<typeof installFakeApi>[0] = {},
) {
  const fake = installFakeApi({ 'setup:fixes': () => FIXES, ...handlers });
  const onAgain = vi.fn();
  const view = render(
    <SetupList report={r} checking={false} onAgain={onAgain} />,
  );
  return { ...fake, onAgain, view };
}

const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  useStore.setState({
    connections: [],
    notices: [],
    screen: { kind: 'computer', from: 'home' },
  });
});

describe('fix buttons', () => {
  it('shows a button per fix kind', async () => {
    show();
    expect(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    ).toBeTruthy();
    expect(
      within(row('Node.js')).getByRole('button', { name: 'Install' }),
    ).toBeTruthy();
    const identity = row('Your name and email in git');
    expect(within(identity).getByLabelText('Name')).toBeTruthy();
    expect(within(identity).getByLabelText('Email')).toBeTruthy();
    expect(within(identity).getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(
      within(row('Azure DevOps: uw/Shellie')).getByRole('button', {
        name: 'Update token',
      }),
    ).toBeTruthy();
  });

  it('a line with no way shows only the manual way, and opens the download page', async () => {
    const { calls } = show();
    const azure = row('Azure CLI');
    expect(
      await within(azure).findByText(
        "Shellie can't install this by itself on this computer.",
      ),
    ).toBeTruthy();
    expect(within(azure).queryByRole('button', { name: 'Install' })).toBe(null);
    expect(within(azure).queryByText('Copy command')).toBe(null);
    await userEvent.click(
      within(azure).getByRole('button', { name: 'Open download page' }),
    );
    expect(calls).toContainEqual({
      channel: 'shell:openExternal',
      args: ['https://example.invalid/az'],
    });
  });

  it('a line with more ways has Other ways: each way, the download page and Copy command', async () => {
    const { calls } = show();
    const node = row('Node.js');
    await userEvent.click(await within(node).findByText('Other ways'));
    await userEvent.click(
      within(node).getByRole('button', { name: 'Copy command' }),
    );
    expect(writeText).toHaveBeenCalledWith(NODE_CMD);
    expect(
      await within(node).findByRole('button', { name: 'Copied' }),
    ).toBeTruthy();
    await userEvent.click(
      within(node).getByRole('button', { name: 'Homebrew' }),
    );
    expect(calls).toContainEqual({
      channel: 'setup:run',
      args: [[{ checkId: 'node', wayId: 'brew' }]],
    });
  });

  it('a single-way line has no Other ways', async () => {
    show();
    await within(row('Git')).findByRole('button', { name: 'Install' });
    expect(within(row('Git')).queryByText('Other ways')).toBe(null);
  });

  it('Update token opens the connection in Settings', async () => {
    useStore.setState({
      connections: [{ id: 'c1' } as never],
    });
    show();
    await userEvent.click(
      await within(row('Azure DevOps: uw/Shellie')).findByRole('button', {
        name: 'Update token',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'conn-c1',
    });
  });

  it('reads the fixes when it opens with problems and again on setup:changed, never without problems', async () => {
    const { calls, emit } = show();
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'setup:fixes')).toHaveLength(1),
    );
    act(() => emit('setup:changed', PROBLEMS));
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'setup:fixes')).toHaveLength(2),
    );
  });

  it('during a run, reads the fixes once when it ends instead of on each setup:changed', async () => {
    const { calls, emit } = show();
    const reads = () => calls.filter((c) => c.channel === 'setup:fixes');
    await waitFor(() => expect(reads()).toHaveLength(1));
    act(() => emit('setup:fixState', state({ running: true })));
    act(() => emit('setup:changed', PROBLEMS));
    act(() => emit('setup:changed', PROBLEMS));
    await act(async () => {});
    expect(reads()).toHaveLength(1);
    act(() => emit('setup:fixState', state({ outcome: 'failed' })));
    await waitFor(() => expect(reads()).toHaveLength(2));
  });

  it('does not read the fixes for an agent that could not be checked (unknown without a detail)', async () => {
    const { calls } = show(
      report([
        line('git', 'ok', true, '2.45.0'),
        line('copilot', 'unknown', false),
      ]),
    );
    await act(async () => {});
    expect(calls.some((c) => c.channel === 'setup:fixes')).toBe(false);
  });

  it('does not read the fixes when nothing is a problem', async () => {
    const { calls } = show(
      report([line('git', 'ok', true, '2.45.0'), line('claude', 'ok', false)]),
    );
    await screen.findByText('Everything Shellie needs is here.');
    await act(async () => {});
    expect(calls.some((c) => c.channel === 'setup:fixes')).toBe(false);
  });
});

describe('the terminal panel', () => {
  const status = (s: Partial<SetupFixState>) => ({
    ...state(s),
    steps: [{ checkId: 'git' as const, wayId: 'xcode' }],
    commandLine: GIT_CMD,
  });

  it('opened during a run (the page was left and came back): shows it with Stop and disables the fix buttons', async () => {
    show(PROBLEMS, {
      'setup:fixStatus': () => status({ running: true }),
    });
    const panel = await screen.findByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText(`Running: ${GIT_CMD}`)).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(within(panel).getByTestId('terminal')).toBeTruthy();
    await waitFor(() =>
      expect(
        within(row('Node.js')).getByRole('button', { name: 'Install' }),
      ).toBeDisabled(),
    );
  });

  it('opened after a failed run: says so with Try again, and Close forgets it in main', async () => {
    const { calls } = show(PROBLEMS, {
      'setup:fixStatus': () => status({ outcome: 'failed' }),
    });
    const panel = await screen.findByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText("That didn't work.")).toBeTruthy();
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Try again' }),
    );
    expect(calls).toContainEqual({
      channel: 'setup:run',
      args: [[{ checkId: 'git', wayId: 'xcode' }]],
    });
  });

  it('Close forgets the finished run in main', async () => {
    const { calls } = show(PROBLEMS, {
      'setup:fixStatus': () => status({ outcome: 'cancelled' }),
    });
    const panel = await screen.findByRole('region', { name: 'Setup terminal' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(calls.some((c) => c.channel === 'setup:fixClear')).toBe(true);
    expect(screen.queryByRole('region', { name: 'Setup terminal' })).toBe(null);
  });

  it('a finished ok run is not shown again', async () => {
    const { calls } = show(PROBLEMS, {
      'setup:fixStatus': () => status({ outcome: 'ok' }),
    });
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:fixStatus')).toBe(true),
    );
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Setup terminal' })).toBe(null);
  });

  it('runs the first way, shows its command over the terminal, disables the other fixes, and Stop stops', async () => {
    const { calls, emit } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    expect(calls).toContainEqual({
      channel: 'setup:run',
      args: [[{ checkId: 'git', wayId: 'xcode' }]],
    });
    act(() => emit('setup:fixState', state({ running: true })));
    const panel = await screen.findByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText(`Running: ${GIT_CMD}`)).toBeTruthy();
    expect(within(panel).getByTestId('terminal').textContent).toBe('setup-fix');
    expect(within(panel).queryByRole('button', { name: /Restart/ })).toBe(null);
    expect(
      within(row('Node.js')).getByRole('button', { name: 'Install' }),
    ).toBeDisabled();
    expect(
      within(row('Git')).getByRole('button', { name: 'Install' }),
    ).toBeDisabled();
    await userEvent.click(within(panel).getByRole('button', { name: 'Stop' }));
    expect(calls.some((c) => c.channel === 'setup:stop')).toBe(true);
    act(() => emit('setup:fixState', state({ outcome: 'cancelled' })));
    expect(within(panel).getByText('Stopped.')).toBeTruthy();
    expect(within(panel).getByTestId('terminal')).toBeTruthy();
    expect(
      within(row('Node.js')).getByRole('button', { name: 'Install' }),
    ).toBeEnabled();
    await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Setup terminal' })).toBe(null);
  });

  it('failed: says so, keeps the output, offers Try again and the manual way', async () => {
    const { calls, emit } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() => emit('setup:fixState', state({ running: true })));
    act(() => emit('setup:fixState', state({ outcome: 'failed' })));
    const panel = screen.getByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText("That didn't work.")).toBeTruthy();
    expect(within(panel).getByTestId('terminal')).toBeTruthy();
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Open download page' }),
    );
    expect(calls).toContainEqual({
      channel: 'shell:openExternal',
      args: ['https://git-scm.com/downloads'],
    });
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Copy command' }),
    );
    expect(writeText).toHaveBeenCalledWith(GIT_CMD);
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Try again' }),
    );
    expect(
      calls.filter((c) => c.channel === 'setup:run').map((c) => c.args),
    ).toEqual([
      [[{ checkId: 'git', wayId: 'xcode' }]],
      [[{ checkId: 'git', wayId: 'xcode' }]],
    ]);
  });

  it('not-found: Check again, then Quit and reopen Shellie when the line is still a problem', async () => {
    const { emit, onAgain, view } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() => emit('setup:fixState', state({ running: true })));
    act(() => emit('setup:fixState', state({ outcome: 'not-found' })));
    const panel = screen.getByRole('region', { name: 'Setup terminal' });
    expect(
      within(panel).getByText("Installed, but Shellie can't find it yet."),
    ).toBeTruthy();
    expect(within(panel).queryByText('Quit and reopen Shellie.')).toBe(null);
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Check again' }),
    );
    expect(onAgain).toHaveBeenCalled();
    view.rerender(
      <SetupList report={PROBLEMS} checking={true} onAgain={onAgain} />,
    );
    view.rerender(
      <SetupList
        report={{ ...PROBLEMS, checkedAt: '2026-12-12T10:05:00.000Z' }}
        checking={false}
        onAgain={onAgain}
      />,
    );
    expect(
      await within(panel).findByText('Quit and reopen Shellie.'),
    ).toBeTruthy();
  });

  it('handed-off: asks to finish Apple’s installer window with Check again, never Quit and reopen', async () => {
    const { emit, onAgain, view } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() => emit('setup:fixState', state({ running: true })));
    act(() => emit('setup:fixState', state({ outcome: 'handed-off' })));
    const panel = screen.getByRole('region', { name: 'Setup terminal' });
    expect(
      within(panel).getByText(
        "Finish Apple's installer window, then Check again.",
      ),
    ).toBeTruthy();
    expect(within(panel).queryByText(/didn't work|can't find/)).toBe(null);
    for (const at of ['10:05', '10:06']) {
      await userEvent.click(
        within(panel).getByRole('button', { name: 'Check again' }),
      );
      expect(onAgain).toHaveBeenCalled();
      view.rerender(
        <SetupList
          report={{ ...PROBLEMS, checkedAt: `2026-12-12T${at}:00.000Z` }}
          checking={false}
          onAgain={onAgain}
        />,
      );
      await act(async () => {});
    }
    expect(within(panel).queryByText('Quit and reopen Shellie.')).toBe(null);
    expect(
      within(panel).getByText(
        "Finish Apple's installer window, then Check again.",
      ),
    ).toBeTruthy();
  });

  it('a run followed from elsewhere shows the command line the runner sends, not the line’s first way', async () => {
    const { emit } = show();
    await within(row('Node.js')).findByRole('button', { name: 'Install' });
    act(() =>
      emit(
        'setup:fixState',
        state({
          running: true,
          checkId: 'node',
          commandLine: 'brew install node',
        }),
      ),
    );
    const panel = await screen.findByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText('Running: brew install node')).toBeTruthy();
  });

  it('ok: no extra text', async () => {
    const { emit } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() => emit('setup:fixState', state({ running: true })));
    act(() => emit('setup:fixState', state({ outcome: 'ok' })));
    const panel = screen.getByRole('region', { name: 'Setup terminal' });
    expect(within(panel).queryByText(/didn't work|can't find|Stopped/)).toBe(
      null,
    );
    expect(within(panel).queryByText(/^Running:/)).toBe(null);
    expect(within(panel).getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('a run where nothing started never mounts the terminal', async () => {
    const { emit } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() =>
      emit('setup:fixState', state({ step: 0, checkId: null, outcome: 'ok' })),
    );
    expect(screen.queryByTestId('terminal')).toBe(null);
    expect(screen.queryByRole('region', { name: 'Setup terminal' })).toBe(null);
  });

  it('a way no longer offered fails without a terminal and offers the manual way', async () => {
    const { emit } = show();
    await userEvent.click(
      await within(row('Git')).findByRole('button', { name: 'Install' }),
    );
    act(() => emit('setup:fixState', state({ outcome: 'failed' })));
    const panel = screen.getByRole('region', { name: 'Setup terminal' });
    expect(within(panel).getByText("That didn't work.")).toBeTruthy();
    expect(within(panel).queryByTestId('terminal')).toBe(null);
    expect(
      within(panel).getByRole('button', { name: 'Open download page' }),
    ).toBeTruthy();
  });
});
