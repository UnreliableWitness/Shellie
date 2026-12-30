import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildKey } from '../../shared/botFix';
import { botFigures } from '../../shared/botFigures';
import { itemName, prKey } from '../../shared/botPr';
import {
  botGrant,
  botSeen,
  defaultBots,
  GRANT_BEFORE_BUILDS,
  GRANT_BEFORE_SERVERS,
  readyBot,
} from '../../shared/bots';
import type { BotAskRow } from '../../shared/botAsk';
import { BOT_REFUSALS } from '../../shared/botView';
import type { BotCard, BotRunRow, BotsView } from '../../shared/botView';
import { useStore } from '../store';
import {
  botCard,
  botRow,
  botsOff,
  botsView,
  botTeam,
  fixCard,
  fixerCard,
  guardCard,
  keeperCard,
  keeperProposal,
  MODEL,
  reviewerCard,
  wikiKeeperCard,
  implementerCard,
  implementSaid,
} from '../test-helpers/botFixtures';
import { sampleBuild, sampleBuilding } from '../test-helpers/buildFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../test-helpers/project';
import { shareWords } from '../components/bots/cockpit/Figures';
import { BUILD_MAY } from '../components/bots/cockpit/implementerMay';
import { BotScreen } from './BotScreen';

const P = PROJECT_ID;
const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'bot', botId: 'triage' },
    previous: null,
    notices: [],
    askDrafts: {},
  });
  activateProject();
});

type Extra = Parameters<typeof installFakeApi>[0];
/** What the page reads: `update` is a change on this computer with another view behind it. */
const show = (view: BotsView, extra: Extra = {}) => {
  let now = view;
  const api = installFakeApi({
    'bot:get': () => now,
    'bot:runs': () => ({ rows: [], more: false }),
    ...extra,
  });
  return {
    ...api,
    update: (next: BotsView) => {
      now = next;
      act(() => api.emit('bot:changed', {}));
    },
  };
};
/** The calls of a channel, without the project every one of them must name first. */
const callsOf = (
  calls: { channel: string; args: unknown[] }[],
  channel: string,
) =>
  calls
    .filter((c) => c.channel === channel)
    .map((c) => {
      expect(c.args[0]).toBe(P);
      return c.args.slice(1);
    });
const went = () => useStore.getState().screen;
const click = (name: string | RegExp) =>
  userEvent.click(screen.getByRole('button', { name }));
const region = async (name: string) =>
  within(await screen.findByRole('region', { name }));
const stands = () => region('How it stands');
const tab = async (name: string) =>
  userEvent.click(await screen.findByRole('tab', { name }));
const noOwnWords = () =>
  expect(document.body.textContent).not.toMatch(/crew|shadow|\btick/i);
const refuse = (why: string) => () => {
  throw new Error(why);
};
const running = {
  runId: 'r2',
  botId: 'triage' as string | null,
  itemId: 418,
  itemTitle: 'Export fails',
  startedAt: at(9, 41),
  kind: 'run' as const,
  step: 'Searching the brain',
};
const practising = (over: Partial<BotCard> = {}) =>
  guardCard({ bot: { ...guardCard().bot, shadow: true }, ...over });

describe('the head and the state', () => {
  it('a live bot: who it is, what it does now, and its three parts', async () => {
    const looked = new Date();
    looked.setHours(0, 1);
    show(botsView({ lastLook: looked.getTime() }));
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByRole('heading', { name: 'Triage' }),
    ).toBeVisible();
    expect(screen.getByText(readyBot('triage')!.does)).toBeVisible();
    const s = await stands();
    expect(s.getByText('Live.').parentElement).toHaveTextContent(
      'Live. It posts what it finds, for the whole team to see.',
    );
    expect(s.getByText('Nothing new, looked at 00:01.')).toBeVisible();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Overview',
      'The job',
      'What it may do',
    ]);
    await click('Try it now');
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage' });
    noOwnWords();
  });

  it('going back to practising is one click, going live asks once more', async () => {
    const live = show(botsView(), { 'bot:shadow': () => undefined });
    const first = render(<BotScreen botId="triage" />);
    await screen.findByText('Live.');
    await click('Back to practising');
    expect(callsOf(live.calls, 'bot:shadow')).toEqual([['triage', true]]);
    first.unmount();

    const api = show(botsView({ bots: [practising()] }), {
      'bot:shadow': () => undefined,
    });
    render(<BotScreen botId="scope-guard" />);
    await screen.findByText('Practising.');
    await click('Go live for the team');
    const ask = () =>
      screen.getByRole('group', { name: 'Go live for the whole team' });
    await userEvent.click(
      within(ask()).getByRole('button', { name: 'Cancel' }),
    );
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([]);
    await click('Go live for the team');
    await userEvent.click(
      within(ask()).getByRole('button', { name: 'Go live' }),
    );
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([['scope-guard', false]]);
  });

  it('practising: what its practice came to, and the way to what is not judged', async () => {
    show(
      botsView({
        bots: [
          practising({
            judged: { runs: 8, right: 6, wrong: 1, open: ['r9'] },
          }),
        ],
      }),
    );
    const first = render(<BotScreen botId="scope-guard" />);
    const s = await stands();
    expect(s.getByText(/8 practice runs, 6 right, 1 wrong/)).toBeVisible();
    expect(s.getByText(/at most 5 times a day on a computer/)).toBeVisible();
    await userEvent.hover(
      s.getByRole('button', { name: 'Help: Practice runs' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Runs that failed/);
    noOwnWords();
    await click('1 not judged');
    expect(went()).toEqual({ kind: 'bot-run', runId: 'r9' });
    first.unmount();
    show(botsView({ bots: [practising()] }));
    render(<BotScreen botId="scope-guard" />);
    expect(
      await screen.findByText(/No practice run on this computer yet\./),
    ).toBeVisible();
  });

  it('at work or being tried: on what, and Stop is the one thing to do', async () => {
    const api = show(botsView({ running }), { 'bot:stop': () => undefined });
    const first = render(<BotScreen botId="triage" />);
    const s = await stands();
    expect(s.getByText(/Working on #418/)).toHaveTextContent(
      'Searching the brain',
    );
    expect(s.getByText('Turn off here stops this run too.')).toBeVisible();
    expect(s.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Stop',
    ]);
    await userEvent.click(s.getByRole('button', { name: 'Stop' }));
    expect(callsOf(api.calls, 'bot:stop')).toEqual([[]]);
    first.unmount();
    // A bot that needs an OK can be tried, and that try stopped.
    const tried = show(
      botsView({
        running: { ...running, kind: 'try' },
        bots: [botCard({ state: 'needs-tick' })],
      }),
      { 'bot:stop': () => undefined },
    );
    render(<BotScreen botId="triage" />);
    expect(await screen.findByText(/It is being tried on #418/)).toBeVisible();
    await click('Stop');
    expect(callsOf(tried.calls, 'bot:stop')).toEqual([[]]);
  });

  it('turns off here and on again, and says that a run stops too', async () => {
    const api = show(botsView(), { 'bot:botOff': () => defaultBots() });
    const first = render(<BotScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn off here' }),
    );
    expect(callsOf(api.calls, 'bot:botOff')).toEqual([['triage', true]]);
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: Turn off here' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'A run that is going stops too.',
    );
    first.unmount();
    const again = show(
      botsView({ bots: [botCard({ state: 'off-here', allowed: false })] }),
      { 'bot:botOff': () => defaultBots() },
    );
    render(<BotScreen botId="triage" />);
    expect((await stands()).getByText('Off here.')).toBeVisible();
    // Not on this computer: it does not go on asking for an OK.
    expect(screen.queryByRole('checkbox')).toBeNull();
    await click('Turn on here');
    expect(callsOf(again.calls, 'bot:botOff')).toEqual([['triage', false]]);
  });

  it('what is refused is said where it was done', async () => {
    show(botsView(), {
      'bot:botOff': refuse('No room on the disk'),
      'bot:shadow': refuse('The brain is busy'),
    });
    render(<BotScreen botId="triage" />);
    await screen.findByText('Live.');
    await click('Back to practising');
    expect((await stands()).getByRole('alert')).toHaveTextContent(
      'The brain is busy',
    );
    await click('Turn off here');
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    expect(screen.getByText('No room on the disk')).toBeVisible();
    expect((await stands()).getAllByRole('alert')).toHaveLength(1);
  });

  it('without a working agent: why, and the way to choose one', async () => {
    show(
      botsView({
        bots: [
          botCard({ hold: { why: 'agent-off', reason: 'No usage left' } }),
        ],
      }),
    );
    render(<BotScreen botId="triage" tab="job" />);
    const s = await stands();
    expect(s.getByText('Choose an agent.')).toBeVisible();
    expect(s.getByText(/after failing \(No usage left\)/)).toBeVisible();
    await userEvent.click(s.getByRole('button', { name: 'Choose an agent' }));
    const step = await screen.findByLabelText('This agent does the job');
    expect(step).toHaveFocus();
    expect(within(step).getByRole('combobox', { name: 'Agent' })).toBeVisible();
  });

  it('what it waits for, and what it is not for', async () => {
    const notFor = "Not for web: this repository's wiki has no pages yet.";
    show(botsView({ wait: 'agents-busy', bots: [botCard({ notFor })] }));
    const first = render(<BotScreen botId="triage" />);
    const s = await stands();
    expect(
      s.getByText(/Waiting: one of your agents is working\./),
    ).toBeVisible();
    expect(s.getByText(notFor)).toBeVisible();
    first.unmount();
    show(botsView({ wait: 'limit' }));
    render(<BotScreen botId="triage" />);
    const limit = await stands();
    expect(limit.getByText(/Today’s limit is used/)).toBeVisible();
    await userEvent.click(
      limit.getByRole('button', { name: 'Change the limit' }),
    );
    expect(went()).toEqual({ kind: 'cost', tab: 'limits' });
  });

  it('bots off here: leads to the Bots page, with why when Shellie did it', async () => {
    show(botsOff({ bots: [botCard({ state: 'not-on', allowed: true })] }));
    const first = render(<BotScreen botId="triage" />);
    expect((await stands()).getByText('Bots are off here.')).toBeVisible();
    await click('See how to turn bots on');
    expect(went()).toEqual({ kind: 'bots' });
    first.unmount();
    show(botsView({ off: 'It kept failing' }));
    render(<BotScreen botId="triage" />);
    expect((await stands()).getByText(/It kept failing/)).toBeVisible();
  });

  it('a pause is said once on top, and anyone may resume the team', async () => {
    const api = show(
      botsView({
        teamPause: { by: 'Anna Peeters', at: '', reason: 'Demo', me: false },
      }),
      { 'bot:teamPause': () => undefined },
    );
    const first = render(<BotScreen botId="triage" />);
    const p = await region('Paused');
    expect(
      p.getByText('Paused for the whole team by Anna. Demo'),
    ).toBeVisible();
    expect((await stands()).getByText('Live.')).toBeVisible();
    await click('Resume for everyone');
    expect(callsOf(api.calls, 'bot:teamPause')).toEqual([[null]]);
    first.unmount();
    const here = show(
      botsView({ settings: { ...botsView().settings, paused: true } }),
      { 'bot:pause': () => defaultBots() },
    );
    render(<BotScreen botId="triage" />);
    await screen.findByText('Paused on this computer.');
    await click('Carry on');
    expect(callsOf(here.calls, 'bot:pause')).toEqual([[false]]);
  });

  it('a page that cannot be run, a bot that is gone, and a brain this Shellie cannot use', async () => {
    show(
      botsView({
        bots: [],
        broken: [
          { id: 'odd', reason: 'unreadable' },
          { id: 'new', reason: 'newer-shellie' },
        ],
      }),
    );
    const first = render(<BotScreen botId="odd" />);
    expect((await stands()).getByText(/^Can’t run\./)).toBeVisible();
    expect(screen.getByText(/bots\/odd\.md, cannot be read/)).toBeVisible();
    first.rerender(<BotScreen botId="new" />);
    expect(screen.getByText(/Update this one to run it/)).toBeVisible();
    first.rerender(<BotScreen botId="other" />);
    expect(
      screen.getByText('This bot is not in the project’s brain any more.'),
    ).toBeVisible();
    first.unmount();
    show(botsView({ brain: null, brainOutdated: true, bots: [] }));
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(
        'The project’s brain needs a newer Shellie, so its bots cannot be shown here.',
      ),
    ).toBeVisible();
  });
});

