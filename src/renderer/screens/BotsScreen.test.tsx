import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultBots, NEW_BOT, readyBot } from '../../shared/bots';
import { botFigures } from '../../shared/botFigures';
import type { BotCard, BotsView } from '../../shared/botView';
import { navMark } from '../components/bots/botWords';
import { useStore } from '../store';
import {
  botCard,
  botsOff,
  botsView,
  fixCard,
  fixerCard,
  guardCard,
  keeperCard,
  keeperProposal,
  keeperQuestion,
  MODEL,
} from '../test-helpers/botFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../test-helpers/project';
import { BotsScreen } from './BotsScreen';

const P = PROJECT_ID;
const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();
const WHAT =
  'A bot does one small job every time something happens in your project, like reviewing each new pull request. It runs on your computer while Shellie is open.';

beforeEach(() => {
  useStore.setState({ screen: { kind: 'bots' }, previous: null, notices: [] });
  activateProject();
});

type Extra = Parameters<typeof installFakeApi>[0];
/** Shows the page; `update` is a change on this computer with another view behind it. */
const show = (view: BotsView, extra: Extra = {}) => {
  let now = view;
  const api = installFakeApi({ 'bot:get': () => now, ...extra });
  const { unmount } = render(<BotsScreen />);
  return {
    ...api,
    unmount,
    update: (
      next: BotsView,
      by: () => unknown = () => api.emit('bot:changed', {}),
    ) => {
      now = next;
      act(() => void by());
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
const region = (name: string) => screen.findByRole('region', { name });
const here = async () => within(await region('This computer'));
const table = async () => within(await screen.findByRole('table'));
const row = async (name: string | RegExp) =>
  within((await table()).getByRole('row', { name }));
/** Opens the settings for all bots on this computer. */
const how = async () => {
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'How bots run on this computer',
    }),
  );
  return within(await region('How bots run on this computer'));
};
const noOwnWords = () =>
  expect(document.body.textContent).not.toMatch(/crew|shadow|\btick/i);

/** Figures as main makes them: `runs` that posted, `failed` that did not, each at 2 cents. */
const figures = (runs: number, failed = 0, unpriced = 0) => {
  const now = Date.parse(at(12, 0));
  const run = (outcome: 'posted' | 'failed', eur: number | null) => ({
    startedAt: at(9, 0),
    outcome,
    tokens: 1000,
    eur,
  });
  return botFigures(
    [
      ...Array.from({ length: runs }, () => run('posted', 0.02)),
      ...Array.from({ length: failed }, () => run('failed', 0.02)),
      ...Array.from({ length: unpriced }, () => run('posted', null)),
    ],
    now,
  );
};
const running = {
  runId: 'r2',
  botId: 'triage' as string | null,
  itemId: 418,
  itemTitle: 'Export fails',
  startedAt: at(9, 41),
  kind: 'run' as const,
  step: null,
};

