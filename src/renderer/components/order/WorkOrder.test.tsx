import type { AgentId } from '../../../shared/agents';
import { taskLine } from '../../../shared/agentRoles';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BrainOptionsSchema,
  type BrainView,
  NEWER_AGENT_WORDS,
} from '../../../shared/brain';
import type { BotsSettings } from '../../../shared/bots';
import type { BotCard } from '../../../shared/botView';
import { DREAMS_NOT_ON_CODEX } from '../../../shared/dreams';
import type { RoomToday } from '../../../shared/roomToday';
import type { Connection } from '../../../shared/types';
import { type AppSettings, defaultSettings } from '../../../shared/usage';
import { useStore } from '../../store';
import {
  auditorCard,
  botCard,
  botsView,
  implementerCard,
} from '../../test-helpers/botFixtures';
import { sampleBuilding } from '../../test-helpers/buildFixtures';
import { type FakeHandlers, installFakeApi } from '../../test-helpers/fakeApi';
import { bothHaveRoom } from '../../test-helpers/roomFixture';
import { onlyAgent } from '../../../shared/terminals';
import { forgetLook } from '../models/useAgents';
import { taskRow } from './taskRow';
import { WorkOrder } from './WorkOrder';

const OPUS = { agent: 'claude', model: 'opus' } as const;
const ASTRA = { agent: 'codex', model: 'gpt-6.3-astra' } as const;

function show(
  o: {
    settings?: Partial<AppSettings>;
    brain?: object;
    bots?: Partial<BotCard>[];
    botSettings?: Partial<BotsSettings>;
    api?: FakeHandlers;
  } = {},
) {
  let settings = { ...defaultSettings(), ...o.settings };
  const budgets = bothHaveRoom.agents.map((a) => a.budget!);
  const room = (): RoomToday => ({
    ...bothHaveRoom,
    share: settings.shareTasks,
    budgets,
    ...(settings.taskOrder ? { order: settings.taskOrder } : {}),
  });
  const fake = installFakeApi({
    'settings:get': () => settings,
    'settings:save': (next) => {
      settings = next;
      useStore.setState({ settings });
      return settings;
    },
    'agents:room': room,
    'agents:codexModels': () => ['gpt-6.3-astra', 'gpt-6-sol'],
    'agents:opencodeModels': () => ['openai/gpt-6', 'anthropic/opus'],
    'budget:today': () => budgets,
    'budget:unattended': () => ({ usedUp: [] }) as never,
    'brain:list': () =>
      o.brain
        ? [
            {
              id: 'b1',
              name: 'Shop',
              connectionId: 'c1',
              archived: false,
              templatesVersion: 99,
              options: BrainOptionsSchema.parse(o.brain),
            } as unknown as BrainView,
          ]
        : [],
    'bot:get': () => {
      const v = botsView({ bots: (o.bots ?? []).map((b) => botCard(b)) });
      return {
        ...v,
        settings: {
          ...v.settings,
          enabled: true,
          model: 'claude-code:haiku',
          testedModel: 'claude-code:haiku',
          agents: {},
          ...o.botSettings,
        },
      };
    },
    ...o.api,
  });
  useStore.setState({
    settings,
    connections: [{ id: 'c1', name: 'Shellie' } as Connection],
    connectionId: 'c1',
  });
  render(<WorkOrder />);
  return { ...fake, saved: () => settings };
}
const lane = (name: string) => screen.findByRole('region', { name });
const cards = (l: HTMLElement) =>
  [...l.querySelectorAll('.order-card')].map((c) => c.textContent);
const lit = (l: HTMLElement) =>
  l.querySelector('.order-card.is-active')?.textContent ?? null;
const inLane = (l: HTMLElement, name: string | RegExp) =>
  within(l).getByRole('button', { name });

beforeEach(() => {
  forgetLook();
  useStore.setState({ connections: [], notices: [], settings: null });
});

it('shows who starts and who takes over, and what a used budget would do, without changing anything', async () => {
  const api = show({ settings: { taskOrder: [OPUS, ASTRA] } });
  const l = await lane('Tasks');
  expect(cards(l)).toEqual([
    'Claude CodeOpusGets the next task',
    'CodexGPT-6.3-AstraTakes over next',
  ]);
  const claude = screen.getByRole('button', { name: 'Try Claude used up' });
  await userEvent.click(claude);
  expect(lit(l)).toContain('GPT-6.3-Astra');
  expect(l).toHaveTextContent('Moved to Codex · GPT-6.3-Astra');
  await userEvent.click(
    screen.getByRole('button', { name: 'Try OpenAI used up' }),
  );
  expect(lit(l)).toContain('Starts anyway, with a warning');
  await userEvent.click(claude);
  expect(lit(l)).toContain('OpusGets the next task');
  expect(api.calls.some((c) => c.channel === 'settings:save')).toBe(false);
});