describe('live or practising is the team’s', () => {
  const live = 'For the team it is live.';
  const cards: [string, BotsView][] = [
    ['off here', botsView({ bots: [botCard({ state: 'off-here' })] })],
    [
      'bots off',
      botsOff({ bots: [botCard({ state: 'not-on', allowed: true })] }),
    ],
    ['needs an OK', botsView({ bots: [botCard({ state: 'needs-tick' })] })],
    [
      'no agent',
      botsView({
        bots: [botCard({ hold: { why: 'agent-off', reason: 'x' } })],
      }),
    ],
  ];
  it.each(cards)(
    'a live bot can be put back to practising where it is %s',
    async (_name, view) => {
      const api = show(view, { 'bot:shadow': () => undefined });
      render(<BotScreen botId="triage" tab="may" />);
      const t = await region('Live or practising');
      expect(t.getByText(new RegExp(live))).toBeVisible();
      expect(t.getByText('for the whole team')).toBeVisible();
      await userEvent.click(
        t.getByRole('button', { name: 'Help: Back to practising' }),
      );
      expect(
        screen.getByText(/One on a colleague’s computer may still post/),
      ).toBeVisible();
      await userEvent.click(
        t.getByRole('button', { name: 'Back to practising' }),
      );
      expect(callsOf(api.calls, 'bot:shadow')).toEqual([['triage', true]]);
    },
  );
  it('the button is there once: on top where the state has it, else under What it may do', async () => {
    const buttons = () =>
      screen.queryAllByRole('button', { name: 'Back to practising' });
    show(botsView());
    const r = render(<BotScreen botId="triage" tab="may" />);
    const t = await region('Live or practising');
    expect(t.getByText(new RegExp(live))).toBeVisible();
    expect(t.queryByRole('button')).toBeNull();
    expect(buttons()).toHaveLength(1);
    r.unmount();
    // At work the state has Stop in its place.
    show(botsView({ running }));
    render(<BotScreen botId="triage" tab="may" />);
    await region('Live or practising');
    expect(buttons()).toHaveLength(1);
  });
  it('says so on top in the states that do not', async () => {
    for (const [name, view] of cards) {
      show(view);
      const r = render(<BotScreen botId="triage" />);
      expect(await screen.findByText(new RegExp(live)), name).toBeVisible();
      r.unmount();
    }
    show(botsView({ bots: [practising({ state: 'off-here' })] }));
    render(<BotScreen botId="scope-guard" />);
    expect(
      (await stands()).getByText('For the team it is practising.'),
    ).toBeVisible();
  });
  it('going live from there asks once more, and says a refusal there', async () => {
    const api = show(botsView({ bots: [practising({ state: 'off-here' })] }), {
      'bot:shadow': refuse('The brain is busy'),
    });
    render(<BotScreen botId="scope-guard" tab="may" />);
    const t = await region('Live or practising');
    await userEvent.click(
      t.getByRole('button', { name: 'Go live for the team' }),
    );
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([]);
    await userEvent.click(t.getByRole('button', { name: 'Go live' }));
    expect(await t.findByRole('alert')).toHaveTextContent('The brain is busy');
  });
  it('the question closes when a colleague changed the state meanwhile', async () => {
    const before = botsView({ bots: [practising()] });
    const api = show(before);
    render(<BotScreen botId="scope-guard" />);
    await screen.findByText('Practising.');
    await click('Go live for the team');
    api.update(botsView({ bots: [guardCard()] }));
    await screen.findByText('Live.');
    api.update(before);
    await screen.findByText('Practising.');
    expect(
      screen.queryByRole('group', { name: 'Go live for the whole team' }),
    ).toBeNull();
  });
});