describe('the Bots page', () => {
  it('says what a bot is, how bots stand here, and lists them in one table', async () => {
    const api = show(
      botsView({
        bots: [
          botCard({ figures: figures(5, 2) }),
          guardCard({
            bot: { ...guardCard().bot, shadow: true },
            agent: { own: 'claude-code:haiku', model: 'claude-code:haiku' },
            figures: figures(3, 0, 1),
          }),
          keeperCard(),
        ],
        addable: [],
      }),
    );
    expect(await screen.findByText(WHAT)).toBeVisible();
    const line = await here();
    expect(line.getByText('Bots are on, on this computer.')).toBeVisible();
    expect(
      line.getByText(
        /Last 7 days: 11 runs, 2 failed, €0\.20 and 1 run without a known cost\./,
      ),
    ).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Ready to add' })).toBeNull();

    const t = await table();
    expect(
      t.getAllByRole('columnheader').map((h) => h.firstChild?.textContent),
    ).toEqual(['Bot', 'Starts when', 'Agent', 'State', 'Runs ', 'Cost ']);
    const cells = (r: HTMLElement) =>
      within(r)
        .getAllByRole('cell')
        .slice(1)
        .map((c) => c.textContent);
    const rows = t.getAllByRole('row').slice(1);
    expect(rows.map(cells)).toEqual([
      ['A work item is made', MODEL, 'Live', '72 failed', '€0.14'],
      [
        'A work item is made',
        'Claude Code · Haiku',
        'Practising',
        '4',
        // The second line, and the whole sentence for who cannot see it.
        '€0.061 unknown and 1 run without a known cost',
      ],
      ['A work item is closed', MODEL, 'Live', '0', ''],
    ]);
    expect(within(rows[0]).getByText('2 failed')).toHaveClass('text-warn');
    const unknown = within(rows[1]).getByText('1 unknown');
    expect(unknown).toHaveAttribute('aria-hidden', 'true');
    expect(
      within(rows[1]).getByText('and 1 run without a known cost'),
    ).toHaveClass('visually-hidden');
    // Under the name: what it is for.
    expect(within(rows[0]).getByText(readyBot('triage')!.does)).toBeVisible();
    noOwnWords();
    // Nothing of the tracker is asked for this page.
    expect(api.calls.some((c) => c.channel.startsWith('bot:team'))).toBe(false);

    await userEvent.click(
      within(rows[1]).getByRole('button', { name: 'Scope guard' }),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'scope-guard' });
  });

  it('every figure says what it counts', async () => {
    show(botsView({ bots: [botCard({ figures: figures(1) })] }));
    for (const name of ['Help: Last 7 days', 'Help: Runs', 'Help: Cost']) {
      await userEvent.click(await screen.findByRole('button', { name }));
      const tip = screen.getByRole('tooltip');
      expect(tip).toHaveTextContent(/last 7 days on this computer/);
      expect(tip).toHaveTextContent(/tries and failed runs too/);
      expect(tip).toHaveTextContent(
        /“2 unknown” means 2 runs without a known cost/,
      );
      expect(tip).toHaveTextContent(/Left out: .*colleagues’ computers/);
      await userEvent.keyboard('{Escape}');
    }
  });

  it('a GitHub project says issue and GitHub', async () => {
    show(botsView({ provider: 'github' }));
    expect((await table()).getByText('An issue is made')).toBeVisible();
    const parts = await how();
    expect(
      parts.getByText(/in GitHub\. It says that a bot wrote it/),
    ).toBeVisible();
    expect(
      screen.queryByText(/Azure DevOps|work item/i, {
        selector: 'td, p, span',
      }),
    ).toBeNull();
  });

  it('a bot at work says on what and how far, and is stopped in its row', async () => {
    const api = show(botsView({ running }), { 'bot:stop': () => undefined });
    const r = await row(/Triage/);
    expect(r.getByText(/Working on #418/)).toBeVisible();
    // The top says it once, without a second Stop.
    expect((await here()).getByText('One is working now.')).toBeVisible();
    act(() =>
      api.emit('bot:progress', {
        project: P,
        runId: 'r2',
        step: 'Searching the brain',
      }),
    );
    expect(await r.findByText(/Searching the brain/)).toBeVisible();
    await click(/Stop/);
    expect(callsOf(api.calls, 'bot:stop')).toEqual([[]]);
    noOwnWords();
  });

  it('a try of a bot that is not in the table can be stopped on top', async () => {
    const api = show(
      botsView({ running: { ...running, botId: 'new-one', kind: 'try' } }),
      { 'bot:stop': () => undefined },
    );
    expect((await here()).getByText('Trying a bot on #418')).toBeVisible();
    await click('Stop');
    expect(callsOf(api.calls, 'bot:stop')).toEqual([[]]);
  });

  it('says what Pause all does', async () => {
    show(botsView());
    await here();
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: Pause all' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'A run that is going ends first.',
    );
  });

  it('pauses all, and carries on', async () => {
    const api = show(botsView(), { 'bot:pause': () => defaultBots() });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Pause all' }),
    );
    expect(callsOf(api.calls, 'bot:pause')).toEqual([[true]]);
    api.update(
      botsView({ settings: { ...botsView().settings, paused: true } }),
    );
    expect(await screen.findByText('Paused on this computer.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pause all' })).toBeNull();
    await click('Carry on');
    expect(callsOf(api.calls, 'bot:pause')).toEqual([[true], [false]]);
    // A pause is no state of a bot.
    expect((await row(/Triage/)).getByText('Live')).toBeVisible();
  });

  it('paused for the whole team: who, when and why, and anyone may resume', async () => {
    const when = new Date();
    when.setHours(14, 2, 0, 0);
    const api = show(
      botsView({
        wait: 'team-paused',
        teamPause: {
          by: 'Anna Peeters',
          at: when.toISOString(),
          reason: 'The reviewer posts twice.',
          me: false,
        },
      }),
      { 'bot:teamPause': () => undefined },
    );
    expect(
      await screen.findByText(
        'Paused for the whole team by Anna, today 14:02. The reviewer posts twice.',
      ),
    ).toBeVisible();
    // No second way to pause while paused.
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
    await click('Resume for everyone');
    expect(callsOf(api.calls, 'bot:teamPause')).toEqual([[null]]);
  });

  it('paused for the whole team where bots are off: both are said', async () => {
    show(botsOff({ teamPause: { by: '', at: '', reason: null, me: false } }));
    const line = await here();
    expect(
      line.getByText('Paused for the whole team by a colleague.'),
    ).toBeVisible();
    expect(
      line.getByRole('button', { name: 'Resume for everyone' }),
    ).toBeVisible();
    expect(line.getByText('Bots are off here.')).toBeVisible();
  });

  it('at a limit: says it, and the way to change it opens the settings there', async () => {
    show(
      botsView({
        wait: 'computer-limit',
        computer: { tokens: 1_004_000, perDay: 1_000_000 },
      }),
    );
    expect(
      (await here()).getByText(
        /This computer reached its daily limit for all projects\./,
      ),
    ).toBeVisible();
    await click('Change the limit');
    expect(went()).toEqual({ kind: 'bots', panel: 'limit' });
    const limit = await region('Daily limit');
    expect(limit).toHaveFocus();
    expect(
      within(limit).getByText(/41 200 of 500 000 tokens · €0\.15/),
    ).toBeVisible();
    expect(
      within(limit).getByText(
        'all projects on this computer: 1 004 000 of 1 000 000 tokens',
      ),
    ).toBeVisible();
    // Asked again, it takes the focus again.
    screen.getByRole('button', { name: 'New bot' }).focus();
    await click('Change the limit');
    expect(limit).toHaveFocus();
  });

  it('a brain that is only here can be shared from the top', async () => {
    show(botsView({ brain: { id: 'b1', name: 'Fenix', shared: false } }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Share the brain' }),
    );
    expect(went()).toMatchObject({ kind: 'settings', connectionId: P });
  });

  it('says why the bots could not be done, in the handler’s words', async () => {
    show(botsView(), {
      'bot:pause': () => {
        throw new Error("Error invoking remote method 'bot:pause': Error: No");
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Pause all' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('No');
  });
});

describe('bots that are off on this computer', () => {
  it('never on: no button, as the bots need an OK first, and nothing counted', async () => {
    show(botsOff());
    const line = await here();
    expect(line.getByText('Bots are off here.')).toBeVisible();
    expect(
      line.getByText(
        'They run on 2 other computers. A bot starts here after you read what it may do and allow it.',
      ),
    ).toBeVisible();
    expect(line.queryByRole('button')).toBeNull();
    expect(
      line.queryByText(/runs/, { selector: '.bots-here-week' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull();
    expect((await row(/Triage/)).getByText('Needs your OK')).toBeVisible();
    const needs = within(await region('Needs you'));
    expect(needs.getByText('Triage needs your OK.')).toBeVisible();
    await userEvent.click(
      needs.getByRole('button', { name: 'Read what it may do' }),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    noOwnWords();
  });

  it('no computer runs them: says that new work waits', async () => {
    show(botsOff({ runners: [] }));
    expect(
      (await here()).getByText(
        /No computer runs them now, so new work waits\./,
      ),
    ).toBeVisible();
  });

  const allowed = (over: Partial<BotCard> = {}) => ({
    state: 'not-on' as const,
    allowed: true,
    ...over,
  });
  it('stopped with bots allowed before: turns them on again, and names them', async () => {
    const on = botsView().settings;
    const view = botsOff({
      settings: { ...on, enabled: false, off: ['ci-fixer'] },
      bots: [
        botCard(allowed()),
        guardCard(allowed()),
        // Off by itself, and one that never had an OK: neither starts again.
        fixerCard(allowed()),
        keeperCard({ state: 'not-on' }),
      ],
    });
    const api = show(view, { 'bot:switchOn': () => defaultBots() });
    const line = await here();
    expect(
      line.getByText('Bots are off here: you stopped them.'),
    ).toBeVisible();
    expect(
      line.getByText(
        /Triage and Scope guard start again when you turn bots on here\.$/,
      ),
    ).toBeVisible();
    expect((await row(/Triage/)).getByText('Bots are off here')).toBeVisible();
    expect((await row(/CI fixer/)).getByText('Off here')).toBeVisible();
    await click('Turn bots on here');
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([[{}]]);
  });

  it('switched off by Shellie: says why, on top only, and turns on again', async () => {
    const api = show(
      botsView({ off: 'Another model answered than the one you chose' }),
      { 'bot:switchOn': () => defaultBots() },
    );
    const line = await here();
    expect(
      line.getByText('Shellie switched bots off here: another model answered.'),
    ).toBeVisible();
    expect(
      line.getByText(
        'The run was thrown away and nothing was posted. Triage starts again when you turn bots on here.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause all' })).toBeNull();
    await click('Turn bots on here');
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([[{}]]);
  });

  it('a refused switch-on stays on the page and says why', async () => {
    show(botsView({ off: 'x' }), {
      'bot:switchOn': () => {
        throw new Error('This project has no brain yet');
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn bots on here' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project has no brain yet',
    );
    expect(went()).toEqual({ kind: 'bots' });
  });
});

describe('a project without a brain or bots', () => {
  it('no brain: what a bot is, where bots are kept, and New brain', async () => {
    show(botsOff({ brain: null, bots: [], addable: [], making: null }));
    expect(await screen.findByText(WHAT)).toBeVisible();
    expect(
      screen.getByText(/^Bots are kept in the project’s brain/),
    ).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New bot' })).toBeNull();
    expect(screen.queryByText(/How bots run/)).toBeNull();
    noOwnWords();
    await click('New brain');
    expect(went()).toMatchObject({ kind: 'settings', connectionId: P });
  });

  it('the brain is gone while bots are on: says so, and they can be stopped', async () => {
    const api = show(botsView({ brain: null, bots: [], addable: [] }), {
      'bot:switchOff': () => defaultBots(),
    });
    expect(
      await screen.findByText(/nothing runs until its brain is here/),
    ).toBeVisible();
    await click('Stop running bots on this computer');
    expect(callsOf(api.calls, 'bot:switchOff')).toEqual([[]]);
  });

  it('a brain from a newer Shellie: says to update, and offers no new brain', async () => {
    show(botsOff({ brain: null, brainOutdated: true, bots: [], addable: [] }));
    expect(await screen.findByText(/needs a newer Shellie/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New brain' })).toBeNull();
  });

  it('no bots yet: the ready-made ones come first, with nothing counted', async () => {
    show(botsView({ bots: [], addable: ['triage', 'pr-reviewer'] }));
    expect(
      within(await region('Ready to add')).getByRole('button', {
        name: 'Add Triage',
      }),
    ).toBeVisible();
    for (const name of ['This computer', 'Needs you', 'This project’s bots'])
      expect(screen.queryByRole('region', { name })).toBeNull();
    noOwnWords();
  });

  it('the bots cannot be read: says so and tries again', async () => {
    installFakeApi({
      'bot:get': () => {
        throw new Error('no');
      },
    });
    render(<BotsScreen />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be read',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});

describe('what needs the person, and what holds a bot', () => {
  it('a bot that needs an OK beside one that runs', async () => {
    show(botsView({ bots: [botCard(), guardCard({ state: 'needs-tick' })] }));
    const needs = within(await region('Needs you'));
    expect(needs.getByText('Scope guard needs your OK.')).toBeVisible();
    expect(needs.getByText(/The other bots keep running\./)).toBeVisible();
    expect(
      (await here()).getByText('Bots are on, on this computer.'),
    ).toBeVisible();
  });

  it('every bot needs an OK: the top does not say that nothing is new', async () => {
    show(
      botsView({
        wait: 'needs-tick',
        bots: [botCard({ state: 'needs-tick' })],
      }),
    );
    expect(
      (await here()).getByText(/^None of them runs here now/),
    ).toBeVisible();
  });

  it('a bot held for good: Choose an agent with why, and the way to its page', async () => {
    show(
      botsView({
        bots: [
          botCard({ hold: { why: 'agent-off', reason: 'No usage left' } }),
          keeperCard(),
        ],
      }),
    );
    const needs = within(await region('Needs you'));
    expect(
      needs.getByText('Triage cannot start on this computer now.'),
    ).toBeVisible();
    const r = await row(/Triage/);
    expect(r.getByText('Choose an agent')).toBeVisible();
    expect(r.getByText(/was switched off here after failing/)).toBeVisible();
    await userEvent.click(needs.getByRole('button', { name: 'Open its page' }));
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
  });

  it('a hold that passes by itself is said in the row, and is no other state', async () => {
    show(
      botsView({
        bots: [
          botCard({ hold: { why: 'bot-limit', reason: 'x' } }),
          keeperCard(),
        ],
      }),
    );
    const r = await row(/Triage/);
    expect(r.getByText('Live')).toBeVisible();
    // Cut to one line where the window is narrow, and whole on hover.
    expect(r.getByText(/daily limit is used up/)).toHaveAttribute(
      'title',
      'It waits: this bot’s daily limit is used up. It starts again tomorrow.',
    );
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('a practising bot that had its runs of the day says so in its row', async () => {
    show(
      botsView({
        bots: [
          botCard(),
          guardCard({
            bot: { ...guardCard().bot, shadow: true },
            practiceToday: 5,
          }),
        ],
      }),
    );
    expect(
      (await row(/Scope guard/)).getByText(/had its 5 practice runs for today/),
    ).toBeVisible();
  });

  it('while bots are paused, no bot goes on tomorrow', async () => {
    show(
      botsView({
        settings: { ...botsView().settings, paused: true },
        bots: [
          guardCard({
            bot: { ...guardCard().bot, shadow: true },
            practiceToday: 5,
          }),
        ],
      }),
    );
    expect(
      (await row(/Scope guard/)).queryByText(/It goes on tomorrow/),
    ).toBeNull();
  });

  it('a bot that cannot look for work, and one that is not for some repositories', async () => {
    const notFor = "Not for web: this repository's wiki has no pages yet.";
    show(
      botsView({
        bots: [
          botCard({ lookFailed: 'needs Build: Read' }),
          guardCard({ notFor }),
        ],
      }),
    );
    expect(
      (await row(/Triage/)).getByText(
        'It cannot look for work on this computer: needs Build: Read.',
      ),
    ).toBeVisible();
    expect((await row(/Scope guard/)).getByText(notFor)).toBeVisible();
  });

  it('pages that cannot be run: in the list of what needs you, and in the table with why', async () => {
    show(
      botsView({
        broken: [
          { id: 'prepare', reason: 'newer-shellie' },
          { id: 'odd', reason: 'unreadable' },
        ],
      }),
    );
    const needs = within(await region('Needs you'));
    expect(
      needs.getByText('The bot “prepare” needs a newer Shellie.'),
    ).toBeVisible();
    const r = await row(/odd/);
    expect(r.getByText('Can’t run')).toBeVisible();
    expect(r.getByText(/bots\/odd\.md, cannot be read/)).toBeVisible();
    expect(r.queryByRole('button')).toBeNull();
    expect((await row(/prepare/)).getByText(/Update this one/)).toBeVisible();
  });
});

describe('adding a bot', () => {
  it('a ready-made bot is added for the team, and its page opens once it is there', async () => {
    const view = botsView({ addable: ['keeper', 'scope-guard'] });
    const api = show(view, { 'bot:add': () => undefined });
    const ready = within(await region('Ready to add'));
    expect(ready.getByText(readyBot('scope-guard')!.does)).toBeVisible();
    expect(ready.getByText(/It starts by practising/)).toBeVisible();
    await userEvent.click(
      ready.getByRole('button', { name: 'Add Scope guard' }),
    );
    expect(callsOf(api.calls, 'bot:add')).toEqual([['scope-guard']]);
    // Not before the project has it: its page would say it is gone.
    expect(went()).toEqual({ kind: 'bots' });
    api.update({ ...view, bots: [...view.bots, guardCard()], addable: [] });
    await waitFor(() =>
      expect(went()).toEqual({ kind: 'bot', botId: 'scope-guard' }),
    );
  });

  it('a refused add says why beside the bots to add, and stays here', async () => {
    show(botsView(), {
      'bot:add': () => {
        throw new Error('The project already has that bot');
      },
    });
    const ready = within(await region('Ready to add'));
    await userEvent.click(
      ready.getByRole('button', { name: 'Add Brain keeper' }),
    );
    expect(await ready.findByRole('alert')).toHaveTextContent('already has');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(went()).toEqual({ kind: 'bots' });
    expect(
      screen.getByRole('button', { name: 'Add Brain keeper' }),
    ).toBeEnabled();
  });

  it('a bot added in one project is not opened in another', async () => {
    const view = botsView({ addable: ['scope-guard'] });
    const api = show(view, { 'bot:add': () => undefined });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add Scope guard' }),
    );
    // The project that is switched to has a bot with that id.
    api.update(
      { ...view, bots: [...view.bots, guardCard()], addable: [] },
      () => activateProject('p2'),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Scope guard' })).toBeVisible(),
    );
    expect(went()).toEqual({ kind: 'bots' });
  });

  it('adding comes back when the bot does not show up', async () => {
    show(botsView({ addable: ['scope-guard'] }), {
      'bot:add': () => undefined,
    });
    const add = await screen.findByRole('button', { name: 'Add Scope guard' });
    await userEvent.click(add);
    expect(add).toBeDisabled();
    await waitFor(() => expect(add).toBeEnabled(), { timeout: 4000 });
    expect(went()).toEqual({ kind: 'bots' });
  });

  it('New bot opens the form, and a draft that waits is shown', async () => {
    const blank = guardCard({
      bot: { ...guardCard().bot, id: NEW_BOT, name: '' },
      state: 'not-on',
    });
    const { unmount } = show(botsView({ making: blank }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'New bot' }),
    );
    expect(went()).toEqual({ kind: 'bot-edit', botId: NEW_BOT });
    expect(screen.queryByText(/Your draft/)).toBeNull();
    unmount();
    const text = { name: 'Duplicate finder', job: 'Look.' };
    show(
      botsView({
        making: {
          ...blank,
          bot: { ...blank.bot, ...text },
          draft: { text, base: null, asks: [] },
        },
        addable: [],
      }),
    );
    expect(await screen.findByText('Duplicate finder')).toBeVisible();
    await click('Open your draft');
    expect(went()).toEqual({ kind: 'bot-edit', botId: NEW_BOT });
  });
});

describe('how bots run on this computer', () => {
  it('closed until opened, and then every setting for all bots', async () => {
    show(botsView());
    const toggle = await screen.findByRole('button', {
      name: 'How bots run on this computer',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Daily limit' })).toBeNull();
    const parts = await how();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      parts.getAllByRole('heading', { level: 3 }).map((h) => h.textContent),
    ).toEqual([
      'Agent for bots without their own',
      'Daily limit',
      'When',
      'In your name',
      'The whole team',
      'Stop',
    ]);
    // Opened by the person: the focus stays where it is.
    expect(toggle).toHaveFocus();
    expect(parts.getByText('Dries Hoebeke')).toBeVisible();
    expect(
      parts.getByText(
        /counts as that work item’s AI cost\..*A try is not billed\./,
      ),
    ).toBeVisible();
    noOwnWords();
    await userEvent.click(toggle);
    expect(screen.queryByRole('region', { name: 'Daily limit' })).toBeNull();
  });

  it('opens at When when that was meant', async () => {
    useStore.setState({ screen: { kind: 'bots', panel: 'when' } });
    show(botsView());
    expect(await region('When')).toHaveFocus();
  });

  it('the agent for bots without their own is tested without a bot', async () => {
    const api = show(botsView(), {
      'agents:opencodeModels': () => [MODEL, 'opencode/other'],
      'bot:test': () => ({ ok: true }),
    });
    const agent = within(
      await (await how()).findByRole('group', { name: 'Agent and model' }),
    );
    await agent.findByRole('option', { name: 'opencode/other' });
    await userEvent.selectOptions(
      agent.getByRole('combobox', { name: 'Model' }),
      'opencode/other',
    );
    expect(callsOf(api.calls, 'bot:test')).toEqual([['opencode/other']]);
  });

  it('says what a run with that model cost on average, once that is known', async () => {
    const { unmount } = show(botsView());
    await how();
    expect(screen.queryByText(/cost about/)).toBeNull();
    unmount();
    show(botsView({ modelCost: { runs: 4, eur: 0.034 } }));
    expect(
      (await how()).getByText(
        /A run with this model cost about €0\.03 here so far \(4 runs\)\./,
      ),
    ).toBeVisible();
  });

  it('no limit asks once more', async () => {
    const api = show(botsView(), { 'bot:save': () => defaultBots() });
    const parts = await how();
    await userEvent.click(parts.getByRole('radio', { name: 'No limit' }));
    expect(callsOf(api.calls, 'bot:save')).toEqual([]);
    const ask = parts.getByRole('group', { name: 'No limit' });
    await userEvent.click(
      within(ask).getByRole('button', { name: 'Keep the limit' }),
    );
    expect(parts.queryByRole('group', { name: 'No limit' })).toBeNull();
    await userEvent.click(parts.getByRole('radio', { name: 'No limit' }));
    await userEvent.click(parts.getByRole('button', { name: 'No limit' }));
    expect(callsOf(api.calls, 'bot:save')).toEqual([
      [expect.objectContaining({ limit: { kind: 'none' } })],
    ]);
  });

  it('euros: offered while no bot is on here, else said of the bots, not of the default model', async () => {
    const { unmount } = show(botsOff());
    expect((await how()).getByRole('radio', { name: 'Euros' })).toBeEnabled();
    expect(screen.queryByText(/Not available/)).toBeNull();
    unmount();
    show(botsView());
    expect(
      (await how()).getByText(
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
    const api = show(botsView({ settings }), { 'bot:save': () => settings });
    const euros = (await how()).getByRole('textbox', { name: 'Euros a day' });
    expect(euros).toHaveValue('5');
    await userEvent.clear(euros);
    await userEvent.type(euros, '2{Enter}');
    expect(callsOf(api.calls, 'bot:save')).toEqual([
      [expect.objectContaining({ limit: { kind: 'eur', perDay: 2 } })],
    ]);
  });

  it('saves the limit, when and mains power as they are changed', async () => {
    const api = show(botsView(), { 'bot:save': () => defaultBots() });
    const parts = await how();
    const tokens = parts.getByRole('textbox', { name: 'Tokens a day' });
    await userEvent.clear(tokens);
    await userEvent.type(tokens, '600000{Enter}');
    await userEvent.click(
      parts.getByRole('radio', { name: /Whenever Shellie is open/ }),
    );
    await userEvent.click(
      parts.getByRole('checkbox', { name: 'Only on mains power' }),
    );
    const was = {
      limit: { kind: 'tokens', perDay: 500_000 },
      when: 'agents-idle',
      mainsOnly: true,
    };
    expect(callsOf(api.calls, 'bot:save')).toEqual([
      [{ ...was, limit: { kind: 'tokens', perDay: 600_000 } }],
      [{ ...was, when: 'open' }],
      [{ ...was, mainsOnly: false }],
    ]);
  });

  it('the limit for all projects is saved for the computer', async () => {
    const api = show(botsView(), { 'bot:computerLimit': () => 2_000_000 });
    const field = (await how()).getByRole('textbox', {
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

  it('pauses for the whole team, with a reason in a line; Escape closes it', async () => {
    const api = show(botsView(), { 'bot:teamPause': () => undefined });
    await how();
    await click('Pause for the whole team…');
    const why = screen.getByRole('textbox', { name: /Why, in a line/ });
    expect(why).toHaveFocus();
    await userEvent.type(why, 'The reviewer posts twice');
    await click('Pause for everyone');
    expect(callsOf(api.calls, 'bot:teamPause')).toEqual([
      [{ reason: 'The reviewer posts twice' }],
    ]);
    await click('Pause for the whole team…');
    await userEvent.keyboard('{Escape}');
    expect(
      screen.queryByRole('region', { name: 'Pause for the whole team' }),
    ).toBeNull();
  });

  it('a refused setting says why in the part that was used', async () => {
    const no = (message: string) => () => {
      throw new Error(message);
    };
    show(botsView(), {
      'bot:save': no('Not every bot has a price'),
      'bot:teamPause': no('The brain is busy'),
      'bot:switchOff': no('Could not stop'),
    });
    const parts = await how();
    const only = async (part: string, says: string) => {
      expect(await within(await region(part)).findByText(says)).toHaveAttribute(
        'role',
        'alert',
      );
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    };
    const tokens = parts.getByRole('textbox', { name: 'Tokens a day' });
    await userEvent.clear(tokens);
    await userEvent.type(tokens, '600000{Enter}');
    await only('Daily limit', 'Not every bot has a price');
    await userEvent.click(
      parts.getByRole('checkbox', { name: 'Only on mains power' }),
    );
    await only('When', 'Not every bot has a price');
    await click('Pause for the whole team…');
    await click('Pause for everyone');
    await only('The whole team', 'The brain is busy');
    // What was asked stays open, to try again.
    expect(
      screen.getByRole('textbox', { name: /Why, in a line/ }),
    ).toBeVisible();
    await click('Stop running bots on this computer');
    await only('Stop', 'Could not stop');
  });

  it('says what counts as a computer that takes work, and what the limit for all projects counts', async () => {
    show(botsView({ computer: { tokens: 400_000, perDay: 1_000_000 } }));
    await how();
    await click('Help: Computers that take work');
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /switched bots on for this project/,
    );
    await userEvent.keyboard('{Escape}');
    await click('Help: Limit for all projects');
    expect(
      screen.getByText(/This computer has one, for the bots of every project/),
    ).toBeVisible();
    await click('Help: All projects');
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /all your projects .* since midnight/,
    );
  });

  it('the team: who runs them, and what they did this week', async () => {
    show(botsView());
    const parts = await how();
    expect(parts.getByText('you, Anna and Bram')).toBeVisible();
    await click('The team this week');
    expect(went()).toEqual({ kind: 'bot-team' });
  });

  it('stops bots on this computer, and has no Stop where they are off', async () => {
    const api = show(botsView(), { 'bot:switchOff': () => defaultBots() });
    await how();
    await click('Stop running bots on this computer');
    expect(callsOf(api.calls, 'bot:switchOff')).toEqual([[]]);
    api.update(botsOff());
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Stop' })).toBeNull(),
    );
  });
});

describe('the Brain keeper’s proposals and questions', () => {
  const withKeeper = (over: Partial<BotsView> = {}) =>
    botsView({ bots: [botCard(), keeperCard()], addable: [], ...over });

  it('a proposal waits with what would change, why and what it rests on', async () => {
    show(withKeeper({ proposals: [keeperProposal()], questions: [] }));
    const waiting = within(
      await screen.findByRole('region', { name: 'Needs you' }),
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
    const api = show(withKeeper({ proposals: [keeperProposal()] }), {
      'bot:proposal': () => 'ok',
    });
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
    show(withKeeper({ proposals: [keeperProposal({ fits: false })] }));
    expect(
      await screen.findByText(/The page changed since this was proposed/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit first' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled();
  });

  it('an accept that comes back stale, or answered by a colleague, says so', async () => {
    let answer: 'stale' | 'answered' = 'stale';
    show(withKeeper({ proposals: [keeperProposal()] }), {
      'bot:proposal': () => answer,
    });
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
    show(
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
    const card = await screen.findByRole('article', { name: /Proposal/ });
    expect(
      screen.getByText('Brain keeper · a new page reorder.md'),
    ).toBeVisible();
    expect(card.querySelector('del')).toBeNull();
  });

  it('a question is answered, or set aside', async () => {
    const api = show(withKeeper({ questions: [keeperQuestion()] }), {
      'bot:question': () => 'ok',
    });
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
    show(view);
    const needs = within(await region('Needs you'));
    expect(needs.getByRole('button', { name: 'Show' })).not.toHaveClass(
      'btn-ghost',
    );
    // The two bots need an OK here besides.
    expect(needs.getByText(/^3 things wait for you/)).toBeVisible();
    await userEvent.click(needs.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('article', { name: /Proposal/ })).toBeVisible();
    expect(navMark(view)).toEqual({
      kind: 'wait',
      text: '',
      note: '1 proposal for the brain waits for an answer',
    });
    expect(navMark(botsOff())?.kind).toBe('off');
  });

  it('a keeper file from a newer Shellie is said, not hidden', async () => {
    show(withKeeper({ keeperUnreadable: true }));
    expect(
      await screen.findByText(/were written by a newer Shellie/),
    ).toBeVisible();
  });
});

describe('fixes for a failed build', () => {
  const withFixer = (over: Partial<BotsView> = {}) =>
    botsView({ bots: [botCard(), fixerCard()], addable: [], ...over });

  it('a fix waits for you with its reason and its change, and is pushed to the pull request’s branch', async () => {
    const { calls } = show(withFixer({ fixes: [fixCard()] }), {
      'bot:fix': () => ({ ok: true }),
    });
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
    await userEvent.click(
      card.getByRole('button', { name: 'Push to feature/retry-uploads' }),
    );
    expect(callsOf(calls, 'bot:fix')).toEqual([['f1', 'push']]);
  });

  it('a fix and the keeper’s asks still wait when their bots were removed', async () => {
    const { calls } = show(
      botsView({
        bots: [],
        fixes: [fixCard({ botName: 'Build medic' })],
        proposals: [keeperProposal()],
        questions: [keeperQuestion()],
      }),

      { 'bot:fix': () => ({ ok: true }) },
    );
    const waiting = within(
      await screen.findByRole('region', { name: 'Needs you' }),
    );
    expect(waiting.getByText(/^3 things wait for you/)).toBeVisible();
    expect(
      waiting.getByText(
        'Build medic · CI 20261206.3 failed at Run tests · a fix is ready',
      ),
    ).toBeVisible();
    expect(waiting.getAllByText(/^Brain keeper · /)).toHaveLength(2);
    await userEvent.click(waiting.getAllByRole('button', { name: 'Show' })[0]);
    await userEvent.click(waiting.getByRole('button', { name: 'Discard' }));
    expect(callsOf(calls, 'bot:fix')).toEqual([['f1', 'discard']]);
  });

  it('a fix from before names were kept: a ready-made bot’s own name, else a removed bot', async () => {
    show(
      botsView({
        bots: [],
        fixes: [fixCard(), fixCard({ runId: 'f2', botId: 'mine' })],
      }),
    );
    const waiting = within(await region('Needs you'));
    expect(waiting.getByText(/^CI fixer · /)).toBeVisible();
    expect(waiting.getByText(/^A removed bot · /)).toBeVisible();
  });

  it('a main branch’s fix is opened as a pull request, a refusal is said, and a stale one can only go', async () => {
    const { calls } = show(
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

      {
        'bot:fix': () => ({ ok: false, reason: 'The push was refused' }),
      },
    );
    // Two wait: rows only, and a fix is pushed or opened only with its change open.
    const waiting = within(
      await screen.findByRole('region', { name: 'Needs you' }),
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
});