it('makes the row Shellie chose the person’s own once a card changes, down to the model', async () => {
  const api = show();
  const l = await lane('Tasks');
  expect(cards(l)).toHaveLength(2);
  expect(l).toHaveTextContent('Shellie takes the agent with the most left');
  await userEvent.click(inLane(l, /^Tasks, 2: Codex/));
  await userEvent.click(inLane(l, 'GPT-6.3-Astra'));
  await waitFor(() =>
    expect(api.saved().taskOrder).toEqual([
      { agent: 'claude', model: null },
      ASTRA,
    ]),
  );
  await waitFor(() => expect(l).toHaveTextContent('This is your own order.'));
  // The card that was changed stays open.
  expect(inLane(l, 'GPT-6.3-Astra')).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(
    within(l).getByRole('button', { name: 'Move earlier' }),
  );
  // The first is what a task opens, in Settings too.
  await waitFor(() =>
    expect(api.saved().defaultTerminals).toMatchObject({
      codex: true,
      claude: false,
      shell: true,
    }),
  );
  await waitFor(() => expect(lit(l)).toContain('GPT-6.3-Astra'));
  await userEvent.click(inLane(l, 'Let Shellie choose who takes over'));
  await waitFor(() => expect(api.saved().taskOrder).toBeUndefined());
});

it('offers no agent that would not get the task or is not here', async () => {
  show();
  const l = await lane('Tasks');
  await userEvent.click(inLane(l, /^Tasks, 1/));
  expect(inLane(l, /Copilot CLI/)).toBeDisabled();
  expect(inLane(l, /^OpenCode/)).toBeDisabled();
});

it('shares tasks between the agents of the order', async () => {
  const api = show({ settings: { taskOrder: [OPUS, ASTRA] } });
  const l = await lane('Tasks');
  await userEvent.click(inLane(l, 'Most left goes first'));
  await waitFor(() => expect(api.saved().shareTasks).toBe(true));
  await waitFor(() => expect(lit(l)).toContain('GPT-6.3-Astra'));
  expect(l.querySelector('.order-arrow')).toBeNull();
});

it('gives a brain a second model, kept only when it answers', async () => {
  const asked: unknown[] = [];
  show({
    brain: {},
    api: {
      'agents:detect': () =>
        ({
          agents: { claude: { found: true }, opencode: { found: true } },
        }) as never,
      'brain:second': (id, model) => {
        asked.push([id, model]);
        return { ok: false, message: 'No such model' };
      },
    },
  });
  const l = await lane('Brain Shop');
  expect(l).toHaveTextContent('It waits when this budget or plan is used.');
  await userEvent.click(inLane(l, /^Add a second/));
  await userEvent.click(inLane(l, 'OpenCode'));
  await userEvent.click(inLane(l, 'openai/gpt-6'));
  expect(await within(l).findByRole('alert')).toHaveTextContent(
    'Not changed: openai/gpt-6 failed the test (No such model).',
  );
  expect(asked).toEqual([['b1', 'openai/gpt-6']]);
});

it('moves a brain to its second when the first’s budget is used, not to one of the same budget', async () => {
  show({ brain: { secondModel: 'openai/gpt-6' } });
  const l = await lane('Brain Shop');
  await userEvent.click(
    await screen.findByRole('button', { name: 'Try Claude used up' }),
  );
  expect(lit(l)).toContain('openai/gpt-6');
  await userEvent.click(
    screen.getByRole('button', { name: 'Try OpenAI used up' }),
  );
  expect(lit(l)).toBeNull();
  expect(l).toHaveTextContent('Waits until a budget has room again.');
});

it('warns for a second that is paid from the same budget', async () => {
  show({ brain: { secondModel: 'anthropic/opus' } });
  expect(await lane('Brain Shop')).toHaveTextContent(
    'Same budget, so it waits too',
  );
});

