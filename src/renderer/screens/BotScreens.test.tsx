import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { botDoes, defaultBots, NEW_BOT } from '../../shared/bots';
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
  botFix,
  FIX_DIFF,
  botsOff,
  botsView,
  botTeam,
  keeperCard,
  MODEL,
  guardCard,
} from '../test-helpers/botFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../test-helpers/project';
import { BotMakeScreen } from './BotMakeScreen';
import { BotRunScreen } from './BotRunScreen';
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
    expect(screen.queryByRole('button', { name: 'All bots' })).toBeNull();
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
    expect(screen.getByText('Needs your OK')).toBeVisible();
    expect(screen.getByText('Bots are off here.')).toBeVisible();
    await click('See the bots');
    expect(went()).toEqual({ kind: 'bots' });
  });

  it('bots that were stopped here: turns them on again from here, and names them', async () => {
    const api = open(
      botsOff({ bots: [botCard({ state: 'not-on', allowed: true })] }),
      botTeam(),
      { 'bot:switchOn': () => defaultBots() },
    );
    band();
    expect(
      await screen.findByText(/Triage starts again when you turn bots on here/),
    ).toBeVisible();
    expect(screen.getByText('Bots are off here')).toBeVisible();
    await click('Turn bots on here');
    expect(callsOf(api.calls, 'bot:switchOn')).toEqual([[{}]]);
  });

  it('a bot held for good leads to its page', async () => {
    open(
      botsView({
        bots: [
          botCard({ hold: { why: 'agent-off', reason: 'No usage left' } }),
          keeperCard(),
        ],
      }),
    );
    band();
    expect(await screen.findByText('Choose an agent')).toBeVisible();
    expect(
      screen.getByText('Triage cannot start on this computer now.'),
    ).toBeVisible();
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
      botsView({
        bots: [
          botCard({
            figures: {
              ...botCard().figures,
              runs: 5,
              failed: 1,
              eur: 0.12,
              unpriced: 1,
            },
          }),
        ],
      }),
      botTeam({
        claims: [
          { itemId: 418, title: 'x', by: 'Anna Peeters', since: at(9, 41) },
        ],
      }),
    );
    band();
    expect(await screen.findByText('Live')).toBeVisible();
    expect(
      screen.getByText(
        'Last 7 days here: 5 runs, 1 failed, €0.12 and 1 run without a known cost.',
      ),
    ).toBeVisible();
    await click('Help: Last 7 days, Triage');
    expect(screen.getByText(/also while it practises/)).toBeVisible();
    expect(
      await screen.findByText('Anna’s computer is triaging #418'),
    ).toBeVisible();
    await click('Try it');
    expect(went()).toEqual({ kind: 'bot-try', botId: 'triage' });
    await click('Open');
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    await click('All bots');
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

  it('a try of the team’s bot says that your draft is not in it', async () => {
    const text = { name: 'Triage', job: 'Shorter.' };
    open(
      botsView({ bots: [botCard({ draft: { text, base: null, asks: [] } })] }),
      botTeam(),
      {
        'bot:items': () => [],
      },
    );
    render(<BotTryScreen botId="triage" />);
    expect(
      await screen.findByText(/Your draft is not used\. Try that from The job/),
    ).toBeVisible();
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
    expect(went()).toEqual({ kind: 'bot', botId: 'triage', tab: 'job' });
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

  it('a practice run says so, and what it would have posted can be posted from its page', async () => {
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
    expect(
      await screen.findByText(/Practice run, nothing posted/),
    ).toBeVisible();
    expect(screen.getByText('What it would have posted')).toBeVisible();
    await click('Post it to #417');
    expect(callsOf(api.calls, 'bot:postTry')).toEqual([['r1']]);
  });

  it('a fix made while practising is decided on its own page, not the waiting list', async () => {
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
    expect(
      await screen.findByText('The fix it made while practising'),
    ).toBeVisible();
    await click('Push to feature/retry-uploads');
    expect(callsOf(api.calls, 'bot:fix')).toEqual([['r1', 'push']]);
    expect(screen.queryByRole('button', { name: /Post it to/ })).toBeNull();
  });

  it('practice is judged whatever it came to, also a fix without a comment; a live one is not', async () => {
    const fix = {
      comment: null,
      report: null,
      custom: { nothing: false, tags: [] },
      fix: botFix(),
      fixDiff: FIX_DIFF,
    };
    const api = own(
      botRun({ ...fix, outcome: 'tried', shadow: true, posted: false }),
      { 'bot:feedback': () => undefined },
    );
    const first = render(<BotRunScreen runId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Right' }));
    expect(callsOf(api.calls, 'bot:feedback')).toEqual([['r1', true, '']]);
    // And back to the bot whose run it is.
    await click('Triage');
    expect(went()).toEqual({ kind: 'bot', botId: 'triage' });
    first.unmount();
    own(botRun(fix));
    render(<BotRunScreen runId="r1" />);
    await screen.findByText('The fix it made');
    expect(
      screen.queryByRole('region', { name: 'Was this right?' }),
    ).toBeNull();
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
        name: '#417 Rotate the storage keys without downtime',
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
        name: '#417 Rotate the storage keys without downtime',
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
        name: '#417 Rotate the storage keys without downtime',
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
    expect(screen.getByRole('heading', { name: /^#417/ })).toBeVisible();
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

  it('a practice run can be saved by a person, and one that found nothing says so', async () => {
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
      screen.getByText(/The bot is practising, so it saved nothing/),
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
      screen.getByRole('button', { name: 'Add it, practising' }),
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

  it('shows the drafted bot with what it may do, and adds it to the project', async () => {
    const added: unknown[][] = [];
    let view = botsView({ making: drafted() });
    const api = open(view, botTeam(), {
      'bot:get': () => view,
      'bot:addMade': (...a: unknown[]) => {
        added.push(a);
        return 'duplicate-finder';
      },
    });
    render(<BotMakeScreen />);
    expect(
      await screen.findByRole('heading', { name: 'Duplicate finder' }),
    ).toBeVisible();
    expect(screen.getByText('Not added yet')).toBeVisible();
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
      screen.getByRole('button', { name: 'Add it, practising' }),
    );
    // Its page opens once the view has it: before that it would say the bot is gone.
    await waitFor(() => expect(added).toHaveLength(1));
    expect(await screen.findByText('Adding your bot…')).toBeVisible();
    expect(went()).toMatchObject({ kind: 'bot-try' });
    view = botsView({
      making: blank(),
      bots: [botCard({ bot: { ...drafted().bot, id: 'duplicate-finder' } })],
    });
    act(() => api.emit('bot:changed', {}));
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
      screen.getByRole('button', { name: 'Add it, practising' }),
    ).toBeDisabled();
  });

  it('says how it runs: the model, the practice first and what a failed run leaves', async () => {
    open(botsView({ making: blank() }));
    render(<BotMakeScreen />);
    const how = within(await screen.findByLabelText('How it runs'));
    expect(how.queryByText('Runs with')).toBeNull();
    expect(how.getByRole('combobox', { name: 'Agent' })).toHaveDisplayValue(
      `This computer’s default (OpenCode, ${MODEL})`,
    );
    expect(how.getByText('Starts by practising')).toBeVisible();
    expect(how.getByText('When a run goes wrong')).toBeVisible();
    await userEvent.click(
      how.getByRole('button', { name: 'Change the limit' }),
    );
    expect(went()).toEqual({ kind: 'bots', panel: 'limit' });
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

describe('the words on every bot screen', () => {
  it('no crew, shadow or tick on New bot, a try, a run and the team’s week', async () => {
    const shadow = guardCard({
      bot: { ...guardCard().bot, shadow: true },
      asId: 'scope-guard',
      draft: { text: null, base: null, asks: [] },
    });
    const view = botsView({ bots: [shadow], making: shadow });
    const run = botRun({ outcome: 'tried', shadow: true, posted: false });
    open(view, botTeam(), {
      'bot:items': () => [],
      'bot:run': () => ({ run, bot: shadow.bot, itemUrl: null }),
      'bot:teamWeek': () => ({ did: [], unread: [], readAt: at(9, 0) }),
    });
    for (const [page, there] of [
      [<BotMakeScreen key="make" />, 'Starts by practising'],
      [<BotTryScreen key="try" botId="scope-guard" />, /No work item matches/],
      [<BotRunScreen key="run" runId="r1" />, /The bot is practising/],
      [<BotTeamWeekScreen key="week" />, /The bots did nothing/],
    ] as const) {
      const { unmount } = render(page);
      expect(await screen.findByText(there)).toBeVisible();
      expect(document.body.textContent).not.toMatch(/crew|shadow|\btick/i);
      unmount();
    }
  });
});

describe('the team this week', () => {
  const week = (did: BotTeamWeek['did'], unread: string[] = []) => ({
    did,
    unread,
    readAt: '2026-12-07T12:00:00.000Z',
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
