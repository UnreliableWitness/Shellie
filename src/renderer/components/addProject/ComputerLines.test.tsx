import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../shared/projectFetch';
import type {
  SetupCheck,
  SetupFix,
  SetupFixOutcome,
  SetupReport,
} from '../../../shared/setup';
import type { Repo } from '../../../shared/types';
import { defaultSettings } from '../../../shared/usage';
import { useStore } from '../../store';
import { project } from '../../test-helpers/addProjectFixture';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { SetUpProject } from './SetUpProject';
import { GIT_LOOK_MS } from './useComputer';

vi.mock('../TerminalView', () => ({
  TerminalView: () => <div>its output</div>,
}));

const ORDERS = project({
  id: 'new',
  project: 'Orders',
  github: {
    owner: 'acme',
    ownerKind: 'organization',
    board: null,
    repository: 'orders-api',
    startsWith: [{ name: 'orders-api', role: 'work' }],
  },
});
const API = 'github.com/acme/orders-api';
const DONE: Record<string, FetchState> = {
  [API]: { state: 'done', repoId: 'orders-api' },
};

type States = Partial<
  Record<
    'git' | 'git-identity' | 'claude' | 'copilot' | 'opencode' | 'codex',
    SetupCheck['state']
  >
>;
let at = 0;
/** What the check says: all is there, but for `states`. */
const report = (states: States = {}): SetupReport => {
  const all = {
    git: 'ok',
    'git-identity': 'ok',
    claude: 'ok',
    copilot: 'missing',
    opencode: 'missing',
    codex: 'missing',
    ...states,
  } as Record<string, SetupCheck['state']>;
  const agents = ['claude', 'copilot', 'opencode', 'codex'];
  const works = agents.some((a) => all[a] === 'ok' || all[a] === 'unknown');
  const out = agents.filter((a) => all[a] === 'signed-out');
  return {
    checkedAt: `2027-01-01T10:00:${String(at++).padStart(2, '0')}.000Z`,
    checks: Object.entries(all).map(([id, state]) => ({
      id: id as SetupCheck['id'],
      state,
      detail: state === 'missing' ? null : 'here',
      needed:
        id.startsWith('git') ||
        (!works && (out.length ? out.includes(id) : id === 'claude')),
    })),
  };
};
const install = (checkId: SetupFix['checkId'], id = 'winget'): SetupFix => ({
  checkId,
  kind: 'install',
  ways: [{ id: id as 'winget', label: id, commandLine: `${id} ${checkId}` }],
  manualUrl: `https://${checkId}.example`,
});
const signIn = (checkId: SetupFix['checkId']): SetupFix => ({
  checkId,
  kind: 'sign-in',
  ways: [{ id: 'login', label: 'Sign in', commandLine: `${checkId} login` }],
  manualUrl: null,
});

function open(
  first: SetupReport | (() => SetupReport),
  fixes: SetupFix[] = [],
  over: FakeHandlers = {},
  states: Record<string, FetchState> = DONE,
) {
  let now = typeof first === 'function' ? null : first;
  useStore.setState({
    screen: { kind: 'add-project', step: 'set-up', project: 'new' },
    connections: [ORDERS],
    repos: [
      { id: 'orders-api', name: 'orders-api', path: '/a' } as Repo,
    ] as Repo[],
    notices: [],
    settings: defaultSettings(),
  });
  const fake = installFakeApi({
    'setup:check': () => now ?? (first as () => SetupReport)(),
    'setup:fixes': () => fixes,
    'project:fetchStates': () => states,
    'addProject:states': (_o, names) =>
      names.map(() => ({ projectId: 'new', here: null })),
    'addProject:person': () => null,
    'brain:list': () => [],
    'settings:get': () => defaultSettings(),
    'brain:create': () => brainView({ id: 'b1', connectionId: 'new' }),
    'project:commands': () => null,
    'project:fetch': () => undefined,
    ...over,
  });
  render(<SetUpProject connection={ORDERS} />);
  const becomes = async (r: SetupReport) => {
    now = r;
    await act(async () => fake.emit('setup:changed', r));
  };
  const runs = (checkId: SetupCheck['id'], outcome: SetupFixOutcome | null) =>
    act(async () =>
      fake.emit('setup:fixState', {
        running: outcome === null,
        step: 1,
        total: 1,
        checkId,
        outcome,
        commandLine: 'x',
      }),
    );
  const sent = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { ...fake, becomes, runs, sent };
}
const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => userEvent.click(await button(name));
const start = () => screen.queryByRole('button', { name: /first task/ });

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(async () => undefined) },
  });
});