it('gives a bot its second, and the Implementer none; a bot held for another reason says that', async () => {
  const asked: unknown[] = [];
  const of = (id: string, name: string, kind: string) => ({
    ...botCard().bot,
    id,
    name,
    kind: kind as never,
  });
  show({
    bots: [
      {},
      { bot: of('implementer', 'Implementer', 'implementer') },
      {
        bot: of('wiki', 'Wiki keeper', 'keeper'),
        hold: { why: 'agent-off', reason: 'Switched off after failing' },
      },
    ],
    botSettings: { seconds: { triage: 'openai/gpt-6' } },
    api: {
      'bot:second': (...a) => {
        asked.push(a);
        return { ok: true };
      },
    },
  });
  const l = await lane('Triage');
  expect(cards(l)).toHaveLength(2);
  await userEvent.click(inLane(l, /^Triage, 2/));
  await userEvent.click(inLane(l, 'Remove'));
  await waitFor(() => expect(asked).toEqual([['c1', 'triage', null]]));
  const builder = await lane('Implementer');
  expect(builder).toHaveTextContent('your OK for it is for this model');
  expect(
    within(builder).queryByRole('button', { name: /Add a second/ }),
  ).toBeNull();
  const wiki = await lane('Wiki keeper');
  expect(wiki).toHaveTextContent('Switched off after failing');
  expect(lit(wiki)).toBeNull();
});

