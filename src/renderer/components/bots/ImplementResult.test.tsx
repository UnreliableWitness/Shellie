import type { NotBuilt } from '../../../shared/botImplement';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { COMMENT_ONLY, renderGaveUp } from '../../../shared/botImplement';
import {
  NEWER_CHECKED,
  NEWER_DONE,
  NEWER_GOING,
} from '../../../shared/botRetry';
import type {
  BotRunDetail,
  BotRunView,
  BotTeamRun,
} from '../../../shared/botView';
import { BotRunScreen } from '../../screens/BotRunScreen';
import { useStore } from '../../store';
import { implementerCard, implementRun } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../../test-helpers/project';

const P = PROJECT_ID;
const TRIAGED = ['triaged', 'size-s', 'risk-low'];
const onItem = (tags: string[]): BotTeamRun => ({
  itemId: 1423,
  title: 'x',
  comment: null,
  by: null,
  at: null,
  tags,
  itemUrl: null,
});

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'bot-run', runId: 'im1' },
    previous: null,
    notices: [],
  });
  activateProject();
});

type Extra = Parameters<typeof installFakeApi>[0];
const open = async (
  run: BotRunDetail,
  extra: Extra = {},
  view: Partial<BotRunView> = {},
) => {
  const api = installFakeApi({
    'bot:run': () => ({
      run,
      bot: implementerCard().bot,
      itemUrl: 'https://dev.azure.com/acme/Shop/_workitems/edit/1423',
      ...view,
    }),
    'bot:log': () => ({
      log: 'model: x',
      truncated: false,
      output: '{}',
      outFiles: ['report.json'],
    }),
    'bot:teamRun': () => onItem([...TRIAGED, 'implementer-asked']),
    ...extra,
  });
  const drawn = render(<BotRunScreen runId="im1" />);
  await screen.findByRole('region', { name: 'What came of it' });
  return { ...api, ...drawn };
};
const outcome = () =>
  within(screen.getByRole('region', { name: 'What came of it' }));
const says = (head: string, words: string) => {
  expect(outcome().getByRole('heading', { name: head })).toBeVisible();
  expect(outcome().getByText(words)).toBeVisible();
};
const callsOf = (
  api: { calls: { channel: string; args: unknown[] }[] },
  channel: string,
) => api.calls.filter((c) => c.channel === channel).map((c) => c.args);
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const tried = { outcome: 'tried', posted: false } as const;
const practised = { ...tried, shadow: true };
const nothing = { questions: [], round: 0, asked: false };
const practisingBot = { ...implementerCard().bot, shadow: true };

