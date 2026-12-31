import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBots, NO_PRICE } from '../../../shared/bots';
import type { BotCard, BotsView } from '../../../shared/botView';
import { useStore } from '../../store';
import { botCard, botsView, MODEL } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { forgetLook } from '../models/useAgents';
import { AgentPicker } from './AgentPicker';

const HAIKU = 'claude-code:haiku';
const SONNET = 'claude-code:sonnet';
const ASTRA = 'codex:gpt-6.3-astra';
const LUNA = 'codex:gpt-5.6-luna';
/** `codex`: its version; null when it is not there. */
const found = (opencode = true, codex: string | null = null) => {
  const here = { found: true, version: '1', path: '/bin/x' };
  const gone = { found: false, version: null, path: null };
  return {
    checkedAt: '2026-12-21T10:00:00.000Z',
    agents: {
      claude: here,
      copilot: gone,
      opencode: opencode ? here : gone,
      codex: codex === null ? gone : { ...here, version: codex },
    },
    shell: { label: 'zsh' },
  };
};

/** A view with Triage on `own` (null: it follows the default) and `model` as the tested default. */
const viewWith = (
  own: string | null,
  model: string | null = HAIKU,
  card: Partial<BotCard> = {},
  over: Partial<BotsView> = {},
): BotsView =>
  botsView({
    settings: { ...defaultBots(), enabled: true, model, testedModel: model },
    bots: [botCard({ agent: { own, model: own ?? model }, ...card })],
    ...over,
  });

type Extra = Parameters<typeof installFakeApi>[0];
const show = (
  view: BotsView,
  extra: Extra = {},
  botId: string | null = 'triage',
) => {
  const api = installFakeApi({
    'agents:detect': () => found(),
    'agents:opencodeModels': () => [MODEL, 'opencode/other'],
    'bot:test': () => ({ ok: true }),
    'bot:useDefault': () => undefined,
    ...extra,
  });
  const from = botId === null ? 'default' : 'cockpit';
  const of = (v: BotsView) => (
    <AgentPicker project="c1" view={v} botId={botId} from={from} />
  );
  const { rerender, unmount } = render(of(view));
  return {
    ...api,
    unmount,
    update: (v: BotsView) => rerender(of(v)),
    sent: (channel: string) =>
      api.calls.filter((c) => c.channel === channel).map((c) => c.args),
  };
};
const agent = () => screen.getByRole('combobox', { name: 'Agent' });
const model = () => screen.getByRole('combobox', { name: 'Model' });
const pick = (box: HTMLElement, value: string) =>
  userEvent.selectOptions(box, value);
const again = () => screen.getByRole('button', { name: 'Test again' });
/** An answer the test gives when it wants to. */
const later = <T,>() => {
  let answer: (v: T) => void = () => undefined;
  let fail: (e: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    answer = res;
    fail = rej;
  });
  return { promise, answer, fail };
};

beforeEach(() => {
  forgetLook();
  useStore.setState({ screen: { kind: 'bot', botId: 'triage' }, notices: [] });
});