describe('Codex', () => {
  const here = (codex: string | null) =>
    ({
      agents: {
        claude: { found: true },
        opencode: { found: true },
        codex: { found: codex !== null, version: codex, path: '/bin/codex' },
      },
    }) as never;
  const LUNA = 'codex:gpt-5.6-luna';
  const HAIKU = 'claude-code:haiku';
  const api = (codex: string | null = '0.180.0', more: FakeHandlers = {}) => ({
    'agents:detect': () => here(codex),
    'agents:codexModels': () => ['gpt-6.3-astra', 'gpt-5.6-luna'],
    ...more,
  });

  it('can be a bot’s first and second model, among those it lists', async () => {
    const asked: unknown[] = [];
    const kept = (...a: unknown[]) => {
      asked.push(a);
      return { ok: true as const };
    };
    show({
      bots: [{}],
      api: api('0.180.0', { 'bot:test': kept, 'bot:second': kept }),
    });
    const l = await lane('Triage');
    await userEvent.click(inLane(l, /^Triage, 1/));
    await userEvent.click(inLane(l, 'Codex'));
    await userEvent.click(inLane(l, 'gpt-5.6-luna'));
    await userEvent.click(inLane(l, /^Add a second/));
    await userEvent.click(inLane(l, 'Codex'));
    await userEvent.click(inLane(l, 'gpt-6.3-astra'));
    await waitFor(() =>
      expect(asked).toEqual([
        ['c1', LUNA, 'triage'],
        ['c1', 'triage', 'codex:gpt-6.3-astra'],
      ]),
    );
  });

  it('can be a brain’s first and second model, among those it lists', async () => {
    const asked: unknown[] = [];
    const kept = (...a: unknown[]) => {
      asked.push(a);
      return { ok: true as const };
    };
    show({
      brain: {},
      api: api('0.180.0', { 'brain:model': kept, 'brain:second': kept }),
    });
    const l = await lane('Brain Shop');
    await userEvent.click(inLane(l, /^Brain Shop, 1/));
    await userEvent.click(inLane(l, 'Codex'));
    await userEvent.click(inLane(l, 'gpt-5.6-luna'));
    await userEvent.click(inLane(l, /^Add a second/));
    await userEvent.click(inLane(l, 'Codex'));
    await userEvent.click(inLane(l, 'gpt-6.3-astra'));
    await waitFor(() =>
      expect(asked).toEqual([
        ['b1', null, LUNA],
        ['b1', 'codex:gpt-6.3-astra'],
      ]),
    );
  });

  it.each([
    [{ agent: 'codex' }, DREAMS_NOT_ON_CODEX],
    [{ agent: 'codex', secondModel: LUNA }, DREAMS_NOT_ON_CODEX],
    [
      { agent: 'codex', codexModel: 'gpt-5.6-luna', secondModel: HAIKU },
      'Its dreams run on the second.',
    ],
    [{ secondModel: LUNA }, 'Its dreams run on the first.'],
  ])('of a brain with %o says where its dreams run', async (brain, note) => {
    show({ brain, api: api() });
    expect(await lane('Brain Shop')).toHaveTextContent(
      `What it does by itself. ${note}`,
    );
  });

  it('without a model runs on the first it lists, paid from the OpenAI budget', async () => {
    show({ brain: { agent: 'codex', secondModel: HAIKU }, api: api() });
    const l = await lane('Brain Shop');
    expect(cards(l)[0]).toContain('CodexThe first model it lists');
    expect(lit(l)).toContain('Codex');
    // Opened, it shows the agent it runs on and what that lists.
    await userEvent.click(inLane(l, /^Brain Shop, 1/));
    expect(inLane(l, 'Codex')).toHaveAttribute('aria-pressed', 'true');
    expect(inLane(l, 'gpt-5.6-luna')).toBeEnabled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Try OpenAI used up' }),
    );
    expect(cards(l)[0]).toContain('This month’s budget is used');
    expect(lit(l)).toContain('Haiku');
  });

  it.each([
    ['0.179.0', 'Needs Codex 0.180.0 or later'],
    [null, 'Codex is not on this computer'],
  ])('a brain on it does not run where it is %s', async (codex, why) => {
    show({ brain: { agent: 'codex' }, api: api(codex) });
    const l = await lane('Brain Shop');
    await waitFor(() => expect(cards(l)[0]).toContain(why));
    expect(lit(l)).toBeNull();
    cleanup();
    show({ brain: { secondModel: LUNA }, api: api(codex) });
    const second = await lane('Brain Shop');
    await waitFor(() => expect(cards(second)[1]).toContain(why));
    expect(lit(second)).toContain('Sonnet');
  });

  it.each([
    ['0.179.0', 'Codex (Needs Codex 0.180.0 or later)'],
    [null, 'Codex (not on this computer)'],
  ])('cannot be picked where it is %s, and says why', async (codex, name) => {
    show({ brain: {}, bots: [{}], api: api(codex) });
    for (const who of ['Triage', 'Brain Shop']) {
      const l = await lane(who);
      await userEvent.click(inLane(l, new RegExp(`^${who}, 1`)));
      await waitFor(() => expect(inLane(l, /^Codex/)).toBeDisabled());
      expect(inLane(l, /^Codex/)).toHaveTextContent(name);
    }
  });

  it.each([
    ['0.179.0', 'Needs Codex 0.180.0 or later'],
    [null, 'Codex is not on this computer'],
  ])('a bot on it does not run where it is %s', async (codex, why) => {
    show({
      bots: [{}],
      botSettings: { agents: { triage: LUNA } },
      api: api(codex),
    });
    const l = await lane('Triage');
    await waitFor(() => expect(cards(l)[0]).toContain(why));
    expect(cards(l)[0]).toContain('Codexgpt-5.6-luna');
    expect(lit(l)).toBeNull();
  });

  it('marks a model that Codex lost, for a brain and a bot', async () => {
    show({
      brain: { agent: 'codex', codexModel: 'gpt-5-old', secondModel: HAIKU },
      bots: [{ agent: { own: 'codex:gpt-5-old' } as BotCard['agent'] }],
      botSettings: { agents: { triage: 'codex:gpt-5-old' } },
      api: api(),
    });
    for (const [who, tries] of [
      ['Triage', 'bot'],
      ['Brain Shop', 'brain'],
    ]) {
      const l = await lane(who);
      const gone = `Codex does not list this model any more. The ${tries} still tries it; choose another if it fails.`;
      await userEvent.click(inLane(l, new RegExp(`^${who}, 1`)));
      await waitFor(() => expect(l).toHaveTextContent(gone));
      expect(inLane(l, 'gpt-5-old (not listed any more)')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      // Looking at another agent, its model is not in question.
      await userEvent.click(inLane(l, 'OpenCode'));
      expect(l).not.toHaveTextContent(gone);
    }
  });

  it('does not mark a model where its Codex cannot run', async () => {
    show({
      brain: { agent: 'codex', codexModel: 'gpt-5-old' },
      api: api('0.179.0'),
    });
    const l = await lane('Brain Shop');
    await waitFor(() => expect(cards(l)[0]).toContain('Needs Codex'));
    await userEvent.click(inLane(l, /^Brain Shop, 1/));
    expect(l).not.toHaveTextContent('any more');
  });

  it('hands over to the second when its budget is used, also where it is missing', async () => {
    show({
      bots: [{}],
      botSettings: {
        agents: { triage: LUNA },
        seconds: { triage: 'claude-code:haiku' },
      },
      api: api(null),
    });
    const l = await lane('Triage');
    const why = 'Codex is not on this computer';
    await waitFor(() => expect(cards(l)[0]).toContain(why));
    // With room, the first is what it starts on.
    expect(lit(l)).toBeNull();
    expect(l).not.toHaveTextContent('Waits until a budget has room again.');
    await userEvent.click(
      screen.getByRole('button', { name: 'Try OpenAI used up' }),
    );
    expect(lit(l)).toContain('Haiku');
    expect(cards(l)[0]).toContain(why);
    expect(l).toHaveTextContent('Moved to Claude Code · Haiku');
  });

  it('is looked for again where one uses it, or a card is opened', async () => {
    const looks = (x: ReturnType<typeof show>) =>
      x.calls.filter((c) => c.channel === 'agents:detect' && c.args[0]).length;
    const detect = {
      'agents:detect': (force?: boolean) => here(force ? '0.180.0' : null),
    };
    for (const who of ['Triage', 'Brain Shop']) {
      const page = show({ brain: {}, bots: [{}], api: api(null, detect) });
      const l = await lane(who);
      expect(looks(page)).toBe(0);
      await userEvent.click(inLane(l, new RegExp(`^${who}, 1`)));
      await waitFor(() => expect(inLane(l, 'Codex')).toBeEnabled());
      expect(looks(page)).toBe(1);
      cleanup();
      forgetLook();
    }
    show({ brain: { agent: 'codex' }, api: api(null, detect) });
    const brain = await lane('Brain Shop');
    await waitFor(() => expect(lit(brain)).toContain('Codex'));
    cleanup();
    forgetLook();
    show({
      bots: [{}],
      botSettings: { agents: { triage: LUNA } },
      api: api(null, detect),
    });
    const uses = await lane('Triage');
    await waitFor(() => expect(lit(uses)).toContain('gpt-5.6-luna'));
  });

  it('a second on it cannot take over where it is too old', async () => {
    show({
      bots: [{}],
      botSettings: { seconds: { triage: LUNA } },
      api: api('0.179.0'),
    });
    const l = await lane('Triage');
    await waitFor(() =>
      expect(cards(l)[1]).toContain('Needs Codex 0.180.0 or later'),
    );
    expect(lit(l)).toContain('Haiku');
  });

  it('that never read its list says what to do', async () => {
    show({
      bots: [{}],
      api: api('0.180.0', { 'agents:codexModels': () => null }),
    });
    const l = await lane('Triage');
    await userEvent.click(inLane(l, /^Triage, 1/));
    await userEvent.click(inLane(l, 'Codex'));
    expect(l).toHaveTextContent('Open Codex once, so that it lists its models');
  });

  it('is not asked to be opened where it cannot run', async () => {
    const none = { 'agents:codexModels': () => null };
    show({
      brain: { secondModel: LUNA },
      bots: [{}],
      botSettings: { agents: { triage: LUNA } },
      api: api('0.179.0', none),
    });
    const brain = await lane('Brain Shop');
    await userEvent.click(inLane(brain, /^Brain Shop, 2/));
    expect(brain).not.toHaveTextContent('Open Codex once');
    const bot = await lane('Triage');
    await userEvent.click(inLane(bot, /^Triage, 1/));
    expect(bot).not.toHaveTextContent('Open Codex once');
  });

  it('for the Implementer says why it does not build', async () => {
    const card = implementerCard();
    const v = botsView({ bots: [card], building: sampleBuilding() });
    show({
      api: api('0.180.0', {
        'bot:get': () => ({
          ...v,
          settings: {
            ...v.settings,
            enabled: true,
            model: LUNA,
            testedModel: LUNA,
            agents: {},
          },
        }),
      }),
    });
    expect(await lane('Implementer')).toHaveTextContent(
      'With Codex the bot checks and asks',
    );
  });
});

