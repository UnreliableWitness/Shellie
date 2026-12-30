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
import { auditKey, PLAN_PART } from '../../../../shared/botAudit';
import { botGrant } from '../../../../shared/bots';
import {
  BOT_REFUSALS,
  type AuditView,
  type BotCard,
  type BotsView,
} from '../../../../shared/botView';
import { dayStart } from '../../../../shared/time';
import { BotRunScreen } from '../../../screens/BotRunScreen';
import { BotScreen } from '../../../screens/BotScreen';
import { useStore } from '../../../store';
import {
  auditFinding,
  auditOf,
  auditorCard,
  auditPart,
  botCard,
  botRow,
  botRun,
  botsView,
} from '../../../test-helpers/botFixtures';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../../../test-helpers/project';

const ID = 'security-auditor';
const P = PROJECT_ID;

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'bot', botId: ID },
    previous: null,
    notices: [],
    askDrafts: {},
  });
  activateProject();
});

const viewWith = (
  card: Partial<BotCard> = {},
  over: Partial<BotsView> = {},
): BotsView => {
  const base = botsView();
  return botsView({
    bots: [auditorCard(card)],
    settings: { ...base.settings, accepted: { [ID]: botGrant('auditor') } },
    audit: { botId: ID, open: 1 },
    ...over,
  });
};
const elsewhere = (runner: BotCard['runner'], over: Partial<BotCard> = {}) =>
  viewWith({ state: 'elsewhere', runner, ...over }, { audit: undefined });

type Extra = Parameters<typeof installFakeApi>[0];
/** The auditor's page. `audit` may throw, as main does; `next` is what is read after a change. */
const show = (
  audit: AuditView | (() => AuditView | Promise<AuditView>),
  o: { view?: BotsView; extra?: Extra } = {},
) => {
  let now = typeof audit === 'function' ? audit : () => audit;
  const api = installFakeApi({
    'bot:get': () => o.view ?? viewWith(),
    'bot:audit': () => now(),
    'bot:runs': () => ({ rows: [], more: false }),
    'bot:auditSet': () => undefined,
    'bot:auditNow': () => ({ ok: true }),
    'bot:auditFine': () => undefined,
    'bot:auditReopen': () => undefined,
    'bot:takeOver': () => undefined,
    ...o.extra,
  });
  render(<BotScreen botId={ID} />);
  return {
    sent: (channel: string) =>
      api.calls.filter((c) => c.channel === channel).map((c) => c.args),
    next: (then: AuditView) => {
      now = () => then;
      act(() => api.emit('bot:changed', {}));
    },
  };
};
const refuse = (why: string) => () => {
  throw new Error(why);
};
const region = async (name: string) =>
  within(await screen.findByRole('region', { name }));
const found = () => region('What it found');
const click = (name: string | RegExp) =>
  userEvent.click(screen.getByRole('button', { name }));
const help = async (name: string) => {
  await userEvent.hover(screen.getByRole('button', { name: `Help: ${name}` }));
  const says = (await screen.findByRole('tooltip')).textContent;
  await userEvent.unhover(
    screen.getByRole('button', { name: `Help: ${name}` }),
  );
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  return says;
};

describe('the top of the page', () => {
  it('has the state in its own words, and nothing of trying, going live or practising', async () => {
    show(auditOf());
    const s = await region('How it stands');
    expect(s.getByText('On here.').parentElement).toHaveTextContent(
      'On here. It works on its schedule and shows what it finds only here.',
    );
    await found();
    expect(screen.queryByRole('button', { name: /Try/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\blive\b|practi[sc]/i);
    await userEvent.click(screen.getByRole('tab', { name: 'What it may do' }));
    await region('It may read');
    expect(document.body.textContent).not.toMatch(/\blive\b|practi[sc]/i);
  });

  it('says how far it is, how many findings are open, and that it can miss things', async () => {
    show(auditOf());
    const f = await found();
    expect(
      f.getByText(/Looked at 1 of 2 parts · 1 open finding/),
    ).toBeVisible();
    expect(
      f.getByText('This is what the bot found. It can miss things.'),
    ).toBeVisible();
    expect(await help('Parts and findings')).toMatch(/this round.*left out/s);
  });

  it('leaves a part that is left out of how many there are', async () => {
    show(auditOf({ parts: [auditPart(1), auditPart(2, { leftOut: true })] }));
    expect((await found()).getByText(/Looked at 1 of 1 part ·/)).toBeVisible();
  });

  it('says when the next look is, only while the bot can run', async () => {
    const view = auditOf({ nextAt: dayStart(new Date(), 1).getTime() });
    const { next } = show(view);
    const f = await found();
    expect(f.getByText(/Next: tomorrow/)).toBeVisible();
    next(auditOf({ nextAt: 0 }));
    expect(
      await f.findByText(/Next: when no other bot has work/),
    ).toBeVisible();
  });

  it('says nothing of a next look while bots are paused', async () => {
    const v = viewWith();
    show(auditOf(), {
      view: { ...v, settings: { ...v.settings, paused: true } },
    });
    expect((await found()).queryByText(/Next:/)).toBeNull();
  });

  it('Run now asks for it at once, and says when it goes', async () => {
    const { sent } = show(auditOf());
    await found();
    await click('Run now');
    expect(sent('bot:auditNow')).toEqual([[P, ID]]);
    expect(await screen.findByText('It starts in a moment.')).toBeVisible();
  });

  it('takes “It starts in a moment” away when a newer view comes without a run', async () => {
    let view = viewWith();
    const { next } = show(auditOf(), { extra: { 'bot:get': () => view } });
    await found();
    await click('Run now');
    await screen.findByText('It starts in a moment.');
    view = viewWith();
    next(auditOf());
    await waitFor(() =>
      expect(screen.queryByText('It starts in a moment.')).toBeNull(),
    );
  });

  it('and after a short time when no view comes', async () => {
    show(auditOf());
    await found();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(screen.getByText('It starts in a moment.')).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(screen.queryByText('It starts in a moment.')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['refused', () => ({ ok: false as const, reason: 'Bots are paused.' })],
    ['broken', refuse('Bots are paused.')],
  ])('Run now that is %s says why', async (_how, answer) => {
    show(auditOf(), { extra: { 'bot:auditNow': answer } });
    await found();
    await click('Run now');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bots are paused.',
    );
  });

  it('Run now that was refused says so until what held it is over', async () => {
    let view = viewWith({ state: 'needs-tick' });
    const { next } = show(auditOf(), {
      extra: {
        'bot:get': () => view,
        'bot:auditNow': () => ({ ok: false, reason: 'It needs your OK.' }),
      },
    });
    await found();
    await click('Run now');
    await screen.findByText('It needs your OK.');
    // Something else changed.
    next(auditOf({ every: 'day' }));
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'How often it looks' }),
      ).toHaveValue('day'),
    );
    expect(screen.getByText('It needs your OK.')).toBeVisible();
    view = viewWith();
    next(auditOf());
    await waitFor(() =>
      expect(screen.queryByText('It needs your OK.')).toBeNull(),
    );
  });
});

