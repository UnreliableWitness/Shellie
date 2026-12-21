import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  botDoes,
  botGrant,
  botSeen,
  defaultBots,
  NEW_BOT,
  readyBot,
} from '../../shared/bots';
import type { BotAskRow } from '../../shared/botAsk';
import type {
  BotPick,
  BotsView,
  BotTeam,
  BotTeamWeek,
} from '../../shared/botView';
import { buildKey } from '../../shared/botFix';
import { prKey } from '../../shared/botPr';
import { NEWER_DONE, NEWER_GOING } from '../../shared/botRetry';
import { useStore } from '../store';
import {
  botCard,
  botRow,
  botRun,
  reviewerCard,
  wikiKeeperCard,
  fixerCard,
  fixCard,
  botFix,
  FIX_DIFF,
  botsOff,
  botsView,
  botTeam,
  keeperCard,
  keeperProposal,
  keeperQuestion,
  MODEL,
  guardCard,
} from '../test-helpers/botFixtures';
import { navMark } from '../components/bots/botWords';
import { installFakeApi } from '../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../test-helpers/project';
import { BotMakeScreen } from './BotMakeScreen';
import { BotRunScreen } from './BotRunScreen';
import { BotScreen } from './BotScreen';
import { BotSetupScreen } from './BotSetupScreen';
import { BotsScreen, weekDays } from './BotsScreen';
import { BotTryScreen, pickNote } from './BotTryScreen';
import { BotTeamWeekScreen } from './BotTeamWeekScreen';
import { BotsBand } from './project/BotsBand';

const P = PROJECT_ID;
const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();

beforeEach(() => {
  useStore.setState({ screen: { kind: 'bots' }, previous: null, notices: [] });
  activateProject();
});

type Extra = Parameters<typeof installFakeApi>[0];
const open = (
  view: BotsView,
  team: BotTeam | Error = botTeam(),
  extra: Extra = {},
) =>
  installFakeApi({
    'bot:get': () => view,
    'bot:team': () => {
      if (team instanceof Error) throw team;
      return team;
    },
    ...extra,
  });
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

describe('the Bots band on the project page', () => {
  const band = () => render(<BotsBand connection={activateProject()} />);

  it('a project without a brain: a bot needs one, and Azure DevOps is not asked', async () => {
    const api = open(botsOff({ brain: null, bots: [] }));
    band();
    expect(await screen.findByText('A bot needs a brain.')).toBeVisible();
    await click('New brain');
    expect(went()).toMatchObject({ kind: 'settings', connectionId: P });
    expect(api.calls.some((c) => c.channel === 'bot:team')).toBe(false);
    expect(
      screen.queryByRole('button', { name: 'All bots and runs' }),
    ).toBeNull();
  });

  it('no bots yet: adds the Triage bot', async () => {
    const api = open(botsOff({ bots: [] }), botTeam(), {
      'bot:add': () => undefined,
    });
    band();
    expect(
      await screen.findByText('Fenix Logistics has no bots yet'),
    ).toBeVisible();
    await click('Add the Triage bot');
    expect(callsOf(api.calls, 'bot:add')).toEqual([[]]);
  });

  it('a bot that does not run here: its tile, and the way to switch on', async () => {
    open(botsOff());
    band();
    expect(await screen.findByText('Triage')).toBeVisible();
    expect(screen.getByText('Not on here')).toBeVisible();
    expect(
      screen.getByText('This computer does not run the project’s bots.'),
    ).toBeVisible();
    await click('Let this computer run them');
    expect(went()).toEqual({ kind: 'bot-setup' });
  });

  it('each bot shows its own description, not Triage’s', async () => {
    open(
      botsView({
        bots: [
          botCard(),
          keeperCard(),
          botCard({
            bot: {
              id: 'late',
              name: 'Late reminder',
              kind: 'custom',
              since: '2026-12-03T09:00:00.000Z',
              blocks: {
                starts: 'new-work-item',
                reads: ['work-items'],
                writes: ['comment'],
                tags: [],
                creature: 'angler',
              },
              job: 'Remind the owner of a work item that waits too long.\n\nMore words.',
            },
          }),
        ],
      }),
    );
    band();
    // The same words as the Bots page: the ready-made bots' `does` line, a custom bot's first sentence.
    expect(await screen.findByText(botDoes(botCard().bot))).toBeVisible();
    expect(screen.getByText(botDoes(keeperCard().bot))).toBeVisible();
    expect(
      screen.getByText('Remind the owner of a work item that waits too long.'),
    ).toBeVisible();
    expect(screen.queryByText(/^Rate every new work item/)).toBeNull();
  });

  it('a bot that runs here: chip, week, Open, Try it, and who is working', async () => {
    open(
      botsView(),
      botTeam({
        claims: [
          { itemId: 418, title: 'x', by: 'Anna Peeters', since: at(9, 41) },
        ],
      }),
    );
    band();
    expect(await screen.findByText('On here')).toBeVisible();
    expect(
      screen.getByText(
        '5 items triaged this week on this computer · 1 rated high risk · 31k tokens · €0.12',
      ),
    ).toBeVisible();
    expect(
      await screen.findByText('Anna’s computer is triaging #418'),
    ).toBeVisible();
    await click('Try it');
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage' });
    await click('Open');
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    await click('All bots and runs');
    expect(went()).toEqual({ kind: 'bots' });
  });

  it('says so when the bots cannot be read', async () => {
    installFakeApi({
      'bot:get': () => {
        throw new Error('no');
      },
    });
    band();
    expect(
      await screen.findByText('The project’s bots could not be read.'),
    ).toBeVisible();
  });
});

describe('a GitHub project', () => {
  const github = () => {
    const c = {
      ...activateProject(),
      organizationUrl: 'https://github.com/acme',
      provider: 'github' as const,
    };
    useStore.setState({ connections: [c] });
    return c;
  };
  it('the Wiki keeper’s page names the wiki of the pull request’s repository, and no Azure DevOps scopes', async () => {
    github();
    open(botsView({ bots: [wikiKeeperCard()], provider: 'github' }));
    render(<BotScreen botId="wiki-keeper" />);
    expect(
      await screen.findByText(
        'The pages of the wiki of the pull request’s repository',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/One change to one page of the wiki of the pull/),
    ).toBeVisible();
    expect(screen.queryByText(/Read & write/)).toBeNull();
  });

  it('tries an issue of one repository: the repository goes with it', async () => {
    github();
    const picks0: BotPick = {
      id: 0,
      title: '',
      type: 'Issue',
      state: 'new',
      changedAt: at(8, 0),
      by: null,
      size: null,
      risk: null,
    };
    const api = open(botsView(), botTeam(), {
      'bot:items': () => [
        { ...picks0, id: 3, repo: 'web', title: 'Web three' },
        { ...picks0, id: 3, repo: 'api', title: 'Api three' },
      ],
      'bot:try': () => ({ queued: false }),
    });
    render(<BotTryScreen botId="triage" />);
    const list = await screen.findByRole('radiogroup', { name: 'Issues' });
    expect(
      screen.getByText(/Nothing reaches GitHub unless you post it/),
    ).toBeVisible();
    const radios = within(list).getAllByRole('radio');
    expect(radios[0]).toBeChecked();
    await userEvent.click(radios[1]);
    expect(radios[0]).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: 'Run Triage on api#3' }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /^Run / }));
    expect(callsOf(api.calls, 'bot:try')).toEqual([
      ['triage', 3, undefined, 'api'],
    ]);
  });

  it('says GitHub and issue, and names the repository of each run', async () => {
    github();
    open(
      botsView({
        provider: 'github',
        runs: [
          botRow({ id: 'a', itemId: 3, repo: 'web', itemTitle: 'Web three' }),
          botRow({ id: 'b', itemId: 3, repo: 'api', itemTitle: 'Api three' }),
        ],
      }),
      new Error('offline'),
    );
    render(<BotsScreen />);
    expect(await screen.findByText('web#3')).toBeVisible();
    expect(screen.getByText('api#3')).toBeVisible();
    expect(
      screen.getByText(/Could not ask GitHub what your colleagues/),
    ).toBeVisible();
  });
});