describe('a run of the Implementer', () => {
  it('says which ways of working its approach follows, when there are any', async () => {
    const { unmount } = await open(implementRun());
    expect(screen.queryByText(/^Works as:/)).toBeNull();
    unmount();
    const ways = [
      { page: 'wiki/way-a.md', when: 'a total changes' },
      { page: 'wiki/way-b.md', when: 'a screen is new' },
    ];
    await open(implementRun({ ways }));
    expect(
      within(
        screen.getByRole('region', { name: 'How it would do it' }),
      ).getByText('Works as: a total changes; a screen is new'),
    ).toBeVisible();
  });

  it('that asked leads with it, then the comment, what done means, how, and the side', async () => {
    const { container } = await open(implementRun());
    says(
      'Asked',
      'Waiting for a reply on the item. When someone answers, I read the whole item again.',
    );
    expect(
      screen.getByRole('heading', { name: /^#1423 Discount is lost/ }),
    ).toBeVisible();
    // What it used is beside it, so not here too.
    expect(
      screen.getByText(/^Checked .* on this computer/),
    ).not.toHaveTextContent(/tokens|€/);
    const order = [
      'What came of it',
      'The comment, as your colleagues see it',
      'What done means',
      'How it would do it',
      'On the item',
      'Where it would change',
      'What this check used',
    ];
    const regions = screen
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-label'))
      .filter((name) => order.includes(name ?? ''));
    expect(regions).toEqual(order);
    const region = (name: string) =>
      within(screen.getByRole('region', { name }));
    const comment = region('The comment, as your colleagues see it');
    expect(
      comment.getByText('Should a discount code stay on the basket?'),
    ).toBeVisible();
    expect(
      comment.getByText('Reply here and I will look again.'),
    ).toBeVisible();
    const done = region('What done means').getAllByRole('listitem');
    expect(done[1]).toHaveTextContent(
      'An expired code is taken off, with the message the checkout usesDiscounts (brain page)',
    );
    expect(
      region('How it would do it').getByText(/^Keep the code with the basket/),
    ).toBeVisible();
    expect(
      await region('On the item').findByText('implementer-asked'),
    ).toBeVisible();
    expect(region('On the item').getByText('size-s')).toBeVisible();
    expect(
      region('Where it would change').getByText('shop-api, shop-web'),
    ).toBeVisible();
    const used = region('What this check used');
    expect(used.getByText('84k tokens · €0.06')).toBeVisible();
    expect(
      used.getByText(
        'Tokens and cost of this check only. Building is not in it.',
      ),
    ).toBeVisible();
    await userEvent.click(
      used.getByRole('button', { name: 'Help: What this check used' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /everything the agent read and wrote in this check/,
    );
    // The log is there, closed, at the end of the side.
    const log = (await screen.findByText('Run log')).closest('details')!;
    expect(log).not.toHaveAttribute('open');
    expect(container.querySelector('.bot-side')?.lastElementChild).toBe(log);
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
  });

  it('wraps in a narrow window: the side goes under it, and a source under its line', async () => {
    const { container } = await open(implementRun());
    const cols = container.querySelector('.bot-cols')!;
    expect([...cols.children].map((c) => c.className)).toEqual([
      'bot-main',
      'bot-side',
    ]);
    expect(container.querySelectorAll('.bot-done > li')).toHaveLength(2);
  });

  it('that is clear says so, without a comment', async () => {
    await open(
      implementRun({ ...nothing, result: 'clear', repositories: ['shop-api'] }),
      { 'bot:teamRun': () => onItem([...TRIAGED, 'implementer-clear']) },
    );
    await waitFor(() =>
      says(
        'Clear',
        'It is clear, so it can be built: one item at a time, on a computer where somebody allowed the bot to build.',
      ),
    );
    expect(screen.queryByText('What it would have posted')).toBeNull();
    expect(screen.getByText('What done means')).toBeVisible();
    expect(screen.getByText('shop-api')).toBeVisible();
  });

  it('that was clear does not say that it waits for a build when it no longer does', async () => {
    await open(implementRun({ ...nothing, result: 'clear' }), {
      'bot:teamRun': () => onItem([...TRIAGED, 'implementer-checked']),
    });
    await waitFor(() =>
      says(
        'Clear',
        'It was clear. The item does not wait for a build any more.',
      ),
    );
  });

  it('that is clear and in the hands of a build says that', async () => {
    await open(implementRun({ ...nothing, result: 'clear' }), {
      'bot:teamRun': () =>
        onItem([
          ...TRIAGED,
          'implementer-working',
          'implementer-working-00c1a1',
        ]),
    });
    await waitFor(() => says('Clear', 'It is clear, and it is being built.'));
  });

  it.each<
    [string, Parameters<typeof implementRun>, Partial<BotRunView>, string]
  >([
    [
      'something new',
      [{ ...nothing, result: 'feature' }],
      {},
      'This asks for something new. I only take bugs and small changes to what is already there. Nothing was posted.',
    ],
    [
      'three rounds without an answer',
      [{ ...nothing, result: 'gave-up' }, { comment: renderGaveUp() }],
      {},
      'Asked three times without a clear answer.',
    ],
    [
      'a comment that leaves it to a person',
      [{ ...nothing, result: 'person' }],
      {},
      'A comment says that a person does this, or that it can be closed.',
    ],
    [
      'an answer that leaves it to a person',
      [{ ...nothing, result: 'person' }],
      { askedBefore: true },
      'Somebody answered that a person does this.',
    ],
    [
      'an answer, known by its round',
      [{ ...nothing, result: 'person', round: 1 }],
      {},
      'Somebody answered that a person does this.',
    ],
  ])('is left to a person: %s', async (_name, run, view, words) => {
    await open(implementRun(...run), {}, view);
    says('Left to a person', words);
  });

  it('shows what it said when it gave up', async () => {
    await open(
      implementRun(
        { ...nothing, result: 'gave-up' },
        { comment: renderGaveUp() },
      ),
    );
    expect(
      within(
        screen.getByRole('region', {
          name: 'The comment, as your colleagues see it',
        }),
      ).getByText(/A person should take it from here/),
    ).toBeVisible();
  });

  it('that only finished the tags shows the comment that was there', async () => {
    const run = implementRun();
    await open({
      ...run,
      implement: { ...run.implement!, questions: [] },
      notes: ['The comment was already there; only the tags were finished'],
    });
    says(
      'Asked',
      'Waiting for a reply on the item. When someone answers, I read the whole item again.',
    );
    expect(
      screen.getByText('Should a discount code stay on the basket?'),
    ).toBeVisible();
    expect(screen.getByText(/only the tags were finished/)).toBeVisible();
  });

  it('says when the tags cannot be read, and shows the rest', async () => {
    await open(implementRun(), {
      'bot:teamRun': () => {
        throw new Error('offline');
      },
    });
    expect(
      await screen.findByText('The tags could not be read.'),
    ).toBeVisible();
    expect(screen.getByText('What done means')).toBeVisible();
  });

  const WAITS =
    'Waiting for a reply on the item. When someone answers, I read the whole item again.';
  it.each<[string, () => BotTeamRun]>([
    ['another computer took the answer', () => onItem(TRIAGED)],
    [
      'the item was closed',
      () => ({ ...onItem([...TRIAGED, 'implementer-asked']), closed: true }),
    ],
  ])('that asked no longer waits when %s', async (_name, teamRun) => {
    await open(implementRun(), { 'bot:teamRun': teamRun });
    expect(
      await outcome().findByText('The item no longer waits for a reply.'),
    ).toBeVisible();
    expect(screen.queryByText(WAITS)).toBeNull();
  });

  it.each<[string, () => Promise<BotTeamRun>]>([
    ['are loading', () => new Promise(() => undefined)],
    ['could not be read', () => Promise.reject(new Error('offline'))],
  ])('that asked waits as far as is known while the tags %s', async (_n, r) => {
    await open(implementRun(), { 'bot:teamRun': r });
    await new Promise((done) => setTimeout(done, 20));
    says('Asked', WAITS);
  });

  it('asks for the tags of a GitHub issue in its repository', async () => {
    const api = await open(implementRun({}, { repo: 'web' }));
    expect(callsOf(api, 'bot:teamRun')).toEqual([[P, 1423, 'web']]);
  });
});

describe('questions that were not posted', () => {
  it('of a practising run are posted from its page, which then says it asked', async () => {
    let posted = false;
    const api = await open(implementRun({ asked: false }, practised), {
      'bot:run': () => ({
        run: posted
          ? implementRun({}, { shadow: true })
          : implementRun({ asked: false }, practised),
        bot: practisingBot,
        itemUrl: null,
      }),
      'bot:postTry': () => {
        posted = true;
        return { ok: true };
      },
    });
    says(
      'It would ask two questions',
      'The bot is practising, so nothing was posted.',
    );
    expect(screen.getByText(/^Practised .* on this computer/)).toBeVisible();
    expect(screen.getByText('What it would have posted')).toBeVisible();
    expect(
      outcome().getByText(
        'They go on the item in your name. A reply is then looked at, also while the bot practises.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await click('Post these questions');
    expect(callsOf(api, 'bot:postTry')).toEqual([[P, 'im1']]);
    expect(
      await outcome().findByRole('heading', { name: 'Asked' }),
    ).toBeVisible();
    // The tags changed with it.
    expect(callsOf(api, 'bot:teamRun')).toHaveLength(2);
  });

  it.each<[string, Extra]>([
    [
      'refused',
      {
        'bot:postTry': () => ({
          ok: false,
          reason: 'Somebody wrote on the item since; try it again',
        }),
      },
    ],
    [
      'failed',
      {
        'bot:postTry': () => {
          throw new Error('Somebody wrote on the item since; try it again');
        },
      },
    ],
  ])('stay, with the reason, when posting is %s', async (_name, extra) => {
    await open(implementRun({ asked: false }, practised), extra);
    await click('Post these questions');
    expect(await outcome().findByRole('alert')).toHaveTextContent(
      'Somebody wrote on the item since; try it again',
    );
    expect(
      screen.getByRole('button', { name: 'Post these questions' }),
    ).toBeEnabled();
  });

  it('are on the item when only the tags failed, and the page says so', async () => {
    let half = false;
    await open(implementRun({ asked: false }, practised), {
      'bot:run': () => ({
        run: implementRun(
          { asked: false },
          { ...practised, reason: half ? COMMENT_ONLY : null },
        ),
        bot: practisingBot,
        itemUrl: null,
      }),
      'bot:postTry': () => {
        half = true;
        return { ok: false, reason: COMMENT_ONLY };
      },
    });
    await click('Post these questions');
    expect(await outcome().findByText(COMMENT_ONLY)).toBeVisible();
    expect(screen.queryByText(/nothing was posted/i)).toBeNull();
    expect(
      screen.getByText('The comment, as your colleagues see it'),
    ).toBeVisible();
    // Pressed again it finishes the tags.
    expect(
      screen.getByRole('button', { name: 'Post these questions' }),
    ).toBeEnabled();
  });

  it.each([
    ['is live now', implementerCard().bot],
    ['is no longer in the brain', null],
  ])('says that the bot was practising when it %s', async (_name, bot) => {
    await open(implementRun({ asked: false }, practised), {}, { bot });
    says(
      'It would ask two questions',
      'The bot was practising, so nothing was posted.',
    );
  });

  it('counts one question as one, and a person’s try as a try', async () => {
    const [first] = implementRun().implement!.questions;
    await open(implementRun({ asked: false, questions: [first] }, tried));
    says('It would ask one question', 'This was a try, so nothing was posted.');
    expect(
      screen.getByRole('button', { name: 'Post these questions' }),
    ).toBeVisible();
  });

  it('of a draft cannot be posted', async () => {
    await open(implementRun({ asked: false }, { ...tried, draft: true }));
    says(
      'It would ask two questions',
      'This was a try with a draft of the bot, so it cannot be posted.',
    );
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
  });

  it.each<[NotBuilt, string]>([
    [{ why: 'ok', says: null }, 'needs your OK first'],
    [
      { why: 'agent', says: 'OpenCode cannot build yet.' },
      'It was not built. OpenCode cannot build yet.',
    ],
    [{ why: 'limit', says: null }, 'tokens for building were used up'],
    [{ why: 'day', says: null }, 'that day had its one'],
    [{ why: 'turn', says: null }, 'another build had its turn'],
    [{ why: 'other', says: 'The item changed.' }, 'The item changed.'],
  ])('says why a clear practice check was not built: %j', async (no, words) => {
    await open(
      implementRun({ ...nothing, result: 'clear', notBuilt: no }, practised),
      {},
      { bot: practisingBot },
    );
    expect(
      screen.getByRole('region', { name: 'What came of it' }),
    ).toHaveTextContent(words);
    const page = screen.queryByRole('button', { name: 'Open the bot’s page' });
    if (no.why === 'ok') expect(page).toBeVisible();
    else expect(page).toBeNull();
  });

  it('nothing to post when it was clear; the comment that gives up is no question', async () => {
    const clear = await open(
      implementRun({ ...nothing, result: 'clear' }, practised),
      {},
      { bot: practisingBot },
    );
    says(
      'Clear',
      'It is clear. This check was not followed by a build: while the bot practises it builds at most one item a day on a computer, right after its check. The bot is practising, so nothing was posted.',
    );
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
    clear.unmount();
    await open(
      implementRun(
        // It keeps the questions of a fourth round, which it does not ask.
        { result: 'gave-up', round: 0, asked: false },
        { ...tried, comment: renderGaveUp() },
      ),
    );
    expect(
      screen.getByRole('button', { name: 'Post this comment' }),
    ).toBeVisible();
    expect(
      outcome().getByText('It goes on the item in your name.'),
    ).toBeVisible();
  });
});

describe('Post', () => {
  it('stays off until the page has what was posted', async () => {
    let posted = false;
    let answer = () => {};
    const run = implementRun({ asked: false }, practised);
    const view = (r: BotRunDetail) => ({
      run: r,
      bot: implementerCard().bot,
      itemUrl: null,
    });
    await open(run, {
      'bot:run': () =>
        posted
          ? new Promise<BotRunView>((done) => {
              answer = () => done(view(implementRun()));
            })
          : view(run),
      'bot:postTry': () => {
        posted = true;
        return { ok: true };
      },
    });
    await click('Post these questions');
    const button = screen.getByRole('button', { name: 'Post these questions' });
    await waitFor(() => expect(button).toBeDisabled());
    // The answer to the post is there, the reload is not.
    await new Promise((r) => setTimeout(r, 20));
    expect(button).toBeDisabled();
    answer();
    await waitFor(() => expect(button).not.toBeInTheDocument());
  });

  it('is not offered on an older page, nor beside a question that is open', async () => {
    const older = await open(
      implementRun({ asked: false }, practised),
      {},
      { newer: NEWER_CHECKED },
    );
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
    older.unmount();
    await open(implementRun({ asked: false, waits: true }, tried));
    says(
      'It would ask two questions',
      'The item already has questions that wait for an answer, so these are not asked beside them. This was a try: there is nothing to post, and the item stays as it was.',
    );
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
  });
});

describe('Try again', () => {
  const failed = {
    outcome: 'failed',
    reason: 'No report',
    implement: undefined,
    comment: null,
    posted: false,
  } as const;

  it.each<[string, BotRunDetail]>([
    ['asked', implementRun()],
    ['clear', implementRun({ ...nothing, result: 'clear' })],
    ['left to a person', implementRun({ ...nothing, result: 'feature' })],
    [
      'clear, practising',
      implementRun({ ...nothing, result: 'clear' }, practised),
    ],
    ['failed', implementRun({}, failed)],
  ])('gives the item back: %s', async (_name, run) => {
    const api = await open(run, { 'bot:retry': () => undefined });
    await click('Try again');
    expect(callsOf(api, 'bot:retry')).toEqual([[P, 1423, 'implementer', null]]);
    expect(
      await screen.findByRole('button', { name: 'Given to the bots again' }),
    ).toBeDisabled();
    expect(callsOf(api, 'bot:try')).toEqual([]);
  });

  it.each<[string, BotRunDetail]>([
    ['clear, a try', implementRun({ ...nothing, result: 'clear' }, tried)],
    ['clear, posted', implementRun({ ...nothing, result: 'clear' })],
    ['asked, the question open', implementRun()],
    [
      'a try beside an open question',
      implementRun({ asked: false, waits: true }, tried),
    ],
    ['failed', implementRun({}, failed)],
  ])(
    'starts a try where main says so, and takes nothing off: %s',
    async (_name, run) => {
      const api = await open(
        { ...run, repo: 'web' },
        { 'bot:try': () => ({ queued: false }) },
        { byTry: true },
      );
      await click('Try again');
      expect(callsOf(api, 'bot:try')).toEqual([
        [P, 'implementer', 1423, undefined, 'web'],
      ]);
      expect(callsOf(api, 'bot:retry')).toEqual([]);
      await waitFor(() =>
        expect(useStore.getState().screen).toEqual({
          kind: 'bot-try',
          botId: 'implementer',
          itemId: 1423,
          repo: 'web',
        }),
      );
    },
  );

  it('is not there for what a draft said', async () => {
    await open(
      implementRun({}, { ...failed, draft: true }),
      {},
      { byTry: true },
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it.each([
    ['asked', implementRun()],
    ['clear', implementRun({ ...nothing, result: 'clear' })],
  ])(
    'is not there when a newer run looked again, and the page says so once: %s',
    async (_name, run) => {
      await open(run, {}, { newer: NEWER_CHECKED });
      expect(
        screen.getByText('A newer run looked at this item again.'),
      ).toBeVisible();
      expect(screen.queryByText(/Waiting for a reply/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    },
  );

  it('that is refused says why, and can be pressed again', async () => {
    await open(implementRun(), {
      'bot:retry': () => {
        throw new Error(NEWER_GOING);
      },
    });
    await click('Try again');
    expect(await screen.findByRole('alert')).toHaveTextContent(NEWER_GOING);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('is not there when a newer run took care of it', async () => {
    await open(implementRun({}, failed), {}, { newer: NEWER_DONE });
    expect(screen.getByText(NEWER_DONE)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('a run that came to nothing', () => {
  const none = { implement: undefined, comment: null, posted: false } as const;

  it('says why it was given up, never that another computer was first', async () => {
    const reason = 'The item changed during the run, so nothing was posted';
    await open(implementRun({}, { ...none, outcome: 'lost-claim', reason }));
    expect(outcome().getByRole('heading', { name: reason })).toBeVisible();
    expect(screen.queryByText(/Another computer was first/)).toBeNull();
    expect(screen.queryByText('What done means')).toBeNull();
  });

  it('that left its comment without the tags does not say that nothing was posted', async () => {
    await open(
      implementRun({}, { ...none, outcome: 'failed', reason: COMMENT_ONLY }),
    );
    expect(
      outcome().getByRole('heading', { name: COMMENT_ONLY }),
    ).toBeVisible();
    expect(screen.queryByText(/Nothing was posted/)).toBeNull();
  });

  it.each([
    [
      'once-more',
      'Nothing was posted. The item is tried once more, then left alone.',
    ],
    [
      'left',
      'Nothing was posted. It went wrong twice, so the item is left alone.',
    ],
    // A try, or what was not the item's fault.
    [undefined, 'Nothing was posted.'],
  ] as const)(
    'that failed shows the reason, what follows (%s), and its log open',
    async (next, words) => {
      await open(
        implementRun(
          {},
          {
            ...none,
            outcome: 'failed',
            reason: 'The bot handed back no report',
          },
        ),
        {},
        { next },
      );
      says('The bot handed back no report', words);
      const log = await screen.findByText('Run log');
      expect(log.closest('details')).toHaveAttribute('open');
    },
  );
});

it('a practice run is judged, a live one that is clear is not', async () => {
  const api = await open(
    implementRun({ ...nothing, result: 'clear' }, practised),
    { 'bot:feedback': () => undefined },
  );
  await click('Right');
  expect(callsOf(api, 'bot:feedback')).toEqual([[P, 'im1', true, '']]);
  api.unmount();
  await open(implementRun({ ...nothing, result: 'clear' }));
  expect(screen.queryByRole('region', { name: 'Was this right?' })).toBeNull();
});