describe('allowing a bot on this computer', () => {
  const box = () => screen.getByRole('checkbox', { name: /I have read/ });
  const button = () =>
    screen.getByRole('button', { name: 'Allow on this computer' });

  it('what it may do, with which agent and in whose name; the button waits for the box', async () => {
    const api = show(
      botsView({
        bots: [practising({ state: 'needs-tick' }), botCard()],
      }),
      { 'bot:accept': () => defaultBots() },
    );
    render(<BotScreen botId="scope-guard" />);
    const card = await region('Allow Scope guard on this computer?');
    expect(card.getByText('The Fenix Logistics brain')).toBeVisible();
    expect(card.getByText('One comment on the work item')).toBeVisible();
    expect(card.getByText('Run commands or use the web')).toBeVisible();
    expect(card.getByText('Dries Hoebeke')).toBeVisible();
    expect(card.getByText(/It practises first/)).toBeVisible();
    // The one place to choose its agent: the third step only says which it is.
    expect(
      screen.getAllByRole('group', { name: 'Agent and model' }),
    ).toHaveLength(1);
    expect(card.getByRole('group', { name: 'Agent and model' })).toBeVisible();
    // It does not run here yet: nothing to turn off, no state beside the question.
    expect(screen.queryByRole('button', { name: 'Turn off here' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'How it stands' })).toBeNull();
    expect(screen.queryByText(/Bots are off on this computer/)).toBeNull();
    noOwnWords();

    expect(button()).toBeDisabled();
    await userEvent.click(box());
    await userEvent.click(button());
    expect(callsOf(api.calls, 'bot:accept')).toEqual([
      ['scope-guard', botSeen(practising().bot)],
    ]);
  });

  it('on a computer that runs none: the box, then the OK turns bots on for this one alone', async () => {
    const own = { own: MODEL, model: MODEL };
    const api = show(
      botsOff({ bots: [botCard({ state: 'not-on', agent: own })] }),
      { 'bot:switchOn': () => defaultBots() },
    );
    render(<BotScreen botId="triage" />);
    await screen.findByText(
      'Bots are off on this computer: your OK turns them on here.',
    );
    await userEvent.click(box());
    await userEvent.click(button());
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([
      [{ triage: botSeen(botCard().bot) }],
    ]);
    expect(callsOf(api.calls, 'bot:accept')).toEqual([]);
  });

  it('a run that began before the bot changed is no try', async () => {
    show(botsView({ running, bots: [botCard({ state: 'needs-tick' })] }));
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(
        /A run that began before is still going, on #418/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/being tried/)).toBeNull();
  });

  it('one bot can be turned off here while all of them are off, before the others start again', async () => {
    const api = show(botsView({ off: 'It kept failing' }), {
      'bot:botOff': () => defaultBots(),
    });
    render(<BotScreen botId="triage" />);
    await screen.findByText('Bots are off here.');
    await click('Turn off here');
    expect(callsOf(api.calls, 'bot:botOff')).toEqual([['triage', true]]);
  });

  it('names the bots that start again with it, before the click', async () => {
    show(
      botsView({
        off: 'Azure DevOps refused the token',
        bots: [
          botCard(),
          guardCard(),
          fixerCard({ state: 'off-here' }),
          keeperCard({ state: 'needs-tick' }),
        ],
      }),
    );
    render(<BotScreen botId="keeper" />);
    expect(
      await screen.findByText(/Triage and Scope guard start again too\./),
    ).toBeVisible();
  });

  it('needs an agent that works', async () => {
    const need = 'Choose an agent that works for it first.';
    show(botsOff());
    const first = render(<BotScreen botId="triage" />);
    expect(await screen.findByText(need)).toBeVisible();
    await userEvent.click(box());
    expect(button()).toBeDisabled();
    first.unmount();
    show(
      botsView({
        bots: [
          botCard({
            state: 'needs-tick',
            hold: { why: 'agent-off', reason: 'x' },
          }),
        ],
      }),
    );
    render(<BotScreen botId="triage" />);
    expect(await screen.findByText(need)).toBeVisible();
    await userEvent.click(box());
    expect(button()).toBeDisabled();
  });

  it('a bot that changed while it was read is read again: the box is empty', async () => {
    const api = show(botsView({ bots: [guardCard({ state: 'needs-tick' })] }));
    render(<BotScreen botId="scope-guard" />);
    await screen.findByRole('checkbox', { name: /I have read/ });
    await userEvent.click(box());
    const bot = guardCard().bot;
    api.update(
      botsView({
        bots: [
          guardCard({
            state: 'needs-tick',
            bot: {
              ...bot,
              blocks: { ...bot.blocks!, reads: ['work-items', 'repos'] },
            },
          }),
        ],
        settings: {
          ...botsView().settings,
          accepted: { 'scope-guard': 'custom:older' },
        },
      }),
    );
    await waitFor(() => expect(box()).not.toBeChecked());
    expect(screen.getByText(/You allowed it before/)).toBeVisible();
  });

  it('Not on this computer ends the asking, and a refusal is said in the card', async () => {
    const api = show(botsView({ bots: [botCard({ state: 'needs-tick' })] }), {
      'bot:botOff': () => defaultBots(),
      'bot:accept': refuse('The bot changed since you read it'),
    });
    render(<BotScreen botId="triage" />);
    const card = await region('Allow Triage on this computer?');
    await userEvent.click(box());
    await userEvent.click(button());
    expect(card.getByRole('alert')).toHaveTextContent('The bot changed');
    await click('Not on this computer');
    expect(callsOf(api.calls, 'bot:botOff')).toEqual([['triage', true]]);
  });
});

describe('how it works', () => {
  const step = (n: number) =>
    screen.getByRole('region', { name: 'How it works' }).querySelectorAll('li')[
      n - 1
    ];
  const opened = async (card: BotCard, over: Partial<BotsView> = {}) => {
    show(botsView({ bots: [card], ...over }));
    const r = render(<BotScreen botId={card.bot.id} />);
    await screen.findByRole('region', { name: 'How it works' });
    return r;
  };

  it('four steps for a bot of each start, in its own words', async () => {
    const says: [BotCard, string, string, string][] = [
      [
        botCard(),
        '1. It starts whenA work item is made',
        '2. It readsThe brain, the code and work items',
        '4. It writesOne comment and three tags',
      ],
      [
        keeperCard(),
        '1. It starts whenA work item is closed',
        '2. It readsThe brain, the code, work items and pull requests',
        '4. It writesOne proposal or one question for the brain',
      ],
      [
        implementerCard(),
        '1. It starts whenA work item was triaged',
        '2. It readsThe brain, the code and work items',
        '4. It writesQuestions, tags and the change itself',
      ],
      [
        reviewerCard(),
        '1. It starts whenA pull request is opened or changed',
        '2. It readsPull requests, the code, the brain and work items',
        '4. It writesComments on the pull request',
      ],
      [
        wikiKeeperCard(),
        '1. It starts whenA pull request is merged',
        '2. It readsPull requests, the wiki, the code and the brain',
        '4. It writesA change to the wiki',
      ],
      [
        fixerCard(),
        '1. It starts whenA build fails',
        '2. It readsThe build log, the code and the brain',
        '4. It writesA fix that waits for you',
      ],
    ];
    for (const [card, starts, reads, writes] of says) {
      const { unmount } = await opened(card);
      expect(step(1).textContent).toContain(starts);
      expect(step(2).textContent).toContain(reads);
      expect(step(4).textContent).toContain(writes);
      noOwnWords();
      unmount();
    }
  });

  it('names a bot’s own tags, and says where its steps are changed', async () => {
    const first = await opened(guardCard());
    expect(step(4)).toHaveTextContent('A comment and tags');
    expect(step(4)).toHaveTextContent(
      'Its tags: scope-in, scope-out, scope-unclear.',
    );
    // Steps 1, 2 and 4 open the bot's form on their question; the agent is chosen here.
    expect(
      within(step(3)).queryByRole('button', { name: /^Change: / }),
    ).toBeNull();
    for (const [n, at] of [
      [1, 'starts'],
      [2, 'reads'],
      [4, 'writes'],
    ] as const) {
      await userEvent.click(
        within(step(n)).getByRole('button', { name: /^Change: / }),
      );
      expect(went()).toEqual({ kind: 'bot-edit', botId: 'scope-guard', at });
    }
    first.unmount();
    await opened(botCard());
    expect(screen.getByText(/is fixed by Shellie\./)).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Change: / })).toBeNull();
  });

  it('Change with an edit of the job open goes to the edit, not away from it', async () => {
    await opened(guardCard());
    await userEvent.click(screen.getByRole('tab', { name: 'The job' }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit the job' }));
    await userEvent.type(screen.getByRole('textbox'), ' And more.');
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    await userEvent.click(
      within(step(2)).getByRole('button', { name: /^Change: / }),
    );
    expect(went()).not.toMatchObject({ kind: 'bot-edit' });
    expect(
      screen.getByText('Save or cancel your edit of the job first.'),
    ).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue(
      `${guardCard().bot.job} And more.`,
    );
  });

  it('says that Change makes a draft only you see', async () => {
    await opened(guardCard());
    expect(
      screen.getByText(
        /Change makes a draft only you see; saving it changes the bot for everyone\./,
      ),
    ).toBeVisible();
  });

  it('a GitHub project says issue', async () => {
    activateProject();
    useStore.setState((s) => ({
      connections: s.connections.map((c) => ({ ...c, provider: 'github' })),
    }));
    await opened(botCard(), { provider: 'github' });
    expect(step(1)).toHaveTextContent('An issue is made');
    expect(step(2)).toHaveTextContent('issues');
    expect(document.body.textContent).not.toMatch(/work item|Azure DevOps/i);
  });

  it('the third step picks this bot’s agent, for this computer only', async () => {
    const own = 'claude-code:sonnet';
    const api = show(
      botsView({ bots: [guardCard({ agent: { own, model: own } })] }),
      { 'bot:test': () => ({ ok: true }) },
    );
    render(<BotScreen botId="scope-guard" />);
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Model' }),
      'claude-code:opus',
    );
    expect(callsOf(api.calls, 'bot:test')).toEqual([
      ['claude-code:opus', 'scope-guard'],
    ]);
    expect(
      screen.getByText(/The agent is your choice, for this computer only/),
    ).toBeVisible();
  });
});