describe('the agent picker', () => {
  it('a bot that follows the default says which that is, with no model to pick', async () => {
    show(viewWith(null));
    expect(agent()).toHaveDisplayValue(
      'This computer’s default (Claude Code, Haiku)',
    );
    // On a line of its own too: a narrow column cuts the select.
    expect(screen.getByText('Now Claude Code · Haiku.')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull();
    expect(await screen.findByText('Tested, ready')).toBeVisible();
  });

  it('without a default that choice is off, and says so', () => {
    show(viewWith(null, null));
    expect(
      within(agent()).getByRole('option', {
        name: 'This computer’s default (none yet)',
      }),
    ).toBeDisabled();
    expect(screen.getByText('No agent chosen yet')).toBeVisible();
    expect(screen.queryByText(/^Now /)).toBeNull();
    expect(again()).toBeDisabled();
  });

  it('an agent selects no model by itself; a model is tested, and shown once it is saved', async () => {
    const test = later<{ ok: true }>();
    const api = show(viewWith(null), { 'bot:test': () => test.promise });
    await pick(agent(), 'claude');
    expect(model()).toHaveDisplayValue('Choose a model');
    expect(api.sent('bot:test')).toEqual([]);
    expect(again()).toBeDisabled();
    await pick(model(), SONNET);
    expect(screen.getByRole('status')).toHaveTextContent('Testing this model…');
    expect(model()).toHaveValue(SONNET);
    expect(model()).toBeDisabled();
    expect(agent()).toBeDisabled();
    expect(api.sent('bot:test')).toEqual([['c1', SONNET, 'triage']]);
    await act(async () => test.answer({ ok: true }));
    // Not the answer but what is saved: a later choice may have overtaken this one.
    expect(agent()).toHaveDisplayValue(/default/);
    api.update(viewWith(SONNET));
    expect(agent()).toHaveValue('claude');
    expect(model()).toHaveValue(SONNET);
    expect(screen.getByRole('status')).toHaveTextContent('Tested, ready');
    expect(api.tracked).toEqual([
      {
        type: 'event',
        name: 'bot.agent',
        props: { agent: 'claude', from: 'cockpit', ok: true },
      },
    ]);
  });

  it('a failed test puts the saved model back, says why, and can be tried again', async () => {
    let ok = false;
    const api = show(viewWith(SONNET), {
      'bot:test': () =>
        ok ? { ok: true } : { ok: false, message: 'Opus did not answer' },
    });
    await pick(model(), 'claude-code:opus');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not changed: Opus did not answer',
    );
    expect(model()).toHaveValue(SONNET);
    expect(screen.queryByText('Tested, ready')).toBeNull();
    ok = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(api.sent('bot:test')).toEqual([
      ['c1', 'claude-code:opus', 'triage'],
      ['c1', 'claude-code:opus', 'triage'],
    ]);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(api.tracked.map((t) => 'props' in t && t.props?.ok)).toEqual([
      false,
      true,
    ]);
  });

  it('a test of another agent that fails goes back to the agent that is saved', async () => {
    show(viewWith(SONNET), {
      'bot:test': () => {
        throw new Error('OpenCode is signed out');
      },
    });
    await pick(agent(), 'opencode');
    await screen.findByRole('option', { name: MODEL });
    await pick(model(), MODEL);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Not changed: ${MODEL} failed the test (OpenCode is signed out)`,
    );
    expect(agent()).toHaveValue('claude');
    expect(model()).toHaveValue(SONNET);
  });

  it('Try again of another agent’s model shows that agent and model while it tests', async () => {
    const answers = [
      later<{ ok: false; message: string }>(),
      later<{ ok: false; message: string }>(),
    ];
    let n = 0;
    show(viewWith(null), { 'bot:test': () => answers[n++].promise });
    await pick(agent(), 'opencode');
    await screen.findByRole('option', { name: MODEL });
    await pick(model(), MODEL);
    await act(async () => answers[0].answer({ ok: false, message: 'no' }));
    expect(agent()).toHaveDisplayValue(/default/);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('status')).toHaveTextContent('Testing this model…');
    expect(agent()).toHaveValue('opencode');
    expect(model()).toHaveValue(MODEL);
    await act(async () => answers[1].answer({ ok: false, message: 'no' }));
    expect(agent()).toHaveDisplayValue(/default/);
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull();
  });

  it('a test of the default a bot follows keeps showing the default', async () => {
    const test = later<{ ok: true }>();
    show(viewWith(null), { 'bot:test': () => test.promise });
    await userEvent.click(again());
    expect(screen.getByRole('status')).toHaveTextContent('Testing this model…');
    expect(agent()).toHaveDisplayValue(/default/);
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull();
    await act(async () => test.answer({ ok: true }));
  });

  it('a failure names the model once, whatever the reason says', async () => {
    let message = 'The test timed out.';
    show(viewWith(SONNET), { 'bot:test': () => ({ ok: false, message }) });
    const says = async (text: string) => {
      await pick(model(), 'claude-code:opus');
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(text),
      );
    };
    await says(
      'Not changed: Claude Code · Opus failed the test (The test timed out). Try again',
    );
    message = 'Opus did not answer';
    await says('Not changed: Opus did not answer. Try again');
    message = NO_PRICE;
    await says(
      'Not changed: Your limit is in euros and Shellie has no price for Claude Code · Opus. Change the limit to tokens first.',
    );
  });

  it('back to the default needs no test', async () => {
    const api = show(viewWith(SONNET));
    await pick(agent(), 'default');
    expect(api.sent('bot:useDefault')).toEqual([['c1', 'triage']]);
    expect(api.sent('bot:test')).toEqual([]);
    api.update(viewWith(null));
    expect(agent()).toHaveDisplayValue(/default/);
  });

  it('back to the default that is refused says why', async () => {
    show(viewWith(SONNET), {
      'bot:useDefault': () => {
        throw new Error('This bot is not in the brain any more');
      },
    });
    await pick(agent(), 'default');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not changed: This bot is not in the brain any more',
    );
    expect(agent()).toHaveValue('claude');
  });

  it('looking at another agent and back changes nothing', async () => {
    const api = show(viewWith(null));
    await pick(agent(), 'opencode');
    await pick(agent(), 'default');
    expect(api.sent('bot:useDefault')).toEqual([]);
    expect(agent()).toHaveDisplayValue(/default/);
  });

  it('Test again: the bot’s own model as its own, the default as the default', async () => {
    const own = show(viewWith(SONNET));
    await userEvent.click(again());
    expect(own.sent('bot:test')).toEqual([['c1', SONNET, 'triage']]);
    own.unmount();
    // Else a bot that follows the default would silently get a model of its own.
    const follows = show(viewWith(null));
    await userEvent.click(again());
    expect(follows.sent('bot:test')).toEqual([['c1', HAIKU]]);
  });

  it('an agent that is not on this computer is listed and cannot be picked', async () => {
    show(viewWith(null), { 'agents:detect': () => found(false) });
    expect(
      await screen.findByRole('option', {
        name: 'OpenCode (not on this computer)',
      }),
    ).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Claude Code' })).toBeEnabled();
  });

  describe('with Codex', () => {
    const codex = (version: string | null = '0.180.0'): Extra => ({
      'agents:detect': () => found(true, version),
      'agents:codexModels': () => ['gpt-6.3-astra', 'gpt-5.6-luna'],
    });
    const option = (name: string | RegExp) =>
      screen.findByRole('option', { name });

    it('a bot can get one of the models Codex lists, tested as Codex’s', async () => {
      const api = show(viewWith(null), codex());
      await pick(agent(), 'codex');
      await option('gpt-5.6-luna');
      expect(
        within(model())
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Choose a model', 'gpt-6.3-astra', 'gpt-5.6-luna']);
      await pick(model(), LUNA);
      expect(api.sent('bot:test')).toEqual([['c1', LUNA, 'triage']]);
      expect(api.tracked).toEqual([
        {
          type: 'event',
          name: 'bot.agent',
          props: { agent: 'codex', from: 'cockpit', ok: true },
        },
      ]);
    });

    it('the default of this computer can be Codex, and a bot that follows it says so', async () => {
      const api = show(viewWith(null), codex(), null);
      await option('Codex');
      await pick(agent(), 'codex');
      await option('gpt-6.3-astra');
      await pick(model(), ASTRA);
      expect(api.sent('bot:test')).toEqual([['c1', ASTRA]]);
      api.unmount();
      show(viewWith(null, ASTRA), codex());
      expect(agent()).toHaveDisplayValue(
        'This computer’s default (Codex, gpt-6.3-astra)',
      );
      expect(await screen.findByText('Tested, ready')).toBeVisible();
    });

    it('a saved model of Codex shows as Codex with that model', async () => {
      show(viewWith(ASTRA), codex());
      await option('gpt-5.6-luna');
      expect(agent()).toHaveDisplayValue('Codex');
      expect(model()).toHaveDisplayValue('gpt-6.3-astra');
      expect(screen.getByRole('status')).toHaveTextContent('Tested, ready');
    });

    it('an older one, and one that is not there, cannot be picked and say why', async () => {
      const old = show(viewWith(null), codex('0.179.0'));
      expect(
        await option('Codex (Needs Codex 0.180.0 or later)'),
      ).toBeDisabled();
      old.unmount();
      show(viewWith(null), codex(null));
      expect(await option('Codex (not on this computer)')).toBeDisabled();
    });

    it.each([
      [
        '0.179.0',
        'This needs Codex 0.180.0 or later, and this computer has 0.179.0.',
      ],
      [null, 'Codex is not on this computer.'],
    ])(
      'a bot on it, itself or by the default, says so where Codex is %s',
      async (version, why) => {
        const own = show(viewWith(ASTRA), codex(version));
        expect(await screen.findByText(why)).toBeVisible();
        expect(agent()).toHaveValue('codex');
        expect(model()).toHaveValue(ASTRA);
        own.unmount();
        show(viewWith(null, ASTRA), codex(version));
        expect(await screen.findByText(why)).toBeVisible();
      },
    );

    const looks = (api: ReturnType<typeof show>) =>
      api.sent('agents:detect').filter(([again]) => again).length;
    /** Codex is only there for who looks past the kept answer. */
    const now = (was: string | null): Extra => ({
      ...codex(),
      'agents:detect': (force) => found(true, force ? '0.181.0' : was),
    });

    it.each(['0.179.0', null])(
      'one that is %s is looked at again once a person opens the picker',
      async (was) => {
        const api = show(viewWith(null), now(was));
        expect(await option(/^Codex \(/)).toBeDisabled();
        expect(looks(api)).toBe(0);
        await userEvent.click(agent());
        await waitFor(async () => expect(await option('Codex')).toBeEnabled());
        expect(looks(api)).toBe(1);
      },
    );

    it.each([ASTRA, null])(
      'and by itself where a bot (%s) or the default uses it',
      async (own) => {
        const api = show(viewWith(own, ASTRA), now(null));
        await waitFor(() => expect(looks(api)).toBe(1));
        expect(await screen.findByText('Tested, ready')).toBeVisible();
      },
    );

    it('pickers that open together share one look; a later return to the window looks again', async () => {
      const api = show(viewWith(ASTRA), codex(null));
      render(
        <AgentPicker
          project="c1"
          view={viewWith(ASTRA)}
          botId="triage"
          from="cockpit"
        />,
      );
      await waitFor(() =>
        expect(
          screen.getAllByText('Codex is not on this computer.'),
        ).toHaveLength(2),
      );
      await waitFor(() => expect(looks(api)).toBe(1));
      const back = () => act(async () => void fireEvent.focus(window));
      await back();
      expect(looks(api)).toBe(1);
      const at = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      try {
        await back();
        expect(looks(api)).toBe(2);
      } finally {
        at.mockRestore();
      }
    });

    it('its list is read again on return to the window, until there is one', async () => {
      let list: string[] | null = null;
      const api = show(viewWith(null), {
        ...codex(),
        'agents:codexModels': () => list,
      });
      await option('Codex');
      await pick(agent(), 'codex');
      await screen.findByText(/^Open Codex once/);
      list = ['gpt-6.3-astra'];
      await act(async () => void fireEvent.focus(window));
      expect(await option('gpt-6.3-astra')).toBeVisible();
      await act(async () => void fireEvent.focus(window));
      expect(api.sent('agents:codexModels')).toHaveLength(2);
    });

    it('a hold is said before a missing list', async () => {
      show(
        viewWith(ASTRA, HAIKU, {
          hold: { why: 'agent-off', reason: 'No usage left' },
        }),
        { ...codex(), 'agents:codexModels': () => null },
      );
      await option('Codex');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Switched off here after failing. Test it again.',
      );
    });

    it('a saved model Codex lost is marked, and said to be tried still', async () => {
      show(viewWith('codex:gpt-5-old'), codex());
      expect(await option('gpt-5-old (not listed any more)')).toBeVisible();
      expect(screen.getByRole('status')).toHaveTextContent(
        'Codex does not list this model any more. The bot still tries it; choose another if it fails.',
      );
    });

    it('a default does not start on one that is too old', async () => {
      const both = found(false, '0.179.0');
      const old = {
        ...both,
        agents: { ...both.agents, claude: both.agents.copilot },
      };
      show(
        viewWith(null, null),
        { ...codex(), 'agents:detect': () => old },
        null,
      );
      await option('Codex (Needs Codex 0.180.0 or later)');
      expect(agent()).toHaveValue('claude');
    });

    it('one that never read its list says what to do', async () => {
      show(viewWith(null), { ...codex(), 'agents:codexModels': () => null });
      await option('Codex');
      await pick(agent(), 'codex');
      expect(
        await screen.findByText('Open Codex once, so that it lists its models'),
      ).toBeVisible();
    });

    it('is where a default starts when it is the only one here', async () => {
      const both = found(false, '0.180.0');
      const only = {
        ...both,
        agents: { ...both.agents, claude: both.agents.copilot },
      };
      show(
        viewWith(null, null),
        { ...codex(), 'agents:detect': () => only },
        null,
      );
      await waitFor(() => expect(agent()).toHaveValue('codex'));
    });
  });

  it('OpenCode’s list while it is read, and when it cannot be read: the saved model stays', async () => {
    const list = later<string[] | null>();
    show(viewWith(MODEL), { 'agents:opencodeModels': () => list.promise });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Reading OpenCode’s models…',
    );
    expect(model()).toHaveValue(MODEL);
    await act(async () => list.answer(null));
    expect(screen.getByRole('status')).toHaveTextContent(
      'OpenCode’s models could not be read',
    );
    expect(model()).toHaveValue(MODEL);
    expect(again()).toBeEnabled();
  });

  it('a saved model OpenCode lost is kept and marked', async () => {
    show(viewWith('opencode/gone'));
    expect(
      await screen.findByRole('option', {
        name: 'opencode/gone (not listed any more)',
      }),
    ).toBeVisible();
    expect(model()).toHaveValue('opencode/gone');
    expect(screen.getByRole('status')).toHaveTextContent(
      'OpenCode does not list this model any more. Choose another.',
    );
  });

  it('a model that is held is not called ready', () => {
    const api = show(
      viewWith(SONNET, HAIKU, {
        hold: { why: 'agent-off', reason: 'No usage left' },
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Switched off here after failing. Test it again.',
    );
    // The bot's own limit is no fault of its agent.
    api.update(
      viewWith(SONNET, HAIKU, { hold: { why: 'bot-limit', reason: null } }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Tested, ready');
  });

  it('a model without a price under a limit in euros leads to the limit', async () => {
    show(viewWith(HAIKU), {
      'bot:test': () => ({ ok: false, message: NO_PRICE }),
    });
    await pick(agent(), 'opencode');
    await screen.findByRole('option', { name: MODEL });
    await pick(model(), MODEL);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Change the limit to tokens first.',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Change the limit' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'cost',
      tab: 'limits',
    });
  });

  it('leaving the page during a test is quiet', async () => {
    const test = later<{ ok: true }>();
    const { unmount } = show(viewWith(SONNET), {
      'bot:test': () => test.promise,
    });
    await userEvent.click(again());
    unmount();
    await act(async () => test.fail(new Error('gone')));
    expect(useStore.getState().notices).toEqual([]);
    expect(document.body).toHaveTextContent('');
  });

  it('the default: no default to follow, and a model tested without a bot', async () => {
    const api = show(viewWith(null, null), {}, null);
    expect(screen.queryByRole('option', { name: /default/ })).toBeNull();
    await waitFor(() => expect(agent()).toHaveValue('claude'));
    await pick(model(), HAIKU);
    expect(api.sent('bot:test')).toEqual([['c1', HAIKU]]);
    api.update(viewWith(null));
    expect(model()).toHaveValue(HAIKU);
  });

  it('a default from before that was never tested is not called ready', () => {
    const v = viewWith(null);
    show(
      { ...v, settings: { ...v.settings, testedModel: null } },
      undefined,
      null,
    );
    expect(model()).toHaveValue(HAIKU);
    expect(screen.getByRole('status')).toHaveTextContent('Not tested yet');
    expect(again()).toBeEnabled();
  });
});
