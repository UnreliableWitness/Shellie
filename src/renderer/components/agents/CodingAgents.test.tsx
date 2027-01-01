import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AgentId } from '../../../shared/agents';
import type { BudgetToday } from '../../../shared/budgetToday';
import type { RoomToday } from '../../../shared/roomToday';
import type { SetupCheck, SetupFix, SetupReport } from '../../../shared/setup';
import { onlyAgent } from '../../../shared/terminals';
import { type AppSettings, defaultSettings } from '../../../shared/usage';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { botCard, botsView } from '../../test-helpers/botFixtures';
import { listedBrain } from '../../test-helpers/brainFixture';
import { type FakeHandlers, installFakeApi } from '../../test-helpers/fakeApi';
import { SetupList } from '../setup/SetupList';
import { CodingAgents } from './CodingAgents';

vi.mock('../TerminalView', () => ({ TerminalView: () => null }));

const OPUS = { agent: 'claude', model: 'opus' } as const;
const ASTRA = { agent: 'codex', model: 'gpt-6.3-astra' } as const;
const CHECKED = {
  onboarding: {
    ...defaultSettings().onboarding,
    agentsCheckedAt: '2026-10-22T09:00:00.000Z',
  },
};
const line = (
  id: AgentId,
  state: SetupCheck['state'],
  detail: string | null = null,
): SetupCheck => ({ id, state, detail, needed: false });
const report = (at: number, checks: SetupCheck[]): SetupReport => ({
  checkedAt: `2026-12-26T10:0${at}:00.000Z`,
  checks,
});
const HERE = report(0, [
  line('claude', 'ok', '2.1.400'),
  line('codex', 'ok', '0.180.0'),
  line('copilot', 'unknown', 'installed'),
  line('opencode', 'missing'),
]);
const FIXES: SetupFix[] = [
  {
    checkId: 'opencode',
    kind: 'install',
    ways: [{ id: 'npm', label: 'With npm', commandLine: 'npm i opencode' }],
    manualUrl: 'https://example.invalid/opencode',
  },
];

function show(
  o: {
    settings?: Partial<AppSettings>;
    report?: SetupReport;
    api?: FakeHandlers;
    also?: React.ReactNode;
  } = {},
) {
  let settings: AppSettings = {
    ...defaultSettings(),
    ...CHECKED,
    taskOrder: [OPUS],
    ...o.settings,
  };
  const room = (): RoomToday => ({
    share: settings.shareTasks,
    ...(settings.taskOrder ? { order: settings.taskOrder } : {}),
    agents: [
      {
        id: 'claude',
        vendor: 'claude',
        budget: { vendor: 'claude', leftEur: 4, state: 'room' } as BudgetToday,
        used: true,
      },
      { id: 'codex', vendor: 'openai', budget: null, used: true },
      { id: 'copilot', vendor: 'copilot', budget: null, used: false },
    ],
  });
  const fake = installFakeApi({
    'settings:get': () => settings,
    'settings:save': (next) => {
      settings = next;
      useStore.setState({ settings });
      return next;
    },
    'agents:room': room,
    'agents:codexModels': () => ['gpt-6.3-astra', 'gpt-6-sol'],
    'agents:opencodeModels': () => ['zai/glm-5'],
    'setup:check': () => o.report ?? HERE,
    'setup:fixes': () => FIXES,
    ...o.api,
  });
  useStore.setState({ settings });
  render(
    <>
      {o.also}
      <CodingAgents />
    </>,
  );
  return { ...fake, saved: () => settings };
}
const row = (name: string) => screen.findByRole('listitem', { name });
const open = async (name: string, verb = 'Change') => {
  const r = await row(name);
  await userEvent.click(
    within(r).getByRole('button', { name: `${verb} ${name}` }),
  );
  return r;
};
const press = (r: HTMLElement, name: string | RegExp) =>
  userEvent.click(within(r).getByRole('button', { name }));

beforeEach(() =>
  useStore.setState({ connections: [], notices: [], settings: null }),
);