describe('figures', () => {
  const figures = (runs: [number, 'posted' | 'failed', number | null][]) =>
    botFigures(
      runs.map(([daysAgo, outcome, eur]) => ({
        startedAt: new Date(2026, 11, 5 - daysAgo, 9).toISOString(),
        outcome,
        tokens: 1000,
        eur,
      })),
      new Date(2026, 11, 5, 12).getTime(),
    );
  const tipOf = async (label: string) => {
    const b = screen.getByRole('button', { name: `Help: ${label}` });
    await userEvent.hover(b);
    const words = screen.getByRole('tooltip').textContent;
    await userEvent.keyboard('{Escape}');
    await userEvent.unhover(b);
    return words;
  };

  it('cost with the average, runs a day, today’s limit; each says what it counts', async () => {
    show(
      botsView({
        bots: [
          botCard({
            figures: figures([
              [0, 'posted', 0.1],
              [0, 'failed', 0.2],
              [2, 'posted', 0.3],
              [2, 'posted', null],
            ]),
          }),
        ],
        usage: {
          tokens: 210_000,
          eur: 0.5,
          limit: { kind: 'tokens', perDay: 500_000 },
        },
      }),
    );
    render(<BotScreen botId="triage" />);
    const cost = await region('Cost, last 7 days');
    expect(cost.getByText('€0.60')).toBeVisible();
    expect(cost.getByText('about €0.20 a run')).toBeVisible();
    expect(cost.getByText('and 1 run without a known cost')).toBeVisible();
    const runs = await region('Runs, last 7 days');
    expect(runs.getByText('4')).toBeVisible();
    expect(runs.getByText('1 failed')).toBeVisible();
    const days = [6, 5, 4, 3, 2, 1, 0].map((ago) => {
      const name = new Date(2026, 11, 5 - ago).toLocaleDateString('en-GB', {
        weekday: 'short',
      });
      return `${name} ${ago === 0 ? '2 (1 failed)' : ago === 2 ? 2 : 0}`;
    });
    expect(runs.getByRole('img')).toHaveAccessibleName(
      `Runs a day: ${days.join(', ')}`,
    );
    const limit = await region('Today’s limit, all bots');
    expect(limit.getByText('42%')).toBeVisible();
    expect(limit.getByText(/210 000 of 500 000 tokens/)).toBeVisible();
    await userEvent.click(
      limit.getByRole('button', { name: 'Change the limit' }),
    );
    expect(went()).toEqual({ kind: 'cost', tab: 'limits' });

    expect(await tipOf('Cost, last 7 days')).toMatch(/tries you threw away/);
    expect(await tipOf('Runs, last 7 days')).toMatch(/started to try it/);
    expect(await tipOf('Today’s limit, all bots')).toMatch(/since midnight/);
  });

  it('nothing ran, and a cost that is not known', async () => {
    show(botsView({ bots: [botCard({ state: 'needs-tick' })] }));
    const first = render(<BotScreen botId="triage" />);
    const none = await region('Cost, last 7 days');
    expect(none.getByText('No runs')).toBeVisible();
    // It may have run before.
    expect(none.getByText('None in the last 7 days')).toBeVisible();
    expect(screen.getByText('It starts after your OK')).toBeVisible();
    first.unmount();
    show(
      botsView({
        bots: [botCard({ figures: figures([[0, 'posted', null]]) })],
        usage: { tokens: 5, eur: null, limit: { kind: 'eur', perDay: 2 } },
      }),
    );
    render(<BotScreen botId="triage" />);
    const cost = await region('Cost, last 7 days');
    expect(cost.getByText('Not known')).toBeVisible();
    expect(cost.getByText('1 run without a known cost')).toBeVisible();
    const limit = await region('Today’s limit, all bots');
    expect(limit.getByText('Not known')).toBeVisible();
    expect(limit.getByText(/€ 2\.00/)).toBeVisible();
  });

  it('the bot’s own limit: said here, changed on the page with all limits', async () => {
    const own = { kind: 'eur' as const, perDay: 1.5 };
    const used = { tokens: 12_000, eur: 0.04 };
    const api = show(
      botsView({ bots: [botCard({ limit: { own: null, used } })] }),
    );
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText('none of its own, €0.04 used today'),
    ).toBeVisible();
    api.update(botsView({ bots: [botCard({ limit: { own, used } })] }));
    expect(await screen.findByText('€0.04 of €1.50 used today')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Change limit for this bot' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'cost', tab: 'limits' });
  });
});

describe('how much of a limit is used', () => {
  it('is never nothing once something was used, nor all before it is reached', () => {
    expect(
      [0, 0.0004, 0.01, 0.42, 0.996, 1, 1.2].map((x) => shareWords(x)),
    ).toEqual(['0%', 'under 1%', '1%', '42%', '99%', '100%', '120%']);
  });
});