it('keeps a model only when it answers', async () => {
  const api = show({
    api: { 'agents:testModel': () => ({ ok: false, message: 'Not yours.' }) },
  });
  const l = await lane('Tasks');
  await userEvent.click(inLane(l, /^Tasks, 1/));
  await userEvent.click(inLane(l, 'Opus'));
  expect(
    await within(l).findByText('Not changed. Opus was tried: Not yours.'),
  ).toBeInTheDocument();
  expect(api.saved().taskOrder).toBeUndefined();
});

it('keeps who Shellie would take in a row that is changed during a try', async () => {
  const api = show();
  const l = await lane('Tasks');
  await userEvent.click(
    screen.getByRole('button', { name: 'Try OpenAI used up' }),
  );
  await userEvent.click(inLane(l, /^Tasks, 1/));
  await userEvent.click(inLane(l, 'Opus'));
  await waitFor(() =>
    expect(api.saved().taskOrder).toEqual([
      OPUS,
      { agent: 'codex', model: null },
    ]),
  );
});

it('swaps the two of a brain in one step', async () => {
  const swapped: unknown[] = [];
  show({
    brain: { secondModel: 'openai/gpt-6' },
    api: { 'brain:swap': (id) => void swapped.push(id) },
  });
  const l = await lane('Brain Shop');
  await userEvent.click(inLane(l, /^Brain Shop, 2/));
  await userEvent.click(inLane(l, 'Move earlier'));
  await waitFor(() => expect(swapped).toEqual(['b1']));
});