it('shows what is here, what each one does, and where new tasks go', async () => {
  show({ settings: { taskOrder: [OPUS, ASTRA] } });
  const claude = await row('Claude Code');
  await waitFor(() =>
    expect(claude).toHaveTextContent('Goes first for tasks · Opus'),
  );
  expect(claude).toHaveTextContent('Ready · 2.1.400');
  expect(await row('Codex CLI')).toHaveTextContent('Takes over for tasks');
  expect(await row('GitHub Copilot CLI')).toHaveTextContent(
    'sign-in not checked',
  );
  expect(document.querySelector('.agents-line')).toHaveTextContent(
    'New tasks go toClaude Code · OpusthenCodex · GPT-6.3-Astra',
  );
  const more = screen.getByRole('region', { name: 'Also works with' });
  expect(within(more).getAllByRole('listitem')).toHaveLength(1);
});

it('gives an agent its part, and keeps a model only when it answers', async () => {
  const asked: unknown[] = [];
  let ok = false;
  const { saved } = show({
    api: {
      'agents:testModel': (...a) => {
        asked.push(a);
        return ok ? { ok: true } : { ok: false, message: 'It is not known.' };
      },
    },
  });
  const codex = await open('Codex CLI');
  await press(codex, /^Takes over/);
  await waitFor(() =>
    expect(saved().taskOrder).toEqual([OPUS, { agent: 'codex', model: null }]),
  );
  await press(codex, 'GPT-6.3-Astra');
  expect(await within(codex).findByText(/^Not changed\./)).toHaveTextContent(
    'Not changed. GPT-6.3-Astra was tried: It is not known.',
  );
  expect(saved().taskOrder?.[1]?.model).toBeNull();
  ok = true;
  await press(codex, 'GPT-6.3-Astra');
  await within(codex).findByText('GPT-6.3-Astra answered.');
  expect(saved().taskOrder?.[1]).toEqual(ASTRA);
  expect(asked).toHaveLength(2);
  await press(codex, /^Goes first/);
  await waitFor(() =>
    expect(saved().defaultTerminals).toEqual(onlyAgent('codex', true)),
  );
  // Its own choice needs no question.
  await press(codex, 'Its own choice');
  await waitFor(() => expect(saved().taskOrder?.[0]?.model).toBeNull());
  expect(asked).toHaveLength(2);
});

it('is honest about what an agent cannot do', async () => {
  show();
  const copilot = await open('GitHub Copilot CLI');
  expect(
    within(copilot).getByRole('button', { name: /^Takes over/ }),
  ).toBeDisabled();
  expect(copilot).toHaveTextContent('It cannot read the work item.');
  expect(copilot).toHaveTextContent('It picks its model itself.');
  expect(copilot).toHaveTextContent(
    'Not with Copilot CLI. Bots and brains run on Claude Code, OpenCode or Codex.',
  );
});

it.each(['0.180.0', '0.179.0'])(
  'says which bots and brains run on Codex %s, and that dreams do not yet',
  async (version) => {
    useStore.setState({
      connections: [{ id: 'c1', name: 'Shop' } as Connection],
    });
    const v = botsView({ bots: [botCard()] });
    show({
      api: {
        'agents:detect': () =>
          ({
            agents: { codex: { found: true, version, path: '/bin/codex' } },
          }) as never,
        'brain:list': () => [
          listedBrain({
            name: 'Shop',
            options: { ...listedBrain().options, agent: 'codex' },
          }),
        ],
        'bot:get': () => ({
          ...v,
          settings: {
            ...v.settings,
            enabled: true,
            agents: { triage: 'codex:gpt-6.3-astra' },
          },
        }),
      },
    });
    const codex = await row('Codex CLI');
    await waitFor(() =>
      expect(codex).toHaveTextContent('Also: The brain Shop and Triage'),
    );
    await open('Codex CLI');
    expect(codex).toHaveTextContent(
      'The brain Shop and Triage. You choose that on Who does the work. Dreams cannot run on Codex yet.',
    );
    const old = 'Bots and brains need Codex 0.180.0 or later.';
    if (version === '0.180.0') expect(codex).not.toHaveTextContent(old);
    else await waitFor(() => expect(codex).toHaveTextContent(old));
  },
);