describe('the Bots page', () => {
  it('the four facts, nothing waiting, the bot and the runs of every computer', async () => {
    open(
      botsView({
        runs: [
          botRow({ startedAt: at(9, 11), endedAt: at(9, 12) }),
          botRow({
            id: 'r0',
            itemId: 413,
            itemTitle: 'Show the export size',
            outcome: 'failed',
            reason: 'Could not post the comment',
            size: null,
            risk: null,
            startedAt: at(8, 0),
            endedAt: at(8, 1),
          }),
        ],
      }),
      botTeam({
        claims: [
          {
            itemId: 418,
            title: 'Export fails',
            by: 'Anna Peeters',
            since: at(9, 41),
          },
        ],
        triaged: [
          {
            itemId: 415,
            title: 'Retry export uploads on a 503',
            by: 'Bram Claes',
            at: at(7, 0),
            size: 's',
            risk: 'low',
          },
          // This computer's own run, as Azure DevOps has it: shown once.
          {
            itemId: 417,
            title: 'Rotate',
            by: 'Dries Hoebeke',
            at: at(9, 12),
            size: 'm',
            risk: 'high',
          },
        ],
      }),
    );
    render(<BotsScreen />);
    const now = await screen.findByRole('region', { name: 'Now' });
    expect(
      within(now).getByText('Takes work while Shellie is open'),
    ).toBeVisible();
    expect(
      within(now).getByText('41 200 of 500 000 tokens · €0.15'),
    ).toBeVisible();
    expect(within(now).getByText('3 computers take work')).toBeVisible();
    expect(within(now).getByText('you, Anna and Bram')).toBeVisible();
    expect(
      await within(now).findByText('Anna’s computer is triaging #418'),
    ).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Waiting for you' }),
    ).toBeNull();
    // The crew: a card a bot, which opens the bot.
    const crew = screen.getByRole('region', { name: 'The crew' });
    expect(within(crew).getByText('On here')).toBeVisible();
    // Failed and This computer can be picked; one bot needs no chip of its own.
    const show = screen.getByRole('group', { name: 'Show' });
    expect(
      within(show)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'Failed', 'This computer']);

    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(
      rows.map((r) => within(r).getAllByRole('cell')[2].textContent),
    ).toEqual([
      'Anna’s computer',
      'This computer',
      'This computer',
      'Bram’s computer',
    ]);
    expect(within(rows[0]).getByText('Triaging…')).toBeVisible();
    expect(within(rows[1]).getByText('risk-high')).toHaveClass('tag-red');
    expect(within(rows[1]).getByText('9k')).toBeVisible();
    expect(
      within(rows[2]).getByText('Could not post the comment'),
    ).toBeVisible();
    expect(within(rows[3]).getByText('size-s')).toBeVisible();

    await userEvent.click(within(rows[3]).getByRole('button'));
    expect(went()).toEqual({ kind: 'bot-run', itemId: 415 });
    expect(within(rows[2]).getByRole('img', { name: 'Failed' })).toBeVisible();
    expect(within(rows[3]).getByRole('img', { name: 'Posted' })).toBeVisible();
    await userEvent.click(within(rows[1]).getByRole('button'));
    expect(went()).toEqual({ kind: 'bot-run', runId: 'r1' });

    await userEvent.click(within(show).getByRole('button', { name: 'Failed' }));
    expect(
      within(screen.getByRole('table')).getAllByRole('row').slice(1),
    ).toHaveLength(1);
    await userEvent.click(within(crew).getByRole('button', { name: /Triage/ }));
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
  });

  it('gives a failed item to the bots again', async () => {
    const api = open(
      botsView({
        runs: [botRow({ outcome: 'failed', reason: 'No report', itemId: 413 })],
      }),
      botTeam(),
      { 'bot:retry': () => undefined },
    );
    render(<BotsScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    expect(callsOf(api.calls, 'bot:retry')).toEqual([[413, 'triage', null]]);
  });

  it('does not offer Try again on a failed run that a newer one took care of', async () => {
    const failed = { outcome: 'failed' as const, reason: 'No report' };
    open(
      botsView({
        runs: [
          botRow({ id: 'n', itemId: 413 }),
          botRow({ id: 'w', itemId: 413, repo: 'web', ...failed }),
          botRow({ id: 'o', itemId: 413, ...failed }),
          botRow({ id: 'g', itemId: 414, ...failed }),
        ],
        // Working again on 414, before its run has a row.
        running: {
          runId: null,
          botId: 'triage',
          itemId: 414,
          itemTitle: null,
          startedAt: null,
          kind: 'run',
          step: null,
        },
      }),
    );
    render(<BotsScreen />);
    // Only web#413 is left to try.
    expect(
      await screen.findAllByRole('button', { name: 'Try again' }),
    ).toHaveLength(1);
  });

  it('a long title is cut on its own; the number beside it stays whole', async () => {
    const long =
      'Rotate the storage keys without downtime for every customer in the west region';
    open(botsView({ runs: [botRow({ itemId: 388, itemTitle: long })] }));
    render(<BotsScreen />);
    const title = await screen.findByText(long);
    expect(title).toHaveClass('bot-run-title');
    expect(title.closest('button')).toHaveAttribute('title', long);
    expect(within(title.closest('button')!).getByText('#388')).not.toHaveClass(
      'bot-run-title',
    );
  });

  it('a failed build has no Try again: the build stays marked, a try is the way', async () => {
    open(
      botsView({
        bots: [fixerCard()],
        runs: [
          botRow({
            outcome: 'failed',
            reason: 'The bot handed back no report',
            itemId: buildKey(31),
            botId: 'ci-fixer',
          }),
        ],
      }),
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText('The bot handed back no report'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('Azure DevOps cannot be asked: this computer’s runs and one quiet line', async () => {
    open(botsView(), new Error('offline'));
    render(<BotsScreen />);
    expect(
      await screen.findByText(
        'Could not ask Azure DevOps what your colleagues’ computers did. These are this computer’s runs.',
      ),
    ).toBeVisible();
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('at this computer’s limit for all projects: one line in the strip, and the tile shows both limits', async () => {
    open(
      botsView({
        wait: 'computer-limit',
        computer: { tokens: 1_004_000, perDay: 1_000_000 },
      }),
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText(
        'This computer reached its daily limit for all projects. The bots start again tomorrow.',
      ),
    ).toBeVisible();
    expect(screen.getByText('41 200 of 500 000 tokens · €0.15')).toBeVisible();
    expect(
      screen.getByText(
        'all projects on this computer: 1 004 000 of 1 000 000 tokens',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Change the limit' }),
    ).toBeVisible();
  });

  it('pauses for the whole team, quietly beside the pause here, with a reason in a line', async () => {
    const api = open(botsView(), botTeam(), {
      'bot:teamPause': () => undefined,
    });
    render(<BotsScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Pause for the whole team…' }),
    );
    const why = screen.getByRole('textbox', {
      name: 'Why, in a line, if you like. Your colleagues see it.',
    });
    await userEvent.type(why, 'The reviewer posts twice');
    await click('Pause for everyone');
    expect(callsOf(api.calls, 'bot:teamPause')).toEqual([
      [{ reason: 'The reviewer posts twice' }],
    ]);
    // It sits in the This computer tile, not the header; Escape closes the reason.
    const header = screen.getByRole('button', {
      name: 'Change setup',
    }).parentElement!;
    expect(
      within(header).queryByRole('button', {
        name: 'Pause for the whole team…',
      }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Pause for the whole team…' }),
    );
    expect(
      screen.getByRole('textbox', { name: /Why, in a line/ }),
    ).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(
      screen.queryByRole('region', { name: 'Pause for the whole team' }),
    ).toBeNull();
  });

  it('paused for the whole team: who, when and why, and anyone may resume for everyone', async () => {
    const at = new Date();
    at.setHours(14, 2, 0, 0);
    const api = open(
      botsView({
        wait: 'team-paused',
        teamPause: {
          by: 'Anna Peeters',
          at: at.toISOString(),
          reason: 'The reviewer posts twice.',
          me: false,
        },
      }),
      botTeam(),
      { 'bot:teamPause': () => undefined },
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText(
        'Paused for the whole team by Anna, today 14:02. The reviewer posts twice.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Paused for the whole team')).toBeVisible();
    // No second way to pause while paused.
    expect(screen.queryByText('Pause for the whole team…')).toBeNull();
    await click('Resume for everyone');
    expect(callsOf(api.calls, 'bot:teamPause')).toEqual([[null]]);
  });

  it('paused for the whole team on a computer that runs no bots: still said, still resumable', async () => {
    open(
      botsOff({
        teamPause: { by: '', at: '', reason: null, me: false },
      }),
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText('Paused for the whole team by a colleague.'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Resume for everyone' }),
    ).toBeVisible();
  });

  it('a bot in shadow: a quiet tag on its card, its shadow runs, and runs marked as such', async () => {
    open(
      botsView({
        bots: [
          botCard(),
          guardCard({
            bot: { ...guardCard().bot, shadow: true },
            shadowRuns: 2,
          }),
        ],
        runs: [
          botRow({
            id: 'sh1',
            botId: 'scope-guard',
            outcome: 'tried',
            shadow: true,
            size: null,
            risk: null,
          }),
        ],
      }),
    );
    render(<BotsScreen />);
    const crew = await screen.findByRole('region', { name: 'The crew' });
    expect(within(crew).getByText('In shadow')).toBeVisible();
    expect(
      within(crew).getByText('2 runs in shadow on this computer'),
    ).toBeVisible();
    const runs = screen.getByRole('region', { name: 'Runs' });
    expect(within(runs).getByText('In shadow, nothing posted')).toBeVisible();
    // Nothing of it waits for anyone.
    expect(
      screen.queryByRole('region', { name: 'Waiting for you' }),
    ).toBeNull();
  });

  it('pauses and carries on', async () => {
    const api = open(botsView(), botTeam(), {
      'bot:pause': () => defaultBots(),
    });
    render(<BotsScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Pause on this computer' }),
    );
    expect(callsOf(api.calls, 'bot:pause')).toEqual([[true]]);
  });

  it('paused: says so and offers to carry on, twice', async () => {
    open(botsView({ settings: { ...botsView().settings, paused: true } }));
    render(<BotsScreen />);
    expect(await screen.findByText('Paused on this computer.')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Carry on' })).toHaveLength(2);
  });

  it('what waits for you: a tick and a switch-off, each with its way out', async () => {
    open(
      botsView({
        off: 'Another model answered than the one you chose',
        bots: [botCard({ state: 'needs-tick' })],
      }),
    );
    render(<BotsScreen />);
    const waits = await screen.findByRole('region', {
      name: 'Waiting for you',
    });
    expect(
      within(waits).getByText(
        'Switched off on this computer: another model answered.',
      ),
    ).toBeVisible();
    expect(
      within(waits).getByText(
        'The run was thrown away and nothing was posted.',
      ),
    ).toBeVisible();
    expect(
      within(waits).getByText('Triage waits for your tick.'),
    ).toBeVisible();
    await userEvent.click(
      within(waits).getByRole('button', { name: 'Read its job' }),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
  });

  it('the brain is gone while bots are on: says so and keeps this computer’s runs', async () => {
    open(botsView({ brain: null, bots: [], runs: [botRow()] }));
    render(<BotsScreen />);
    const now = await screen.findByRole('region', { name: 'Now' });
    expect(within(now).getByText('Takes no work')).toBeVisible();
    expect(within(now).getByText('the project has no brain')).toBeVisible();
    expect(
      screen.getAllByText(
        'Bots are on here, but the project has no brain any more.',
      )[0],
    ).toBeVisible();
    expect(screen.queryByText('Takes work while Shellie is open')).toBeNull();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(
      2,
    );
    expect(screen.queryByText(/kept in the project’s brain/)).toBeNull();
    expect(
      screen.getByText(/and this one has none yet/, { selector: '.bots-sub' }),
    ).toBeVisible();
  });

  it('a brain from a newer Shellie: says to update, and offers no new brain', async () => {
    open(botsView({ brain: null, brainOutdated: true, bots: [] }));
    render(<BotsScreen />);
    expect(
      (
        await screen.findAllByText('The project’s brain needs a newer Shellie.')
      )[0],
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New brain' })).toBeNull();
    expect(
      screen.getByText('the project’s brain needs a newer Shellie'),
    ).toBeVisible();
  });

  it('not switched on here: what bots are, one way in, no zeros and no pause', async () => {
    open(
      botsOff({
        bots: [
          botCard({
            state: 'not-on',
            week: { posted: 0, failed: 0, highRisk: 0, tokens: 0, eur: null },
          }),
        ],
      }),
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText(
        'Bots read new work items, pull requests or failed builds and leave a comment or a fix, on your computer, in your name.',
      ),
    ).toBeVisible();
    expect(screen.getByText('They run on 2 other computers.')).toBeVisible();
    // No tiles with nothing in them, no empty runs table.
    expect(screen.queryByText('Does not take work')).toBeNull();
    expect(screen.queryByText(/tokens/)).toBeNull();
    expect(screen.queryByText(/0 runs/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull();
    expect(screen.queryByText('Nothing on this computer this week')).toBeNull();
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
    // The crew and its offer stay: what a person needs to decide.
    expect(
      screen.getByRole('button', { name: 'Add Brain keeper to the crew' }),
    ).toBeVisible();
    const way = screen.getAllByRole('button', {
      name: 'Let this computer run them',
    });
    expect(way).toHaveLength(1);
    await userEvent.click(way[0]);
    expect(went()).toEqual({ kind: 'bot-setup' });
  });

  it('no brain: what bots are and the one way on, nothing counted', async () => {
    open(botsOff({ brain: null, bots: [], addable: [], making: null }));
    render(<BotsScreen />);
    expect(await screen.findByText(/^Bots read new work items/)).toBeVisible();
    expect(screen.queryByText(/tokens|0 runs|0 bots/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'The crew' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New brain' })).toBeVisible();
  });

  it('a brain and no bot yet: the crew’s offers are the way on, with no count', async () => {
    open(botsView({ bots: [], runs: [], addable: ['triage', 'pr-reviewer'] }));
    render(<BotsScreen />);
    expect(await screen.findByText(/^Bots read new work items/)).toBeVisible();
    const crew = screen.getByRole('region', { name: 'The crew' });
    expect(
      within(crew).getByRole('button', { name: 'Add Triage to the crew' }),
    ).toBeVisible();
    expect(within(crew).queryByText(/0 bots/)).toBeNull();
    expect(screen.queryByText(/tokens/)).toBeNull();
  });

  it('a run that is going on this computer shows its step as it changes', async () => {
    const api = open(
      botsView({
        running: {
          runId: 'r2',
          botId: 'triage',
          itemId: 418,
          itemTitle: 'Export fails',
          startedAt: at(9, 41),
          kind: 'run',
          step: null,
        },
      }),
      botTeam(),
      { 'bot:stop': () => undefined },
    );
    render(<BotsScreen />);
    expect(await screen.findByText('Triaging #418')).toBeVisible();
    expect(screen.getByText('since 09:41')).toBeVisible();
    const card = within(
      screen.getByRole('region', { name: 'The crew' }),
    ).getByRole('button', { name: /Triage/ });
    expect(within(card).getByText('Working')).toBeVisible();
    expect(within(card).getByText('Working on #418')).toBeVisible();
    act(() =>
      api.emit('bot:progress', {
        project: P,
        runId: 'r2',
        step: 'Searching the brain',
      }),
    );
    expect(await screen.findByText('Searching the brain')).toBeVisible();
    await click('Stop');
    expect(callsOf(api.calls, 'bot:stop')).toEqual([[]]);
  });
});

describe('a bot', () => {
  it('the job as text, what it may do, and its week', async () => {
    open(
      botsView({
        bots: [
          botCard({
            bot: { ...botCard().bot, job: 'Rate it.\n\n<b>Plainly</b>.' },
          }),
        ],
      }),
    );
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByRole('heading', { name: 'Triage' }),
    ).toBeVisible();
    expect(screen.getByText('On here')).toBeVisible();
    // The job as it is written: its blank line kept, and markup in it is text.
    expect(screen.getByRole('article', { name: 'The job' })).toHaveTextContent(
      'Rate it. <b>Plainly</b>.',
    );
    expect(
      screen.getByText(
        (_, el) => el?.textContent === 'Rate it.\n\n<b>Plainly</b>.',
      ),
    ).toBeVisible();
    expect(screen.getByText(/last changed by Anna/)).toBeVisible();
    expect(screen.getByText(/runs on 3 computers/)).toBeVisible();
    const rail = screen.getByRole('complementary', { name: 'What it may do' });
    for (const words of [
      'One comment on the work item',
      'Change code, fields, state or who it is assigned to',
      'Run commands or use the web',
      'Touch an item it has triaged before',
      'Whoever’s computer ran it, and the comment says so',
      'The Fenix Logistics brain',
    ])
      expect(within(rail).getByText(words)).toBeVisible();
    expect(
      within(rail).getByText('5 items triaged · 1 rated high risk'),
    ).toBeVisible();
  });

  it('in shadow: what that means, its runs here, and Go live for the whole team', async () => {
    const shadowCard = guardCard({
      bot: { ...guardCard().bot, shadow: true },
      shadowRuns: 3,
    });
    const api = open(botsView({ bots: [shadowCard] }), botTeam(), {
      'bot:shadow': () => undefined,
    });
    render(<BotScreen botId="scope-guard" />);
    const rail = await screen.findByRole('complementary', {
      name: 'What it may do',
    });
    expect(
      within(rail).getByText(
        'It runs on real work and posts nothing. Each run is kept as a try you can read, and post if it is right.',
      ),
    ).toBeVisible();
    expect(
      within(rail).getByText('3 runs in shadow on this computer'),
    ).toBeVisible();
    expect(screen.getAllByText('In shadow').length).toBeGreaterThan(0);
    // Two steps: it makes the bot post for everyone.
    await click('Go live');
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([]);
    const ask = screen.getByRole('group', {
      name: 'Go live for the whole team',
    });
    expect(within(ask).getByText('Go live for the whole team?')).toBeVisible();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('group', { name: 'Go live for the whole team' }),
    ).toBeNull();
    await click('Go live');
    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'Go live for the whole team' }),
      ).getByRole('button', { name: 'Go live' }),
    );
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([['scope-guard', false]]);
  });

  it('a live bot can be put back in shadow from the same place, quietly', async () => {
    const api = open(botsView({ bots: [guardCard()] }), botTeam(), {
      'bot:shadow': () => undefined,
    });
    render(<BotScreen botId="scope-guard" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Put it back in shadow' }),
    );
    expect(callsOf(api.calls, 'bot:shadow')).toEqual([['scope-guard', true]]);
  });

  it('edits the job: saved as typed, an empty one refused here', async () => {
    const api = open(botsView(), botTeam(), { 'bot:saveJob': () => undefined });
    render(<BotScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    const field = screen.getByRole('textbox');
    expect(field).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save the job' })).toBeDisabled();
    await userEvent.clear(field);
    await click('Save the job');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The job cannot be empty',
    );
    expect(callsOf(api.calls, 'bot:saveJob')).toEqual([]);
    await userEvent.type(field, 'Rate every item. Be brief.');
    await click('Save the job');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:saveJob')).toEqual([
        ['triage', 'Rate every item. Be brief.'],
      ]),
    );
    // The field is gone; the box to ask for a change is back in its place.
    expect(screen.queryByRole('button', { name: 'Save the job' })).toBeNull();
    expect(screen.getByRole('textbox')).toHaveAccessibleName(
      'Ask for a change to this bot',
    );
  });

  it('a refused save keeps what was typed', async () => {
    open(botsView(), botTeam(), {
      'bot:saveJob': () => {
        throw new Error('This project has no brain yet');
      },
    });
    render(<BotScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit the job' }),
    );
    await userEvent.type(screen.getByRole('textbox'), ' More.');
    await click('Save the job');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project has no brain yet',
    );
    expect(screen.getByRole('textbox')).toHaveValue(
      `${botCard().bot.job} More.`,
    );
  });

  it('switches off here and on again', async () => {
    const api = open(botsView(), botTeam(), {
      'bot:botOff': () => defaultBots(),
    });
    const { unmount } = render(<BotScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Switch off here' }),
    );
    expect(callsOf(api.calls, 'bot:botOff')).toEqual([['triage', true]]);
    unmount();
    const again = open(
      botsView({ bots: [botCard({ state: 'off-here' })] }),
      botTeam(),
      {
        'bot:botOff': () => defaultBots(),
      },
    );
    render(<BotScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Switch on here' }),
    );
    expect(callsOf(again.calls, 'bot:botOff')).toEqual([['triage', false]]);
  });

  it('a bot that cannot look for work says why, on its page and its card', async () => {
    const view = botsView({
      bots: [botCard({ lookFailed: 'needs Build: Read' })],
    });
    open(view);
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(
        'It cannot look for work on this computer: needs Build: Read. The other bots carry on.',
      ),
    ).toBeVisible();
    unmount();
    open(view);
    render(<BotsScreen />);
    expect(
      await screen.findByText('Cannot look for work: needs Build: Read'),
    ).toBeVisible();
  });

  it('picks its own agent on its page, for this computer only', async () => {
    const own = 'claude-code:sonnet';
    const api = open(
      botsView({
        bots: [botCard(), guardCard({ agent: { own, model: own } })],
      }),
      botTeam(),
      { 'bot:test': () => ({ ok: true }) },
    );
    render(<BotScreen botId="scope-guard" />);
    const picker = within(
      await screen.findByRole('group', { name: 'Agent and model' }),
    );
    expect(picker.getByRole('combobox', { name: 'Agent' })).toHaveValue(
      'claude',
    );
    expect(
      screen.getByText(
        'Your choice, for this computer only. The rest of this page is the same for the whole team.',
      ),
    ).toBeVisible();
    await userEvent.selectOptions(
      picker.getByRole('combobox', { name: 'Model' }),
      'claude-code:opus',
    );
    expect(callsOf(api.calls, 'bot:test')).toEqual([
      ['claude-code:opus', 'scope-guard'],
    ]);
  });

  it('a bot held for good is not shown as on: the Bots page and the project band lead to it', async () => {
    const held = botCard({
      hold: { why: 'agent-off', reason: 'No usage left' },
    });
    const view = botsView({ bots: [held, keeperCard()] });
    open(view);
    const { unmount } = render(<BotsScreen />);
    const waits = await screen.findByRole('region', {
      name: 'Waiting for you',
    });
    expect(
      within(waits).getByText('Triage cannot start on this computer now.'),
    ).toBeVisible();
    const crew = screen.getByRole('region', { name: 'The crew' });
    const card = within(crew).getByRole('button', { name: /Triage/ });
    expect(within(card).getByText('Choose an agent')).toBeVisible();
    expect(within(card).queryByText('On here')).toBeNull();
    expect(
      within(card).getByText(/was switched off here after failing/),
    ).toBeVisible();
    await userEvent.click(
      within(waits).getByRole('button', { name: 'Open its page' }),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    unmount();
    open(view);
    render(<BotsBand connection={activateProject()} />);
    expect(await screen.findByText('Choose an agent')).toBeVisible();
    expect(
      screen.getByText('Triage cannot start on this computer now.'),
    ).toBeVisible();
  });

  it('a held bot says on its page why it waits; one that is off here does not', async () => {
    const held = botCard({
      hold: { why: 'bot-limit', reason: 'This bot’s daily limit is used up' },
    });
    open(botsView({ bots: [held] }));
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(
        'It waits: this bot’s daily limit is used up. It starts again tomorrow.',
      ),
    ).toBeVisible();
    unmount();
    open(botsView({ bots: [{ ...held, state: 'off-here' }] }));
    render(<BotScreen botId="triage" />);
    await screen.findByRole('button', { name: 'Switch on here' });
    expect(screen.queryByText(/It waits:/)).toBeNull();
  });

  it('a bot that is not for some repositories says which, not that it cannot look', async () => {
    const notFor = "Not for web: this repository's wiki has no pages yet.";
    const view = botsView({ bots: [botCard({ notFor })] });
    open(view);
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(await screen.findByText(notFor)).toBeVisible();
    expect(screen.queryByText(/cannot look for work/i)).toBeNull();
    unmount();
    open(view);
    render(<BotsScreen />);
    expect(await screen.findByText(notFor)).toBeVisible();
    expect(screen.queryByText(/cannot look for work/i)).toBeNull();
  });

  it('a changed bot waits for its tick while the others keep running', async () => {
    open(
      botsView({
        bots: [
          botCard(),
          botCard({
            state: 'needs-tick',
            bot: { ...botCard().bot, id: 'keeper', name: 'Brain keeper' },
          }),
        ],
      }),
    );
    render(<BotScreen botId="keeper" />);
    const tick = await screen.findByRole('region', { name: 'Your tick' });
    expect(
      within(tick).getByText(/The other bots keep running meanwhile\./),
    ).toBeVisible();
  });

  it('a bot that waits for the tick runs here only after it', async () => {
    const api = open(
      botsView({ bots: [botCard({ state: 'needs-tick' })] }),
      botTeam(),
      { 'bot:accept': () => defaultBots() },
    );
    render(<BotScreen botId="triage" />);
    const tick = await screen.findByRole('region', { name: 'Your tick' });
    expect(within(tick).getByText('Triage waits for your tick.')).toBeVisible();
    expect(
      within(tick).getByText(/It runs on 2 other computers already\./),
    ).toBeVisible();
    // The rail is not always to the right: in a small window it is below.
    expect(
      within(tick).getByText(
        /what it may do \(May read, May write, Cannot\)\./,
      ),
    ).toBeVisible();
    const go = within(tick).getByRole('button', { name: 'Let it run here' });
    expect(go).toBeDisabled();
    // It does not run here yet: nothing to switch off, and the tick is the one main thing.
    expect(
      screen.queryByRole('button', { name: 'Switch off here' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Try it on an item' }),
    ).not.toHaveClass('btn-primary');
    await userEvent.click(
      within(tick).getByRole('checkbox', {
        name: 'I have read what this bot may do in my name.',
      }),
    );
    await userEvent.click(go);
    expect(callsOf(api.calls, 'bot:accept')).toEqual([
      ['triage', botSeen(botCard().bot)],
    ]);
  });

  it('a brain this Shellie cannot use: the bot page says that, not that the bot is gone', async () => {
    open(botsView({ brain: null, brainOutdated: true, bots: [] }));
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(
        'The project’s brain needs a newer Shellie, so its bots cannot be shown here.',
      ),
    ).toBeVisible();
  });

  it('a bot that is gone from the brain', async () => {
    open(botsView());
    render(<BotScreen botId="other" />);
    expect(
      await screen.findByText(
        'This bot is not in the project’s brain any more.',
      ),
    ).toBeVisible();
  });
});

const agentsFound = (opencode: boolean) => {
  const here = { found: true, version: '1', path: '/usr/local/bin/x' };
  const gone = { found: false, version: null, path: null };
  return {
    checkedAt: '2026-12-05T10:00:00.000Z',
    agents: { claude: here, copilot: gone, opencode: opencode ? here : gone },
    shell: { label: 'zsh' },
  };
};

describe('asking for a change to a bot', () => {
  // What was typed in a box is kept across pages: not across tests.
  beforeEach(() => useStore.setState({ askDrafts: {} }));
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
    const api = open(botsView({ bots: [card()] }), botTeam(), none);
    render(<BotScreen botId="triage" />);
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
    open(botsView({ bots: [card()] }), botTeam(), {
      'bot:ask': () => {
        throw new Error('An ask is already being worked on');
      },
    });
    render(<BotScreen botId="triage" />);
    await userEvent.type(await screen.findByRole('textbox'), 'Shorter{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An ask is already being worked on',
    );
    expect(box()).toHaveValue('Shorter');
  });

  it('without a model for this bot the box is off and says to choose an agent', async () => {
    const untested = { ...botsView().settings, testedModel: null };
    open(botsView({ bots: [card()], settings: untested }));
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(await screen.findByRole('textbox')).toBeDisabled();
    expect(
      screen.getByText('An ask needs an agent: choose one for this bot first'),
    ).toBeVisible();
    unmount();
    // Its own model is enough, whatever the default is.
    open(
      botsView({
        bots: [
          card({ agent: { own: MODEL, model: MODEL } }),
          keeperCard({ agent: { own: null, model: null } }),
        ],
        settings: untested,
      }),
    );
    render(<BotScreen botId="triage" />);
    expect(await screen.findByRole('textbox')).toBeEnabled();
  });

  it('a draft shows over the job as what would change, with the ways out', async () => {
    const api = open(drafted(), botTeam(), {
      'bot:draftSave': () => undefined,
      'bot:draftDrop': () => undefined,
    });
    render(<BotScreen botId="triage" />);
    const diff = await screen.findByLabelText('The draft');
    expect(diff.querySelector('ins')).toHaveTextContent('Name the customer.');
    expect(diff.querySelector('del')).toBeNull();
    expect(diff).toHaveTextContent('Rate every new item.');
    expect(
      screen.getByText('Your draft of the job, on this computer'),
    ).toBeVisible();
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
    await userEvent.click(
      bar.getByRole('button', { name: 'Try the draft on an item' }),
    );
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage', draft: true });
    // One kind of try at a time: the header's goes while a draft is there.
    expect(
      screen.queryByRole('button', { name: 'Try it on an item' }),
    ).toBeNull();
  });

  it('a new name shows as one, and a keeper’s draft has no try', async () => {
    const k = keeperCard();
    open(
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
    render(<BotScreen botId="keeper" />);
    const name = (await screen.findByText('Name:')).parentElement!;
    expect(name.querySelector('del')).toHaveTextContent('Brain keeper');
    expect(name.querySelector('ins')).toHaveTextContent('Librarian');
    expect(
      screen.queryByRole('button', { name: 'Try the draft on an item' }),
    ).toBeNull();
  });

  it('says when the team changed the bot under the draft', async () => {
    // The draft began on another text than the page has now; the rows kept say nothing about it.
    open(drafted([asked()], asked().after, { name: 'Triage', job: 'Older.' }));
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText(/The team changed this bot since you started/),
    ).toBeVisible();
  });

  it('lists what was asked, with Undo on the newest change and Redo on what was taken back', async () => {
    const api = open(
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
      botTeam(),
      { 'bot:askUndo': () => undefined, 'bot:askRedo': () => undefined },
    );
    render(<BotScreen botId="triage" />);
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
    open(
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
    render(<BotScreen botId="triage" />);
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
    const api = open(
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
      botTeam(),
      { 'bot:askStop': () => undefined },
    );
    render(<BotScreen botId="triage" />);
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
    open(botsView({ bots: [card(), keeperCard()], asking }));
    const { unmount } = render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText('Waits for the run that is going'),
    ).toBeVisible();
    unmount();
    render(<BotScreen botId="keeper" />);
    expect(await screen.findByRole('textbox')).toBeDisabled();
    expect(screen.getByText('Another bot is being changed now')).toBeVisible();
  });

  it('an ask that failed or was stopped is offered again', async () => {
    const api = open(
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
      botTeam(),
      none,
    );
    const { unmount } = render(<BotScreen botId="triage" />);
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
    open(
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
    render(<BotScreen botId="triage" />);
    expect(
      await screen.findByText('Stopped. Nothing was changed.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeVisible();
  });
});

describe('switching on', () => {
  const setup = (view: BotsView, extra: Extra = {}) =>
    open(view, botTeam(), {
      'agents:opencodeModels': () => [MODEL, 'opencode/other'],
      'agents:detect': () => agentsFound(true),
      ...extra,
    });

  it('nothing set up: Switch on waits for a tested model and the tick', async () => {
    const api = setup(botsOff(), {
      'bot:test': () => ({ ok: true }),
      'bot:switchOn': () => defaultBots(),
    });
    render(<BotSetupScreen />);
    expect(
      await screen.findByRole('heading', {
        name: 'Let this computer run Fenix Logistics’s bots',
      }),
    ).toBeVisible();
    const on = screen.getByRole('button', { name: 'Switch on' });
    expect(on).toBeDisabled();
    expect(
      screen.getByText('Triage has no agent yet. Choose a model in step 1.'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Try Triage first' }),
    ).toBeDisabled();
    expect(
      screen.getByText('a day · bots take no new item after it is reached'),
    ).toBeVisible();
    expect(screen.queryByText(/dream is stopped/)).toBeNull();
    for (const h of ['Agent and model', 'Limit a day', 'When', 'In your name'])
      expect(screen.getByRole('heading', { name: h })).toBeVisible();
    expect(screen.getByText('Dries Hoebeke', { exact: false })).toBeVisible();
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Agent' }),
      'opencode',
    );
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /Model/ }),
      MODEL,
    );
    expect(callsOf(api.calls, 'bot:test')).toEqual([[MODEL]]);
  });

  it('offers euros while no bot is on here, and says no cost before a model is chosen', async () => {
    setup(botsOff());
    render(<BotSetupScreen />);
    await screen.findByRole('heading', { name: 'Limit a day' });
    expect(screen.getByRole('radio', { name: 'Euros' })).toBeEnabled();
    expect(screen.queryByText(/Not available/)).toBeNull();
    expect(screen.queryByText(/cost about/)).toBeNull();
  });

  it('a tested model with three or more priced runs here says what a run cost on average', async () => {
    setup(
      botsOff({
        settings: { ...defaultBots(), model: MODEL, testedModel: MODEL },
        modelCost: { runs: 4, eur: 0.034 },
      }),
    );
    render(<BotSetupScreen />);
    expect(
      await screen.findByText(
        /Runs with this model cost about €0\.03 on this computer so far \(4 runs\)\./,
      ),
    ).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Euros' })).toBeEnabled();
  });

  it('tested and ticked: switches on and goes to the Bots page', async () => {
    const api = setup(
      botsOff({
        settings: { ...defaultBots(), model: MODEL, testedModel: MODEL },
      }),
      { 'bot:switchOn': () => defaultBots() },
    );
    render(<BotSetupScreen />);
    const on = await screen.findByRole('button', { name: 'Switch on' });
    expect(await screen.findByText('Tested, ready')).toBeVisible();
    expect(
      screen.getByText(/If one ever does, the bots on that model stop here/),
    ).toBeVisible();
    expect(on).toBeDisabled();
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: 'I have read what these bots may do in my name.',
      }),
    );
    expect(on).toBeEnabled();
    await userEvent.click(on);
    await waitFor(() => expect(went()).toEqual({ kind: 'bots' }));
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([
      [{ triage: botSeen(botCard().bot) }],
    ]);
  });

  it('switched off by Shellie: switches on again for the bots that were allowed before', async () => {
    const api = setup(botsView({ off: 'Azure DevOps refused the token' }), {
      'bot:switchOn': () => defaultBots(),
    });
    render(<BotSetupScreen />);
    await screen.findByRole('button', { name: 'Switch on again' });
    expect(screen.getByText(/Azure DevOps refused the token/)).toBeVisible();
    await click('Switch on again');
    await waitFor(() => expect(went()).toEqual({ kind: 'bots' }));
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([[{}]]);
  });

  it('bots that run here have no Switch on again', async () => {
    setup(botsView());
    render(<BotSetupScreen />);
    await screen.findByRole('button', { name: 'Switch off on this computer' });
    expect(
      screen.queryByRole('button', { name: 'Switch on again' }),
    ).toBeNull();
  });

  it('the keyboard alone gets from the tick to Switch on', async () => {
    const api = setup(
      botsOff({
        settings: { ...defaultBots(), model: MODEL, testedModel: MODEL },
      }),
      { 'bot:switchOn': () => defaultBots() },
    );
    render(<BotSetupScreen />);
    const tick = await screen.findByRole('checkbox', {
      name: 'I have read what these bots may do in my name.',
    });
    tick.focus();
    await userEvent.keyboard(' ');
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Switch on' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:switchOn')).toEqual([
        [{ triage: botSeen(botCard().bot) }],
      ]),
    );
  });

  it('a refused switch-on stays on the page and says why', async () => {
    setup(
      botsOff({
        settings: { ...defaultBots(), model: MODEL, testedModel: MODEL },
      }),
      {
        'bot:switchOn': () => {
          throw new Error(
            "Error invoking remote method 'bot:switchOn': Error: Test the model first",
          );
        },
      },
    );
    render(<BotSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read/ }),
    );
    await click('Switch on');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Test the model first',
    );
    expect(went()).toEqual({ kind: 'bots' });
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeVisible();
  });

  it('a model that does not answer is not tested', async () => {
    setup(botsOff(), {
      'bot:test': () => ({ ok: false, message: `${MODEL} did not answer` }),
    });
    render(<BotSetupScreen />);
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Agent' }),
      'opencode',
    );
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /Model/ }),
      MODEL,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Not changed: ${MODEL} did not answer`,
    );
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
  });

  it('nothing chosen: starts on Claude Code when it is here, with its three models', async () => {
    const api = setup(botsOff(), {
      'bot:test': () => ({ ok: true }),
      'agents:detect': () => agentsFound(false),
    });
    render(<BotSetupScreen />);
    const agent = await screen.findByRole('combobox', { name: 'Agent' });
    await waitFor(() => expect(agent).toHaveValue('claude'));
    expect(
      within(agent).getByRole('option', { name: 'Claude Code' }),
    ).toBeVisible();
    expect(
      within(agent).getByRole('option', { name: 'OpenCode (not found)' }),
    ).toBeDisabled();
    const model = screen.getByRole('combobox', { name: 'Model' });
    expect(
      within(model)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose a model', 'Sonnet', 'Opus', 'Haiku']);
    await userEvent.selectOptions(model, 'Sonnet');
    expect(callsOf(api.calls, 'bot:test')).toEqual([['claude-code:sonnet']]);
  });

  it('a tested Claude Code model: ready, and looking at another agent changes nothing', async () => {
    setup(
      botsOff({
        settings: {
          ...defaultBots(),
          model: 'claude-code:opus',
          testedModel: 'claude-code:opus',
        },
        euroLimitOffered: true,
      }),
    );
    render(<BotSetupScreen />);
    expect(await screen.findByText('Tested, ready')).toBeVisible();
    expect(
      screen.getByText(
        'Every run of a bot that follows this default is one call with this model, on your Claude Code licence.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(
      'claude-code:opus',
    );
    expect(screen.getByRole('radio', { name: 'Euros' })).toBeEnabled();
    await userEvent.click(
      screen.getByRole('checkbox', { name: /I have read/ }),
    );
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeEnabled();
    // The bots go on with what is saved.
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Agent' }),
      'opencode',
    );
    expect(screen.queryByText('Tested, ready')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeEnabled();
  });

  it('switches on without a default when every bot has its own model, and names one that has none', async () => {
    const own = { own: MODEL, model: MODEL };
    const none = { own: null, model: null };
    const guard = guardCard({ state: 'not-on', agent: none });
    setup(botsOff({ bots: [botCard({ state: 'not-on', agent: own }), guard] }));
    const { unmount } = render(<BotSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read/ }),
    );
    expect(
      screen.getByText(
        'Scope guard has no agent yet. Choose a model in step 1.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Try Triage first' }),
    ).toBeEnabled();
    unmount();
    // One that is off on this computer is not switched on, so it needs none.
    setup(
      botsOff({
        bots: [
          botCard({ state: 'not-on', agent: own }),
          { ...guard, state: 'off-here' },
        ],
      }),
    );
    render(<BotSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read/ }),
    );
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeEnabled();
  });

  it('euros not offered: says it of the bots, not of the default model', async () => {
    setup(botsView({ settings: { ...botsView().settings } }));
    render(<BotSetupScreen />);
    expect(
      await screen.findByText(
        'Not available: a bot that is on here has no model with a price',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/no price for/)).toBeNull();
  });

  it('a limit in euros can still be lowered while a bot waits for a price', async () => {
    const settings = {
      ...botsView().settings,
      limit: { kind: 'eur' as const, perDay: 5 },
    };
    const api = setup(botsView({ settings }), {
      'bot:save': () => settings,
    });
    render(<BotSetupScreen />);
    const euros = await screen.findByRole('textbox', { name: 'Euros a day' });
    expect(euros).toHaveValue('5');
    expect(screen.getByRole('radio', { name: 'Euros' })).toBeChecked();
    expect(
      screen.getByText(
        'a day · a bot that is on here has no model with a price',
      ),
    ).toBeVisible();
    await userEvent.clear(euros);
    await userEvent.type(euros, '2{Enter}');
    expect(callsOf(api.calls, 'bot:save')).toEqual([
      [expect.objectContaining({ limit: { kind: 'eur', perDay: 2 } })],
    ]);
  });

  it('saves when and mains power as they are changed', async () => {
    const api = setup(botsView(), { 'bot:save': () => defaultBots() });
    render(<BotSetupScreen />);
    await userEvent.click(
      await screen.findByRole('radio', { name: /Whenever Shellie is open/ }),
    );
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Only on mains power' }),
    );
    expect(callsOf(api.calls, 'bot:save')).toEqual([
      [
        {
          limit: { kind: 'tokens', perDay: 500_000 },
          when: 'open',
          mainsOnly: true,
        },
      ],
      [
        {
          limit: { kind: 'tokens', perDay: 500_000 },
          when: 'agents-idle',
          mainsOnly: false,
        },
      ],
    ]);
  });

  it('the limit for all projects sits under the project’s own, and is saved for the computer', async () => {
    const api = setup(botsView(), { 'bot:computerLimit': () => 2_000_000 });
    render(<BotSetupScreen />);
    const field = await screen.findByRole('textbox', {
      name: 'Tokens a day for all projects',
    });
    expect(field).toHaveValue('1 000 000');
    await userEvent.clear(field);
    await userEvent.type(field, '2000000{Enter}');
    expect(api.calls.filter((c) => c.channel === 'bot:computerLimit')).toEqual([
      { channel: 'bot:computerLimit', args: [2_000_000] },
    ]);
    await userEvent.clear(field);
    await userEvent.type(field, 'lots{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Use whole numbers, grouped by three digits if at all: 1 000 000.',
    );
  });

  it('already on: no tick, and a way to switch off', async () => {
    const api = setup(botsView(), { 'bot:switchOff': () => defaultBots() });
    render(<BotSetupScreen />);
    expect(
      await screen.findByRole('heading', { name: 'Bots run on this computer' }),
    ).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /I have read/ })).toBeNull();
    await click('Switch off on this computer');
    expect(callsOf(api.calls, 'bot:switchOff')).toEqual([[]]);
  });

  it('on, and the brain is gone: says what is missing', async () => {
    setup(botsView({ brain: null, bots: [] }));
    render(<BotSetupScreen />);
    expect(
      await screen.findByText('This project has no brain yet.'),
    ).toBeVisible();
  });

  it('no brain: says what is missing', async () => {
    setup(botsOff({ brain: null, bots: [] }));
    render(<BotSetupScreen />);
    expect(
      await screen.findByText('This project has no brain yet.'),
    ).toBeVisible();
  });
});

describe('trying a bot', () => {
  const picks: BotPick[] = [
    {
      id: 419,
      title: 'Customers ask for export to SFTP',
      type: 'Issue',
      state: 'new',
      changedAt: at(8, 0),
      by: 'Anna Peeters',
      size: null,
      risk: null,
    },
    {
      id: 418,
      title: 'Export fails for files over 2 GB',
      type: 'Issue',
      state: 'claimed',
      changedAt: at(9, 41),
      by: 'Anna Peeters',
      size: null,
      risk: null,
    },
    {
      id: 409,
      title: 'Move the export queue',
      type: 'Issue',
      state: 'triaged',
      changedAt: new Date(2026, 10, 28, 9).toISOString(),
      by: 'Bram Claes',
      size: 'l',
      risk: 'high',
    },
  ];
  const trying = (view: BotsView, extra: Extra = {}) =>
    open(view, botTeam(), { 'bot:items': () => picks, ...extra });

  it('the items to pick: one being triaged cannot be picked', async () => {
    const api = trying(botsView(), { 'bot:try': () => ({ queued: false }) });
    render(<BotTryScreen botId="triage" />);
    const list = await screen.findByRole('radiogroup', { name: 'Work items' });
    const radios = within(list).getAllByRole('radio');
    expect(radios[0]).toBeChecked();
    expect(radios[1]).toBeDisabled();
    expect(within(list).getByText('Issue · not triaged')).toBeVisible();
    expect(
      within(list).getByText('Anna’s computer is triaging it now'),
    ).toBeVisible();
    expect(
      within(list).getByText(
        'triaged on 28 Nov · rated high risk · try it again without posting',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Pick an item and run Triage on it\./),
    ).toBeVisible();
    await userEvent.click(radios[2]);
    await click('Run Triage on #409');
    expect(callsOf(api.calls, 'bot:try')).toEqual([
      ['triage', 409, undefined, null],
    ]);
  });

  it('finds by number or words', async () => {
    const api = trying(botsView());
    render(<BotTryScreen botId="triage" />);
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Find a work item' }),
      'sftp',
    );
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:items').at(-1)).toEqual([
        'sftp',
        'triage',
      ]),
    );
  });

  it('needs an agent for this bot, chosen on its page', async () => {
    trying(botsOff());
    const { unmount } = render(<BotTryScreen botId="triage" />);
    expect(await screen.findByText(/A try needs an agent\./)).toBeVisible();
    expect(
      await screen.findByRole('button', { name: /Run Triage/ }),
    ).toBeDisabled();
    await click('Choose one for Triage');
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    unmount();
    trying(
      botsOff({ bots: [botCard({ agent: { own: MODEL, model: MODEL } })] }),
    );
    render(<BotTryScreen botId="triage" />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Run Triage/ })).toBeEnabled(),
    );
    expect(screen.queryByText(/A try needs an agent/)).toBeNull();
  });

  it('a try that waits for a run says so', async () => {
    trying(
      botsView({
        queuedTry: { itemId: 419 },
        running: {
          runId: 'r2',
          botId: 'triage',
          itemId: 418,
          itemTitle: 'x',
          startedAt: at(9, 41),
          kind: 'run',
          step: null,
        },
      }),
    );
    render(<BotTryScreen botId="triage" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Starts when the run on #418 ends.',
    );
    expect(
      await screen.findByRole('button', { name: /Run Triage/ }),
    ).toBeDisabled();
  });

  it('a try that is going shows what it does and can be stopped', async () => {
    const api = trying(
      botsView({
        running: {
          runId: 'r2',
          botId: 'triage',
          itemId: 419,
          itemTitle: 'x',
          startedAt: at(9, 41),
          kind: 'try',
          step: 'Reading the brain: wiki/exports.md',
        },
      }),
      { 'bot:stop': () => undefined },
    );
    render(<BotTryScreen botId="triage" />);
    expect(await screen.findByText('Trying Triage on #419')).toBeVisible();
    expect(
      screen.getByText('Reading the brain: wiki/exports.md'),
    ).toBeVisible();
    await click('Stop');
    expect(callsOf(api.calls, 'bot:stop')).toEqual([[]]);
  });

  const tried = (extra: Extra = {}) =>
    trying(botsView({ tried: { itemId: 419, runId: 't1', reason: null } }), {
      'bot:run': () => ({
        run: botRun({ id: 't1', itemId: 419, outcome: 'tried', posted: false }),
        bot: botCard().bot,
        itemUrl: null,
      }),
      ...extra,
    });

  it('a try of a draft runs the draft and can never be posted', async () => {
    const api = tried({
      'bot:try': () => ({ queued: false }),
      'bot:run': () => ({
        run: botRun({
          id: 't1',
          itemId: 419,
          outcome: 'tried',
          posted: false,
          draft: true,
        }),
        bot: botCard().bot,
        itemUrl: null,
      }),
    });
    render(<BotTryScreen botId="triage" draft />);
    expect(
      await screen.findByRole('heading', { name: 'Try your draft of Triage' }),
    ).toBeVisible();
    expect(
      screen.getByText(/what a draft says cannot be posted/),
    ).toBeVisible();
    const out = await screen.findByRole('region', {
      name: 'What it would post',
    });
    expect(await within(out).findByText('Size M, risk high.')).toBeVisible();
    expect(within(out).queryByRole('button', { name: /Post it/ })).toBeNull();
    expect(
      within(out).getByText(/Save the draft for the team before/),
    ).toBeVisible();
    await userEvent.click(
      within(out).getByRole('button', { name: 'Run again' }),
    );
    expect(callsOf(api.calls, 'bot:try')).toEqual([
      ['triage', 419, true, null],
    ]);
    await userEvent.click(
      within(out).getByRole('button', { name: 'Back to the draft' }),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
  });

  it('what it would post: the comment, the tags, and nothing posted', async () => {
    let posted = false;
    const api = tried({
      'bot:postTry': () => {
        posted = true;
        return { ok: true };
      },
      'bot:run': () => ({
        run: botRun({
          id: 't1',
          itemId: 419,
          outcome: posted ? 'posted' : 'tried',
          posted,
        }),
        bot: botCard().bot,
        itemUrl: null,
      }),
    });
    render(<BotTryScreen botId="triage" />);
    const out = await screen.findByRole('region', {
      name: 'What it would post',
    });
    expect(await within(out).findByText('Size M, risk high.')).toBeVisible();
    expect(within(out).getByText('Nothing was posted')).toBeVisible();
    expect(within(out).getByText('risk-high')).toHaveClass('tag-red');
    expect(within(out).getByText(/9k tokens/)).toBeVisible();
    await userEvent.click(
      within(out).getByRole('button', { name: 'Post it to #419' }),
    );
    expect(callsOf(api.calls, 'bot:postTry')).toEqual([['t1']]);
    expect(await within(out).findByText(/Posted to #419\./)).toBeVisible();
    expect(within(out).queryByText('Nothing was posted')).toBeNull();
  });

  it('a try that was posted before still says so, with nothing left to post', async () => {
    tried({
      'bot:run': () => ({
        run: botRun({ id: 't1', itemId: 419, outcome: 'posted', posted: true }),
        bot: botCard().bot,
        itemUrl: null,
      }),
    });
    render(<BotTryScreen botId="triage" />);
    expect(await screen.findByText(/Posted to #419\./)).toBeVisible();
    expect(screen.queryByText('Nothing was posted')).toBeNull();
    expect(screen.queryByRole('button', { name: /Post it/ })).toBeNull();
  });

  it('a post that is refused says why and keeps the try', async () => {
    tried({
      'bot:postTry': () => ({
        ok: false,
        reason: 'The item was triaged in the meantime',
      }),
    });
    render(<BotTryScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Post it to #419' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The item was triaged in the meantime',
    );
    expect(
      screen.getByRole('button', { name: 'Post it to #419' }),
    ).toBeVisible();
  });

  it('runs again, and discards; with a result, Run is no longer the main button', async () => {
    const api = tried({
      'bot:try': () => ({ queued: false }),
      'bot:dropTry': () => undefined,
    });
    render(<BotTryScreen botId="triage" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Run again' }),
    );
    expect(callsOf(api.calls, 'bot:try')).toEqual([
      ['triage', 419, undefined, null],
    ]);
    expect(screen.getByRole('button', { name: /^Run Triage on/ })).toHaveClass(
      'btn',
    );
    expect(
      screen.getByRole('button', { name: /^Run Triage on/ }),
    ).not.toHaveClass('btn-primary');
    expect(screen.getByRole('button', { name: 'Triage' })).toBeVisible();
    await click('Discard');
    expect(callsOf(api.calls, 'bot:dropTry')).toEqual([['t1']]);
  });

  it('a try that failed says why', async () => {
    trying(
      botsView({
        tried: {
          itemId: 419,
          runId: 't1',
          reason: 'The bot handed back no report',
        },
      }),
    );
    render(<BotTryScreen botId="triage" />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The try on #419 did not finish.');
    expect(alert).toHaveTextContent('The bot handed back no report');
  });

  it('Azure DevOps cannot be asked for items', async () => {
    trying(botsView(), {
      'bot:items': () => {
        throw new Error('offline');
      },
    });
    render(<BotTryScreen botId="triage" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Azure DevOps could not be asked: offline',
    );
  });
});

describe('one run', () => {
  const own = (run = botRun(), extra: Extra = {}) =>
    installFakeApi({
      'bot:run': () => ({
        run,
        bot: botCard().bot,
        itemUrl: 'https://dev.azure.com/acme/Fenix/_workitems/edit/417',
      }),
      ...extra,
    });

  const failed = () =>
    botRun({
      outcome: 'failed',
      reason: 'no report',
      comment: null,
      report: null,
    });

  it('a run without a comment shows its log open: what the bot wrote and what the run printed', async () => {
    own(failed(), {
      'bot:log': () => ({
        log: 'model: opencode/x\n--- the prompt\nTriage it.\n{"type":"error"}\n{}\n--- ended: OpenCode stopped',
        truncated: true,
        output: null,
        outFiles: ['notes.txt'],
      }),
    });
    render(<BotRunScreen runId="r1" />);
    const wrote = await screen.findByRole('region', {
      name: 'What the bot wrote',
    });
    expect(wrote).toBeVisible();
    expect(
      within(wrote).getByText(
        'The bot finished without a result. It left notes.txt.',
      ),
    ).toBeVisible();
    const printed = screen.getByRole('region', {
      name: 'What the run printed',
    });
    // A line that is only `{}` says nothing to a person.
    expect(printed.textContent).not.toContain('\n{}\n');
    expect(
      within(printed).getByText(
        'What the run printed (the end of a longer log)',
      ),
    ).toBeVisible();
    expect(
      within(printed).getByText(/--- ended: OpenCode stopped/),
    ).toBeVisible();
    expect(within(printed).getByRole('button', { name: 'Copy' })).toBeVisible();
  });

  it('a run in shadow says so, and what it would have posted can be posted from its page', async () => {
    const api = own(botRun({ outcome: 'tried', shadow: true, posted: false }), {
      'bot:log': () => ({
        log: 'x',
        truncated: false,
        output: null,
        outFiles: [],
      }),
      'bot:postTry': () => ({ ok: true }),
    });
    render(<BotRunScreen runId="r1" />);
    expect(await screen.findByText(/In shadow, nothing posted/)).toBeVisible();
    expect(screen.getByText('What it would have posted')).toBeVisible();
    await click('Post it to #417');
    expect(callsOf(api.calls, 'bot:postTry')).toEqual([['r1']]);
  });

  it('a fix made in shadow is decided on its own page, not the waiting list', async () => {
    const api = own(
      botRun({
        outcome: 'tried',
        shadow: true,
        posted: false,
        comment: null,
        report: null,
        custom: { nothing: false, tags: [] },
        fix: botFix(),
        fixDiff: FIX_DIFF,
      } as never),
      {
        'bot:log': () => ({
          log: 'x',
          truncated: false,
          output: null,
          outFiles: [],
        }),
        'bot:fix': () => ({ ok: true }),
      },
    );
    render(<BotRunScreen runId="r1" />);
    expect(await screen.findByText('The fix it made, in shadow')).toBeVisible();
    await click('Push to feature/retry-uploads');
    expect(callsOf(api.calls, 'bot:fix')).toEqual([['r1', 'push']]);
    expect(screen.queryByRole('button', { name: /Post it to/ })).toBeNull();
  });

  it('shows the report as the bot wrote it, valid or not', async () => {
    own(failed(), {
      'bot:log': () => ({
        log: 'x',
        truncated: false,
        output: '{"size":"huge"',
        outFiles: ['report.json'],
      }),
    });
    render(<BotRunScreen runId="r1" />);
    const wrote = await screen.findByRole('region', {
      name: 'What the bot wrote',
    });
    expect(within(wrote).getByText('{"size":"huge"')).toBeVisible();
  });

  it('a run from before logs were kept says so; a run with a comment keeps its log closed', async () => {
    own(failed(), {
      'bot:log': () => ({
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    const first = render(<BotRunScreen runId="r1" />);
    expect(
      await screen.findByText(
        'Nothing was kept of this run: it ran before Shellie kept run logs.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'What the run printed' }),
    ).toBeNull();
    first.unmount();
    own(botRun(), {
      'bot:log': () => ({
        log: 'x',
        truncated: false,
        output: '{}',
        outFiles: [],
      }),
    });
    render(<BotRunScreen runId="r1" />);
    const summary = await screen.findByText('Run log');
    expect(summary.closest('details')).not.toHaveAttribute('open');
  });

  it('the comment, what it rests on and what it opened', async () => {
    const api = own(botRun(), { 'shell:openExternal': () => undefined });
    render(<BotRunScreen runId="r1" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Triage · #417 Rotate the storage keys without downtime',
      }),
    ).toBeVisible();
    const comment = screen.getByRole('region', { name: 'The comment' });
    expect(
      within(comment).getByText('The comment, as your colleagues see it'),
    ).toBeVisible();
    expect(within(comment).getByText('Size M, risk high.')).toBeVisible();
    expect(within(comment).getByText('Tags added')).toBeVisible();
    const rests = screen.getByRole('region', {
      name: 'What it rests on',
    });
    expect(
      within(rests).getByText(/1 claim it could not open was left out\./),
    ).toBeVisible();
    expect(within(rests).getByText('wiki/retry.md')).toBeVisible();
    expect(
      within(rests).getByText('fenix-export/src/storage/keys.ts'),
    ).toBeVisible();
    expect(within(rests).getByText('Code · lines 12 to 40')).toBeVisible();
    expect(within(rests).getByText('#381')).toBeVisible();
    expect(screen.getByText('What it opened (2)')).toBeVisible();
    expect(screen.getByText(/opencode\/glm-5\.3 · 9k tokens/)).toBeVisible();
    await click('Open in Azure DevOps');
    expect(api.calls.at(-1)).toMatchObject({
      channel: 'shell:openExternal',
      args: ['https://dev.azure.com/acme/Fenix/_workitems/edit/417'],
    });
  });

  it('opens for the project that is active without ever having been picked', async () => {
    own();
    useStore.setState({ connectionId: null });
    render(<BotRunScreen runId="r1" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Triage · #417 Rotate the storage keys without downtime',
      }),
    ).toBeVisible();
  });

  it('saving feedback keeps the page while the run is read again', async () => {
    let asked = 0;
    own(botRun(), {
      'bot:feedback': () => undefined,
      'bot:run': () => {
        asked += 1;
        const answer = {
          run: botRun(),
          bot: botCard().bot,
          itemUrl: null,
        };
        // The second read never answers: the page must not wait for it.
        return asked === 1 ? answer : new Promise<typeof answer>(() => {});
      },
    });
    render(<BotRunScreen runId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Right' }));
    expect(
      await screen.findByText('Saved. Kept on this computer.'),
    ).toBeVisible();
    expect(asked).toBe(2);
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('Right is kept at once; Off asks how, in your own words', async () => {
    const api = own(botRun(), { 'bot:feedback': () => undefined });
    render(<BotRunScreen runId="r1" />);
    const box = await screen.findByRole('region', { name: 'Was this right?' });
    expect(within(box).getByText('Kept on this computer.')).toBeVisible();
    await userEvent.click(within(box).getByRole('button', { name: 'Right' }));
    expect(callsOf(api.calls, 'bot:feedback')).toEqual([['r1', true, '']]);
    expect(
      await within(box).findByText('Saved. Kept on this computer.'),
    ).toBeVisible();
    await userEvent.click(within(box).getByRole('button', { name: 'Off' }));
    await userEvent.type(
      within(box).getByRole('textbox', {
        name: 'If it was off, say how, in your own words.',
      }),
      'Two days at most',
    );
    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    expect(callsOf(api.calls, 'bot:feedback').at(-1)).toEqual([
      'r1',
      false,
      'Two days at most',
    ]);
  });

  it('feedback given before is shown', async () => {
    own(botRun({ feedback: { right: false, note: 'Too big' } }));
    render(<BotRunScreen runId="r1" />);
    expect(await screen.findByRole('textbox')).toHaveValue('Too big');
    expect(screen.getByRole('button', { name: 'Off' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('a failed run: its reason, which bot, Try again, no comment card, no feedback and no empty side', async () => {
    const api = own(
      botRun({
        outcome: 'failed',
        reason: 'The bot handed back no report',
        report: null,
        comment: null,
        posted: false,
        read: [],
      }),
      { 'bot:retry': () => undefined },
    );
    render(<BotRunScreen runId="r1" />);
    expect(
      await screen.findByText('The bot handed back no report', {
        selector: 'strong',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', {
        name: 'Triage · #417 Rotate the storage keys without downtime',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/Nothing was posted\. The item is tried once more/),
    ).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Was this right?' }),
    ).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'What it rests on' }),
    ).toBeNull();
    await click('Try again');
    expect(callsOf(api.calls, 'bot:retry')).toEqual([[417, 'triage', null]]);
    expect(
      await screen.findByRole('button', { name: 'Given to the bots again' }),
    ).toBeDisabled();
  });

  it('a failed run that a newer one took care of says so and has no Try again; a refusal shows', async () => {
    const first = own(failed(), {
      'bot:run': () => ({
        run: failed(),
        bot: botCard().bot,
        itemUrl: null,
        newer: NEWER_DONE,
      }),
    });
    const { unmount } = render(<BotRunScreen runId="r1" />);
    expect(await screen.findByText(NEWER_DONE)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(callsOf(first.calls, 'bot:retry')).toEqual([]);
    unmount();
    own(failed(), {
      'bot:retry': () => {
        throw new Error(NEWER_GOING);
      },
    });
    render(<BotRunScreen runId="r1" />);
    await screen.findByRole('button', { name: 'Try again' });
    await click('Try again');
    expect(await screen.findByText(NEWER_GOING)).toBeVisible();
  });

  it('a Brain keeper’s run says it checked, not triaged', async () => {
    installFakeApi({
      'bot:run': () => ({
        run: botRun({
          botId: 'keeper',
          keeper: 'proposal',
          report: null,
          comment: null,
        }),
        bot: keeperCard().bot,
        itemUrl: null,
      }),
      'bot:log': () => ({
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    render(<BotRunScreen runId="r1" />);
    expect(await screen.findByText(/^Checked /)).toBeVisible();
    expect(screen.queryByText(/^Triaged /)).toBeNull();
    expect(
      screen.getByRole('heading', { name: /^Brain keeper · #417/ }),
    ).toBeVisible();
  });

  it('a run that is not kept any more', async () => {
    installFakeApi({ 'bot:run': () => null });
    render(<BotRunScreen runId="gone" />);
    expect(
      await screen.findByText(/This run is not kept any more\./),
    ).toBeVisible();
  });

  it('a colleague’s triage: the comment from Azure DevOps, no feedback', async () => {
    installFakeApi({
      'bot:teamRun': () => ({
        itemId: 415,
        title: 'Retry export uploads on a 503',
        comment:
          '<div><b>Size S, risk low.</b> One place.</div><div>Triage, by Shellie</div>',
        by: 'Bram Claes',
        at: at(17, 20),
        tags: ['triaged', 'size-s', 'risk-low'],
        itemUrl: null,
      }),
    });
    render(<BotRunScreen itemId={415} />);
    expect(
      await screen.findByText('The comment, as it is on the work item'),
    ).toBeVisible();
    expect(screen.getByText(/Size S, risk low\. One place\./)).toBeVisible();
    expect(screen.getByText(/on Bram’s computer/)).toBeVisible();
    expect(screen.getByText('size-s')).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Was this right?' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Open in Azure DevOps' }),
    ).toBeNull();
  });

  it('Azure DevOps cannot be asked: says why and tries again', async () => {
    let n = 0;
    installFakeApi({
      'bot:teamRun': () => {
        if ((n += 1) === 1) throw new Error('The work item is gone');
        return {
          itemId: 415,
          title: 'T',
          comment: null,
          by: null,
          at: null,
          tags: [],
          itemUrl: null,
        };
      },
    });
    render(<BotRunScreen itemId={415} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The work item is gone',
    );
    await click('Try again');
    expect(
      await screen.findByText(
        'No comment that ends with “Triage, by Shellie”.',
      ),
    ).toBeVisible();
  });
});

describe('the week on the Bots page', () => {
  it('counts posted and failed runs a day for seven days, today last; tries are left out', () => {
    const now = new Date(2026, 11, 6, 12);
    const on = (day: number) => new Date(2026, 11, day, 9).toISOString();
    const week = weekDays(
      [
        botRow({ startedAt: on(6) }),
        botRow({ startedAt: on(6), outcome: 'failed' }),
        botRow({ startedAt: on(4), outcome: 'tried' }),
        botRow({ startedAt: on(30 - 31), outcome: 'posted' }),
        botRow({ startedAt: on(1) }),
      ],
      now,
    );
    expect(week.map((d) => d.day)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(week.map((d) => [d.posted, d.failed])).toEqual([
      [0, 0],
      [1, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [1, 1],
    ]);
  });
});

describe('the Brain keeper on the screens', () => {
  const withKeeper = (over: Partial<BotsView> = {}) =>
    botsView({
      bots: [botCard(), keeperCard()],
      addable: [],
      settings: {
        ...botsView().settings,
        accepted: { triage: botGrant('triage'), keeper: botGrant('keeper') },
      },
      ...over,
    });

  it('a proposal waits with what would change, why and what it rests on', async () => {
    open(withKeeper({ proposals: [keeperProposal()], questions: [] }));
    render(<BotsScreen />);
    const waiting = within(
      await screen.findByRole('region', { name: 'Waiting for you' }),
    );
    // One thing waits: its row is open.
    expect(
      waiting.getByText('Brain keeper · a change to Orders'),
    ).toBeVisible();
    expect(waiting.getByRole('button', { name: 'Hide' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const card = screen.getByRole('article', {
      name: 'Proposal for wiki/orders.md',
    });
    const c = within(card);
    expect(c.getByText(/Decided on the customer call/)).toBeVisible();
    const diff = c.getByLabelText('What would change');
    expect(diff.querySelector('del')?.textContent).toContain('every');
    expect(diff.querySelector('ins')?.textContent).toContain('only');
    const rests = within(c.getByRole('list', { name: 'What it rests on' }));
    expect(rests.getByText(/We agreed: only lines/)).toBeVisible();
    expect(rests.getByText('Tom Maes, on the work item')).toBeVisible();
    expect(rests.getByText('Pull request 318')).toBeVisible();
    expect(rests.getByText('shop/src/reorder.ts')).toBeVisible();
    expect(
      c.getByRole('link', { name: '#402 Reorder a past order' }),
    ).toHaveAttribute('href', expect.stringContaining('/edit/402'));
    expect(
      waiting.getByText(
        '1 thing waits for you · any colleague may answer the Brain keeper, the first answer counts',
      ),
    ).toBeVisible();
  });

  it('accept, accept as edited, and decline with a reason', async () => {
    const api = open(withKeeper({ proposals: [keeperProposal()] }), botTeam(), {
      'bot:proposal': () => 'ok',
    });
    render(<BotsScreen />);
    await screen.findByRole('article', { name: /Proposal/ });
    await click('Accept');
    await click('Edit first');
    const field = screen.getByLabelText(/The passage as it will be/);
    await userEvent.clear(field);
    await userEvent.type(field, 'Only orderable lines.');
    await click('Accept as edited');
    // In the app the card goes once the answer is in; here the fake keeps it.
    await click('Cancel');
    await click('Decline');
    await userEvent.type(screen.getByLabelText(/Why not/), 'Not decided yet.');
    await click('Decline it');
    expect(callsOf(api.calls, 'bot:proposal')).toEqual([
      ['p1', { accept: true }],
      ['p1', { accept: true, after: 'Only orderable lines.' }],
      ['p1', { accept: false, reason: 'Not decided yet.' }],
    ]);
  });

  it('a proposal the page moved away from can only be declined', async () => {
    open(withKeeper({ proposals: [keeperProposal({ fits: false })] }));
    render(<BotsScreen />);
    expect(
      await screen.findByText(/The page changed since this was proposed/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit first' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled();
  });

  it('an accept that comes back stale, or answered by a colleague, says so', async () => {
    let answer: 'stale' | 'answered' = 'stale';
    open(withKeeper({ proposals: [keeperProposal()] }), botTeam(), {
      'bot:proposal': () => answer,
    });
    render(<BotsScreen />);
    await screen.findByRole('article', { name: /Proposal/ });
    await click('Accept');
    expect(
      await screen.findByText(/The page changed since this was proposed/),
    ).toBeVisible();
    answer = 'answered';
    await click('Decline');
    await click('Decline it');
    expect(
      await screen.findByText('A colleague answered it first.'),
    ).toBeVisible();
  });

  it('a new page is shown as new', async () => {
    open(
      withKeeper({
        proposals: [
          keeperProposal({
            before: '',
            after: '# Reorder\n\nHow it works.',
            page: 'wiki/reorder.md',
            pageTitle: null,
            section: null,
          }),
        ],
      }),
    );
    render(<BotsScreen />);
    const card = await screen.findByRole('article', { name: /Proposal/ });
    expect(
      screen.getByText('Brain keeper · a new page reorder.md'),
    ).toBeVisible();
    expect(card.querySelector('del')).toBeNull();
  });

  it('a question is answered, or set aside', async () => {
    const api = open(withKeeper({ questions: [keeperQuestion()] }), botTeam(), {
      'bot:question': () => 'ok',
    });
    render(<BotsScreen />);
    const card = await screen.findByRole('article', { name: 'A question' });
    expect(
      within(card).getByText(/Does a quote that was never ordered/),
    ).toBeVisible();
    await click('Answer');
    await userEvent.type(
      screen.getByLabelText(/Your answer is kept/),
      'For 30 days.',
    );
    await click('Save the answer');
    await click('Cancel');
    await click('Not a question for us');
    expect(callsOf(api.calls, 'bot:question')).toEqual([
      ['q1', { answer: 'For 30 days.' }],
      ['q1', { dismiss: true }],
    ]);
  });

  it('proposals show on a computer that runs no bots, and mark the left bar', async () => {
    const view = botsOff({
      bots: [botCard({ state: 'not-on' }), keeperCard({ state: 'not-on' })],
      proposals: [keeperProposal()],
    });
    open(view);
    render(<BotsScreen />);
    expect(
      await screen.findByRole('article', { name: /Proposal/ }),
    ).toBeVisible();
    expect(navMark(view)).toEqual({
      kind: 'wait',
      text: '',
      note: '1 proposal for the brain waits for an answer',
    });
    expect(navMark(botsOff())?.kind).toBe('off');
  });

  it('a kind the project does not have is offered in the crew, and added for everyone', async () => {
    const api = open(botsView(), botTeam(), { 'bot:add': () => undefined });
    render(<BotsScreen />);
    const crew = within(
      await screen.findByRole('region', { name: 'The crew' }),
    );
    expect(crew.getByText('Not in the crew')).toBeVisible();
    expect(
      crew.getByText(/proposes what the brain should learn/),
    ).toBeVisible();
    await click('Add Brain keeper to the crew');
    expect(callsOf(api.calls, 'bot:add')).toEqual([['keeper']]);
  });

  it('the keeper’s card and rows say what it did in its own words', async () => {
    open(
      withKeeper({
        runs: [
          botRow({
            id: 'k1',
            botId: 'keeper',
            itemId: 402,
            itemTitle: 'Reorder a past order',
            size: null,
            risk: null,
            keeper: 'proposal',
          }),
          botRow({
            id: 'k2',
            botId: 'keeper',
            itemId: 390,
            itemTitle: 'Fix a typo',
            size: null,
            risk: null,
            keeper: 'nothing',
          }),
          botRow({ id: 't1' }),
        ],
      }),
    );
    render(<BotsScreen />);
    const crew = within(
      await screen.findByRole('region', { name: 'The crew' }),
    );
    expect(
      crew.getByText(
        '7 closed items this week on this computer · 2 proposed · 1 asked · 4 already in the brain · 3 accepted, 1 declined so far · 212k tokens · €0.40',
      ),
    ).toBeVisible();
    expect(crew.queryByText('Not in the crew')).toBeNull();
    const runs = within(screen.getByRole('region', { name: 'Runs' }));
    expect(runs.getByText('Proposed a change to the brain')).toBeVisible();
    expect(runs.getByText('The brain already has it')).toBeVisible();
    expect(runs.getAllByRole('img', { name: 'Done' })).toHaveLength(2);
    expect(runs.getAllByRole('img', { name: 'Posted' })).toHaveLength(1);
  });

  it('the keeper’s own page: what it may do, its proposals, and no try', async () => {
    useStore.setState({ screen: { kind: 'bot', botId: 'keeper' } });
    open(withKeeper({ proposals: [keeperProposal()] }));
    render(<BotScreen botId="keeper" />);
    expect(
      await screen.findByRole('heading', { name: 'Brain keeper' }),
    ).toBeVisible();
    const may = within(
      screen.getByRole('complementary', { name: 'What it may do' }),
    );
    expect(
      may.getByText(/A closed work item .* with a merged pull request/),
    ).toBeVisible();
    expect(may.getByText(/One proposal or one question/)).toBeVisible();
    expect(
      may.getByText('The merged pull requests linked to the work item'),
    ).toBeVisible();
    expect(
      may.getByText(
        '7 closed items checked · 2 proposed · 1 asked · 4 already in the brain',
      ),
    ).toBeVisible();
    expect(may.getByText('3 accepted · 1 declined')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Try it on an item' }),
    ).toBeNull();
    expect(
      within(screen.getByRole('region', { name: 'Waiting for you' })).getByRole(
        'article',
        { name: /Proposal/ },
      ),
    ).toBeVisible();
  });

  it('a keeper file from a newer Shellie is said, not hidden', async () => {
    open(withKeeper({ keeperUnreadable: true }));
    render(<BotsScreen />);
    expect(
      await screen.findByText(/were written by a newer Shellie/),
    ).toBeVisible();
  });
});

describe('a bot made of blocks', () => {
  const GUARD_COMMENT =
    'Out of scope: payments are the customer’s.\n\n**Rests on:**\n- Payments are not ours. (Scope)\n\n**Tagged:** `scope-out`\n\nScope guard, by Shellie · ran on Dries’s computer';
  const withGuard = (over: Partial<BotsView> = {}) =>
    botsView({
      bots: [botCard(), guardCard()],
      addable: ['keeper'],
      ...over,
    });
  const guardRow = (over: Parameters<typeof botRow>[0] = {}) =>
    botRow({
      id: 'g1',
      botId: 'scope-guard',
      itemId: 431,
      itemTitle: 'Take card payments',
      size: null,
      risk: null,
      custom: { nothing: false, tags: ['scope-out'] },
      ...over,
    });

  it('a ready-made bot the project does not have is offered in the crew, with what it does', async () => {
    const api = open(
      botsView({ addable: ['keeper', 'scope-guard'] }),
      botTeam(),
      { 'bot:add': () => undefined },
    );
    render(<BotsScreen />);
    const crew = within(
      await screen.findByRole('region', { name: 'The crew' }),
    );
    expect(crew.getAllByText('Not in the crew')).toHaveLength(2);
    expect(crew.getByText(/says whether it fits/)).toBeVisible();
    await click('Add Scope guard to the crew');
    expect(callsOf(api.calls, 'bot:add')).toEqual([['scope-guard']]);
  });

  it('its card and rows say what it did in its own words', async () => {
    open(
      withGuard({
        runs: [
          guardRow(),
          guardRow({
            id: 'g2',
            itemId: 432,
            itemTitle: 'Fix a typo',
            custom: { nothing: true, tags: [] },
          }),
          guardRow({
            id: 'g3',
            itemId: 433,
            itemTitle: 'Reading',
            outcome: 'running',
            endedAt: null,
            custom: null,
          }),
        ],
      }),
    );
    render(<BotsScreen />);
    const crew = within(
      await screen.findByRole('region', { name: 'The crew' }),
    );
    expect(crew.getByText('Scope guard')).toBeVisible();
    expect(crew.getByText(/says whether it fits/)).toBeVisible();
    const runs = within(screen.getByRole('region', { name: 'Runs' }));
    expect(runs.getByText('Tagged scope-out')).toBeVisible();
    expect(runs.getByText('Nothing to say')).toBeVisible();
    expect(runs.getByText('Reading…')).toBeVisible();
  });

  it('its page says what it may do from its own blocks, and it can be tried', async () => {
    useStore.setState({ screen: { kind: 'bot', botId: 'scope-guard' } });
    open(withGuard());
    render(<BotScreen botId="scope-guard" />);
    const may = within(
      await screen.findByRole('complementary', { name: 'What it may do' }),
    );
    // What starts it, in words: its own tag is not the reason a person reads.
    expect(
      may.getByText(
        'A new work item in Fenix Logistics this bot has not read yet.',
      ),
    ).toBeVisible();
    expect(
      may.getByText(/A tag so it never reads the same item twice/),
    ).toBeVisible();
    expect(may.getByText('(scope-guard-checked)')).toHaveClass('muted');
    expect(may.getByText('One comment on the work item')).toBeVisible();
    for (const tag of ['scope-in', 'scope-out', 'scope-unclear'])
      expect(may.getByText(tag)).toBeVisible();
    expect(
      may.queryByText(/code/i, { selector: '.bot-rail-row:nth-child(2) span' }),
    ).toBeNull();
    expect(may.getByText('Check an item it has checked before')).toBeVisible();
    expect(may.getByText('3 items checked')).toBeVisible();
    await click('Try it on an item');
    expect(went()).toEqual({ kind: 'bot-try', botId: 'scope-guard' });
  });

  it('the setup says what each bot may read and write, and offers a try of one that can be tried', async () => {
    useStore.setState({ screen: { kind: 'bot-setup' } });
    open(
      botsOff({
        bots: [
          keeperCard({ state: 'not-on' }),
          guardCard({ state: 'not-on' }),
          botCard({ state: 'not-on' }),
        ],
      }),
    );
    render(<BotSetupScreen />);
    const panel = within(
      await screen.findByRole('complementary', { name: 'What you switch on' }),
    );
    expect(panel.getByText('May read the brain and work items.')).toBeVisible();
    expect(
      panel.getByText(
        'May write one comment and set its tags (scope-in, scope-out, scope-unclear) on a new work item.',
      ),
    ).toBeVisible();
    expect(
      panel.getByText(
        'May keep one proposal or question in the brain, and set one tag on a closed work item.',
      ),
    ).toBeVisible();
    expect(
      panel.getByText(
        'May write one comment and three tags on a new work item.',
      ),
    ).toBeVisible();
    expect(
      panel.getByRole('button', { name: 'Try Scope guard first' }),
    ).toBeVisible();
  });

  it('a draft that changes what the bot is made of says so, and what gives it more', async () => {
    useStore.setState({ screen: { kind: 'bot', botId: 'scope-guard' } });
    const card = guardCard();
    const blocks = card.bot.blocks!;
    const text = (over: Partial<typeof blocks>) => ({
      name: card.bot.name,
      job: card.bot.job,
      blocks: { ...blocks, ...over },
    });
    open(
      withGuard({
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
    render(<BotScreen botId="scope-guard" />);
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
        'This gives the bot more. Every colleague ticks again before it runs for them.',
      ),
    ).toHaveClass('bot-block-more');
  });

  it('a draft that only takes away asks for the tick too, without the warning', async () => {
    useStore.setState({ screen: { kind: 'bot', botId: 'scope-guard' } });
    const card = guardCard();
    const text = (tags: string[]) => ({
      name: card.bot.name,
      job: card.bot.job,
      blocks: { ...card.bot.blocks!, tags },
    });
    open(
      withGuard({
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
    render(<BotScreen botId="scope-guard" />);
    expect(
      await screen.findByText('No longer sets the tag scope-unclear'),
    ).toBeVisible();
    expect(
      screen.getByText('Every colleague ticks again before it runs for them.'),
    ).not.toHaveClass('bot-block-more');
    expect(screen.queryByText(/gives the bot more/)).toBeNull();
  });

  it('a run of it shows the comment and the tags that went on', async () => {
    installFakeApi({
      'bot:run': () => ({
        run: botRun({
          ...guardRow(),
          report: null,
          comment: GUARD_COMMENT,
        }),
        bot: guardCard().bot,
        itemUrl: 'https://dev.azure.com/acme/Fenix/_workitems/edit/431',
      }),
      'bot:log': () => ({
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    render(<BotRunScreen runId="g1" />);
    const main = within(
      await screen.findByRole('region', { name: 'The comment' }),
    );
    expect(main.getByText(/Out of scope: payments/)).toBeVisible();
    // Only the tags the bot chose: its own mark is how it never reads an item twice, not something it said.
    expect(main.queryByText('scope-guard-checked')).toBeNull();
    expect(main.getByText('scope-out', { selector: '.tag' })).toBeVisible();
    expect(main.queryByText('triaged')).toBeNull();
    expect(screen.getByText(/^Checked /)).toBeVisible();
  });

  it('a run with nothing to say says so, and that it is not looked at again', async () => {
    installFakeApi({
      'bot:run': () => ({
        run: botRun({
          ...guardRow({ custom: { nothing: true, tags: [] } }),
          report: null,
          comment: null,
        }),
        bot: guardCard().bot,
        itemUrl: 'https://dev.azure.com/acme/Fenix/_workitems/edit/431',
      }),
      'bot:log': () => ({
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    render(<BotRunScreen runId="g1" />);
    expect(await screen.findByText('Nothing to say')).toBeVisible();
    expect(
      screen.getByText('No comment was written. It is not looked at again.'),
    ).toBeVisible();
  });

  it('a try shows only the tags the bot chose', async () => {
    open(
      withGuard({ tried: { itemId: 431, runId: 'g1', reason: null } }),
      botTeam(),
      {
        'bot:items': () => [],
        'bot:run': () => ({
          run: botRun({
            ...guardRow({ outcome: 'tried' }),
            report: null,
            posted: false,
            comment: 'Out of scope.',
          }),
          bot: guardCard().bot,
          itemUrl: null,
        }),
      },
    );
    render(<BotTryScreen botId="scope-guard" />);
    expect(await screen.findByText('Tags it would add')).toBeVisible();
    expect(screen.getByText('scope-out', { selector: '.tag' })).toBeVisible();
    expect(screen.queryByText('scope-guard-checked')).toBeNull();
  });

  it('a try asks for the items by the bot’s own marks, and words them as checks', async () => {
    useStore.setState({ screen: { kind: 'bot-try', botId: 'scope-guard' } });
    const picks: BotPick[] = [
      {
        id: 431,
        title: 'Take card payments',
        type: 'Issue',
        state: 'triaged',
        changedAt: '2026-12-05T09:00:00.000Z',
        by: 'Anna Peeters',
        size: null,
        risk: 'high',
      },
      {
        id: 432,
        title: 'Fix a typo',
        type: 'Issue',
        state: 'new',
        changedAt: '2026-12-05T09:00:00.000Z',
        by: 'Anna Peeters',
        size: null,
        risk: null,
      },
    ];
    const api = open(withGuard(), botTeam(), { 'bot:items': () => picks });
    render(<BotTryScreen botId="scope-guard" />);
    expect(await screen.findByText('Issue · not checked')).toBeVisible();
    // A failed build is read, not checked.
    expect(
      pickNote({ ...picks[1], id: buildKey(31), type: 'api' }, false),
    ).toBe('api · not read');
    // A try may take any build; the list says when a real run would not.
    expect(
      pickNote(
        { ...picks[1], id: buildKey(33), type: 'api', notTeam: true },
        false,
      ),
    ).toBe(
      'api · not read · a real run would skip it: not by a member of the team',
    );
    // When the tracker said why nobody counts as team, that is said instead.
    expect(
      pickNote(
        {
          ...picks[1],
          id: buildKey(33),
          type: 'web',
          notTeam: true,
          notTeamWhy: 'GitHub did not list the repository’s collaborators.',
        },
        false,
      ),
    ).toBe(
      'web · not read · a real run would skip it: GitHub did not list the repository’s collaborators.',
    );
    expect(
      screen.getByText(/^checked on .* · try it again without posting$/),
    ).toBeVisible();
    expect(callsOf(api.calls, 'bot:items').at(-1)).toEqual(['', 'scope-guard']);
  });
});

describe('a bot that starts on a pull request', () => {
  const SUMMARY =
    'The retry never ends.\n\n1 comment on lines of the change.\n\nPull request reviewer, by Shellie · ran on Dries’s computer · version 2';
  const withReviewer = (over: Partial<BotsView> = {}) =>
    botsView({ bots: [botCard(), reviewerCard()], addable: [], ...over });
  const prRun = (over: Parameters<typeof botRun>[0] = {}) =>
    botRun({
      id: 'p1',
      botId: 'pr-reviewer',
      itemId: prKey(9),
      itemTitle: 'Retry uploads',
      size: null,
      risk: null,
      report: null,
      custom: { nothing: false, tags: [] },
      comment: SUMMARY,
      pr: {
        id: 9,
        repo: 'api',
        version: 2,
        url: 'https://ado.example/pr/9',
        findings: [
          { file: 'src/upload.ts', line: 14, says: 'This loops forever.' },
        ],
      },
      ...over,
    });

  it('says on its page what starts it, what it may write and that it never votes', async () => {
    open(withReviewer(), botTeam());
    render(<BotScreen botId="pr-reviewer" />);
    expect(
      await screen.findByText(
        /A pull request in .* is opened or gets new commits/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText('Up to ten comments, each on a line of the change'),
    ).toBeVisible();
    expect(
      screen.getByText('Approve, reject or vote on the pull request'),
    ).toBeVisible();
    // It waits for a quiet pull request, and a later version gets only what is new.
    expect(
      screen.getByText(/It waits until nobody pushed for 10 minutes/),
    ).toBeVisible();
    expect(
      screen.getByText(/On a later version, only what is new/),
    ).toBeVisible();
    expect(screen.queryByText(/pr-reviewer-checked/)).toBeNull();
  });

  it('is tried on a pull request, and what it would post shows the lines', async () => {
    const picks: BotPick[] = [
      {
        id: prKey(9),
        title: 'Retry uploads',
        type: 'api',
        state: 'new',
        changedAt: '2026-12-05T09:00:00.000Z',
        by: 'Anna Peeters',
        size: null,
        risk: null,
      },
    ];
    open(
      withReviewer({
        tried: { itemId: prKey(9), runId: 'p1', reason: null },
      }),
      botTeam(),
      {
        'bot:items': () => picks,
        'bot:run': () => ({
          run: prRun({ outcome: 'tried', posted: false }),
          bot: reviewerCard().bot,
          itemUrl: 'https://ado.example/pr/9',
        }),
      },
    );
    render(<BotTryScreen botId="pr-reviewer" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Try Pull request reviewer on a pull request',
      }),
    ).toBeVisible();
    expect(
      await screen.findByText('api · by Anna Peeters · not read'),
    ).toBeVisible();
    expect(screen.getByText('PR 9')).toBeVisible();
    expect(
      await screen.findByRole('button', {
        name: 'Run Pull request reviewer on pull request 9',
      }),
    ).toBeVisible();
    expect(await screen.findByText('src/upload.ts:14')).toBeVisible();
    expect(screen.getByText('This loops forever.')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Post it to pull request 9' }),
    ).toBeEnabled();
    expect(screen.queryByText('Tags it would add')).toBeNull();
  });

  it('a run reads as a summary and its comments on lines, with no tags', async () => {
    open(withReviewer(), botTeam(), {
      'bot:run': () => ({
        run: prRun(),
        bot: reviewerCard().bot,
        itemUrl: 'https://ado.example/pr/9',
      }),
    });
    render(<BotRunScreen runId="p1" />);
    expect(await screen.findByText('src/upload.ts:14')).toBeVisible();
    expect(
      screen.getByText('And 1 comment on lines of version 2, below'),
    ).toBeVisible();
    expect(screen.queryByText('pr-reviewer-checked')).toBeNull();
    expect(screen.queryByText('Tags added')).toBeNull();
  });

  it('in the list of runs says what it left', async () => {
    open(
      withReviewer({
        runs: [prRun()],
      }),
      botTeam(),
    );
    render(<BotsScreen />);
    expect(
      await screen.findByText('A summary and 1 comment on lines'),
    ).toBeVisible();
  });
});

describe('a bot that starts on a merged pull request', () => {
  const CHANGE = {
    page: '/Uploads',
    kind: 'replace' as const,
    find: 'An upload is sent once.',
    text: 'An upload is sent up to three times.',
    why: 'Pull request 8 made it three tries.',
  };
  const withWikiKeeper = (over: Partial<BotsView> = {}) =>
    botsView({ bots: [botCard(), wikiKeeperCard()], addable: [], ...over });
  const wikiRun = (over: Parameters<typeof botRun>[0] = {}) =>
    botRun({
      id: 'w1',
      botId: 'wiki-keeper',
      itemId: prKey(8),
      itemTitle: 'Retry uploads three times',
      size: null,
      risk: null,
      report: null,
      custom: { nothing: false, tags: [] },
      comment: CHANGE.why,
      wiki: {
        pr: { id: 8, repo: 'api', url: 'https://ado.example/pr/8' },
        wiki: { id: 'w', name: 'Fenix.wiki' },
        change: { page: CHANGE.page, kind: CHANGE.kind, why: CHANGE.why },
        url: 'https://ado.example/wiki/Uploads',
      },
      wikiChange: CHANGE,
      ...over,
    });

  it('says on its page what starts it, the one change it may make and what it cannot', async () => {
    open(withWikiKeeper(), botTeam());
    render(<BotScreen botId="wiki-keeper" />);
    expect(
      await screen.findByText(/A pull request in .* is completed/),
    ).toBeVisible();
    expect(
      screen.getByText(/One change to one page of the project’s wiki/),
    ).toBeVisible();
    expect(screen.getByText('Delete, move or rename a page')).toBeVisible();
    expect(
      screen.getByText(/Wiki: Read & write, Code: Read & write/),
    ).toBeVisible();
    expect(screen.queryByText(/wiki-keeper-checked/)).toBeNull();
  });

  it('is tried on a merged pull request, and what it would change shows before anything is saved', async () => {
    const picks: BotPick[] = [
      {
        id: prKey(8),
        title: 'Retry uploads three times',
        type: 'api',
        state: 'new',
        changedAt: '2026-12-16T09:00:00.000Z',
        by: 'Anna Peeters',
        size: null,
        risk: null,
      },
    ];
    const api = open(
      withWikiKeeper({
        tried: { itemId: prKey(8), runId: 'w1', reason: null },
      }),
      botTeam(),
      {
        'bot:items': () => picks,
        'bot:run': () => ({
          run: wikiRun({ outcome: 'tried', posted: false }),
          bot: wikiKeeperCard().bot,
          itemUrl: 'https://ado.example/pr/8',
        }),
        'bot:postTry': () => ({ ok: true }),
      },
    );
    render(<BotTryScreen botId="wiki-keeper" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Try Wiki keeper on a merged pull request',
      }),
    ).toBeVisible();
    expect(
      await screen.findByText(/^api · merged .* · not read$/),
    ).toBeVisible();
    expect(await screen.findByText('/Uploads')).toBeVisible();
    expect(screen.getByText(CHANGE.why)).toBeVisible();
    // The passage as it was and as it will be, word by word.
    expect(screen.getByLabelText('What would change')).toHaveTextContent(
      'An upload is sent once.up to three times.',
    );
    expect(screen.getByText('Nothing was saved')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save it in the wiki' }),
    );
    expect(callsOf(api.calls, 'bot:postTry')).toEqual([['w1']]);
  });

  it.each([
    ['replace', /^The passage was on the page, once,/],
    ['append', /^The passage goes at the end of the page/],
    ['new', /^The wiki had no page there/],
  ] as const)('what a %s rests on', async (kind, says) => {
    const change = {
      ...CHANGE,
      kind,
      find: kind === 'replace' ? CHANGE.find : null,
    };
    open(withWikiKeeper(), botTeam(), {
      'bot:run': () => ({
        run: wikiRun({
          wiki: { ...wikiRun().wiki!, change },
          wikiChange: change,
        }),
        bot: wikiKeeperCard().bot,
        itemUrl: null,
      }),
    });
    render(<BotRunScreen runId="w1" />);
    expect(await screen.findByText(says)).toBeVisible();
    if (kind !== 'replace')
      expect(screen.queryByText(/The passage was on the page/)).toBeNull();
  });

  it('a run that saved reads as the change, with a way to the page', async () => {
    const api = open(withWikiKeeper(), botTeam(), {
      'bot:run': () => ({
        run: wikiRun(),
        bot: wikiKeeperCard().bot,
        itemUrl: 'https://ado.example/pr/8',
      }),
      'shell:openExternal': () => undefined,
    });
    render(<BotRunScreen runId="w1" />);
    expect(
      await screen.findByText('What it changed in the wiki'),
    ).toBeVisible();
    expect(screen.getByText(/Saved in the wiki/)).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the page' }),
    );
    expect(
      api.calls.filter((c) => c.channel === 'shell:openExternal').at(-1)?.args,
    ).toEqual(['https://ado.example/wiki/Uploads']);
    expect(
      screen.queryByRole('button', { name: 'Save it in the wiki' }),
    ).toBeNull();
  });

  it('a run in shadow can be saved by a person, and one that found nothing says so', async () => {
    let run = wikiRun({ outcome: 'tried', posted: false, shadow: true });
    open(withWikiKeeper(), botTeam(), {
      'bot:run': () => ({
        run,
        bot: wikiKeeperCard().bot,
        itemUrl: 'https://ado.example/pr/8',
      }),
    });
    const first = render(<BotRunScreen runId="w1" />);
    expect(
      await screen.findByText('What it would change in the wiki'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Save it in the wiki' }),
    ).toBeEnabled();
    expect(
      screen.getByText(/The bot is in shadow, so it saved nothing/),
    ).toBeVisible();
    first.unmount();
    run = wikiRun({
      comment: null,
      custom: { nothing: true, tags: [] },
      wiki: { ...wikiRun().wiki!, change: null, url: null },
      wikiChange: null,
    });
    render(<BotRunScreen runId="w1" />);
    expect(
      await screen.findByText('Nothing to change in the wiki'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Save it in the wiki' }),
    ).toBeNull();
  });

  it('in the list of runs says what it changed', async () => {
    open(withWikiKeeper({ runs: [wikiRun()] }), botTeam());
    render(<BotsScreen />);
    expect(
      await screen.findByText('A change to the wiki page /Uploads'),
    ).toBeVisible();
  });
});

describe('a bot that starts on a failed build', () => {
  const withFixer = (over: Partial<BotsView> = {}) =>
    botsView({ bots: [botCard(), fixerCard()], addable: [], ...over });
  const { diff: _diff, ...fixRow } = botFix();
  const fixRun = (over: Parameters<typeof botRun>[0] = {}) =>
    botRun({
      id: 'f1',
      botId: 'ci-fixer',
      itemId: buildKey(31),
      itemTitle: 'CI 20261206.3 on feature/retry-uploads',
      size: null,
      risk: null,
      report: null,
      custom: { nothing: false, tags: [] },
      comment: null,
      fix: fixRow,
      fixDiff: FIX_DIFF,
      ...over,
    });

  it('says on its page what starts it, that the fix waits, and what it cannot do', async () => {
    open(withFixer(), botTeam());
    render(<BotScreen botId="ci-fixer" />);
    expect(
      await screen.findByText(
        /A build of a main branch in .*, or of a pull request by a member of the project’s team, fails/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Act on a pull request by someone outside the project’s team in Azure DevOps/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Push, merge or open a pull request: you do, or you discard',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('Change the pipeline, hooks or an agent’s settings'),
    ).toBeVisible();
    expect(screen.queryByText(/ci-fixer-checked/)).toBeNull();
  });

  it('a fix waits for you with its reason and its change, and is pushed to the pull request’s branch', async () => {
    const { calls } = open(
      withFixer({ fixes: [fixCard()], runs: [fixRun()] }),
      botTeam(),
      { 'bot:fix': () => ({ ok: true }) },
    );
    render(<BotsScreen />);
    const card = within(
      await screen.findByRole('article', { name: 'Fix for build 20261206.3' }),
    );
    expect(
      screen.getByText(
        'CI fixer · CI 20261206.3 failed at Run tests · a fix is ready',
      ),
    ).toBeVisible();
    expect(card.getByText(/the loop stopped after two tries/)).toBeVisible();
    expect(card.getByText(/tries < 3/)).toHaveClass('fix-add');
    expect(card.getByText(/tries < 2/)).toHaveClass('fix-del');
    // The file's name and the hunks: git's own header lines say nothing to a person.
    expect(
      card.getByText('src/upload.ts', { selector: '.fix-file' }),
    ).toBeVisible();
    expect(card.queryByText(/^diff --git|^index |^\+\+\+ b\//)).toBeNull();
    expect(card.getByText(/pull request 9/)).toBeVisible();
    expect(
      card.getByText(
        'Shellie did not build or test this fix; the next build will. It stays on this computer until you push it.',
      ),
    ).toBeVisible();
    expect(screen.getByText('A fix waits for you')).toBeVisible();
    await userEvent.click(
      card.getByRole('button', { name: 'Push to feature/retry-uploads' }),
    );
    expect(callsOf(calls, 'bot:fix')).toEqual([['f1', 'push']]);
  });

  it('a fix and the keeper’s asks still wait when their bots were removed', async () => {
    const { calls } = open(
      botsView({
        bots: [],
        fixes: [fixCard()],
        proposals: [keeperProposal()],
        questions: [keeperQuestion()],
      }),
      botTeam(),
      { 'bot:fix': () => ({ ok: true }) },
    );
    render(<BotsScreen />);
    const waiting = within(
      await screen.findByRole('region', { name: 'Waiting for you' }),
    );
    expect(waiting.getByText(/^3 things wait for you/)).toBeVisible();
    expect(
      waiting.getByText(
        'A bot · CI 20261206.3 failed at Run tests · a fix is ready',
      ),
    ).toBeVisible();
    expect(waiting.getAllByText(/^Brain keeper · /)).toHaveLength(2);
    await userEvent.click(waiting.getAllByRole('button', { name: 'Show' })[0]);
    await userEvent.click(waiting.getByRole('button', { name: 'Discard' }));
    expect(callsOf(calls, 'bot:fix')).toEqual([['f1', 'discard']]);
  });

  it('a main branch’s fix is opened as a pull request, a refusal is said, and a stale one can only go', async () => {
    const { calls } = open(
      withFixer({
        fixes: [
          fixCard({ prId: null, branch: 'main' }),
          fixCard({
            runId: 'f2',
            buildNumber: '20261206.4',
            state: 'stale',
            left: ['azure-pipelines.yml'],
          }),
        ],
      }),
      botTeam(),
      {
        'bot:fix': () => ({ ok: false, reason: 'The push was refused' }),
      },
    );
    render(<BotsScreen />);
    // Two wait: rows only, and a fix is pushed or opened only with its change open.
    const waiting = within(
      await screen.findByRole('region', { name: 'Waiting for you' }),
    );
    expect(waiting.getByText('2 things wait for you')).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Push|Open a pull/ }),
    ).toBeNull();
    const shows = waiting.getAllByRole('button', { name: 'Show' });
    expect(shows[0]).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(shows[0]);
    const first = within(
      screen.getByRole('article', { name: 'Fix for build 20261206.3' }),
    );
    await userEvent.click(
      first.getByRole('button', { name: 'Open a pull request' }),
    );
    expect(callsOf(calls, 'bot:fix')).toEqual([['f1', 'open']]);
    expect(await first.findByRole('alert')).toHaveTextContent(
      'The push was refused',
    );
    expect(
      waiting.getByText(
        'CI fixer · CI 20261206.4 failed at Run tests · the branch moved since the fix',
      ),
    ).toBeVisible();
    // One open at a time.
    await userEvent.click(waiting.getByRole('button', { name: 'Show' }));
    expect(
      screen.queryByRole('article', { name: 'Fix for build 20261206.3' }),
    ).toBeNull();
    const stale = within(
      screen.getByRole('article', { name: 'Fix for build 20261206.4' }),
    );
    expect(
      stale.getByText('The branch moved since this fix was made.'),
    ).toBeVisible();
    expect(stale.getByText('azure-pipelines.yml')).toBeVisible();
    expect(stale.queryByRole('button', { name: /Push|Open/ })).toBeNull();
    await userEvent.click(stale.getByRole('button', { name: 'Discard' }));
    expect(callsOf(calls, 'bot:fix').at(-1)).toEqual(['f2', 'discard']);
  });

  it('is tried on a failed build, and the fix it made is where to go', async () => {
    const picks: BotPick[] = [
      {
        id: buildKey(31),
        title: 'CI 20261206.3 on feature/retry-uploads',
        type: 'api',
        state: 'new',
        changedAt: '2026-12-06T11:00:00.000Z',
        by: null,
        size: null,
        risk: null,
      },
    ];
    open(
      withFixer({
        tried: { itemId: buildKey(31), runId: 'f1', reason: null },
      }),
      botTeam(),
      {
        'bot:items': () => picks,
        'bot:run': () => ({
          run: fixRun({ outcome: 'tried', posted: false }),
          bot: fixerCard().bot,
          itemUrl: 'https://ado.example/build/31',
        }),
      },
    );
    render(<BotTryScreen botId="ci-fixer" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Try CI fixer on a failed build',
      }),
    ).toBeVisible();
    // A build is named as people know it in Azure DevOps: its pipeline and number, not its id.
    expect(
      await screen.findByRole('button', {
        name: 'Run CI fixer on CI 20261206.3',
      }),
    ).toBeVisible();
    expect(screen.queryByText(/Build 31|build 31/)).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'The fix it made' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Nothing reaches Azure DevOps until you push the fix or open a pull request\./,
      ),
    ).toBeVisible();
    expect(screen.queryByText('What it would post')).toBeNull();
    expect(screen.queryByText('Nothing was posted')).toBeNull();
    expect(screen.getByRole('button', { name: 'CI fixer' })).toBeVisible();
    expect(
      await screen.findByRole('button', { name: 'Go to the fix' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /Post it/ })).toBeNull();
    expect(screen.getByLabelText('The change')).toBeVisible();
  });

  it('a run reads as the fix and what became of it; one without a fix says why', async () => {
    open(withFixer(), botTeam(), {
      'bot:run': () => ({
        run: fixRun({ fix: { ...fixRow, state: 'pushed' } }),
        bot: fixerCard().bot,
        itemUrl: 'https://ado.example/build/31',
      }),
    });
    const { unmount } = render(<BotRunScreen runId="f1" />);
    expect(
      await screen.findByText('You pushed it to feature/retry-uploads.'),
    ).toBeVisible();
    expect(screen.getByText(/^Read the build /)).toBeVisible();
    expect(screen.getByLabelText('The change')).toBeVisible();
    unmount();
    open(withFixer(), botTeam(), {
      'bot:run': () => ({
        run: fixRun({
          fix: {
            ...fixRow,
            commit: null,
            state: null,
            files: [],
            why: 'The agent pool was out of disk.',
          },
          fixDiff: '',
        }),
        bot: fixerCard().bot,
        itemUrl: 'https://ado.example/build/31',
      }),
    });
    render(<BotRunScreen runId="f1" />);
    expect(
      await screen.findByText('The agent pool was out of disk.'),
    ).toBeVisible();
    expect(
      screen.getByText('No fix was made, and nothing was changed.'),
    ).toBeVisible();
    expect(screen.queryByLabelText('The change')).toBeNull();
  });
});

describe('making a bot', () => {
  const blank = () =>
    guardCard({
      bot: {
        id: NEW_BOT,
        kind: 'custom',
        name: '',
        job: '',
        since: '2026-12-06T10:00:00.000Z',
        blocks: {
          starts: 'new-work-item',
          reads: ['work-items'],
          writes: ['comment'],
          tags: [],
          creature: 'angler',
        },
      },
      creature: 'angler',
      state: 'not-on',
      changed: null,
      draft: null,
    });
  const drafted = () => {
    const text = {
      name: 'Duplicate finder',
      job: 'Look for an item that asks the same.',
      blocks: {
        starts: 'new-work-item' as const,
        reads: ['work-items' as const],
        writes: ['comment' as const, 'tags' as const],
        tags: ['duplicate'],
        creature: 'angler' as const,
      },
    };
    const b = blank();
    return {
      ...b,
      asId: 'duplicate-finder',
      bot: { ...b.bot, ...text },
      draft: { text, base: null, asks: [] },
    };
  };

  it('the crew offers to make one, and shows a draft that waits', async () => {
    useStore.setState({ screen: { kind: 'bots' } });
    open(botsView({ making: blank() }));
    const { unmount } = render(<BotsScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Make a bot' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'bot', botId: NEW_BOT });
    unmount();
    open(botsView({ making: drafted() }));
    render(<BotsScreen />);
    expect(await screen.findByText('Duplicate finder')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Open your draft' }),
    ).toBeVisible();
  });

  it('asks one thing first: what should it do?', async () => {
    const asked: unknown[][] = [];
    open(botsView({ making: blank() }), botTeam(), {
      'bot:ask': (...a: unknown[]) => {
        asked.push(a);
      },
    });
    render(<BotMakeScreen />);
    const box = await screen.findByRole('textbox', {
      name: 'What should it do?',
    });
    // Nothing to add yet, and the page says what is missing.
    expect(
      screen.getByRole('button', { name: 'Add to the crew' }),
    ).toBeDisabled();
    const todo = within(screen.getByRole('status', { name: 'Still to do' }));
    expect(todo.getByText('Give the bot a name')).toBeVisible();
    expect(todo.getByText('Write what the bot should do')).toBeVisible();
    await userEvent.type(box, 'Find duplicates{Enter}');
    await waitFor(() =>
      expect(asked).toEqual([[PROJECT_ID, NEW_BOT, 'Find duplicates', null]]),
    );
  });

  it('starts from an example if you like, and the button says what it does', async () => {
    open(botsView({ making: blank() }));
    render(<BotMakeScreen />);
    const box = await screen.findByRole('textbox', {
      name: 'What should it do?',
    });
    expect(screen.getByRole('group', { name: 'For example' })).toBeVisible();
    await click('Flag items without acceptance criteria');
    expect(box).toHaveValue('Flag items without acceptance criteria');
    expect(screen.queryByRole('group', { name: 'For example' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Draft it' })).toBeEnabled();
  });

  it('shows the drafted bot with what it may do, and adds it to the crew', async () => {
    const added: unknown[][] = [];
    open(botsView({ making: drafted() }), botTeam(), {
      'bot:addMade': (...a: unknown[]) => {
        added.push(a);
        return 'duplicate-finder';
      },
    });
    render(<BotMakeScreen />);
    expect(
      await screen.findByRole('heading', { name: 'Duplicate finder' }),
    ).toBeVisible();
    expect(screen.getByText('Not in the crew yet')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'The job' })).toHaveValue(
      'Look for an item that asks the same.',
    );
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Duplicate finder',
    );
    const may = within(screen.getByLabelText('What it may do'));
    expect(may.getByText('duplicate')).toBeVisible();
    // Its mark is named after the id it will get.
    expect(may.getByText('(duplicate-finder-checked)')).toBeVisible();
    expect(
      screen.getByRole('textbox', { name: 'Ask for a change to this bot' }),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Try it on an item' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'bot-try',
      botId: NEW_BOT,
      draft: true,
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the crew' }),
    );
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'bot',
        botId: 'duplicate-finder',
      }),
    );
    expect(added).toEqual([[PROJECT_ID]]);
  });

  it('shows the whole menu: what a start always has is ticked and fixed, what it cannot have says why', async () => {
    open(botsView({ making: blank() }));
    render(<BotMakeScreen />);
    const form = within(await screen.findByRole('form', { name: 'The bot' }));
    expect(form.getByRole('radio', { name: /^A new work item/ })).toBeChecked();
    for (const start of [
      /^A closed work item/,
      /^A pull request/,
      /^A failed build/,
    ])
      expect(form.getByRole('radio', { name: start })).toBeEnabled();
    const items = form.getByRole('checkbox', { name: /^Work items/ });
    expect(items).toBeChecked();
    expect(items).toBeDisabled();
    expect(form.getByRole('checkbox', { name: /^The brain/ })).toBeEnabled();
    const log = form.getByRole('checkbox', { name: /^The build log/ });
    expect(log).toBeDisabled();
    expect(log).not.toBeChecked();
    expect(
      form.getAllByText('Only for a bot that starts on a failed build').length,
    ).toBe(2);
    expect(form.getByRole('checkbox', { name: /^A comment/ })).toBeChecked();
  });

  it('keeps what is filled in by hand as the draft, and a new start takes its own parts', async () => {
    const edits: unknown[][] = [];
    open(botsView({ making: blank() }), botTeam(), {
      'bot:draftEdit': (...a: unknown[]) => {
        edits.push(a);
      },
    });
    render(<BotMakeScreen />);
    const form = within(await screen.findByRole('form', { name: 'The bot' }));
    await userEvent.type(form.getByRole('textbox', { name: 'Name' }), 'Wiki');
    await userEvent.click(form.getByRole('checkbox', { name: /^The brain/ }));
    await userEvent.click(form.getByRole('radio', { name: /^A pull request/ }));
    // A pull request bot reads the pull request and writes on it; the comment on a work item went.
    expect(
      form.getByRole('checkbox', { name: /^Pull requests/ }),
    ).toBeChecked();
    expect(
      form.getByRole('checkbox', { name: /^Comments on the pull request/ }),
    ).toBeChecked();
    expect(
      form.getByRole('checkbox', { name: /^A comment/ }),
    ).not.toBeChecked();
    expect(await screen.findByRole('heading', { name: 'Wiki' })).toBeVisible();
    // The rail says what the colleagues will read, from the form as it is.
    expect(
      within(screen.getByLabelText('What it may do')).getByText(
        'One summary on the pull request',
      ),
    ).toBeVisible();
    await waitFor(() => expect(edits.length).toBeGreaterThan(0));
    expect(edits.at(-1)).toEqual([
      PROJECT_ID,
      NEW_BOT,
      {
        name: 'Wiki',
        job: '',
        blocks: {
          starts: 'pull-request',
          reads: ['brain', 'work-items', 'pull-requests'],
          writes: ['pr-comment'],
          tags: [],
          creature: 'angler',
        },
      },
    ]);
  });

  it('names its tags on the form, and says so when none is named', async () => {
    const edits: unknown[][] = [];
    open(botsView({ making: drafted() }), botTeam(), {
      'bot:draftEdit': (...a: unknown[]) => {
        edits.push(a);
      },
    });
    render(<BotMakeScreen />);
    const form = within(await screen.findByRole('form', { name: 'The bot' }));
    await userEvent.type(
      form.getByRole('textbox', { name: 'A tag the bot may set' }),
      'Needs Review{Enter}',
    );
    expect(
      within(form.getByRole('list', { name: 'The tags it may set' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['duplicate×', 'needs-review×']);
    await userEvent.click(
      form.getByRole('button', { name: 'Remove the tag duplicate' }),
    );
    await userEvent.click(
      form.getByRole('button', { name: 'Remove the tag needs-review' }),
    );
    expect(form.getByText('Name the tags the bot may set')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Add to the crew' }),
    ).toBeDisabled();
  });

  it('says how it runs: the model, the shadow start and what a failed run leaves', async () => {
    open(botsView({ making: blank() }));
    render(<BotMakeScreen />);
    const how = within(await screen.findByLabelText('How it runs'));
    expect(how.queryByText('Runs with')).toBeNull();
    expect(how.getByRole('combobox', { name: 'Agent' })).toHaveDisplayValue(
      `This computer’s default (OpenCode, ${MODEL})`,
    );
    expect(how.getByText('Starts in shadow')).toBeVisible();
    expect(how.getByText('When a run goes wrong')).toBeVisible();
    await userEvent.click(how.getByRole('button', { name: 'Change setup' }));
    expect(went()).toEqual({ kind: 'bot-setup' });
  });

  it('picks the agent of the bot that is being made, and works without a default', async () => {
    const own = 'claude-code:haiku';
    const settings = { ...botsView().settings, model: null, testedModel: null };
    let now = botsView({ making: drafted(), settings });
    const api = installFakeApi({
      'bot:get': () => now,
      'bot:team': () => botTeam(),
      'bot:test': () => ({ ok: true }),
    });
    render(<BotMakeScreen />);
    const agent = await screen.findByRole('combobox', { name: 'Agent' });
    const box = screen.getByRole('textbox', {
      name: 'Ask for a change to this bot',
    });
    const attempt = screen.getByRole('button', { name: 'Try it on an item' });
    expect(box).toBeDisabled();
    expect(attempt).toBeDisabled();
    await userEvent.selectOptions(agent, 'claude');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Model' }),
      own,
    );
    expect(callsOf(api.calls, 'bot:test')).toEqual([[own, NEW_BOT]]);
    expect(
      api.tracked.filter((e) => 'name' in e && e.name === 'bot.agent'),
    ).toEqual([
      {
        type: 'event',
        name: 'bot.agent',
        props: { agent: 'claude', from: 'new-bot', ok: true },
      },
    ]);
    now = botsView({
      making: { ...drafted(), agent: { own, model: own } },
      settings,
    });
    act(() => api.emit('bot:changed', {}));
    await waitFor(() => expect(box).toBeEnabled());
    expect(attempt).toBeEnabled();
  });

  it('takes over what an ask changed, when nothing typed is on its way', async () => {
    let now = botsView({ making: blank() });
    const api = installFakeApi({
      'bot:get': () => now,
      'bot:team': () => botTeam(),
    });
    render(<BotMakeScreen />);
    await screen.findByRole('form', { name: 'The bot' });
    now = botsView({ making: drafted() });
    act(() => api.emit('bot:changed', {}));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
        'Duplicate finder',
      ),
    );
  });

  it('the try screen tries the bot that is being made', async () => {
    const tried: unknown[][] = [];
    open(botsView({ making: drafted() }), botTeam(), {
      'bot:items': () => [
        {
          id: 12,
          title: 'Export twice',
          type: 'Issue',
          state: 'new',
          changedAt: '2026-12-06T09:00:00.000Z',
          by: null,
          size: null,
          risk: null,
        },
      ],
      'bot:try': (...a: unknown[]) => {
        tried.push(a);
        return { queued: false };
      },
    });
    render(<BotTryScreen botId={NEW_BOT} draft />);
    expect(await screen.findByText('Export twice')).toBeVisible();
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Run Duplicate finder on #12',
      }),
    );
    await waitFor(() => expect(tried.length).toBe(1));
    expect(tried[0].slice(0, 3)).toEqual([PROJECT_ID, NEW_BOT, 12]);
  });
});

describe('the team this week', () => {
  const week = (did: BotTeamWeek['did'], unread: string[] = []) => ({
    did,
    unread,
    readAt: '2026-12-07T12:00:00.000Z',
  });

  it('opens from the team tile', async () => {
    open(botsView());
    render(<BotsScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'The team this week' }),
    );
    expect(went()).toEqual({ kind: 'bot-team' });
  });

  it('a list of what the bots did on every computer, with whose computer and a way to open each', async () => {
    const api = open(
      botsView({ bots: [botCard(), reviewerCard(), fixerCard()] }),
      botTeam(),
      {
        'bot:teamWeek': () =>
          week(
            [
              {
                at: '2026-12-06T10:00:00.000Z',
                botId: 'pr-reviewer',
                kind: 'reviewed',
                what: 'pull request 12, version 2: Retry uploads',
                by: 'Anna Peeters',
                url: 'https://ado.example/pr/12',
              },
              {
                at: '2026-12-05T10:00:00.000Z',
                botId: 'ci-fixer',
                kind: 'build-read',
                what: 'CI 20261206.3',
                by: null,
                url: 'https://ado.example/build/31',
              },
              {
                at: '2026-12-04T12:00:00.000Z',
                botId: 'wiki-keeper',
                kind: 'merged-read',
                what: 'pull request web#27: Retry uploads',
                by: null,
                url: null,
              },
              {
                at: '2026-12-04T10:00:00.000Z',
                botId: 'triage',
                kind: 'item-checked',
                what: '#412: Reorder a past order',
                by: null,
                url: null,
              },
            ],
            ['failed builds'],
          ),
        'shell:openExternal': () => undefined,
      },
    );
    render(<BotTeamWeekScreen />);
    expect(
      await screen.findByText('Read pull request 12, version 2: Retry uploads'),
    ).toBeVisible();
    expect(
      screen.getByText('Read merged pull request web#27: Retry uploads'),
    ).toBeVisible();
    expect(screen.getByText('Anna’s computer')).toBeVisible();
    expect(
      screen.getByText('Read the failed build CI 20261206.3'),
    ).toBeVisible();
    expect(
      screen.getByText('Triaged #412: Reorder a past order'),
    ).toBeVisible();
    expect(screen.getByText(/Could not read: failed builds\./)).toBeVisible();
    await userEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]);
    expect(api.calls.filter((c) => c.channel === 'shell:openExternal')).toEqual(
      [{ channel: 'shell:openExternal', args: ['https://ado.example/pr/12'] }],
    );
    // Asked once, when the page opened.
    expect(callsOf(api.calls, 'bot:teamWeek')).toEqual([[]]);
  });

  it('nothing this week, and Azure DevOps that cannot be asked', async () => {
    open(botsView(), botTeam(), { 'bot:teamWeek': () => week([]) });
    const first = render(<BotTeamWeekScreen />);
    expect(
      await screen.findByText('The bots did nothing in the last week.'),
    ).toBeVisible();
    first.unmount();
    let fail = true;
    open(botsView(), botTeam(), {
      'bot:teamWeek': () => {
        if (fail)
          throw new Error('Azure DevOps could not be asked what the bots did');
        return week([]);
      },
    });
    render(<BotTeamWeekScreen />);
    expect(
      await screen.findByText('Could not ask Azure DevOps what the bots did.'),
    ).toBeVisible();
    fail = false;
    await click('Try again');
    expect(
      await screen.findByText('The bots did nothing in the last week.'),
    ).toBeVisible();
  });
});