it('lights no bot that will not run: switched off here, or a second that cannot take over', async () => {
  show({
    bots: [
      { secondHold: 'Switched off after failing' },
      {
        bot: { ...botCard().bot, id: 'wiki', name: 'Wiki keeper' },
        state: 'off-here',
      },
    ],
    botSettings: { seconds: { triage: 'openai/gpt-6' } },
  });
  const l = await lane('Triage');
  await userEvent.click(
    screen.getByRole('button', { name: 'Try Claude used up' }),
  );
  expect(lit(l)).toBeNull();
  expect(l).toHaveTextContent('Switched off after failing');
  expect(l).toHaveTextContent('the second cannot take over');
  const off = await lane('Wiki keeper');
  expect(lit(off)).toBeNull();
  expect(off).toHaveTextContent('Switched off here');
});

it.each([
  ['switched-off', { off: 'The token is refused' }, false],
  ['limit', {}, false],
  ['computer-limit', {}, false],
  ['paused', { paused: true }, true],
  ['team-paused', { teamPause: true }, true],
  // Its own pause is hidden behind what the others wait for.
  ['switched-off', { off: 'x', paused: true }, true],
] as const)(
  'when bots wait for %s %o, the Security auditor is held: %s',
  async (wait, o, held) => {
    const v = botsView();
    show({
      api: {
        'bot:get': () => ({
          ...v,
          wait,
          off: 'off' in o ? o.off : null,
          teamPause:
            'teamPause' in o
              ? { by: 'Anna', at: '', reason: null, me: false }
              : null,
          bots: [botCard(), auditorCard()],
          settings: {
            ...v.settings,
            enabled: true,
            paused: 'paused' in o,
            model: 'claude-code:haiku',
            testedModel: 'claude-code:haiku',
          },
        }),
      },
    });
    expect(lit(await lane('Triage'))).toBeNull();
    const own = await lane('Security auditor');
    if (held) {
      expect(lit(own)).toBeNull();
      expect(own).toHaveTextContent('Paused');
    } else expect(lit(own)).toContain('Haiku');
  },
);

it('says that a plan is at its limit, and moves tasks and a bot on while the budget has room', async () => {
  const limits = [
    {
      agent: 'claude' as const,
      model: null,
      at: '',
      until: new Date(Date.now() + 3_600_000).toISOString(),
    },
  ];
  show({
    settings: { taskOrder: [OPUS, ASTRA] },
    bots: [{ hold: { why: 'plan-limit', reason: null } }],
    botSettings: { seconds: { triage: 'openai/gpt-6' } },
    api: {
      'agents:room': () => ({
        ...bothHaveRoom,
        order: [OPUS, ASTRA],
        limits,
      }),
    },
  });
  const l = await lane('Tasks');
  expect(l).toHaveTextContent('At its plan’s limit until');
  expect(lit(l)).toContain('GPT-6.3-Astra');
  const bot = await lane('Triage');
  expect(bot).toHaveTextContent('At its plan’s limit until');
  expect(lit(bot)).toContain('gpt-6');
});