it('adds an agent: install, sign in, then its part', async () => {
  const { calls, emit } = show();
  const opencode = await open('OpenCode', 'Add');
  await userEvent.click(
    await within(opencode).findByRole('button', { name: 'Install' }),
  );
  expect(calls).toContainEqual({
    channel: 'setup:run',
    args: [[{ checkId: 'opencode', wayId: 'npm' }]],
  });
  expect(
    within(opencode).getByRole('region', { name: 'Setup terminal' }),
  ).toBeTruthy();
  act(() =>
    emit(
      'setup:changed',
      report(1, [line('claude', 'ok'), line('opencode', 'signed-out')]),
    ),
  );
  expect(await row('OpenCode')).toHaveTextContent('Not signed in');
  act(() =>
    emit(
      'setup:changed',
      report(2, [line('claude', 'ok'), line('opencode', 'ok')]),
    ),
  );
  // The row stayed open, so the person goes on where they were.
  expect(
    within(await row('OpenCode')).getByRole('button', { name: /^Takes over/ }),
  ).toBeEnabled();
});

it('a slow answer does not undo a newer choice, also after the row was closed', async () => {
  let answer: (a: { ok: true }) => void = () => {};
  const { saved } = show({
    settings: { taskOrder: [OPUS, ASTRA] },
    api: {
      'agents:testModel': () => new Promise((r) => (answer = r)),
    },
  });
  await press(await open('Codex CLI'), 'GPT-6-Sol');
  await press(await row('Codex CLI'), 'Close Codex CLI');
  await press(await open('Codex CLI'), 'Its own choice');
  await waitFor(() => expect(saved().taskOrder?.[1]?.model).toBeNull());
  await act(async () => answer({ ok: true }));
  expect(saved().taskOrder?.[1]?.model).toBeNull();
});

it('signs in again although it is signed in', async () => {
  const { calls } = show();
  await press(await open('Claude Code'), 'Sign in again');
  expect(calls).toContainEqual({
    channel: 'setup:run',
    args: [[{ checkId: 'claude', wayId: 'login', again: true }]],
  });
});

it('a second sign-in that failed is tried again as one', async () => {
  const { calls, emit } = show();
  await press(await open('Claude Code'), 'Sign in again');
  act(() =>
    emit('setup:fixState', {
      running: false,
      step: 1,
      total: 1,
      checkId: 'claude',
      outcome: 'failed',
      commandLine: 'claude auth login',
    }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Try again' }),
  );
  const runs = calls.filter((c) => c.channel === 'setup:run');
  expect(runs).toHaveLength(2);
  expect(runs[1]).toEqual(runs[0]);
});

it('reads the models of an agent only once its card is open', async () => {
  const { calls } = show();
  const asked = () =>
    calls.map((c) => c.channel).filter((c) => c.endsWith('Models'));
  await row('Codex CLI');
  expect(asked()).toEqual([]);
  await open('Codex CLI');
  expect(asked()).toEqual(['agents:codexModels']);
});

it('beside the list of this computer, only the list it was started in shows a run', async () => {
  const { emit } = show({
    also: <SetupList report={HERE} checking={false} onAgain={() => {}} />,
  });
  await press(await open('Claude Code'), 'Sign in again');
  act(() =>
    emit('setup:fixState', {
      running: true,
      step: 1,
      total: 1,
      checkId: 'claude',
      outcome: null,
      commandLine: 'claude auth login',
    }),
  );
  const panel = await screen.findByRole('region', { name: 'Setup terminal' });
  expect((await row('Claude Code')).contains(panel)).toBe(true);
});

it('the first time, the agent that is here goes first; once only', async () => {
  const { calls, saved } = show({
    settings: {
      onboarding: defaultSettings().onboarding,
      defaultTerminals: onlyAgent(undefined, false),
      taskOrder: undefined,
    },
  });
  await waitFor(() =>
    expect(saved().onboarding.agentsCheckedAt).not.toBeNull(),
  );
  expect(saved().defaultTerminals).toEqual(onlyAgent('claude', true));
  expect(calls.filter((c) => c.channel === 'settings:save')).toHaveLength(1);
});

it('says so when the computer could not be looked at', async () => {
  show({
    api: {
      'setup:check': () => {
        throw new Error('boom');
      },
    },
  });
  expect(
    await screen.findByText('Which agents are here could not be checked.'),
  ).toBeInTheDocument();
});