/** Parts that were not looked at yet. */
const left = (n: number) =>
  Array.from({ length: n }, (_, i) => auditPart(i + 1, { look: undefined }));

describe('how often it looks', () => {
  it('has the date with the round it is for, not beside a choice that does not hold yet', async () => {
    show(auditOf({ round: 1 }));
    const f = await found();
    const line = f.getByText(/one part a day/).closest('p');
    expect(line).toHaveTextContent(/First round: one part a day, .*Next: /);
    const choice = f.getByRole('combobox', { name: 'How often it looks' });
    expect(choice.parentElement).toHaveTextContent(/^After that/);
    expect(choice.parentElement).not.toHaveTextContent('Next:');
  });

  it('is chosen, and a refusal is shown', async () => {
    let no = false;
    const { sent } = show(auditOf(), {
      extra: {
        'bot:auditSet': () => {
          if (no) throw new Error('The disk is full.');
        },
      },
    });
    await found();
    const often = screen.getByRole('combobox', { name: 'How often it looks' });
    expect(often).toHaveDisplayValue('Every week');
    expect(
      within(often)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Every day', 'Every week', 'Every month']);
    await userEvent.selectOptions(often, 'Every month');
    expect(sent('bot:auditSet')).toEqual([[P, ID, { every: 'month' }]]);
    no = true;
    await userEvent.selectOptions(often, 'Every day');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The disk is full.',
    );
  });

  it('says how many days the first round still takes, and only then', async () => {
    const { next } = show(auditOf({ round: 1, looked: 0, parts: left(3) }));
    // Part of it is bold, so its text is over more than one element.
    const says = (days: string) => (_: string, el: Element | null) =>
      el?.tagName === 'SPAN' &&
      el.textContent === `First round: one part a day, ${days}.`;
    expect(await screen.findByText(says('about 3 days'))).toBeVisible();
    // Not to do: looked at, left out, missing, failed. What was passed over in another round is.
    const done = [
      auditPart(7, { look: { ...auditPart(7).look!, round: 1 } }),
      auditPart(8, { look: undefined, leftOut: true }),
      auditPart(9, { look: undefined, passed: { round: 1, why: 'missing' } }),
      auditPart(10, { look: undefined, passed: { round: 1, why: 'failed' } }),
    ];
    const round = (n: number) =>
      auditOf({ round: 1, looked: 1, parts: [...left(n), ...done] });
    next(round(4));
    expect(await screen.findByText(says('about 4 more days'))).toBeVisible();
    next(round(1));
    expect(await screen.findByText(says('one more day'))).toBeVisible();
    next(round(0));
    await waitFor(() => expect(screen.queryByText(/First round/)).toBeNull());
    next(auditOf({ round: 2, parts: left(3) }));
    await screen.findByText(/Looked at 1 of 3 parts/);
    expect(screen.queryByText(/First round/)).toBeNull();
  });

  it('keeps a second choice made while the first is being saved', async () => {
    const { sent } = show(auditOf(), {
      extra: { 'bot:auditSet': () => new Promise<void>(() => undefined) },
    });
    await found();
    const often = screen.getByRole('combobox', { name: 'How often it looks' });
    await userEvent.selectOptions(often, 'Every month');
    await userEvent.selectOptions(often, 'Every day');
    expect(sent('bot:auditSet').map((a) => a[2])).toEqual([
      { every: 'month' },
      { every: 'day' },
    ]);
  });
});