describe('the row of tasks with a plan at its limit', () => {
  const ticked = { defaultTerminals: onlyAgent('claude', true) };
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const limit = (model: string | null) => ({
    agent: 'claude' as const,
    model,
    at: '',
    until,
  });
  it('shows who takes over without an amount, also while tasks are shared', () => {
    const agents = bothHaveRoom.agents.map((a) =>
      a.id === 'codex' ? { ...a, budget: null, used: true } : a,
    );
    const row = taskRow({ agents, share: true, limits: [limit(null)] }, ticked);
    expect(row.cards.map((c) => c.step.agent)).toContain('codex');
    expect(row.cards[row.active]?.step.agent).toBe('codex');
  });
  it('says that another model of the same budget takes over', () => {
    const FABLE = { agent: 'claude', model: 'fable' } as const;
    const row = taskRow(
      {
        ...bothHaveRoom,
        order: [ASTRA, FABLE, OPUS],
        limits: [limit('fable')],
      },
      { defaultTerminals: onlyAgent('codex', true) },
    );
    expect(row.cards[2]!.state.text).toBe('Takes over next');
  });
});

describe('the row of tasks without an order', () => {
  it('is the list of Settings › Coding agents: all that may take over, with their models', () => {
    const budget = (leftEur: number) => ({
      ...bothHaveRoom.agents[0]!.budget!,
      leftEur,
    });
    const agent = (id: AgentId, left: number, used = true) => ({
      id,
      vendor: null,
      budget: budget(left),
      used,
    });
    const room = {
      agents: [
        { ...agent('claude', 3), vendor: 'claude' as const },
        { ...agent('opencode', 2), vendor: 'other' as const },
        { ...agent('codex', 9), vendor: 'openai' as const },
        agent('copilot', 9),
      ],
      share: false,
    };
    const choice = {
      defaultTerminals: onlyAgent('claude', true),
      agentModels: { claude: 'opus', codex: 'gpt-6-sol' },
    };
    const row = taskRow(room, choice);
    expect(row.cards.map((c) => c.step)).toEqual([
      { agent: 'claude', model: 'opus' },
      { agent: 'codex', model: 'gpt-6-sol' },
      { agent: 'opencode', model: null },
    ]);
    expect(row.cards.map((c) => c.step)).toEqual(taskLine(room, choice));
    // The lit card is the one a task opens with, its own model included.
    expect(row.active).toBe(0);
    expect(row.own).toBe(false);
  });
});

it('says that the brain is held for an agent this Shellie does not know', async () => {
  show({ brain: { agent: 'codex-next', secondModel: 'claude-code:haiku' } });
  const l = await lane('Brain Shop');
  expect(l).toHaveTextContent(NEWER_AGENT_WORDS);
  expect(l).not.toHaveTextContent('skills first');
});

it('names no model for a held brain, and picking Sonnet frees it', async () => {
  const picked: unknown[][] = [];
  show({
    brain: { agent: 'codex-next' },
    api: {
      'brain:model': (...args) => {
        picked.push(args);
        return { ok: true };
      },
    },
  });
  const l = await lane('Brain Shop');
  expect(cards(l)[0]).toContain('Unknown agent');
  expect(cards(l)[0]).not.toContain('Sonnet');
  expect(l).not.toHaveTextContent('A model for each kind of work');
  await userEvent.click(inLane(l, /^Brain Shop, 1/));
  await userEvent.click(inLane(l, 'Claude Code'));
  await userEvent.click(inLane(l, 'Sonnet'));
  await waitFor(() =>
    expect(picked).toEqual([['b1', null, 'claude-code:sonnet']]),
  );
});

it('puts the second model of a held brain first', async () => {
  const swapped: unknown[] = [];
  show({
    brain: { agent: 'codex-next', secondModel: 'claude-code:haiku' },
    api: { 'brain:swap': (id) => void swapped.push(id) },
  });
  const l = await lane('Brain Shop');
  await userEvent.click(inLane(l, /^Brain Shop, 2/));
  await userEvent.click(inLane(l, 'Move earlier'));
  await waitFor(() => expect(swapped).toEqual(['b1']));
});

it.each([
  ['a held brain', { agent: 'codex-next' }],
  ['a brain on a known agent', {}],
])(
  'does not offer to put a second model it cannot run first, for %s',
  async (_of, options) => {
    show({ brain: { ...options, secondModel: 'codex:no model' } });
    const l = await lane('Brain Shop');
    await userEvent.click(inLane(l, /^Brain Shop, 2/));
    expect(
      within(l).queryByRole('button', { name: 'Move earlier' }),
    ).not.toBeInTheDocument();
  },
);
