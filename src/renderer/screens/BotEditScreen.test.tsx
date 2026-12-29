import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { BOT_JOB_MAX, type BotAskRow, type BotText } from '../../shared/botAsk';
import { NEW_BOT, type BotBlocks, type BotStart } from '../../shared/bots';
import type { BotCard, BotsView } from '../../shared/botView';
import { useStore } from '../store';
import {
  botCard,
  botsView,
  botTeam,
  guardCard,
  MODEL,
} from '../test-helpers/botFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../test-helpers/project';
import { botSentence } from '../components/bots/BotSentence';
import { AZURE_WORDS, GITHUB_WORDS } from '../components/bots/botWords';
import { BotEditScreen } from './BotEditScreen';
import { BotTryScreen } from './BotTryScreen';

const P = PROJECT_ID;

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'bot-edit', botId: NEW_BOT },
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
    'bot:team': () => botTeam(),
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
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const question = async (name: string | RegExp) =>
  within(await screen.findByRole('group', { name }));

const BLOCKS: BotBlocks = {
  starts: 'new-work-item',
  reads: ['work-items'],
  writes: ['comment'],
  tags: [],
  creature: 'angler',
};
const blank = (over: Partial<BotCard> = {}) =>
  guardCard({
    bot: {
      id: NEW_BOT,
      kind: 'custom',
      name: '',
      job: '',
      since: '2026-12-06T10:00:00.000Z',
      blocks: BLOCKS,
    },
    creature: 'angler',
    state: 'not-on',
    changed: null,
    draft: null,
    ...over,
  });
const FILLED: BotText = {
  name: 'Duplicate finder',
  job: 'Look for an item that asks the same. Say which, or say nothing.',
  blocks: { ...BLOCKS, writes: ['comment', 'tags'], tags: ['duplicate'] },
};
const row = (over: Partial<BotAskRow> = {}): BotAskRow => ({
  id: 'a1',
  at: '2026-12-06T10:01:00.000Z',
  ask: 'Find duplicates',
  quote: null,
  outcome: 'changed',
  note: 'It looks for doubles.',
  before: { name: '', job: 'Find duplicates', blocks: BLOCKS },
  after: FILLED,
  tookMs: 30_000,
  ...over,
});
/** The bot being made, as an ask or the form left it. */
const drafted = (text: BotText = FILLED, asks: BotAskRow[] = []) => {
  const b = blank();
  return {
    ...b,
    asId: 'duplicate-finder',
    bot: { ...b.bot, ...text },
    creature: text.blocks!.creature,
    draft: { text, base: null, asks },
  };
};

describe('the bot in one sentence', () => {
  const text = (starts: BotStart, b: Partial<BotBlocks> = {}): BotText => ({
    name: 'X',
    job: 'Y',
    blocks: { ...BLOCKS, starts, ...b },
  });
  const haiku = 'claude-code:haiku';

  it('says each of the five starts', () => {
    expect(
      botSentence(
        text('new-work-item', { reads: ['work-items', 'brain'] }),
        haiku,
        AZURE_WORDS,
      ),
    ).toBe(
      'When a work item is created, Claude Code (Haiku) reads it and the brain, and leaves a comment on it.',
    );
    expect(
      botSentence(
        text('closed-work-item', {
          reads: ['work-items', 'pull-requests', 'repos'],
          writes: ['comment', 'tags'],
          tags: ['learned', 'done'],
        }),
        haiku,
        AZURE_WORDS,
      ),
    ).toBe(
      'When a work item is closed, Claude Code (Haiku) reads it, the code and its merged pull requests, and leaves a comment on it and tags it learned and done.',
    );
    expect(
      botSentence(
        text('pull-request', {
          reads: ['brain', 'pull-requests', 'work-items'],
          writes: ['pr-comment'],
        }),
        MODEL,
        AZURE_WORDS,
      ),
    ).toBe(
      'When a pull request is opened or changed, OpenCode (glm-5.3) reads it, the brain and its work items, and leaves comments on it.',
    );
    expect(
      botSentence(
        text('merged-pull-request', {
          reads: ['pull-requests', 'wiki'],
          writes: ['wiki'],
        }),
        null,
        AZURE_WORDS,
      ),
    ).toBe(
      'When a pull request is merged, the agent you choose reads it and the wiki, and changes one page of the wiki.',
    );
    expect(
      botSentence(
        text('failed-build', {
          reads: ['build-log', 'repos'],
          writes: ['fix'],
        }),
        'claude-code:sonnet',
        AZURE_WORDS,
      ),
    ).toBe(
      'When a build fails, Claude Code (Sonnet) reads its log and the code, and makes a fix that waits for you.',
    );
  });

  it('says issue on a GitHub project', () => {
    expect(
      botSentence(
        text('pull-request', {
          reads: ['pull-requests', 'work-items'],
          writes: ['pr-comment'],
        }),
        haiku,
        GITHUB_WORDS,
      ),
    ).toBe(
      'When a pull request is opened or changed, Claude Code (Haiku) reads it and its issues, and leaves comments on it.',
    );
    expect(botSentence(text('new-work-item'), haiku, GITHUB_WORDS)).toMatch(
      /^When an issue is created,/,
    );
  });
});