describe('before there is anything to show', () => {
  it('says nothing of findings while it is loading', async () => {
    show(() => new Promise<AuditView>(() => undefined));
    expect(await screen.findByText('Reading what it found…')).toBeVisible();
    expect(document.body.textContent).not.toMatch(/nothing found/i);
  });

  it('says calmly that the bots have not started', async () => {
    const { next } = show(refuse(BOT_REFUSALS.notStarted));
    expect(
      await screen.findByText(/The bots have not started yet/),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toMatch(/nothing found/i);
    next(auditOf());
    await found();
  });

  it('any other failure is said, with a way to try again', async () => {
    let broken = true;
    show(() => {
      if (broken) throw new Error('No such project.');
      return auditOf();
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'What it found could not be read.',
    );
    broken = false;
    await click('Try again');
    await found();
  });

  it('without a plan says that nothing was looked at', async () => {
    show(
      auditOf({ planned: false, round: 0, looked: 0, parts: [], findings: [] }),
    );
    expect(
      (await found()).getByText(/Nothing was looked at yet/),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/nothing found/i);
  });

  it('nothing found is “yet”, with how much was looked at', async () => {
    show(auditOf({ looked: 1, findings: [] }));
    expect(
      (await found()).getByText(
        'Nothing found yet. It looked at 1 of 2 parts in this round.',
      ),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\bsafe\b|\bsecure\b/i);
  });

  it('a file that cannot be read: nothing was deleted, and how it goes on', async () => {
    const { sent } = show({ here: true, unreadable: true });
    const f = await found();
    expect(
      f.getByText('The file with its findings cannot be read.'),
    ).toBeVisible();
    expect(
      f.getByText('This is what the bot found. It can miss things.'),
    ).toBeVisible();
    expect(f.getByText(/Nothing was deleted/)).toHaveTextContent(
      'Nothing was deleted. The bot waits until the file is put right. Then it goes on at its next look, which can take a day, or at once with “Run now”.',
    );
    expect(document.body.textContent).not.toMatch(/nothing found/i);
    await click('Run now');
    expect(sent('bot:auditNow')).toHaveLength(1);
  });
});

describe('a finding', () => {
  it('shows how serious, where, what could go wrong, how to fix it and the brain page', async () => {
    show(auditOf({ findings: [auditFinding({ page: 'wiki/orders.md' })] }));
    const card = within(
      await screen.findByRole('article', { name: auditFinding().title }),
    );
    expect(card.getByText('High')).toBeVisible();
    expect(card.getByText('shop-api')).toBeVisible();
    expect(card.getByText('src/orders/export.ts:41')).toBeVisible();
    expect(card.getByText(auditFinding().wrong)).toBeVisible();
    expect(card.getByText(auditFinding().fix)).toBeVisible();
    await userEvent.click(card.getByRole('button', { name: 'orders.md' }));
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain',
      brainId: 'b1',
      open: { path: 'wiki/orders.md' },
    });
  });

  it('comes with the high ones first', async () => {
    show(
      auditOf({
        findings: [
          auditFinding({ id: 'a', title: 'Low one', severity: 'low' }),
          auditFinding({ id: 'b', title: 'Medium one', severity: 'medium' }),
          auditFinding({ id: 'c', title: 'High one' }),
        ],
      }),
    );
    await found();
    expect(
      screen.getAllByRole('article').map((a) => a.getAttribute('aria-label')),
    ).toEqual(['High one', 'Medium one', 'Low one']);
    expect(screen.getByText('Medium')).toBeVisible();
    expect(screen.getByText('Low', { selector: '.tag' })).toBeVisible();
  });

  it('says why it is open again', async () => {
    const { next } = show(
      auditOf({
        findings: [
          auditFinding({ reopened: 'The decision in the brain is gone.' }),
        ],
      }),
    );
    expect(
      await screen.findByText('Open again: The decision in the brain is gone.'),
    ).toBeVisible();
    next(
      auditOf({
        findings: [auditFinding({ reopened: 'Opened again by you.' })],
      }),
    );
    expect(await screen.findByText('Opened again by you.')).toBeVisible();
  });

  it('names the decision that still stands in the brain', async () => {
    const reopened = 'Opened again by you.';
    const { next } = show(
      auditOf({
        findings: [
          {
            ...auditFinding({ reopened }),
            decisionStands: 'wiki/decision-1.md',
          },
        ],
      }),
    );
    const card = within(
      await screen.findByRole('article', { name: auditFinding().title }),
    );
    expect(
      card.getByText(/Its decision still stands in the brain/),
    ).toBeVisible();
    await userEvent.click(card.getByRole('button', { name: 'decision-1.md' }));
    expect(useStore.getState().screen).toMatchObject({
      open: { path: 'wiki/decision-1.md' },
    });
    next(auditOf({ findings: [auditFinding({ reopened })] }));
    await waitFor(() =>
      expect(screen.queryByText(/Its decision still stands/)).toBeNull(),
    );
    expect(screen.getByText(reopened)).toBeVisible();
  });

  it('is copied as text: what it says and nothing else', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    show(
      auditOf({
        findings: [
          auditFinding({
            wrong: 'It leaks.',
            fix: 'Check whose it is.',
            page: 'wiki/orders.md',
            reopened: 'Because.',
          }),
        ],
      }),
    );
    await found();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    try {
      await click(/^Copy as text/);
      expect(await screen.findByText('Copied')).toBeVisible();
      expect(writeText.mock.calls).toEqual([
        [
          [
            'Anyone signed in can download every order',
            'How serious: High',
            'Where: shop-api, src/orders/export.ts:41',
            '',
            'What could go wrong: It leaks.',
            '',
            'How to fix it: Check whose it is.',
          ].join('\n'),
        ],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('This is fine', () => {
  const open = async () => {
    await found();
    await click(/^This is fine…/);
    return within(await screen.findByRole('alertdialog'));
  };
  const reasonOf = (d: ReturnType<typeof within>) =>
    d.getByRole('textbox', { name: 'Why is it fine?' });
  const textOf = (d: ReturnType<typeof within>) =>
    d.getByRole('textbox', { name: 'Text' });

  it('cannot be sent without a reason', async () => {
    const { sent } = show(auditOf());
    const d = await open();
    expect(reasonOf(d)).toHaveFocus();
    expect(d.getByRole('button', { name: 'Save in the brain' })).toBeDisabled();
    await userEvent.type(reasonOf(d), '   ');
    expect(d.getByRole('button', { name: 'Save in the brain' })).toBeDisabled();
    await userEvent.click(
      d.getByRole('radio', { name: 'Keep it on this computer only' }),
    );
    expect(
      d.getByRole('button', { name: 'Keep on this computer' }),
    ).toBeDisabled();
    expect(sent('bot:auditFine')).toEqual([]);
  });

  it('saves in the brain unless told otherwise, exactly what is shown, for everyone to read', async () => {
    const { sent } = show(auditOf());
    const d = await open();
    expect(
      d.getByRole('radio', {
        name: 'Save this in the brain, so it is not asked again and colleagues know',
      }),
    ).toBeChecked();
    expect(
      d.getByText('Everyone who has the brain can read this.'),
    ).toBeVisible();
    await userEvent.type(reasonOf(d), 'The export is for staff.');
    const title = d.getByRole('textbox', { name: 'Title' });
    const text = textOf(d);
    expect((text as HTMLTextAreaElement).value).toContain(
      '## Why\n\nThe export is for staff.',
    );
    await userEvent.clear(title);
    await userEvent.type(title, 'Exports are for staff');
    const shown = (text as HTMLTextAreaElement).value;
    await userEvent.click(d.getByRole('button', { name: 'Save in the brain' }));
    expect(sent('bot:auditFine')).toEqual([
      [
        P,
        ID,
        'f1',
        {
          reason: 'The export is for staff.',
          inBrain: { title: 'Exports are for staff', text: shown },
        },
      ],
    ]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('the text follows the reason until a person changes it', async () => {
    show(auditOf());
    const d = await open();
    await userEvent.type(reasonOf(d), 'One.');
    await userEvent.clear(textOf(d));
    await userEvent.type(textOf(d), 'My own words.');
    await userEvent.type(reasonOf(d), ' Two.');
    expect(textOf(d)).toHaveValue('My own words.');
    // Emptied, it is still theirs, and nothing can be sent.
    await userEvent.clear(textOf(d));
    await userEvent.type(reasonOf(d), ' Three.');
    expect(textOf(d)).toHaveValue('');
    expect(d.getByRole('button', { name: 'Save in the brain' })).toBeDisabled();
  });

  it('keeps to the lengths main takes', async () => {
    show(auditOf());
    const d = await open();
    expect(reasonOf(d)).toHaveAttribute('maxlength', '500');
    expect(d.getByRole('textbox', { name: 'Title' })).toHaveAttribute(
      'maxlength',
      '120',
    );
    expect(textOf(d)).toHaveAttribute('maxlength', '5000');
  });

  it('kept on this computer: no text for the brain, and none is sent', async () => {
    const { sent } = show(auditOf());
    const d = await open();
    await userEvent.type(reasonOf(d), 'Known.');
    await userEvent.click(
      d.getByRole('radio', { name: 'Keep it on this computer only' }),
    );
    expect(d.queryByRole('textbox', { name: 'Text' })).toBeNull();
    expect(
      d.queryByText('Everyone who has the brain can read this.'),
    ).toBeNull();
    await userEvent.click(
      d.getByRole('button', { name: 'Keep on this computer' }),
    );
    expect(sent('bot:auditFine')).toEqual([
      [P, ID, 'f1', { reason: 'Known.', inBrain: null }],
    ]);
  });

  it('a refusal keeps it open with all that was typed, also when the finding went meanwhile', async () => {
    const { next } = show(auditOf(), {
      extra: { 'bot:auditFine': refuse('This finding is not open any more.') },
    });
    const d = await open();
    await userEvent.type(reasonOf(d), 'Known.');
    await userEvent.type(d.getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.click(d.getByRole('button', { name: 'Save in the brain' }));
    expect(await d.findByRole('alert')).toHaveTextContent(
      'This finding is not open any more.',
    );
    next(auditOf({ findings: [] }));
    await screen.findByText(/0 open findings/);
    expect(d.getByRole('alert')).toBeVisible();
    expect(reasonOf(d)).toHaveValue('Known.');
    expect(d.getByRole('textbox', { name: 'Title' })).toHaveDisplayValue(/!$/);
    await userEvent.click(d.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('article')).toBeNull();
  });

  const refusedAnswer = async (why: string) => {
    const r = show(auditOf(), { extra: { 'bot:auditFine': refuse(why) } });
    const d = await open();
    await userEvent.type(reasonOf(d), 'Known.');
    await userEvent.type(d.getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.type(textOf(d), 'My words.');
    await userEvent.click(d.getByRole('button', { name: 'Save in the brain' }));
    await d.findByRole('alert');
    return r;
  };
  const stillThere = (why: string) => {
    const d = within(screen.getByRole('alertdialog'));
    expect(d.getByRole('alert')).toHaveTextContent(why);
    expect(reasonOf(d)).toHaveValue('Known.');
    expect(d.getByRole('textbox', { name: 'Title' })).toHaveDisplayValue(/!$/);
    expect(textOf(d)).toHaveDisplayValue(/My words\.$/);
    return d;
  };

  it('what was typed stays, with why it was refused, when the file cannot be read any more', async () => {
    const why = 'The page is in the brain, but the file cannot be read.';
    const { next } = await refusedAnswer(why);
    next({ here: true, unreadable: true });
    await screen.findByText('The file with its findings cannot be read.');
    const d = stillThere(why);
    // The question did not open again: the person is still where they were.
    expect(reasonOf(d)).not.toHaveFocus();
    await userEvent.click(d.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('article')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'What it found' }),
    ).toHaveFocus();
  });

  it('and when the bot went to another computer meanwhile', async () => {
    const { next } = await refusedAnswer('It runs on Anna’s computer.');
    next({ here: false, runner: 'Anna Peeters' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull(),
    );
    stillThere('It runs on Anna’s computer.');
  });

  it('and after a look at another tab, which keeps the focus', async () => {
    await refusedAnswer('The disk is full.');
    await userEvent.click(screen.getByRole('tab', { name: 'The job' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    await screen.findByRole('alertdialog');
    const d = stillThere('The disk is full.');
    expect(reasonOf(d)).not.toHaveFocus();
  });

  it('an answer that is saved while another tab is open is gone from the page', async () => {
    let save = () => undefined as void;
    show(auditOf(), {
      extra: {
        'bot:auditFine': () => new Promise<void>((done) => (save = done)),
      },
    });
    const d = await open();
    await userEvent.type(reasonOf(d), 'Known.');
    await userEvent.click(d.getByRole('button', { name: 'Save in the brain' }));
    await userEvent.click(screen.getByRole('tab', { name: 'The job' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    // Still on its way: it cannot be sent twice.
    expect(
      await screen.findByRole('button', { name: 'Saving…' }),
    ).toBeDisabled();
    await act(async () => save());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('Escape closes it and gives the focus back', async () => {
    show(auditOf());
    await open();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^This is fine…/ }),
    ).toHaveFocus();
  });
});

describe('what was answered', () => {
  const fine = auditFinding({
    id: 'f2',
    title: 'Prices are public',
    state: 'fine',
    fine: {
      reason: 'They are on the site.',
      decision: 'wiki/decision-2026-12-22.md',
      at: '2026-12-22T09:00:00.000Z',
    },
  });
  const gone = auditFinding({
    id: 'f3',
    title: 'Old login page',
    state: 'gone',
    gone: { why: 'The page was removed.', at: '2026-12-22T09:00:00.000Z' },
  });

  it('is folded, with why, and a fine one can be opened again', async () => {
    const { sent } = show(auditOf({ findings: [auditFinding(), fine, gone] }));
    expect((await found()).getByText(/1 open finding/)).toBeVisible();
    expect(screen.queryByText('Prices are public')).toBeNull();
    await click('Answered (2)');
    const list = within(screen.getByRole('list', { name: 'Answered' }));
    expect(list.getByText('Prices are public')).toBeVisible();
    expect(list.getByText(/They are on the site\./)).toBeVisible();
    expect(list.getByText(/The page was removed\./)).toBeVisible();
    // One that is gone is nobody's to open again.
    expect(list.getAllByRole('button', { name: /^Open again/ })).toHaveLength(
      1,
    );
    await userEvent.click(
      list.getByRole('button', { name: 'Open again: Prices are public' }),
    );
    expect(sent('bot:auditReopen')).toEqual([[P, ID, 'f2']]);
    await userEvent.click(list.getByRole('button', { name: /Its page/ }));
    expect(useStore.getState().screen).toMatchObject({
      open: { path: 'wiki/decision-2026-12-22.md' },
    });
  });

  it('says a refusal, and that nothing is open now', async () => {
    show(auditOf({ findings: [fine] }), {
      extra: { 'bot:auditReopen': refuse('The disk is full.') },
    });
    expect((await found()).getByText('No finding is open now.')).toBeVisible();
    await click('Answered (1)');
    await click(/^Open again/);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The disk is full.',
    );
  });
});

describe('the parts', () => {
  const row = async (name: string) =>
    within(await screen.findByRole('row', { name: new RegExp(`^${name}`) }));

  it('say how much they matter, when they were looked at and what is open', async () => {
    show(auditOf());
    const r = await row('Orders and export');
    expect(
      r.getByRole('combobox', { name: 'How much Orders and export matters' }),
    ).toHaveDisplayValue('High');
    expect((await row('Status page')).getByText('Not yet')).toBeVisible();
    expect(await help('Parts')).toMatch(/plan/);
    expect(await help('Open findings')).toMatch(/longest folder|this part/);
  });

  it('a person sets how much one matters, and theirs goes before the bot’s', async () => {
    const { sent } = show(
      auditOf({ parts: [auditPart(4, { name: 'Billing', byPerson: 'low' })] }),
    );
    const weight = (await row('Billing')).getByRole('combobox');
    expect(weight).toHaveDisplayValue('Low');
    await userEvent.selectOptions(weight, 'High');
    expect(sent('bot:auditSet')).toEqual([
      [P, ID, { part: 4, weight: 'high' }],
    ]);
  });

  it('are left out and put back', async () => {
    const { sent, next } = show(auditOf());
    await row('Status page');
    await click('Leave out: Status page');
    expect(sent('bot:auditSet')).toEqual([[P, ID, { part: 2, leftOut: true }]]);
    next(
      auditOf({
        parts: [auditPart(2, { name: 'Status page', leftOut: true })],
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Put back: Status page' }),
    );
    expect(sent('bot:auditSet')[1]).toEqual([
      P,
      ID,
      { part: 2, leftOut: false },
    ]);
  });

  it('say a refusal', async () => {
    show(auditOf(), {
      extra: {
        'bot:auditSet': refuse('That part is not in the plan any more.'),
      },
    });
    await row('Status page');
    await click('Leave out: Status page');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That part is not in the plan any more.',
    );
  });

  it('say why one was not looked at, of this round only, and what no part covers', async () => {
    show(
      auditOf({
        parts: [
          auditPart(1, { passed: { round: 2, why: 'missing' } }),
          auditPart(2, { passed: { round: 2, why: 'failed' } }),
          auditPart(3, { passed: { round: 1, why: 'failed' } }),
        ],
        uncovered: [
          { repo: 'shop-api', folder: 'legacy', files: 12 },
          { repo: 'shop-web', folder: '', files: 1 },
        ],
      }),
    );
    expect(
      (await row('Part 1')).getByText('Its repository is not on this computer'),
    ).toBeVisible();
    expect(screen.getAllByText('Could not be read this round')).toHaveLength(1);
    const rest = within(screen.getByRole('list', { name: 'In no part' }));
    expect(rest.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'shop-api/legacy, 12 files',
      'shop-web, 1 file at the top',
    ]);
  });
});

describe('on another computer', () => {
  it('says whose it is and shows no findings, runs or figures', async () => {
    const { sent } = show(auditOf(), {
      view: elsewhere({ name: 'Anna Peeters', me: false }),
    });
    const s = await region('How it stands');
    expect(s.getByText(/Runs on Anna’s computer\./)).toBeVisible();
    for (const name of ['What it found', 'Runs', 'Figures'])
      expect(screen.queryByRole('region', { name })).toBeNull();
    expect(sent('bot:audit')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });

  it('Take over warns that the list starts empty, and says a refusal', async () => {
    let no = true;
    const { sent } = show(auditOf(), {
      view: elsewhere({ name: 'Anna Peeters', me: false }),
      extra: {
        'bot:takeOver': () => {
          if (no) throw new Error('The brain is busy.');
        },
      },
    });
    await region('How it stands');
    await click('Take over');
    const ask = within(screen.getByRole('alertdialog'));
    expect(
      ask.getByText(
        'You start with an empty list. What was found there stays on that computer.',
      ),
    ).toBeVisible();
    expect(sent('bot:takeOver')).toEqual([]);
    await userEvent.click(ask.getByRole('button', { name: 'Take over' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy.',
    );
    no = false;
    await userEvent.click(ask.getByRole('button', { name: 'Take over' }));
    expect(sent('bot:takeOver')).toEqual([
      [P, ID],
      [P, ID],
    ]);
  });

  it.each(['Cancel', 'Escape'])(
    '%s in Take over gives the focus back',
    async (how) => {
      show(auditOf(), { view: elsewhere(undefined) });
      await region('How it stands');
      await click('Take over');
      if (how === 'Cancel') await click('Cancel');
      else await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Take over' })).toHaveFocus();
    },
  );

  it('can be taken over when it runs on no computer', async () => {
    show(auditOf(), { view: elsewhere(undefined) });
    const s = await region('How it stands');
    expect(s.getByText(/It runs on no computer yet\./)).toBeVisible();
    expect(s.getByRole('button', { name: 'Take over' })).toBeVisible();
  });
});

describe('its limit of the day', () => {
  const limit = (limit: BotCard['limit']) =>
    show(auditOf(), { view: viewWith({ limit }) });
  const figure = () => region('Today’s limit for this bot');

  it('is its own: what it used of the amount it has until a person sets one', async () => {
    limit({ own: null, used: { tokens: 1_250_000, eur: 0.4 } });
    const f = await figure();
    expect(f.getByText('25%')).toBeVisible();
    expect(f.getByText(/1 250 000 of 5 000 000 tokens · €0\.40/)).toBeVisible();
    expect(
      f.getByText('This is what Shellie gives it until you set a limit.'),
    ).toBeVisible();
    expect(screen.queryByRole('region', { name: /all bots/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/none of its own/);
    const says = await help('Today’s limit for this bot');
    expect(says).toMatch(/nothing from the limit of the project’s bots/);
    expect(says).toMatch(/nor from this computer’s limit for all projects/);
    expect(says).toMatch(/monthly budget.*today’s share.*limit of your plan/s);
    await userEvent.click(f.getByRole('button', { name: 'Change the limit' }));
    expect(useStore.getState().screen).toEqual({ kind: 'cost', tab: 'limits' });
  });

  it('as a person set it, in euros too', async () => {
    limit({
      own: { kind: 'eur', perDay: 2 },
      used: { tokens: 1_000_000, eur: 1 },
    });
    const f = await figure();
    expect(f.getByText('50%')).toBeVisible();
    expect(f.getByText(/€1\.00 of €2\.00/)).toBeVisible();
    expect(
      f.getByText(
        'You set this. Empty it there to go back to 5 000 000 tokens.',
      ),
    ).toBeVisible();
  });

  it('is not known when its euros cannot be counted', async () => {
    limit({ own: { kind: 'eur', perDay: 2 }, used: { tokens: 9, eur: null } });
    expect((await figure()).getByText('Not known')).toBeVisible();
  });
});

describe('the rest of its page', () => {
  it('needs the OK: what it may do, in words that are true of it', async () => {
    show(auditOf({ findings: [] }), {
      view: viewWith({ state: 'needs-tick' }),
    });
    const card = await region('Allow Security auditor on this computer?');
    expect(card.getByText(/Only you see what it finds/)).toBeVisible();
    expect(card.getByText(/It writes nothing in Azure DevOps/)).toBeVisible();
    expect(card.getByText(/The Fenix Logistics brain/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(
      /closed work item|\blive\b|practi[sc]/i,
    );
  });

  it('is not in Needs you on its own page, nor on another bot’s', async () => {
    show(auditOf());
    await found();
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('names runs by their part, without a link to an item or the team’s runs', async () => {
    const rows = [
      botRow({
        id: 'a1',
        botId: ID,
        itemId: auditKey(1),
        itemTitle: 'Orders and export',
        size: null,
        risk: null,
      }),
      botRow({
        id: 'a2',
        botId: ID,
        itemId: auditKey(PLAN_PART),
        itemTitle: 'The plan',
        size: null,
        risk: null,
      }),
    ];
    show(auditOf(), { extra: { 'bot:runs': () => ({ rows, more: false }) } });
    const runs = await region('Runs');
    expect(
      await runs.findByRole('button', { name: 'Orders and export' }),
    ).toBeVisible();
    expect(runs.getByText('Looked at it')).toBeVisible();
    expect(runs.getByText('Made the plan')).toBeVisible();
    expect(runs.queryByText(/#-|Posted/)).toBeNull();
    expect(runs.queryByRole('button', { name: 'Whole team' })).toBeNull();
  });

  it('a look’s own page says what it did, and leads to the findings', async () => {
    const run = botRun({
      id: 'a1',
      botId: ID,
      itemId: auditKey(1),
      itemTitle: 'Orders and export',
      size: null,
      risk: null,
      comment: null,
      report: null,
    });
    installFakeApi({
      'bot:run': () => ({
        run,
        bot: auditorCard().bot,
        itemUrl: 'https://dev.azure.com/acme/Fenix/_workitems/edit/-1',
      }),
      'bot:log': () => ({
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    render(<BotRunScreen runId="a1" />);
    expect(
      await screen.findByRole('heading', { name: 'Orders and export' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /Open in/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/triaged|posted|#-/i);
    await click('See what it found');
    expect(useStore.getState().screen).toEqual({ kind: 'bot', botId: ID });
  });

  it('what is at work is named by its part', async () => {
    show(auditOf(), {
      view: viewWith(
        {},
        {
          running: {
            runId: 'a1',
            botId: ID,
            itemId: auditKey(1),
            itemTitle: 'Orders and export',
            startedAt: null,
            kind: 'run',
            step: null,
          },
        },
      ),
    });
    expect(
      (await region('How it stands')).getByText('Working on Orders and export'),
    ).toBeVisible();
    await found();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeDisabled();
  });

  it('another bot’s page says nothing of the findings', async () => {
    installFakeApi({
      'bot:get': () => viewWith({}, { bots: [botCard(), auditorCard()] }),
      'bot:runs': () => ({ rows: [], more: false }),
    });
    render(<BotScreen botId="triage" />);
    await region('How it stands');
    expect(screen.queryByText(/findings? to decide on/)).toBeNull();
  });
});

describe('Make work item', () => {
  const FORM = {
    types: ['Bug', 'Task'],
    type: 'Bug',
    places: [{ repo: null, isPublic: false as boolean | null }],
    repo: null as string | null,
    implementer: { botId: 'imp', name: 'Implementer', practising: false },
  };
  const made = { itemId: 41, repo: null, title: 'T' };
  const ITEM = {
    id: 41,
    repo: null,
    url: 'https://tracker/41',
    at: '2026-12-28T09:00:00.000Z',
  };
  const BOT = {
    botId: 'imp',
    name: 'Implementer',
    kind: 'implementer' as const,
    practising: false,
    why: null,
  };
  const start = (extra: Extra = {}, audit: AuditView = auditOf()) =>
    show(audit, {
      extra: {
        'bot:auditItemForm': () => FORM,
        'bot:auditItemFields': () => [],
        'bot:auditItem': () => made,
        'bot:start': () => ({ ok: true }),
        'bot:startable': () => [BOT],
        'shell:openExternal': () => undefined,
        ...extra,
      },
    });
  const open = async (name: RegExp = /^Make work item…/) => {
    await found();
    await click(name);
    const d = within(await screen.findByRole('alertdialog'));
    await d.findByRole('combobox', { name: 'Type' });
    return d;
  };

  it('makes it as it is shown and changed, and starts nothing', async () => {
    const { sent } = start();
    const d = await open();
    const title = d.getByRole('textbox', { name: 'Title' });
    expect(title).toHaveFocus();
    const text = d.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' });
    expect(text.value).toContain('Where: shop-api, src/orders/export.ts:41');
    expect(d.getByText(/Everyone who sees the project/)).toBeVisible();
    await userEvent.clear(title);
    await userEvent.type(title, 'Orders');
    await userEvent.selectOptions(d.getByRole('combobox'), 'Task');
    await userEvent.click(d.getByRole('button', { name: 'Make work item' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(sent('bot:auditItem')).toEqual([
      [
        P,
        ID,
        'f1',
        {
          title: 'Orders',
          text: text.value,
          type: 'Task',
          repo: null,
          publicOk: false,
        },
      ],
    ]);
    expect(sent('bot:start')).toEqual([]);
  });

  it('starts the Implementer on it in the same press', async () => {
    const { sent } = start();
    const d = await open();
    await userEvent.click(
      d.getByRole('button', { name: 'Make it and start Implementer' }),
    );
    await waitFor(() => expect(sent('bot:start')).toEqual([[P, 'imp', made]]));
  });

  it('says that the item is there when the Implementer did not start', async () => {
    start({ 'bot:start': () => ({ ok: false, reason: 'It is paused.' }) });
    const d = await open();
    await userEvent.click(d.getByRole('button', { name: /^Make it and/ }));
    await waitFor(() =>
      expect(useStore.getState().notices.at(-1)?.message).toBe(
        'The work item was made, but Implementer was not started. It is paused.',
      ),
    );
  });

  it('has no second button without an Implementer, and keeps what was written when it is refused', async () => {
    start({
      'bot:auditItemForm': () => ({ ...FORM, implementer: null }),
      'bot:auditItem': refuse('The tracker says no.'),
    });
    const d = await open();
    expect(d.queryByRole('button', { name: /start/ })).toBeNull();
    await userEvent.type(d.getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.click(d.getByRole('button', { name: 'Make work item' }));
    expect(await d.findByText('The tracker says no.')).toBeVisible();
    expect(
      d.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value,
    ).toMatch(/!$/);
  });

  const KIND = {
    id: 'Custom.Kind',
    name: 'Bug Classification',
    required: true,
    values: ['Code', 'Data'],
  };
  const RANK = { id: 'Custom.Rank', name: 'Rank', required: false, values: [] };

  it('asks for what the project needs on this type, and waits for it', async () => {
    const { sent } = start({
      'bot:auditItemFields': (...a: unknown[]) =>
        a[3] === 'Bug' ? [KIND, RANK] : [],
    });
    const d = await open();
    const kind = await d.findByRole('combobox', { name: 'Bug Classification' });
    const press = d.getByRole('button', { name: 'Make work item' });
    expect(press).toBeDisabled();
    expect(d.queryByRole('textbox', { name: 'Rank' })).toBeNull();
    await userEvent.selectOptions(kind, 'Data');
    // Another type does not ask it, and what was chosen is still there on the way back.
    const type = d.getByRole('combobox', { name: 'Type' });
    await userEvent.selectOptions(type, 'Task');
    await waitFor(() => expect(press).toBeEnabled());
    expect(
      d.queryByRole('combobox', { name: 'Bug Classification' }),
    ).toBeNull();
    await userEvent.selectOptions(type, 'Bug');
    expect(
      await d.findByRole('combobox', { name: 'Bug Classification' }),
    ).toHaveValue('Data');
    await userEvent.click(press);
    await waitFor(() =>
      expect(sent('bot:auditItem')[0]?.[3]).toMatchObject({
        type: 'Bug',
        fields: { 'Custom.Kind': 'Data' },
      }),
    );
  });

  it('asks for a field too when the tracker refuses because of it', async () => {
    let refused = false;
    const { sent } = start({
      'bot:auditItemFields': () => [RANK],
      'bot:auditItem': () => {
        if (refused) return made;
        refused = true;
        throw new Error(
          'Azure DevOps returned 400: TF401320: Rule Error for field Rank. Error code: Required, InvalidEmpty.',
        );
      },
    });
    const d = await open();
    const press = d.getByRole('button', { name: 'Make work item' });
    await waitFor(() => expect(press).toBeEnabled());
    await userEvent.click(press);
    const rank = await d.findByRole('textbox', { name: 'Rank' });
    expect(d.getByText('The project also asks for Rank.')).toBeVisible();
    expect(d.queryByText(/TF401320/)).toBeNull();
    expect(press).toBeDisabled();
    await userEvent.type(rank, '3');
    await userEvent.click(press);
    await waitFor(() =>
      expect(sent('bot:auditItem')[1]?.[3]).toMatchObject({
        fields: { 'Custom.Rank': '3' },
      }),
    );
  });

  it('can still make it when the project does not say what it asks for', async () => {
    const { sent } = start({ 'bot:auditItemFields': refuse('No answer.') });
    const d = await open();
    const press = d.getByRole('button', { name: 'Make work item' });
    await waitFor(() => expect(press).toBeEnabled());
    await userEvent.click(press);
    await waitFor(() => expect(sent('bot:auditItem')).toHaveLength(1));
  });

  it('on GitHub asks for the repository, and once more where everyone can read it', async () => {
    useStore.setState((s) => ({
      connections: s.connections.map((c) => ({ ...c, provider: 'github' })),
    }));
    const { sent } = start({
      'bot:auditItemForm': () => ({
        ...FORM,
        places: [
          { repo: 'open', isPublic: true },
          { repo: 'api', isPublic: null },
        ],
      }),
    });
    const d = await open(/^Make issue…/);
    const go = d.getByRole('button', { name: 'Make issue' });
    expect(go).toBeDisabled();
    const repo = d.getByRole('combobox', { name: 'Repository' });
    await userEvent.selectOptions(repo, 'api');
    expect(d.getByText(/could not tell/)).toBeVisible();
    expect(go).toBeEnabled();
    await userEvent.selectOptions(repo, 'open');
    expect(go).toBeDisabled();
    await userEvent.click(d.getByRole('checkbox'));
    await userEvent.click(go);
    await waitFor(() =>
      expect(sent('bot:auditItem')[0]?.[3]).toMatchObject({
        repo: 'open',
        publicOk: true,
      }),
    );
  });

  const withItem = auditOf({ findings: [auditFinding({ item: ITEM })] });

  it('shows the item of a finding, counts it apart, and starts the Implementer on it', async () => {
    const { sent } = start({}, withItem);
    const f = await found();
    expect(f.getByText(/0 open findings · 1 with a work item/)).toBeVisible();
    await click('Work item 41');
    expect(sent('shell:openExternal')).toEqual([['https://tracker/41']]);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Start Implementer on work item 41',
      }),
    );
    expect(sent('bot:start')).toEqual([
      [P, 'imp', { itemId: 41, repo: null, title: auditFinding().title }],
    ]);
  });

  it('says what the Implementer does with it, and then has no start', async () => {
    useStore.setState({
      onItems: [
        {
          project: P,
          itemId: 41,
          repo: null,
          botId: 'imp',
          bot: 'Implementer',
          state: 'busy',
          does: 'checks it',
          why: null,
          runId: null,
          off: null,
        },
      ],
    });
    start({}, withItem);
    await found();
    expect(await screen.findByText('checks it')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull();
    useStore.setState({ onItems: [] });
  });

  it('can make another one, which names the one it had', async () => {
    const { sent } = start({}, withItem);
    const d = await open(/^Make another work item…/);
    await userEvent.click(d.getByRole('button', { name: 'Make work item' }));
    await waitFor(() =>
      expect(sent('bot:auditItem')[0]?.[3]).toMatchObject({ instead: 41 }),
    );
  });
});