it('says in one line that this computer has what it needs', async () => {
  open(report());
  expect(
    await screen.findByText('This computer has what it needs'),
  ).toBeVisible();
  expect(screen.getByText('Git and Claude Code')).toBeVisible();
  expect(await button('Go to your first task')).toBeVisible();
});

it('without Git nothing starts; once it is there all of it starts by itself', async () => {
  const { sent, becomes, runs } = open(
    report({ git: 'missing' }),
    [install('git')],
    {},
    { [API]: { state: 'failed', reason: 'failed', message: 'no git' } },
  );
  expect(
    await screen.findByText('Git is missing on this computer.'),
  ).toBeVisible();
  const wait = screen.getByRole('list', { name: 'Then Shellie does this' });
  expect(within(wait).getByText('The brain is made')).toBeVisible();
  expect(within(wait).getByText('orders-api is downloaded')).toBeVisible();
  expect(screen.queryByText(/no git/)).toBeNull();
  expect(sent('brain:create')).toEqual([]);
  expect(start()).toBeNull();

  await press('Install Git');
  expect(sent('setup:run')).toEqual([[[{ checkId: 'git', wayId: 'winget' }]]]);
  await runs('git', null);
  expect(await screen.findByText('Installing Git')).toBeVisible();
  expect(screen.getByText(/Windows may ask for permission/)).toBeVisible();

  await becomes(report());
  await runs('git', 'ok');
  await waitFor(() => expect(sent('brain:create')).toHaveLength(1));
  expect(sent('project:fetch')).toEqual([['new', [API]]]);
  expect(screen.queryByText('Installing Git')).toBeNull();
});

it('looks for Git by itself while its installer is open in a window of its own', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const { runs, sent, becomes } = open(report({ git: 'missing' }), [
      install('git'),
    ]);
    await press('Install Git');
    await runs('git', null);
    await runs('git', 'handed-off');
    const before = sent('setup:check').length;
    await act(async () => vi.advanceTimersByTime(GIT_LOOK_MS));
    expect(sent('setup:check')).toHaveLength(before + 1);
    await becomes(report());
    const after = sent('setup:check').length;
    await act(async () => vi.advanceTimersByTime(3 * GIT_LOOK_MS));
    expect(sent('setup:check')).toHaveLength(after);
  } finally {
    vi.useRealTimers();
  }
});

it('when Git cannot be installed there is a message for IT, and Check again', async () => {
  const { runs, sent } = open(report({ git: 'missing' }), [install('git')]);
  await press('Install Git');
  await runs('git', null);
  await runs('git', 'failed');
  expect(await screen.findByText('Git could not be installed.')).toBeVisible();
  await press('Copy message');
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    expect.stringContaining('git-scm.com'),
  );
  await press('Check again');
  expect(sent('setup:check').at(-1)).toEqual([true]);
  await press('Install it myself ↗');
  expect(sent('shell:openExternal')).toEqual([['https://git.example']]);
});

it('without a way to install Git here the download page is what is left', async () => {
  open(report({ git: 'missing' }), [{ ...install('git'), ways: [] }]);
  expect(await button('Open download page ↗')).toHaveClass('btn-primary');
  expect(await button('Check again')).toBeVisible();
});

it('a missing agent holds no download; none is chosen for the person', async () => {
  const { sent } = open(report({ claude: 'missing' }), [
    install('claude', 'script'),
    install('codex', 'npm'),
  ]);
  await waitFor(() => expect(sent('brain:create')).toHaveLength(1));
  expect(await screen.findByText('One thing needs you.')).toBeVisible();
  expect(start()).toBeNull();
  await press('Choose');
  expect(
    await screen.findByRole('heading', {
      name: 'Which coding agent should do the work?',
    }),
  ).toBeVisible();
  for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
  expect(await button('Install')).toBeDisabled();
  await userEvent.click(screen.getByRole('radio', { name: /Codex/ }));
  await press('Install Codex CLI');
  expect(sent('setup:run')).toEqual([[[{ checkId: 'codex', wayId: 'npm' }]]]);
  // It is what a task opens from now on.
  await waitFor(() =>
    expect(sent('settings:save').at(-1)?.[0]).toMatchObject({
      defaultTerminals: { codex: true, claude: false },
    }),
  );
});

it('Decide later leaves the line, and lets the person go on', async () => {
  open(report({ claude: 'missing' }), [install('claude')]);
  await press('Choose');
  await press('Decide later');
  expect(await button('Go to your first task')).toBeVisible();
  expect(await button('Choose')).toBeVisible();
});