describe('New bot', () => {
  it('asks five questions, and says what is missing above the button', async () => {
    show(botsView({ making: blank() }));
    render(<BotEditScreen botId={NEW_BOT} />);
    await question('1. What should it do?');
    expect(screen.getByRole('heading', { name: 'New bot' })).toBeVisible();
    for (const q of [
      '1. What should it do?',
      '2. When should it start?',
      '3. What may it read?',
      '4. What does it write?',
      '5. Which agent runs it on this computer?',
    ])
      expect(screen.getByRole('group', { name: q })).toBeVisible();
    expect(button('Add it, practising')).toBeDisabled();
    const todo = within(screen.getByRole('status', { name: 'Still to do' }));
    expect(todo.getByText('Give the bot a name')).toBeVisible();
    expect(todo.getByText('Write what the bot should do')).toBeVisible();
    expect(
      screen.getByRole('region', { name: 'Your bot in one sentence' }),
    ).toHaveTextContent(
      `When a work item is created, OpenCode (glm-5.3) reads it, and leaves a comment on it.`,
    );
    expect(document.body.textContent).not.toMatch(/crew|shadow|\btick/i);
  });

  it('what a start cannot read is not shown, what it always reads is ticked and fixed, one possible write is text', async () => {
    show(botsView({ making: blank() }));
    render(<BotEditScreen botId={NEW_BOT} />);
    const reads = await question('3. What may it read?');
    const items = reads.getByRole('checkbox', { name: /^Work items/ });
    expect(items).toBeChecked();
    expect(items).toBeDisabled();
    expect(reads.getByRole('checkbox', { name: /^The brain/ })).toBeEnabled();
    expect(
      reads.queryByRole('checkbox', { name: /^The build log/ }),
    ).toBeNull();
    expect(reads.queryByRole('checkbox', { name: /^The wiki/ })).toBeNull();
    // A new work item may have a comment or tags: two choices.
    const writes = await question('4. What does it write?');
    expect(writes.getAllByRole('checkbox')).toHaveLength(2);
    await userEvent.click(
      (await question('2. When should it start?')).getByRole('radio', {
        name: /^A failed build/,
      }),
    );
    // A failed build writes a fix and nothing else: said, not offered.
    expect(writes.queryAllByRole('checkbox')).toHaveLength(0);
    expect(writes.getByText('A fix that waits for you')).toBeVisible();
  });

  it('a start changed so that a read falls away: it is gone from the form and the draft, and the page says so', async () => {
    const api = show(
      botsView({
        making: drafted({
          ...FILLED,
          blocks: { ...FILLED.blocks!, reads: ['work-items', 'brain'] },
        }),
      }),
      { 'bot:draftEdit': () => undefined },
    );
    render(<BotEditScreen botId={NEW_BOT} />);
    const starts = await question('2. When should it start?');
    await userEvent.click(
      starts.getByRole('radio', { name: /^A failed build/ }),
    );
    const reads = await question('3. What may it read?');
    expect(reads.queryByRole('checkbox', { name: /^Work items/ })).toBeNull();
    expect(reads.getByRole('checkbox', { name: /^The brain/ })).toBeChecked();
    expect(starts.getByText(/No longer reads work items/)).toBeVisible();
    expect(
      starts.getByText(/No longer writes tags on the work item/),
    ).toBeVisible();
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftEdit').at(-1)).toEqual([
        NEW_BOT,
        expect.objectContaining({
          blocks: expect.objectContaining({
            starts: 'failed-build',
            reads: ['brain', 'repos', 'build-log'],
            writes: ['fix'],
          }),
        }),
      ]),
    );
    expect(
      screen.getByRole('region', { name: 'Your bot in one sentence' }),
    ).toHaveTextContent(
      'When a build fails, OpenCode (glm-5.3) reads its log, the brain and the code, and makes a fix that waits for you.',
    );
  });

  it('Fill in the rest is off without an agent and says where to choose one', async () => {
    const settings = { ...botsView().settings, model: null, testedModel: null };
    show(
      botsView({
        making: drafted({ ...FILLED, name: '', job: 'Find duplicates' }),
        settings,
      }),
    );
    render(<BotEditScreen botId={NEW_BOT} />);
    const what = await question('1. What should it do?');
    expect(
      what.getByRole('button', { name: 'Fill in the rest for me' }),
    ).toBeDisabled();
    expect(
      what.getByText('Choose an agent under question 5 first.'),
    ).toBeVisible();
    expect(
      screen.getByRole('region', { name: 'Your bot in one sentence' }),
    ).toHaveTextContent('the agent you choose reads it');
  });

  it('Fill in the rest gives what is typed to the agent as a brief, and Undo brings it back', async () => {
    const api = show(botsView({ making: blank() }), {
      'bot:draftEdit': () => undefined,
      'bot:ask': () => undefined,
      'bot:askUndo': () => undefined,
    });
    render(<BotEditScreen botId={NEW_BOT} />);
    const what = await question('1. What should it do?');
    const box = what.getByRole('textbox', { name: '1. What should it do?' });
    await userEvent.type(box, 'Find duplicates');
    await userEvent.click(
      what.getByRole('button', { name: 'Fill in the rest for me' }),
    );
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:ask')).toEqual([
        [NEW_BOT, 'Find duplicates', null, true],
      ]),
    );
    // What was typed is kept before the brief goes.
    expect(callsOf(api.calls, 'bot:draftEdit').at(-1)?.[1]).toMatchObject({
      job: 'Find duplicates',
    });
    // While it is worked on, nothing can be typed over it.
    api.update(
      botsView({
        making: drafted({ ...BLOCKS_TEXT, job: 'Find duplicates' }),
        asking: {
          botId: NEW_BOT,
          ask: 'Find duplicates',
          quote: null,
          startedAt: Date.now(),
          waits: false,
        },
      }),
    );
    expect(await what.findByRole('button', { name: 'Stop' })).toBeVisible();
    expect(box).toBeDisabled();
    // Filled in: the page is the agent's, and the place offers asks and their Undo.
    api.update(botsView({ making: drafted(FILLED, [row()]) }));
    await waitFor(() => expect(box).toHaveValue(FILLED.job));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Duplicate finder',
    );
    expect(
      what.queryByRole('button', { name: 'Fill in the rest for me' }),
    ).toBeNull();
    expect(
      what.getByRole('textbox', { name: 'Ask for a change to this bot' }),
    ).toBeVisible();
    await userEvent.click(what.getByRole('button', { name: 'Undo' }));
    expect(callsOf(api.calls, 'bot:askUndo')).toEqual([[NEW_BOT]]);
    api.update(
      botsView({
        making: drafted({ ...BLOCKS_TEXT, job: 'Find duplicates' }, [
          row({ undone: true }),
        ]),
      }),
    );
    await waitFor(() => expect(box).toHaveValue('Find duplicates'));
    expect(
      what.getByRole('button', { name: 'Fill in the rest for me' }),
    ).toBeEnabled();
  });

  it('adds a bot without an agent, and it opens on its page', async () => {
    const settings = { ...botsView().settings, model: null, testedModel: null };
    const made = drafted();
    let view = botsView({ making: made, settings });
    const api = show(view, {
      'bot:get': () => view,
      'bot:addMade': () => 'duplicate-finder',
    });
    render(<BotEditScreen botId={NEW_BOT} />);
    await screen.findByRole('heading', { name: 'Duplicate finder' });
    expect(button('Try it on a real item')).toBeDisabled();
    await click('Add it, practising');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:addMade')).toEqual([[]]),
    );
    expect(await screen.findByText('Adding your bot…')).toBeVisible();
    view = botsView({
      making: blank(),
      settings,
      bots: [
        guardCard({
          bot: { ...made.bot, id: 'duplicate-finder' },
          agent: { own: null, model: null },
          state: 'needs-tick',
        }),
      ],
    });
    act(() => api.emit('bot:changed', {}));
    await waitFor(() =>
      expect(went()).toEqual({ kind: 'bot', botId: 'duplicate-finder' }),
    );
  });

  it('Add waits for the model test that is going', async () => {
    let answer: (v: { ok: true }) => void = () => undefined;
    const api = show(botsView({ making: drafted() }), {
      'bot:test': () => new Promise((r) => (answer = r)),
      'bot:addMade': () => 'duplicate-finder',
    });
    render(<BotEditScreen botId={NEW_BOT} />);
    const agent = await screen.findByRole('combobox', { name: 'Agent' });
    await userEvent.selectOptions(agent, 'claude');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Model' }),
      'claude-code:haiku',
    );
    await click('Add it, practising');
    await new Promise((r) => setTimeout(r, 20));
    expect(callsOf(api.calls, 'bot:addMade')).toEqual([]);
    act(() => answer({ ok: true }));
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:addMade')).toEqual([[]]),
    );
  });

  it('tries the bot being made, and Start over drops it', async () => {
    const api = show(botsView({ making: drafted() }), {
      'bot:draftDrop': () => undefined,
    });
    render(<BotEditScreen botId={NEW_BOT} />);
    await screen.findByRole('heading', { name: 'Duplicate finder' });
    await click('Start over');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftDrop')).toEqual([[NEW_BOT]]),
    );
    await click('Try it on a real item');
    await waitFor(() =>
      expect(went()).toEqual({ kind: 'bot-try', botId: NEW_BOT, draft: true }),
    );
  });

  it('names its tags, and says so when none is named', async () => {
    show(botsView({ making: drafted() }), { 'bot:draftEdit': () => undefined });
    render(<BotEditScreen botId={NEW_BOT} />);
    const writes = await question('4. What does it write?');
    await userEvent.type(
      writes.getByRole('textbox', { name: 'A tag the bot may set' }),
      'Needs Review{Enter}',
    );
    expect(
      within(writes.getByRole('list', { name: 'The tags it may set' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['duplicate×', 'needs-review×']);
    await userEvent.click(
      writes.getByRole('button', { name: 'Remove the tag duplicate' }),
    );
    await userEvent.click(
      writes.getByRole('button', { name: 'Remove the tag needs-review' }),
    );
    expect(writes.getByText('Name the tags the bot may set')).toBeVisible();
    expect(button('Add it, practising')).toBeDisabled();
  });

  it('takes over what an ask changed, when nothing typed is on its way', async () => {
    const api = show(botsView({ making: blank() }));
    render(<BotEditScreen botId={NEW_BOT} />);
    await screen.findByRole('heading', { name: 'New bot' });
    api.update(botsView({ making: drafted() }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
        'Duplicate finder',
      ),
    );
  });

  it('the try screen goes back to the bot being made', async () => {
    show(botsView({ making: drafted() }), { 'bot:items': () => [] });
    render(<BotTryScreen botId={NEW_BOT} draft />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Duplicate finder' }),
    );
    expect(went()).toEqual({ kind: 'bot-edit', botId: NEW_BOT });
  });
});

const BLOCKS_TEXT: BotText = { name: '', job: '', blocks: BLOCKS };

describe('changing a bot that exists', () => {
  const guard = guardCard();
  const page: BotText = {
    name: guard.bot.name,
    job: guard.bot.job,
    blocks: guard.bot.blocks,
  };

  it('is titled with its name, has no question 5, and saves its draft and not before', async () => {
    const api = show(botsView({ bots: [guard] }), {
      'bot:draftEdit': () => undefined,
      'bot:draftSave': () => undefined,
    });
    render(<BotEditScreen botId="scope-guard" />);
    expect(
      await screen.findByRole('heading', { name: 'Scope guard' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('group', {
        name: '5. Which agent runs it on this computer?',
      }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add it, practising' }),
    ).toBeNull();
    expect(button('Save for the team')).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), '!');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftEdit')).toEqual([
        ['scope-guard', { ...page, name: 'Scope guard!' }],
      ]),
    );
    expect(callsOf(api.calls, 'bot:draftSave')).toEqual([]);
    await click('Save for the team');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftSave')).toEqual([['scope-guard']]),
    );
    expect(went()).toEqual({ kind: 'bot', botId: 'scope-guard' });
  });

  it('a draft left by an ask opens in the form, with what saving changes', async () => {
    const text: BotText = {
      ...page,
      job: `${page.job} Read the code too.`,
      blocks: { ...page.blocks!, reads: [...page.blocks!.reads, 'repos'] },
    };
    show(
      botsView({
        bots: [
          guardCard({
            draft: {
              text,
              base: page,
              asks: [row({ before: page, after: text })],
            },
          }),
        ],
      }),
      { 'bot:draftDrop': () => undefined },
    );
    render(<BotEditScreen botId="scope-guard" />);
    const reads = await question('3. What may it read?');
    expect(reads.getByRole('checkbox', { name: /^The code/ })).toBeChecked();
    expect(
      screen.getByRole('textbox', { name: '1. What should it do?' }),
    ).toHaveValue(text.job);
    const changes = within(
      screen.getByLabelText('What the draft changes of the bot'),
    );
    expect(changes.getByText('May read the repositories')).toBeVisible();
    expect(
      screen.getByText(/Saving asks every colleague, you too, for their OK/),
    ).toBeVisible();
    expect(button('Save for the team')).toBeEnabled();
    expect(button('Try the draft')).toBeEnabled();
    expect(button('Discard')).toBeEnabled();
    await click('Try the draft');
    await waitFor(() =>
      expect(went()).toEqual({
        kind: 'bot-try',
        botId: 'scope-guard',
        draft: true,
      }),
    );
  });

  it('a job draft that gives the bot nothing more says no OK is asked again', async () => {
    const text: BotText = { ...page, job: 'Guard it.' };
    show(
      botsView({
        bots: [guardCard({ draft: { text, base: page, asks: [] } })],
      }),
    );
    render(<BotEditScreen botId="scope-guard" />);
    await screen.findByRole('heading', { name: 'Scope guard' });
    expect(screen.queryByText(/Saving asks every colleague/)).toBeNull();
  });

  it('marks what saving writes: a colleague’s newer job stays, and only what the draft changed is marked', async () => {
    const base = page;
    const mine: BotText = {
      ...base,
      blocks: { ...base.blocks!, reads: [...base.blocks!.reads, 'repos'] },
    };
    // A colleague saved a new job since this draft began.
    const now = { ...guard.bot, job: 'Guard it, newer.' };
    show(
      botsView({
        bots: [guardCard({ bot: now, draft: { text: mine, base, asks: [] } })],
      }),
    );
    render(<BotEditScreen botId="scope-guard" />);
    const marks = within(
      await screen.findByRole('region', { name: 'What saving changes' }),
    );
    // The job is the colleague's as it is: nothing of it is taken out.
    const job = marks.getByLabelText('The draft');
    expect(job).toHaveTextContent('Guard it, newer.');
    expect(job.querySelector('del')).toBeNull();
    expect(marks.getByText('May read the repositories')).toBeVisible();
    expect(
      screen.getByText(/Saving asks every colleague, you too, for their OK/),
    ).toBeVisible();
  });

  it('a block a colleague changed is not marked when the draft only changed the job', async () => {
    const base = page;
    const mine: BotText = { ...base, job: 'Guard it.' };
    const now = {
      ...guard.bot,
      blocks: {
        ...guard.bot.blocks!,
        reads: [...guard.bot.blocks!.reads, 'repos' as const],
      },
    };
    show(
      botsView({
        bots: [guardCard({ bot: now, draft: { text: mine, base, asks: [] } })],
      }),
    );
    render(<BotEditScreen botId="scope-guard" />);
    await screen.findByRole('region', { name: 'What saving changes' });
    expect(
      screen.queryByLabelText('What the draft changes of the bot'),
    ).toBeNull();
    expect(screen.queryByText(/Saving asks every colleague/)).toBeNull();
  });

  it('a draft that could not be kept stops Save and says why beside the button', async () => {
    const api = show(botsView({ bots: [guard] }), {
      'bot:draftEdit': () => {
        throw new Error('The brain cannot be written');
      },
      'bot:draftSave': () => undefined,
    });
    render(<BotEditScreen botId="scope-guard" />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name' }),
      '!',
    );
    await click('Save for the team');
    const side = within(screen.getByRole('complementary', { name: 'The bot' }));
    expect(await side.findByRole('alert')).toHaveTextContent(
      'The brain cannot be written',
    );
    expect(callsOf(api.calls, 'bot:draftSave')).toEqual([]);
    expect(went()).toEqual({ kind: 'bot-edit', botId: NEW_BOT });
  });

  it('Discard and Start over go on when what was typed cannot be kept', async () => {
    const refuse = () => {
      throw new Error('That bot is not in the brain');
    };
    const api = show(botsView({ bots: [guard] }), {
      'bot:draftEdit': refuse,
      'bot:draftDrop': () => undefined,
    });
    const first = render(<BotEditScreen botId="scope-guard" />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name' }),
      '!',
    );
    await click('Discard');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftDrop')).toEqual([['scope-guard']]),
    );
    first.unmount();

    const made = show(botsView({ making: drafted() }), {
      'bot:draftEdit': refuse,
      'bot:draftDrop': () => undefined,
    });
    render(<BotEditScreen botId={NEW_BOT} />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name' }),
      '!',
    );
    await click('Start over');
    await waitFor(() =>
      expect(callsOf(made.calls, 'bot:draftDrop')).toEqual([[NEW_BOT]]),
    );
  });

  it('the job box takes no more than a job may hold', async () => {
    show(botsView({ bots: [guard] }));
    render(<BotEditScreen botId="scope-guard" />);
    expect(
      await screen.findByRole('textbox', { name: '1. What should it do?' }),
    ).toHaveAttribute('maxLength', String(BOT_JOB_MAX));
  });

  it('Undo right after typing keeps what was typed first', async () => {
    const text: BotText = { ...page, job: `${page.job} Shorter.` };
    const api = show(
      botsView({
        bots: [
          guardCard({
            draft: {
              text,
              base: page,
              asks: [row({ before: page, after: text })],
            },
          }),
        ],
      }),
      { 'bot:draftEdit': () => undefined, 'bot:askUndo': () => undefined },
    );
    render(<BotEditScreen botId="scope-guard" />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name' }),
      '!',
    );
    await click('Undo');
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:askUndo')).toHaveLength(1),
    );
    const order = api.calls
      .map((c) => c.channel)
      .filter((c) => c === 'bot:draftEdit' || c === 'bot:askUndo');
    expect(order).toEqual(['bot:draftEdit', 'bot:askUndo']);
  });

  it('an ask sent right after typing is about the bot as typed', async () => {
    const api = show(botsView({ bots: [guard] }), {
      'bot:draftEdit': () => undefined,
      'bot:ask': () => undefined,
    });
    render(<BotEditScreen botId="scope-guard" />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name' }),
      '!',
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Ask for a change to this bot' }),
      'Shorter{Enter}',
    );
    await waitFor(() => expect(callsOf(api.calls, 'bot:ask')).toHaveLength(1));
    const order = api.calls
      .map((c) => c.channel)
      .filter((c) => c === 'bot:draftEdit' || c === 'bot:ask');
    expect(order).toEqual(['bot:draftEdit', 'bot:ask']);
  });

  it('its face is changed here too', async () => {
    const api = show(botsView({ bots: [guard, botCard()] }), {
      'bot:draftEdit': () => undefined,
    });
    render(<BotEditScreen botId="scope-guard" />);
    const faces = await question('Its face');
    // Triage's face is taken, its own is on.
    expect(
      faces.getByRole('radio', { name: 'Decision tree, taken' }),
    ).toBeDisabled();
    expect(faces.getByRole('radio', { name: 'Braces' })).toBeChecked();
    await userEvent.click(faces.getByRole('radio', { name: 'Terminal' }));
    await waitFor(() =>
      expect(callsOf(api.calls, 'bot:draftEdit').at(-1)?.[1]).toMatchObject({
        blocks: { creature: 'jelly' },
      }),
    );
  });

  it('opens on the question it was asked to change', async () => {
    show(botsView({ bots: [guard] }));
    render(<BotEditScreen botId="scope-guard" at="writes" />);
    const writes = await question('4. What does it write?');
    await waitFor(() =>
      expect(
        writes.getByRole('checkbox', { name: /^A comment/ }),
      ).toHaveFocus(),
    );
  });

  it('keeps what was typed when the bot leaves the view', async () => {
    const api = show(botsView({ bots: [guard] }), {
      'bot:draftEdit': () => undefined,
    });
    render(<BotEditScreen botId="scope-guard" />);
    const box = await screen.findByRole('textbox', {
      name: '1. What should it do?',
    });
    await userEvent.clear(box);
    await userEvent.type(box, 'Guard it well.');
    api.update(botsView({ bots: [] }));
    expect(
      await screen.findByText(
        'This bot is not in the project’s brain any more.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Your text' })).toHaveValue(
      'Guard it well.',
    );
  });

  it('Triage and the Brain keeper have no edit page', async () => {
    show(botsView({ bots: [botCard()] }));
    render(<BotEditScreen botId="triage" />);
    expect(
      await screen.findByText(/What Triage is made of is fixed by Shellie/),
    ).toBeVisible();
    expect(screen.queryByRole('form')).toBeNull();
    await click('Change its job');
    expect(went()).toEqual({ kind: 'bot', botId: 'triage', tab: 'job' });
  });
});