describe('its runs', () => {
  const failed = { outcome: 'failed' as const, reason: 'No report' };
  const list = () => region('Runs');
  const table = async () =>
    within(await (await list()).findByRole('table', { name: 'Runs' }));
  const rows = async () => (await table()).getAllByRole('row').slice(1);

  it('when, on what, what came of it, with which agent, what it cost and how long; a row opens its run', async () => {
    const title = 'Rotate the storage keys without downtime '.repeat(4).trim();
    const api = show(botsView(), {
      'bot:runs': () => ({
        rows: [botRow({ itemTitle: title })],
        more: false,
      }),
    });
    render(<BotScreen botId="triage" />);
    const [r] = await rows();
    // The number is apart from the title that is cut, so it stays whole.
    const open = within(r).getByRole('button', { name: `#417 ${title}` });
    expect(within(open).getByText('#417')).toHaveClass('bot-item-id');
    expect(within(open).getByText(title)).toHaveClass('bot-run-title');
    expect(within(r).getByText('risk-high')).toBeVisible();
    expect(within(r).getByText(MODEL)).toBeVisible();
    for (const words of ['9k', '€0.03', '1 min'])
      expect(within(r).getByText(words)).toBeVisible();
    await userEvent.click(open);
    expect(went()).toEqual({ kind: 'bot-run', runId: 'r1' });
    expect(callsOf(api.calls, 'bot:runs')).toEqual([['triage', { skip: 0 }]]);
    // The tracker is asked for nothing while Whole team is not chosen.
    expect(api.calls.some((c) => c.channel.startsWith('bot:team'))).toBe(false);
    for (const label of ['Tokens', 'Cost of a run', 'How long'])
      expect(
        screen.getByRole('button', { name: `Help: ${label}` }),
      ).toBeVisible();
  });

  it('50 at a time, and what is shown stays shown when something changes', async () => {
    const all = Array.from({ length: 60 }, (_, i) =>
      botRow({
        id: `r${i}`,
        itemId: 1000 + i,
        startedAt: new Date(2026, 11, 5, 9, -i).toISOString(),
      }),
    );
    const api = show(botsView(), {
      'bot:runs': (_p, _b, o) => ({
        rows: all.slice(o.skip, o.skip + 50),
        more: all.length > o.skip + 50,
      }),
    });
    render(<BotScreen botId="triage" />);
    expect(await rows()).toHaveLength(50);
    await click('Show more');
    await waitFor(async () => expect(await rows()).toHaveLength(60));
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    all.unshift(botRow({ id: 'new', itemId: 999, startedAt: at(10, 0) }));
    api.update(botsView({ runs: [all[0]] }));
    await screen.findByRole('button', { name: /^#999/ });
    expect((await rows()).length).toBeGreaterThanOrEqual(60);
  });

  it('Failed asks for the failed ones, and says so when there are none', async () => {
    const api = show(botsView(), {
      'bot:runs': (_p, _b, o) => ({
        rows: o.failed ? [] : [botRow()],
        more: false,
      }),
    });
    render(<BotScreen botId="triage" />);
    await rows();
    await click('Failed');
    expect(
      await screen.findByText('No run failed on this computer.'),
    ).toBeVisible();
    expect(callsOf(api.calls, 'bot:runs').at(-1)).toEqual([
      'triage',
      { failed: true, skip: 0 },
    ]);
    expect(screen.getByRole('button', { name: 'Failed' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('Try again gives a failed run back, says so, and says a refusal in its row', async () => {
    let refused = true;
    const build: Partial<BotRunRow> = { id: 'b', itemId: buildKey(31) };
    const api = show(botsView({ runs: [] }), {
      'bot:runs': () => ({
        rows: [
          botRow({ id: 'f', itemId: 413, ...failed }),
          // A build stays marked, so giving it back does nothing.
          botRow({ ...build, ...failed }),
          botRow({ id: 'ok', itemId: 415, startedAt: at(8, 0) }),
          // A newer run took care of this one.
          botRow({
            id: 'old',
            itemId: 415,
            startedAt: at(7, 0),
            newer: true,
            ...failed,
          }),
        ],
        more: false,
      }),
      'bot:retry': () => {
        if (refused) throw new Error('A newer run already handled this.');
      },
    });
    render(<BotScreen botId="triage" />);
    const t = await table();
    expect(t.getAllByRole('button', { name: /^Try again/ })).toHaveLength(1);
    const r = within(t.getByRole('row', { name: /#413/ }));
    await userEvent.click(r.getByRole('button', { name: /^Try again/ }));
    expect(await r.findByRole('alert')).toHaveTextContent(
      'A newer run already handled this.',
    );
    refused = false;
    await userEvent.click(r.getByRole('button', { name: /^Try again/ }));
    expect(await r.findByText('Given to the bot again')).toBeVisible();
    expect(callsOf(api.calls, 'bot:retry')).toEqual([
      [413, 'triage', null],
      [413, 'triage', null],
    ]);
  });

  it('Whole team: asked for on the first click only, an item once, nobody named for Triage', async () => {
    const item = {
      by: 'Anna Peeters',
      at: at(7, 0),
      size: 's' as const,
      risk: 'low' as const,
    };
    const api = show(botsView(), {
      'bot:runs': () => ({ rows: [botRow()], more: false }),
      'bot:team': () =>
        botTeam({
          triaged: [
            { ...item, itemId: 415, title: 'Retry uploads' },
            { ...item, itemId: 417, title: 'Rotate', mine: true },
          ],
        }),
    });
    render(<BotScreen botId="triage" />);
    await rows();
    await click('Whole team');
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    const theirs = within((await rows())[1]);
    expect(theirs.getByText('A colleague’s computer')).toBeVisible();
    expect(
      screen.getByRole('columnheader', { name: 'Agent, or whose computer' }),
    ).toBeVisible();
    expect(screen.queryByText(/Anna/)).toBeNull();
    expect(
      screen.getByText(/What a run cost stays on the computer that ran it/),
    ).toBeVisible();
    await click('This computer');
    expect(await rows()).toHaveLength(1);
    await click('Whole team');
    expect(await rows()).toHaveLength(2);
    expect(callsOf(api.calls, 'bot:team')).toEqual([[]]);
    expect(callsOf(api.calls, 'bot:teamWeek')).toEqual([]);
    await click(/Retry uploads/);
    expect(went()).toEqual({ kind: 'bot-run', itemId: 415 });
  });

  it('Whole team of another bot reads the week, and the tracker that cannot be asked is said', async () => {
    let fail = true;
    const api = show(botsView({ bots: [reviewerCard()], runs: [] }), {
      'bot:teamWeek': () => {
        if (fail) throw new Error('No connection');
        return {
          did: [
            {
              at: at(9, 0),
              botId: 'pr-reviewer',
              kind: 'reviewed',
              what: `${itemName(prKey(12))}, version 2: Retry uploads`,
              by: 'Anna Peeters',
              url: 'https://ado.example/pr/12',
            },
          ],
          unread: ['failed builds'],
          readAt: at(10, 0),
        };
      },
      'shell:openExternal': () => undefined,
    });
    render(<BotScreen botId="pr-reviewer" />);
    expect(
      await screen.findByText('No runs on this computer yet.'),
    ).toBeVisible();
    expect(callsOf(api.calls, 'bot:teamWeek')).toEqual([]);
    await click('Whole team');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not ask Azure DevOps what the bot did: No connection',
    );
    fail = false;
    await click('Try again');
    const r = within((await rows())[0]);
    expect(r.getByText('Anna’s computer')).toBeVisible();
    expect(screen.getByText(/Could not read: failed builds\./)).toBeVisible();
    await userEvent.click(r.getByRole('button', { name: /Retry uploads/ }));
    expect(
      api.calls.filter((c) => c.channel === 'shell:openExternal')[0].args,
    ).toEqual(['https://ado.example/pr/12']);
    expect(callsOf(api.calls, 'bot:team')).toEqual([]);
  });

  it('are read again when the view says something else, not for every event of the bots', async () => {
    let view = botsView();
    const api = show(view, {
      'bot:get': () => structuredClone(view),
      'bot:runs': () => ({ rows: [botRow()], more: false }),
    });
    const asks = (channel: string) =>
      api.calls.filter((c) => c.channel === channel).length;
    render(<BotScreen botId="triage" />);
    await rows();
    expect(asks('bot:runs')).toBe(1);
    const gets = asks('bot:get');
    act(() => api.emit('bot:changed', {}));
    await waitFor(() => expect(asks('bot:get')).toBe(gets + 1));
    await act(async () => undefined);
    expect(asks('bot:runs')).toBe(1);
    view = { ...view, runs: [botRow({ id: 'r9' }), ...view.runs] };
    act(() => api.emit('bot:changed', {}));
    await waitFor(() => expect(asks('bot:runs')).toBe(2));
  });

  it('runs that cannot be read say so, with another try', async () => {
    let fail = true;
    show(botsView(), {
      'bot:runs': () => {
        if (fail) throw new Error('The file is locked');
        return { rows: [botRow()], more: false };
      },
    });
    render(<BotScreen botId="triage" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The runs could not be read: The file is locked',
    );
    fail = false;
    await click('Try again');
    expect(await rows()).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('what waits for a person', () => {
  it('the Brain keeper: its proposals, what the team answered, and no try', async () => {
    show(
      botsView({
        bots: [botCard(), keeperCard()],
        proposals: [keeperProposal()],
        fixes: [fixCard()],
      }),
    );
    const first = render(<BotScreen botId="keeper" />);
    const needs = await region('Needs you');
    expect(needs.getByText(/1 change proposed for the brain/)).toBeVisible();
    const answers = await region('What the team answered');
    expect(answers.getByText('3 accepted')).toBeVisible();
    expect(answers.getByText('1 declined')).toBeVisible();
    expect(
      answers.getByText(/7 closed items checked, 2 proposed, 1 asked, 4 alr/),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Try it/ })).toBeNull();
    noOwnWords();
    first.unmount();
    render(<BotScreen botId="triage" />);
    await screen.findByRole('region', { name: 'Figures' });
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('a fix waits on the page of the bot that made it', async () => {
    show(botsView({ bots: [fixerCard()], fixes: [fixCard()] }));
    render(<BotScreen botId="ci-fixer" />);
    expect(
      (await region('Needs you')).getByText(/a fix is ready/),
    ).toBeVisible();
  });
});

describe('what it may do', () => {
  const may = async (card: BotCard, over: Partial<BotsView> = {}) => {
    show(botsView({ bots: [card], ...over }));
    const r = render(<BotScreen botId={card.bot.id} tab="may" />);
    await screen.findByRole('region', { name: 'It may read' });
    return r;
  };
  const says = (part: string, ...words: (string | RegExp)[]) => {
    const p = within(screen.getByRole('region', { name: part }));
    for (const w of words) expect(p.getByText(w)).toBeVisible();
  };
  const WHERE = 'When, where and in whose name';

  it('Triage and the Brain keeper', async () => {
    const first = await may(botCard());
    says('It may read', 'The Fenix Logistics brain');
    says('It may write', 'One comment on the work item');
    says(
      'It can never',
      'Change code, fields, state or who it is assigned to',
      'Run commands or use the web',
      'Touch an item it has triaged before',
    );
    says(WHERE, /and the comment says so/);
    noOwnWords();
    first.unmount();
    await may(keeperCard());
    says('It may read', 'The merged pull requests linked to the work item');
    says('It may write', /One proposal or one question/);
    says(WHERE, /closed work item .* has a merged pull request/);
  });

  it('the Implementer: what it takes, its tags by name, and what building adds', async () => {
    const first = await may(implementerCard());
    says(
      'It may',
      /^One comment on the work item with up to five questions/,
      'implementer-checking',
      'implementer-asked',
      'implementer-clear',
      'implementer-working',
      'implementer-check-failed',
      /^Run any command on this computer.*It has a full terminal there/,
      /make a pull request in your name, when you press the button/,
    );
    says(
      'It never',
      'Merges, or pushes to the main branch',
      /^Pushes or opens a pull request by itself/,
      /It is not a locked room/,
    );
    says(
      WHERE,
      /bug, task or issue .* triaged as size S or M, without a high risk/,
      /when somebody replies to its questions/,
      /only when they and the project are private/,
    );
    noOwnWords();
    first.unmount();
    await may(implementerCard(), { provider: 'github' });
    says('It may', /^One comment on the issue/);
    says(WHERE, /the repository of the issue are private/);
  });

  it('a bot made of blocks, from its own blocks', async () => {
    await may(guardCard());
    says(
      'It may write',
      'One comment on the work item',
      'scope-in',
      'scope-out',
      'scope-unclear',
      /A tag so it never reads the same item twice/,
    );
    expect(screen.getByText('(scope-guard-checked)')).toHaveClass('muted');
    expect(
      within(screen.getByRole('region', { name: 'It may read' })).queryByText(
        /repositories/,
      ),
    ).toBeNull();
    says('It can never', 'Check an item it has checked before');
    says(WHERE, /this bot has not read yet/);
  });

  it('a bot on pull requests, on merged ones, and on failed builds', async () => {
    let r = await may(reviewerCard());
    says(
      'It may write',
      'Up to ten comments, each on a line of the change',
      /On a later version, only what is new/,
    );
    says('It can never', 'Approve, reject or vote on the pull request');
    says(WHERE, /It waits until nobody pushed for 10 minutes/);
    r.unmount();
    r = await may(wikiKeeperCard());
    says('It may write', /One change to one page of the project’s wiki/);
    says('It can never', 'Delete, move or rename a page');
    says(WHERE, /Wiki: Read & write, Code: Read & write/);
    r.unmount();
    r = await may(wikiKeeperCard(), { provider: 'github' });
    says(
      'It may read',
      'The pages of the wiki of the pull request’s repository',
    );
    expect(screen.queryByText(/Read & write/)).toBeNull();
    says(WHERE, /is merged, once per pull request/);
    expect(document.body.textContent).not.toMatch(/completed|Abandoned/);
    r.unmount();
    r = await may(reviewerCard(), { provider: 'github' });
    says('It can never', 'Change code, push or merge it');
    r.unmount();
    r = await may(fixerCard(), { provider: 'github' });
    says(WHERE, /with a sign-in that can read builds/);
    expect(screen.queryByText(/Build: Read/)).toBeNull();
    r.unmount();
    await may(fixerCard());
    says(
      'It can never',
      'Push, merge or open a pull request: you do, or you discard',
      /outside the project’s team in Azure DevOps/,
    );
    says(WHERE, /The fix waits on the computer that made it/);
  });

  const removing = async (expected: boolean | Error) => {
    const api = show(botsView(), {
      'bot:remove': () => {
        if (expected instanceof Error) throw expected;
        return { expected };
      },
    });
    render(<BotScreen botId="triage" />);
    await tab('What it may do');
    await click('Remove from the project');
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Remove Triage for the whole team?');
    expect(callsOf(api.calls, 'bot:remove')).toEqual([]);
    return api;
  };

  it('removing asks once more, and leads to the Bots page', async () => {
    const api = await removing(false);
    await click('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await click('Remove from the project');
    await click('Remove for everyone');
    expect(callsOf(api.calls, 'bot:remove')).toEqual([['triage']]);
    await waitFor(() => expect(went()).toEqual({ kind: 'bots' }));
    expect(useStore.getState().notices).toEqual([]);
  });

  it('a bot the project’s page expects: says to untick it there', async () => {
    await removing(true);
    await click('Remove for everyone');
    await waitFor(() => expect(went()).toEqual({ kind: 'bots' }));
    expect(useStore.getState().notices[0].message).toMatch(
      /still expects it: untick it there/,
    );
  });

  it('a refused removal stays, and says why there', async () => {
    await removing(new Error('An ask is already being worked on'));
    await click('Remove for everyone');
    expect(
      (await region('Remove from the project')).getByRole('alert'),
    ).toHaveTextContent('An ask is already being worked on');
    expect(went()).toMatchObject({ kind: 'bot' });
  });
});

describe('the job', () => {
  it('as the team wrote it, and where it is kept', async () => {
    show(
      botsView({
        bots: [
          botCard({
            bot: { ...botCard().bot, job: 'Rate it.\n\n<b>Plainly</b>.' },
          }),
        ],
      }),
    );
    render(<BotScreen botId="triage" tab="job" />);
    // Its blank line kept, and markup in it is text.
    expect(
      await screen.findByText(
        (_, el) => el?.textContent === 'Rate it.\n\n<b>Plainly</b>.',
      ),
    ).toBeVisible();
    expect(screen.getByText('bots/triage.md')).toBeVisible();
    expect(screen.getByText(/last changed by Anna/)).toBeVisible();
    noOwnWords();
  });

  it('is edited in place: another tab keeps what was typed, an empty one is refused here', async () => {
    const api = show(botsView(), { 'bot:saveJob': () => undefined });
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    const field = () => screen.getByRole('textbox');
    expect(field()).toHaveFocus();
    const save = () =>
      screen.getByRole('button', { name: 'Save for the team' });
    expect(save()).toBeDisabled();
    await userEvent.clear(field());
    await userEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The job cannot be empty',
    );
    expect(callsOf(api.calls, 'bot:saveJob')).toEqual([]);
    await userEvent.type(field(), 'Rate every item. Be brief.');
    await tab('Overview');
    await tab('The job');
    expect(field()).toHaveValue('Rate every item. Be brief.');
    await userEvent.click(save());
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:saveJob')).toEqual([
        ['triage', 'Rate every item. Be brief.', botCard().bot.job],
      ]),
    );
    // The field is gone; the box to ask for a change is back in its place.
    expect(field()).toHaveAccessibleName('Ask for a change to this bot');
  });

  it('a job a colleague changed meanwhile is shown beside, and saved over only after it was read', async () => {
    const api = show(botsView(), { 'bot:saveJob': () => undefined });
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    const field = () => screen.getByRole('textbox');
    await userEvent.clear(field());
    await userEvent.type(field(), 'Mine.');
    expect(screen.queryByRole('region', { name: 'The newer job' })).toBeNull();
    const save = () =>
      screen.getByRole('button', { name: 'Save for the team' });
    api.update(
      botsView({
        bots: [botCard({ bot: { ...botCard().bot, job: 'Theirs.' } })],
      }),
    );
    const newer = await region('The newer job');
    expect(newer.getByText('Theirs.')).toBeVisible();
    expect(newer.getByText(/The job changed since you began/)).toBeVisible();
    expect(field()).toHaveValue('Mine.');
    expect(save()).toBeDisabled();
    await userEvent.click(
      newer.getByRole('button', { name: 'I have read it, keep mine' }),
    );
    await userEvent.click(save());
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:saveJob')).toEqual([
        ['triage', 'Mine.', 'Theirs.'],
      ]),
    );
  });

  it('a removal that arrives while the job is edited keeps the text, to copy', async () => {
    const api = show(botsView());
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'Mine.');
    api.update(botsView({ bots: [] }));
    expect(
      await screen.findByText(
        'This bot is not in the project’s brain any more.',
      ),
    ).toBeVisible();
    const kept = await region('What you wrote');
    expect(kept.getByRole('textbox')).toHaveValue('Mine.');
    expect(kept.getByRole('button', { name: 'Copy' })).toBeVisible();
  });

  it('a save refused as gone keeps the text; so does a draft of a page that turns unreadable', async () => {
    const api = show(botsView(), {
      'bot:saveJob': refuse(BOT_REFUSALS.gone),
    });
    const r = render(<BotScreen botId="triage" tab="job" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    await userEvent.type(screen.getByRole('textbox'), ' More.');
    await click('Save for the team');
    api.update(botsView({ bots: [] }));
    expect((await region('What you wrote')).getByRole('textbox')).toHaveValue(
      `${botCard().bot.job} More.`,
    );
    r.unmount();
    const text = { name: 'Triage', job: 'Drafted.' };
    const drafted = show(
      botsView({ bots: [botCard({ draft: { text, base: null, asks: [] } })] }),
    );
    render(<BotScreen botId="triage" />);
    await screen.findByRole('tab', { name: 'The job · your draft' });
    drafted.update(
      botsView({ bots: [], broken: [{ id: 'triage', reason: 'unreadable' }] }),
    );
    expect((await region('What you wrote')).getByRole('textbox')).toHaveValue(
      'Drafted.',
    );
  });

  it('a refused save keeps what was typed', async () => {
    show(botsView(), {
      'bot:saveJob': refuse('This project has no brain yet'),
    });
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    await userEvent.type(screen.getByRole('textbox'), ' More.');
    await click('Save for the team');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project has no brain yet',
    );
    expect(screen.getByRole('textbox')).toHaveValue(
      `${botCard().bot.job} More.`,
    );
  });
});

describe('asking for a change to a bot', () => {
  const JOB = 'Rate every new item.\n\nBe brief.';
  const card = (over: Parameters<typeof botCard>[0] = {}) =>
    botCard({ bot: { ...botCard().bot, job: JOB }, ...over });
  const asked = (over: Partial<BotAskRow> = {}): BotAskRow => ({
    id: 'a1',
    at: at(9, 0),
    ask: 'Name the customer',
    quote: null,
    outcome: 'changed',
    note: 'Added a line about the customer.',
    before: { name: 'Triage', job: JOB },
    after: { name: 'Triage', job: `${JOB}\n\nName the customer.` },
    tookMs: 12_000,
    ...over,
  });
  const PAGE = { name: 'Triage', job: JOB };
  const drafted = (
    asks: BotAskRow[] = [asked()],
    text = asks.at(-1)?.after,
    base = PAGE,
  ) =>
    botsView({
      bots: [
        card({
          draft: { text: text ?? null, base: text ? base : null, asks },
        }),
      ],
    });
  const none = { 'bot:ask': () => undefined } satisfies Extra;
  const box = () =>
    screen.getByRole('textbox', { name: 'Ask for a change to this bot' });

  it('a bot nobody asked about: the job, the box, and no draft', async () => {
    const api = show(botsView({ bots: [card()] }), none);
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.type(
      await screen.findByRole('textbox'),
      'Name the customer{Enter}',
    );
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:ask')).toEqual([
        ['triage', 'Name the customer', null],
      ]),
    );
    expect(box()).toHaveValue('');
    expect(screen.queryByLabelText('Your draft')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit the job' })).toBeVisible();
  });

  it('a refusal stays on the page with what was typed', async () => {
    show(botsView({ bots: [card()] }), {
      'bot:ask': () => {
        throw new Error('An ask is already being worked on');
      },
    });
    render(<BotScreen botId="triage" tab="job" />);
    await userEvent.type(await screen.findByRole('textbox'), 'Shorter{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An ask is already being worked on',
    );
    expect(box()).toHaveValue('Shorter');
  });

  it('without a model for this bot the box is off and says to choose an agent', async () => {
    const untested = { ...botsView().settings, testedModel: null };
    show(botsView({ bots: [card()], settings: untested }));
    const { unmount } = render(<BotScreen botId="triage" tab="job" />);
    expect(await screen.findByRole('textbox')).toBeDisabled();
    expect(
      screen.getByText('An ask needs an agent: choose one for this bot first'),
    ).toBeVisible();
    unmount();
    // Its own model is enough, whatever the default is.
    show(
      botsView({
        bots: [
          card({ agent: { own: MODEL, model: MODEL } }),
          keeperCard({ agent: { own: null, model: null } }),
        ],
        settings: untested,
      }),
    );
    render(<BotScreen botId="triage" tab="job" />);
    expect(await screen.findByRole('textbox')).toBeEnabled();
  });

  it('a draft shows over the job as what would change, with the ways out', async () => {
    const api = show(drafted(), {
      'bot:draftSave': () => undefined,
      'bot:draftDrop': () => undefined,
    });
    render(<BotScreen botId="triage" tab="job" />);
    const diff = await screen.findByLabelText('The draft');
    expect(diff.querySelector('ins')).toHaveTextContent('Name the customer.');
    expect(diff.querySelector('del')).toBeNull();
    expect(diff).toHaveTextContent('Rate every new item.');
    expect(screen.getByText('Your draft of the job')).toBeVisible();
    // A draft is changed by asking, not by hand beside it.
    expect(screen.queryByRole('button', { name: 'Edit the job' })).toBeNull();
    const bar = within(screen.getByLabelText('Your draft'));
    expect(bar.queryByText(/The team changed this bot/)).toBeNull();
    await userEvent.click(
      bar.getByRole('button', { name: 'Save for the team' }),
    );
    await userEvent.click(bar.getByRole('button', { name: 'Discard draft' }));
    expect(callsOf(api.calls, 'bot:draftSave')).toEqual([['triage']]);
    expect(callsOf(api.calls, 'bot:draftDrop')).toEqual([['triage']]);
    await userEvent.click(bar.getByRole('button', { name: 'Try it first' }));
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage', draft: true });
  });

  it('a draft is marked on the tab and said on the overview, which leads to it; Try says it is the team’s bot', async () => {
    show(drafted());
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByRole('tab', { name: 'The job · your draft' }),
    ).toBeVisible();
    const line = await region('Your draft');
    expect(
      line.getByText(/You have a draft of this bot that is not saved/),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try it now' })).toBeNull();
    await click('Try the team’s bot');
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage' });
    await userEvent.click(
      line.getByRole('button', { name: 'Go to your draft' }),
    );
    expect(screen.getByRole('button', { name: 'Try it first' })).toBeVisible();
  });

  it('an ask that is going is marked and said there too', async () => {
    const asking = {
      botId: 'triage',
      ask: 'Shorter',
      quote: null,
      startedAt: 1,
      waits: false,
    };
    show(botsView({ bots: [card()], asking }));
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(
      await screen.findByRole('tab', { name: 'The job · your ask' }),
    ).toBeVisible();
    const line = await region('Your ask');
    expect(line.getByText(/Shellie is working on your ask/)).toHaveTextContent(
      '“Shorter”',
    );
    await userEvent.click(line.getByRole('button', { name: 'Go to your ask' }));
    expect(screen.getByRole('button', { name: 'Stop' })).toBeVisible();
    unmount();
    // Of another bot: nothing here.
    show(botsView({ bots: [card()], asking: { ...asking, botId: 'other' } }));
    render(<BotScreen botId="triage" />);
    expect(await screen.findByRole('tab', { name: 'The job' })).toBeVisible();
  });

  it('a new name shows as one, and a keeper’s draft has no try', async () => {
    const k = keeperCard();
    show(
      botsView({
        bots: [
          {
            ...k,
            draft: {
              text: { name: 'Librarian', job: k.bot.job },
              base: { name: k.bot.name, job: k.bot.job },
              asks: [
                asked({
                  before: { name: k.bot.name, job: k.bot.job },
                  after: { name: 'Librarian', job: k.bot.job },
                }),
              ],
            },
          },
        ],
      }),
    );
    render(<BotScreen botId="keeper" tab="job" />);
    const name = (await screen.findByText('Name:')).parentElement!;
    expect(name.querySelector('del')).toHaveTextContent('Brain keeper');
    expect(name.querySelector('ins')).toHaveTextContent('Librarian');
    expect(screen.queryByRole('button', { name: 'Try it first' })).toBeNull();
  });

  it('says when the team changed the bot under the draft', async () => {
    // The draft began on another text than the page has now; the rows kept say nothing about it.
    show(drafted([asked()], asked().after, { name: 'Triage', job: 'Older.' }));
    render(<BotScreen botId="triage" tab="job" />);
    expect(
      await screen.findByText(/The team changed this bot since you started/),
    ).toBeVisible();
  });

  it('lists what was asked, with Undo on the newest change and Redo on what was taken back', async () => {
    const api = show(
      drafted(
        [
          asked({ id: 'a1', ask: 'One' }),
          asked({
            id: 'a2',
            ask: 'What does it do?',
            outcome: 'answer',
            note: 'It rates.',
            before: undefined,
            after: undefined,
          }),
          asked({ id: 'a3', ask: 'Three', undone: true }),
        ],
        asked().after,
      ),
      { 'bot:askUndo': () => undefined, 'bot:askRedo': () => undefined },
    );
    render(<BotScreen botId="triage" tab="job" />);
    const rows = (await screen.findAllByRole('listitem')).filter((li) =>
      li.classList.contains('bot-ask-row'),
    );
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Changed · 12 s')).toBeVisible();
    expect(within(rows[1]).getByText('It rates.')).toBeVisible();
    // An answer that changed nothing does not read like a change.
    expect(within(rows[1]).getByText(/^Not changed/)).toBeVisible();
    expect(within(rows[1]).queryByRole('button')).toBeNull();
    expect(within(rows[2]).getByText('Taken back · 12 s')).toBeVisible();
    await userEvent.click(
      within(rows[0]).getByRole('button', { name: 'Undo' }),
    );
    await userEvent.click(
      within(rows[2]).getByRole('button', { name: 'Redo' }),
    );
    expect(callsOf(api.calls, 'bot:askUndo')).toEqual([['triage']]);
    expect(callsOf(api.calls, 'bot:askRedo')).toEqual([['triage']]);
  });

  it('keeps earlier asks folded and what was saved for the team without Undo', async () => {
    show(
      botsView({
        bots: [
          card({
            draft: {
              text: null,
              base: null,
              asks: ['One', 'Two', 'Three', 'Four'].map((ask, i) =>
                asked({ id: `a${i}`, ask, saved: true }),
              ),
            },
          }),
        ],
      }),
    );
    render(<BotScreen botId="triage" tab="job" />);
    expect(await screen.findByText('Four')).toBeVisible();
    expect(screen.queryByText('One')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(
      screen.getAllByText('Changed · saved for the team · 12 s'),
    ).toHaveLength(3);
    await click('Earlier asks (1)');
    expect(screen.getByText('One')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit the job' })).toBeVisible();
  });

  it('an ask being worked on can be stopped, and nothing else can be done to the draft', async () => {
    const api = show(
      {
        ...drafted(),
        asking: {
          botId: 'triage',
          ask: 'Shorter',
          quote: null,
          startedAt: Date.now() - 5000,
          waits: false,
        },
      },
      { 'bot:askStop': () => undefined },
    );
    render(<BotScreen botId="triage" tab="job" />);
    expect(await screen.findByText('Shorter')).toBeVisible();
    expect(
      within(
        screen.getByRole('region', { name: 'Ask for a change' }),
      ).getByRole('status'),
    ).toHaveTextContent('Working');
    expect(
      screen.getByRole('button', { name: 'Save for the team' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Discard draft' }),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.getByText('This one is being worked on')).toBeVisible();
    await click('Stop');
    expect(callsOf(api.calls, 'bot:askStop')).toEqual([[]]);
  });

  it('an ask that waits for a run says so, and another bot’s ask closes the box', async () => {
    const asking = {
      botId: 'triage',
      ask: 'Shorter',
      quote: null,
      startedAt: Date.now(),
      waits: true,
    };
    show(botsView({ bots: [card(), keeperCard()], asking }));
    const { unmount } = render(<BotScreen botId="triage" tab="job" />);
    expect(
      await screen.findByText('Waits for the run that is going'),
    ).toBeVisible();
    unmount();
    render(<BotScreen botId="keeper" tab="job" />);
    expect(await screen.findByRole('textbox')).toBeDisabled();
    expect(screen.getByText('Another bot is being changed now')).toBeVisible();
  });

  it('an ask that failed or was stopped is offered again', async () => {
    const api = show(
      drafted(
        [
          asked({
            id: 'f',
            ask: 'Shorter',
            quote: 'Be brief.',
            outcome: 'failed',
            note: 'Claude Code went quiet',
            before: undefined,
            after: undefined,
          }),
        ],
        undefined,
      ),
      none,
    );
    const { unmount } = render(<BotScreen botId="triage" tab="job" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not finish. Claude Code went quiet',
    );
    // What is being typed for the next ask is left alone by the retry.
    await userEvent.type(box(), 'Another thing');
    await click('Try again');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:ask')).toEqual([
        ['triage', 'Shorter', 'Be brief.'],
      ]),
    );
    expect(box()).toHaveValue('Another thing');
    unmount();
    show(
      drafted(
        [
          asked({
            outcome: 'stopped',
            note: '',
            tookMs: null,
            before: undefined,
            after: undefined,
          }),
        ],
        undefined,
      ),
    );
    render(<BotScreen botId="triage" tab="job" />);
    expect(
      await screen.findByText('Stopped. Nothing was changed.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeVisible();
  });

  it('a draft that changes what the bot is made of says so, and what gives it more', async () => {
    const card = guardCard();
    const blocks = card.bot.blocks!;
    const text = (over: Partial<typeof blocks>) => ({
      name: card.bot.name,
      job: card.bot.job,
      blocks: { ...blocks, ...over },
    });
    show(
      botsView({
        bots: [
          botCard(),
          guardCard({
            draft: {
              text: text({
                reads: ['brain', 'work-items', 'repos'],
                tags: ['scope-in', 'scope-out'],
              }),
              base: text({}),
              asks: [],
            },
          }),
        ],
      }),
    );
    render(<BotScreen botId="scope-guard" tab="job" />);
    const changes = within(
      await screen.findByLabelText('What the draft changes of the bot'),
    );
    expect(changes.getByText('May read the repositories')).toHaveClass(
      'is-more',
    );
    expect(
      changes.getByText('No longer sets the tag scope-unclear'),
    ).not.toHaveClass('is-more');
    expect(
      changes.getByText(
        'This gives the bot more. Every colleague is asked for their OK again before it runs for them.',
      ),
    ).toHaveClass('bot-block-more');
  });

  it('a draft that only takes away asks for the OK again too, without the warning', async () => {
    const card = guardCard();
    const text = (tags: string[]) => ({
      name: card.bot.name,
      job: card.bot.job,
      blocks: { ...card.bot.blocks!, tags },
    });
    show(
      botsView({
        bots: [
          guardCard({
            draft: {
              text: text(['scope-in', 'scope-out']),
              base: text(card.bot.blocks!.tags),
              asks: [],
            },
          }),
        ],
      }),
    );
    render(<BotScreen botId="scope-guard" tab="job" />);
    expect(
      await screen.findByText('No longer sets the tag scope-unclear'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Every colleague is asked for their OK again before it runs for them.',
      ),
    ).not.toHaveClass('bot-block-more');
    expect(screen.queryByText(/gives the bot more/)).toBeNull();
  });
});

describe('the Implementer', () => {
  const bot = { ...implementerCard().bot, shadow: true };
  const waits = botRow({
    id: 'im1',
    botId: 'implementer',
    outcome: 'tried',
    shadow: true,
    implement: implementSaid({ asked: false }),
  });

  it('says what it does, why it does not look, and what waits', async () => {
    show(
      botsView({
        bots: [
          implementerCard({
            bot,
            lookFailed:
              'The project is public, so anyone could give this bot work. It does not run here.',
          }),
        ],
        asks: [waits],
      }),
    );
    render(<BotScreen botId="implementer" />);
    expect(
      await screen.findByText(
        /^Takes each small.*You open the pull request\.$/,
      ),
    ).toBeVisible();
    expect(
      (await stands()).getByText(/The project is public, so anyone could/),
    ).toBeVisible();
    expect(
      (await region('Needs you')).getByText(/it would ask two questions on/),
    ).toBeVisible();
  });

  it('its questions do not wait on another bot’s page', async () => {
    show(
      botsView({ bots: [botCard(), implementerCard({ bot })], asks: [waits] }),
    );
    render(<BotScreen botId="triage" />);
    await region('How it works');
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  describe('where it can build', () => {
    const settings = (grant: string, model: string) => ({
      ...botsView().settings,
      enabled: true,
      model,
      testedModel: model,
      accepted: { implementer: grant },
      acceptedSince: { implementer: bot.since },
    });
    const at = (
      over: Partial<BotsView> = {},
      model = 'claude-code:sonnet',
      grant = botGrant(bot),
    ) =>
      show(
        botsView({
          bots: [
            implementerCard({
              bot,
            }),
          ],
          settings: settings(grant, model),
          building: sampleBuilding(),
          ...over,
        }),
        {
          'bot:accept': () => ({ ok: true }) as never,
          'bot:buildLimitOf': () => ({ ok: true }) as never,
          'bot:tidyOf': () => undefined,
        },
      );
    const asks = () =>
      screen.findByRole('heading', {
        name: 'Allow Implementer on this computer?',
      });

    it('asks for the OK again, says what is new, and goes on beside it', async () => {
      const api = at({}, undefined, GRANT_BEFORE_BUILDS);
      render(<BotScreen botId="implementer" />);
      expect(await asks()).toBeVisible();
      const may = await region('New: what it may do');
      expect(may.getAllByRole('listitem').map((x) => x.textContent)).toEqual(
        BUILD_MAY,
      );
      expect((await region('It never')).getAllByRole('listitem')).toHaveLength(
        4,
      );
      expect(
        (await stands()).getByText(
          /It builds nothing here until you allow that/,
        ),
      ).toBeVisible();
      const yes = screen.getByRole('button', {
        name: 'Allow on this computer',
      });
      expect(yes).toBeDisabled();
      await userEvent.click(
        screen.getByRole('checkbox', { name: /I have read/ }),
      );
      await userEvent.click(yes);
      expect(callsOf(api.calls, 'bot:accept')).toEqual([
        ['implementer', botSeen(bot)],
      ]);
    });

    it('says that it now uses other systems, to who let it build before', async () => {
      at({}, undefined, GRANT_BEFORE_SERVERS);
      render(<BotScreen botId="implementer" />);
      await asks();
      expect(
        screen.getByText(
          /It now also uses other systems and your MCP servers, as you do/,
        ),
      ).toBeVisible();
      expect(screen.queryByText(/It can now build as well/)).toBeNull();
    });

    it('"Not now" changes nothing, and the way back is there', async () => {
      const api = at({}, undefined, GRANT_BEFORE_BUILDS);
      render(<BotScreen botId="implementer" />);
      await asks();
      await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
      expect(
        screen.queryByRole('checkbox', { name: /I have read/ }),
      ).toBeNull();
      expect(callsOf(api.calls, 'bot:botOff')).toEqual([]);
      await userEvent.click(
        screen.getByRole('button', { name: 'Read what is new' }),
      );
      expect(await asks()).toBeVisible();
    });

    it('does not ask where this Shellie builds nothing', async () => {
      at({ building: null }, undefined, GRANT_BEFORE_BUILDS);
      render(<BotScreen botId="implementer" />);
      await region('How it works');
      expect(
        screen.queryByRole('checkbox', { name: /I have read/ }),
      ).toBeNull();
    });

    it('does not ask after the OK, and says what it does while it practises', async () => {
      at();
      render(<BotScreen botId="implementer" />);
      expect(
        (await stands()).getByText(
          /builds one of the clear ones a day at most/,
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole('checkbox', { name: /I have read/ }),
      ).toBeNull();
    });

    it('with an OpenCode that cannot build says why, and what to do', async () => {
      at(
        {
          building: sampleBuilding([], {
            opencode: 'OpenCode is not on this computer.',
          }),
        },
        'opencode/some-model',
      );
      render(<BotScreen botId="implementer" />);
      const s = await stands();
      expect(
        s.getByText(/^OpenCode is not on this computer\..*Choose Claude Code/),
      ).toBeVisible();
      expect(s.getByRole('button', { name: 'Choose an agent' })).toBeVisible();
      expect(s.queryByText(/builds one of the clear ones/)).toBeNull();
    });

    it('asks again when an OK for Claude Code has to cover OpenCode, and says what is weaker', async () => {
      const api = at({}, 'lab/some-model');
      render(<BotScreen botId="implementer" />);
      expect(await asks()).toBeVisible();
      expect(
        screen.getByText(/You allowed it to build with Claude Code/),
      ).toBeVisible();
      expect(
        (await region('It never')).getByText(
          /a command or a script can still read one/,
        ),
      ).toBeVisible();
      await userEvent.click(
        screen.getByRole('checkbox', { name: /I have read/ }),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Allow on this computer' }),
      );
      expect(callsOf(api.calls, 'bot:accept')).toEqual([
        ['implementer', botSeen(bot, 'lab/some-model')],
      ]);
    });

    it('does not ask again with an OK for OpenCode, and says nothing of it for Claude Code', async () => {
      at({}, 'lab/some-model', botGrant(bot, 'lab/some-model'));
      render(<BotScreen botId="implementer" />);
      expect(
        (await stands()).getByText(
          /builds one of the clear ones a day at most/,
        ),
      ).toBeVisible();
      cleanup();
      at({}, undefined, GRANT_BEFORE_BUILDS);
      render(<BotScreen botId="implementer" />);
      await asks();
      expect(screen.queryByText(/a command or a script/)).toBeNull();
    });

    it('says the limit for its builds', async () => {
      at();
      render(<BotScreen botId="implementer" />);
      expect(
        await screen.findByText('1 900 000 of 20 000 000 tokens used today'),
      ).toBeVisible();
    });

    it('says why nothing is built when the builds could not be read, and asks no OK', async () => {
      at(
        {
          building: {
            ...sampleBuilding(),
            limits: {},
            unread: 'What was built on this computer could not be read.',
          },
        },
        undefined,
        GRANT_BEFORE_BUILDS,
      );
      render(<BotScreen botId="implementer" />);
      expect(
        (await stands()).getByText(
          /^What was built on this computer could not/,
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole('checkbox', { name: /I have read/ }),
      ).toBeNull();
    });

    it('explains how it builds, in six steps', async () => {
      at();
      render(<BotScreen botId="implementer" />);
      const how = await region('How it builds');
      expect(how.getAllByRole('listitem')).toHaveLength(6);
      expect(
        how.getByText(/not billed until the result is used/),
      ).toBeVisible();
      expect(how.getByText(/hand it back/)).toHaveTextContent(
        /Take over stops the bot and opens its conversation in a terminal/,
      );
    });

    it('has a tick to tidy up before the review, off, for the whole team', async () => {
      const api = at();
      render(<BotScreen botId="implementer" />);
      const tick = await screen.findByRole('checkbox', {
        name: 'Tidy up the change before the review',
      });
      expect(tick).not.toBeChecked();
      expect(
        screen.queryByText(/Then the agent goes over its change/),
      ).toBeNull();
      await userEvent.click(tick);
      expect(tick).toBeChecked();
      expect(callsOf(api.calls, 'bot:tidyOf')).toEqual([['implementer', true]]);
      await userEvent.click(
        screen.getByRole('button', { name: 'See or change what it does' }),
      );
      expect(useStore.getState().screen).toMatchObject({
        kind: 'brain',
        brainId: 'b1',
        focus: 'ways',
      });
    });

    it('says in how it builds that the agent tidies up, once that is on', async () => {
      at({ beforeReview: ['a change is ready for review'] });
      render(<BotScreen botId="implementer" />);
      const how = await region('How it builds');
      expect(how.getAllByRole('listitem')).toHaveLength(6);
      expect(
        how.getByText(/Then the agent goes over its change once/),
      ).toBeVisible();
    });

    it('a build that waits for the person is a row that opens its page', async () => {
      const b = sampleBuild('stuck');
      at({ builds: [b] });
      render(<BotScreen botId="implementer" />);
      const needs = await region('Needs you');
      expect(needs.getByText(/^Implementer · stuck on/)).toBeVisible();
      await userEvent.click(needs.getByRole('button'));
      expect(useStore.getState().screen).toMatchObject({
        kind: 'bot-run',
        runId: b.runId,
      });
    });
  });
});