it('installing, then its sign-in, then it is there', async () => {
  const { runs, becomes, sent } = open(report({ claude: 'missing' }), [
    install('claude'),
  ]);
  await press('Choose');
  await userEvent.click(screen.getByRole('radio', { name: /Claude Code/ }));
  await press('Install Claude Code');
  await runs('claude', null);
  expect(await screen.findByText('Installing Claude Code')).toBeVisible();
  expect(start()).toBeNull();
  await becomes(report({ claude: 'signed-out' }));
  await runs('claude', 'ok');
  expect(
    await screen.findByRole('heading', { name: 'Sign in to Claude Code' }),
  ).toBeVisible();
  expect(sent('setup:run')).toHaveLength(1);
});

it('a sign-in shows what the agent asks, and can wait', async () => {
  const { runs, sent } = open(report({ claude: 'signed-out' }), [
    signIn('claude'),
  ]);
  await press('Sign in');
  expect(sent('setup:run')).toEqual([
    [[{ checkId: 'claude', wayId: 'login' }]],
  ]);
  await runs('claude', null);
  expect(await screen.findByText('its output')).toBeVisible();
  await runs('claude', 'failed');
  expect(await button('Try again')).toBeVisible();
  await press('Later');
  expect(await button('Go to your first task')).toBeVisible();
});

it('an agent that was not installed can be tried again or swapped', async () => {
  const { runs } = open(report({ claude: 'missing' }), [install('claude')]);
  await press('Choose');
  await userEvent.click(screen.getByRole('radio', { name: /Claude Code/ }));
  await press('Install Claude Code');
  await runs('claude', null);
  await runs('claude', 'failed');
  expect(
    await screen.findByRole('heading', {
      name: 'Claude Code was not installed',
    }),
  ).toBeVisible();
  expect(await button('Try again')).toHaveClass('btn-primary');
  await userEvent.click(screen.getByText('Other ways'));
  expect(await button('Copy message for IT')).toBeVisible();
  await press('Choose another agent');
  expect(screen.getAllByRole('radio')).toHaveLength(4);
});

it('an agent chosen while Git installs follows after it', async () => {
  const { runs, sent, becomes } = open(
    report({ git: 'missing', claude: 'missing' }),
    [install('git'), install('claude', 'script')],
  );
  expect(
    await screen.findByText('Two things are missing on this computer.'),
  ).toBeVisible();
  await press('Install Git');
  await runs('git', null);
  await press('Choose');
  await userEvent.click(screen.getByRole('radio', { name: /Claude Code/ }));
  await press('Install Claude Code');
  expect(sent('setup:run')).toHaveLength(1);
  expect(await screen.findByText('Claude Code comes after Git')).toBeVisible();
  await becomes(report({ claude: 'missing' }));
  await runs('git', 'ok');
  await waitFor(() =>
    expect(sent('setup:run')[1]).toEqual([
      [{ checkId: 'claude', wayId: 'script' }],
    ]),
  );
});

it('asks a name for the commits, filled in from GitHub', async () => {
  const { sent, becomes } = open(
    report({ 'git-identity': 'missing' }),
    [{ checkId: 'git-identity', kind: 'identity', ways: [], manualUrl: null }],
    {
      'addProject:person': () => ({
        name: 'Anna',
        email: '7+anna@users.noreply.github.com',
      }),
    },
  );
  expect(
    await screen.findByText('Which name and email go on your commits?'),
  ).toBeVisible();
  await waitFor(() =>
    expect(screen.getByLabelText('Name')).toHaveValue('Anna'),
  );
  expect(start()).toBeNull();
  await press('Save');
  expect(sent('setup:identity')).toEqual([
    ['Anna', '7+anna@users.noreply.github.com'],
  ]);
  await becomes(report());
  expect(await button('Go to your first task')).toBeVisible();
});

it('a check that failed says so, and holds nothing back', async () => {
  const { sent } = open(() => {
    throw new Error('no');
  });
  expect(
    await screen.findByText('Shellie could not check this computer'),
  ).toBeVisible();
  await waitFor(() => expect(sent('brain:create')).toHaveLength(1));
  expect(await button('Check again')).toBeVisible();
});

it('leaving Set up counts as having seen the agents', async () => {
  const { sent } = open(report());
  await press('Look around first');
  await waitFor(() => {
    const [saved] = (sent('settings:save').at(-1) ?? []) as {
      onboarding: { agentsCheckedAt: string | null };
    }[];
    expect(saved?.onboarding.agentsCheckedAt).toEqual(expect.any(String));
  });
});
