import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  TrainingSurvey,
  WayFigures,
  WayMoment,
  WayRecord,
  WayRow,
  WaysView,
} from '../../../../shared/ways';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { BrainDreams } from '../dreams/BrainDreams';
import { BrainWays } from './BrainWays';
import { useWays } from './useWays';

const record = (used: number, over: Partial<WayRecord> = {}): WayRecord => ({
  used,
  good: 0,
  mixed: 0,
  bad: 0,
  open: 0,
  steps: [],
  ...over,
});
const figures = (over: Partial<WayFigures> = {}): WayFigures => ({
  cost: null,
  time: null,
  dear: false,
  slow: false,
  rounds: null,
  given: 0,
  followed: 0,
  otherWay: { n: 0, good: 0 },
  ...over,
});
const way = (page: string, over: Partial<WayRow> = {}): WayRow => ({
  page: `wiki/way-${page}.md`,
  title: `Title of ${page}`,
  when: `it is ${page}`,
  steps: [{ do: `Do what ${page} asks.`, needs: '', outside: false }],
  ends: '',
  state: 'trying',
  setByPerson: false,
  record: record(0),
  figures: figures(),
  changed: null,
  into: null,
  merged: [],
  loose: false,
  seenIn: [
    { work: 'item-1', title: 'Login page' },
    { work: 'item-2', title: 'Export to Excel' },
  ],
  ...over,
});
const WAYS = [
  way('tidy', { state: 'pinned' }),
  way('mockup'),
  way('names'),
  way('once', {
    seenIn: [{ work: 'item-1', title: 'Login page' }],
  }),
  way('gone', { state: 'removed' }),
];
const view = (over: Partial<WaysView> = {}): WaysView => ({
  ready: true,
  ways: WAYS,
  training: { state: 'idle', done: 0, of: 0, reason: null },
  staged: [],
  waits: [],
  byItself: null,
  week: { proven: [], doubtful: [], cameBack: [] },
  notWanted: 0,
  ...over,
});
const survey = (over: Partial<TrainingSurvey> = {}): TrainingSurvey => ({
  work: 42,
  sessions: { claude: 100, opencode: 18 },
  from: `${new Date().getFullYear()}-11-24`,
  notPlaced: [],
  byHand: [],
  alreadyRead: 0,
  claudeKeepsDays: null,
  ...over,
});
/** The words of a staged way of one step. */
const steps = (what: string) => ({
  steps: [{ do: what, needs: '', outside: false }],
  ends: '',
});
const STAGED: WaysView = view({
  ways: [],
  training: { state: 'idle', done: 2, of: 2, reason: null },
  staged: [
    {
      id: 's1',
      work: 'item-1',
      title: 'Login page',
      from: 'finish',
      ways: [
        {
          id: 'a',
          known: null,
          when: 'it is a',
          ...steps('Do a.'),
        },
        {
          id: 'b',
          known: null,
          when: 'it is b',
          ...steps('Do b.'),
        },
      ],
    },
    {
      id: 's2',
      work: 'item-2',
      title: 'Export to Excel',
      from: 'finish',
      ways: [
        {
          id: 'c',
          known: null,
          when: 'it is c',
          ...steps('Do c.'),
        },
      ],
    },
  ],
});

const onUpdateSkills = vi.fn();
const onLook = vi.fn();
function Host({ shown }: { shown: boolean }) {
  const ways = useWays('b1', true);
  // The look is on the Dreams tab: both are here, as one page for these tests.
  return (
    <>
      <BrainWays
        brainId="b1"
        ways={ways}
        shown={shown}
        agent="claude"
        onUpdateSkills={onUpdateSkills}
        onLook={onLook}
      />
      <BrainDreams
        brainId="b1"
        project={null}
        lessons={[]}
        ways={ways}
        shown={shown}
      />
    </>
  );
}
/** The view over a brain that keeps what is set, as main does. */
const setup = (first: WaysView = view(), over: FakeHandlers = {}) => {
  const now = { view: first };
  const fake = installFakeApi({
    'brain:ways:view': () => now.view,
    'brain:ways:survey': () => survey(),
    'brain:ways:set': (_id, page, set) => {
      now.view = {
        ...now.view,
        ways: now.view.ways.map((w) =>
          w.page === page ? { ...w, state: set ?? 'trying' } : w,
        ),
      };
    },
    ...over,
  });
  const ui = render(<Host shown />);
  const count = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).length;
  const args = (channel: string) =>
    fake.calls.find((c) => c.channel === channel)?.args;
  return { ...fake, ...ui, now, count, args };
};
const section = (name: string) => screen.findByRole('region', { name });
/** One of the filters over the ways, with its count. */
const filter = (name: string) => screen.findByRole('button', { name });
const LISTS = ['Ideas for agents', 'Needs a decision', 'Your rules', 'Removed'];
/** The row of a way, in whichever list it is, opened. */
const card = async (title: string): Promise<HTMLElement> => {
  const all = within(await section('The ways in this brain'));
  for (const list of ['', ...LISTS]) {
    if (list)
      fireEvent.click(all.getByRole('button', { name: RegExp(`^${list} ·`) }));
    const row = all.queryByRole('listitem', { name: title });
    if (!row) continue;
    const line = within(row).getAllByRole('button')[0] as HTMLElement;
    if (line.getAttribute('aria-expanded') === 'false') fireEvent.click(line);
    return row;
  }
  throw new Error(`No row "${title}"`);
};
const press = async (title: string, button: string) =>
  userEvent.click(
    within(await card(title)).getByRole('button', { name: button }),
  );

beforeEach(() => {
  onUpdateSkills.mockReset();
  useStore.setState({ notices: [] });
});

describe('BrainWays: what was left out', () => {
  const none = /proposed again/;
  it.each([
    [1, '1 situation you left out is not proposed again.', 'Propose it again'],
    [
      3,
      '3 situations you left out are not proposed again.',
      'Propose them again',
    ],
  ])('says how many: %i, and proposes again', async (n, line, button) => {
    const { now, args } = setup(view({ notWanted: n }), {
      'brain:ways:forget': () => {
        now.view = { ...now.view, notWanted: 0 };
      },
    });
    expect(await screen.findByText(line)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: `Help: ${line}` }),
    );
    expect(
      screen.getByText(
        'Shellie does not propose a way again for a situation whose way you left out, on this computer only. Finish, training and reviews follow this; the weekly look does not.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(screen.queryByText(none)).toBeNull());
    expect(args('brain:ways:forget')).toEqual(['b1']);
    expect(
      screen.getByRole('region', { name: 'Ways of working' }),
    ).toHaveFocus();
  });

  it('says nothing without any, and why it could not be done', async () => {
    const { now } = setup(view(), {
      'brain:ways:forget': () => {
        throw new Error('The disk is full.');
      },
    });
    await filter('Your rules · 1');
    expect(screen.queryByText(none)).toBeNull();
    now.view = view({ notWanted: 2 });
    cleanup();
    render(<Host shown />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Propose them again' }),
    );
    expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
    expect(screen.getByText(none)).toBeInTheDocument();
  });
});

describe('BrainWays: the ways', () => {
  it.each([
    [0.79, null, 'Costs less than similar work.'],
    [0.8, null, 'Costs about what similar work costs.'],
    [1.2, null, 'Costs about what similar work costs.'],
    [1.21, null, 'Costs about one and a half times what similar work costs.'],
    [1.75, null, 'Costs about one and a half times what similar work costs.'],
    [1.76, null, 'Costs about twice what similar work costs.'],
    [2.5, null, 'Costs about twice what similar work costs.'],
    [2.51, null, 'Costs more than twice what similar work costs.'],
    [null, 0.5, 'Takes less time than similar work.'],
    [null, 1, 'Takes about as long as similar work.'],
    [null, 1.5, 'Takes about one and a half times as long as similar work.'],
    [null, 2, 'Takes about twice as long as similar work.'],
    [null, 3, 'Takes more than twice as long as similar work.'],
    [0.5, 1, 'Costs less than similar work. Takes about as long.'],
    [2, 0.5, 'Costs about twice what similar work costs. Takes less time.'],
    [1, 2, 'Costs about what similar work costs. Takes about twice as long.'],
  ])(
    'says what the work of a way costs and takes beside like work (%s, %s)',
    async (cost, time, line) => {
      setup(
        view({
          ways: [
            way('one', { state: 'proven', figures: figures({ cost, time }) }),
          ],
        }),
      );
      const one = within(await card('When it is one'));
      expect(one.getByText(line)).toBeInTheDocument();
      await userEvent.click(one.getByRole('button', { name: `Help: ${line}` }));
      expect(screen.getByRole('tooltip').textContent).toBe(
        'Compared with tasks of the same size that were looked back at, done by a person or by a bot as this one was, that ended in the last 180 days. Cost is the AI cost of the task until it ended, for tasks done on this computer: it is not shared with the brain; time is the days from its first session to the merge. Counted from 5 tasks on. A way counts as costly only when at least three quarters of its tasks cost or took more than similar work.',
      );
    },
  );

  it.each([
    [
      { n: 6, good: 5 },
      'Given to 6 tasks that went another way; 5 of them ended well.',
    ],
    [
      { n: 3, good: 1 },
      'Given to 3 tasks that went another way; 1 of them ended well.',
    ],
    [
      { n: 4, good: 0 },
      'Given to 4 tasks that went another way; none of them ended well.',
    ],
    [
      { n: 3, good: 3 },
      'Given to 3 tasks that went another way; 3 of them ended well.',
    ],
  ])(
    'says how work that went another way ended (%o)',
    async (otherWay, line) => {
      // Followed elsewhere, too.
      setup(
        view({
          ways: [
            way('one', {
              figures: figures({ given: 9, followed: 3, otherWay }),
            }),
          ],
        }),
      );
      const one = within(await card('When it is one'));
      expect(one.getByText(line)).toBeInTheDocument();
      await userEvent.click(one.getByRole('button', { name: `Help: ${line}` }));
      expect(screen.getByRole('tooltip').textContent).toBe(
        "Tasks that were given this way in full, were looked back at, and used none of its steps. It is a hint that the way's steps or its situation may need a change; it does not change the way's state.",
      );
    },
  );

  it('says nothing of figures that are not known, nor of another way in fewer than three tasks', async () => {
    setup(
      view({
        ways: [
          way('one', {
            figures: figures({ given: 4, otherWay: { n: 2, good: 2 } }),
          }),
        ],
      }),
    );
    const one = await card('When it is one');
    expect(one).not.toHaveTextContent(/Costs|Takes|Given to/);
  });

  it.each([
    [record(0), 'Not used in a task yet.'],
    [
      record(7, { good: 4, mixed: 1, bad: 1, open: 1 }),
      'Used in 7 tasks: 4 accepted as they were, 1 after changes, 1 not accepted, 1 still open.',
    ],
    [
      record(3, { good: 2, bad: 1 }),
      'Used in 3 tasks: 2 accepted as they were, 1 not accepted.',
    ],
    [record(1, { good: 1 }), 'Used in 1 task: 1 accepted as it was.'],
    [record(2, { open: 2 }), 'Used in 2 tasks: 2 still open.'],
  ])('says how the work it was used in ended (%#)', async (rec, line) => {
    setup(view({ ways: [way('one', { record: rec })] }));
    const one = within(await card('When it is one'));
    expect(one.getByText(line)).toBeInTheDocument();
    const tip = one.queryByRole('button', { name: /^Help: Used in/ });
    if (!rec.used) {
      expect(tip).toBeNull();
      return;
    }
    await userEvent.click(tip!);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      "A task counts when at least one step was followed in it. How it ended is how its pull request ended: merged with no change asked, merged after a change was asked, or closed without merging. A bot's work that a person took over counts as not accepted. Still open also counts work whose end Shellie no longer looks for. This is a hint, not proof: the whole task's end is counted for every way followed in it.",
    );
  });

  it('says beside each step how often it was followed, and nothing when that is not known', async () => {
    const three = ['Do a.', 'Do b.', 'Do c.'].map((what) => ({
      do: what,
      needs: '',
      outside: false,
    }));
    const of = (n: number, ...followed: number[]) =>
      followed.map((k) => ({ followed: k, of: n }));
    setup(
      view({
        ways: [
          way('used', {
            steps: three,
            record: record(7, { good: 7, steps: of(6, 5, 6, 0) }),
          }),
          way('other', {
            steps: three,
            // Used, but only when it had other steps.
            record: record(2, { good: 2, steps: of(0, 0, 0, 0) }),
          }),
          way('never', {
            steps: three,
            record: record(0, { steps: of(0, 0, 0, 0) }),
          }),
        ],
      }),
    );
    const listed = within(
      within(await card('When it is used')).getByRole('list'),
    ).getAllByRole('listitem');
    expect(listed.map((li) => li.textContent?.trim())).toEqual([
      'Do a. followed 5 of 6?',
      'Do b. followed 6 of 6',
      'Do c. followed 0 of 6',
    ]);
    // Said once, where the first figure stands.
    await userEvent.hover(
      screen.getByRole('button', { name: /^Help: followed/ }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^Of the tasks that used this way as it is now, and where Shellie knows which steps were followed, how many carried out this step\. It can be fewer than the tasks the way was used in: those from before its last change, and those of ways folded into it, are not counted here\.$/,
    );
    for (const title of ['When it is other', 'When it is never'])
      expect(within(await card(title)).queryByText(/followed \d/)).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('puts the keyboard on the next card after Remove, on the view when there is none', async () => {
    setup(view({ ways: [way('one'), way('two')] }));
    await press('When it is one', 'Remove');
    await filter('Ideas for agents · 1');
    await waitFor(async () =>
      expect(
        within(await card('When it is two')).getAllByRole('button')[0],
      ).toHaveFocus(),
    );
    await press('When it is two', 'Remove');
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Ways of working' }),
      ).toHaveFocus(),
    );
  });

  it('says on the card why a way could not be pinned', async () => {
    setup(view(), {
      'brain:ways:set': () => {
        throw new Error('The brain is busy.');
      },
    });
    await press('When it is mockup', 'Make it a rule');
    expect(
      await within(await card('When it is mockup')).findByRole('alert'),
    ).toHaveTextContent('The brain is busy.');
  });

  it('takes a good example by its path, and says when the file is gone', async () => {
    const { args } = setup(
      view({
        ways: [way('mockup', { example: 'src/old.ts', exampleGone: true })],
      }),
      { 'brain:ways:save': () => undefined },
    );
    expect(await card('When it is mockup')).toHaveTextContent(
      'A good example: src/old.ts. This file is not in the repositories on this computer, so agents do not get it.',
    );
    await press('When it is mockup', 'Change');
    const field = screen.getByRole('textbox', {
      name: 'A good example (optional)',
    });
    expect(field).toHaveValue('src/old.ts');
    fireEvent.change(field, { target: { value: '../x.ts' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'src/new.ts' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(args('brain:ways:save')?.[2]).toMatchObject({
      example: 'src/new.ts',
    });
  });

  it('changes the words of a way in place', async () => {
    const { args } = setup(view(), { 'brain:ways:save': () => undefined });
    await press('When it is mockup', 'Change');
    const when = screen.getByRole('textbox', { name: 'When' });
    expect(when).toHaveValue('it is mockup');
    expect(when).toHaveFocus();
    await userEvent.clear(when);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(when, 'When a screen changes.');
    const what = screen.getByRole('textbox', { name: 'Step 1: what to do' });
    fireEvent.change(what, { target: { value: 'Make a mockup first.' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(args('brain:ways:save')).toEqual([
      'b1',
      'wiki/way-mockup.md',
      {
        when: 'a screen changes',
        ...steps('Make a mockup first.'),
        moment: null,
        example: null,
      },
    ]);
    expect(
      within(await card('When it is mockup')).getByRole('button', {
        name: 'Change',
      }),
    ).toHaveFocus();
  });

  it('keeps what was typed when it could not be saved', async () => {
    setup(view(), {
      'brain:ways:save': () => {
        throw new Error('That page is gone.');
      },
    });
    await press('When it is mockup', 'Change');
    const when = screen.getByRole('textbox', { name: 'When' });
    fireEvent.change(when, { target: { value: 'Mine.' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That page is gone.',
    );
    expect(when).toHaveValue('Mine.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps words being typed when the way moves to another section', async () => {
    const { now, emit } = setup();
    await press('When it is once', 'Change');
    const what = screen.getByRole('textbox', { name: 'Step 1: what to do' });
    await userEvent.clear(what);
    await userEvent.type(what, 'Mine');
    now.view = view({
      ways: WAYS.map((w) =>
        w.page === 'wiki/way-once.md' ? { ...w, state: 'pinned' } : w,
      ),
    });
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await filter('Your rules · 2');
    const moved = screen.getByRole('textbox', { name: 'Step 1: what to do' });
    expect(moved).toHaveValue('Mine');
    // The form of the moved row takes the cursor in an effect, which can run after the row is drawn.
    await waitFor(() => expect(moved).toHaveFocus());
    await userEvent.type(moved, ' too');
    expect(moved).toHaveValue('Mine too');
  });

  it('keeps the buttons busy until the ways were read again', async () => {
    let reads = 0;
    let answer: () => void = () => undefined;
    const { count } = setup(view(), {
      'brain:ways:view': () =>
        ++reads === 1
          ? view()
          : new Promise<WaysView>((done) => {
              answer = () => done(view());
            }),
      'brain:ways:set': () => undefined,
    });
    await press('When it is mockup', 'Make it a rule');
    await waitFor(() => expect(reads).toBe(2));
    const pin = within(await card('When it is mockup')).getByRole('button', {
      name: 'Make it a rule',
    });
    expect(pin).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(pin);
    expect(count('brain:ways:set')).toBe(1);
    await act(async () => answer());
    await waitFor(() => expect(pin).not.toHaveAttribute('aria-disabled'));
  });

  it('does not take the keyboard later when the card stayed where it was', async () => {
    const { now, emit } = setup(view(), { 'brain:ways:set': () => undefined });
    await press('When it is mockup', 'Remove');
    await waitFor(async () =>
      expect(
        within(await card('When it is mockup')).getByRole('button', {
          name: 'Remove',
        }),
      ).not.toHaveAttribute('aria-disabled'),
    );
    now.view = view({ ways: WAYS.filter((w) => !w.page.includes('mockup')) });
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await filter('Ideas for agents · 2');
    expect(document.body).toHaveFocus();
  });

  it('names what each button is about', async () => {
    setup();
    for (const name of ['Make it a rule', 'Change', 'Remove'])
      expect(
        within(await card('When it is mockup')).getByRole('button', { name }),
      ).toHaveAccessibleDescription('When it is mockup');
  });

  it('says in how many tasks a way was seen, and which, behind the ?', async () => {
    setup();
    const mockup = within(await card('When it is mockup'));
    expect(mockup.getByText('Seen in 2 tasks')).toBeInTheDocument();
    expect(
      within(await card('When it is once')).getByText('Seen in 1 task'),
    ).toBeInTheDocument();
    await userEvent.hover(
      within(await card('When it is mockup')).getByRole('button', {
        name: 'Help: Seen in 2 tasks',
      }),
    );
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent(
      'How many different tasks showed this: a person asked their agent for it, a reviewer asked for it, or an agent took it by itself in work that was accepted. What a bot was asked is not counted.',
    );
    expect(tip).toHaveTextContent('Login page');
    expect(tip).toHaveTextContent('Export to Excel');
  });

  it('says on a card which ways were folded into it, and on theirs where they went', async () => {
    const into = 'wiki/way-kept.md';
    setup(
      view({
        ways: [
          way('kept', { merged: ['wiki/way-x.md', 'wiki/way-y.md'] }),
          way('one', { merged: ['wiki/way-z.md'] }),
          way('x', { state: 'removed', into }),
          way('y', { state: 'removed', into }),
          way('z', { state: 'removed', into: 'wiki/way-one.md' }),
          way('plain', { state: 'removed' }),
          way('lost', { state: 'removed', intoGone: true }),
        ],
      }),
    );
    const kept = within(await card('When it is kept'));
    const line = 'Also counts what was seen of 2 other ways';
    expect(kept.getByText(line)).toBeInTheDocument();
    await userEvent.hover(kept.getByRole('button', { name: `Help: ${line}` }));
    const tip = await screen.findByRole('tooltip');
    expect(
      within(tip)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['When it is x', 'When it is y']);
    expect(
      within(await card('When it is one')).getByText(
        'Also counts what was seen of 1 other way',
      ),
    ).toBeInTheDocument();
    expect(await card('When it is x')).toHaveTextContent(
      'Folded into: When it is kept',
    );
    expect(await card('When it is plain')).not.toHaveTextContent('Folded');
    expect(await card('When it is lost')).toHaveTextContent(
      'Folded into a way that was removed',
    );
  });

  it('says nothing of a week in which nothing changed', async () => {
    setup();
    await filter('Your rules · 1');
    expect(screen.queryByText(/Last week/)).toBeNull();
  });

  it('asks only for newer skills when the brain does not know ways', async () => {
    const { count } = setup(view({ ready: false, ways: [] }));
    expect(
      await screen.findByText(
        "Update this brain's skills to learn ways of working.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /way/i })).toBeNull();
    expect(count('brain:ways:survey')).toBe(0);
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(onUpdateSkills).toHaveBeenCalled();
  });

  it('says that the ways could not be read, and reads them again', async () => {
    let fails = true;
    setup(view(), {
      'brain:ways:view': () => {
        if (fails) throw new Error('no');
        return view();
      },
    });
    await screen.findByText('The ways of working could not be read.');
    fails = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await filter('Your rules · 1');
  });
});

describe('BrainWays: the training', () => {
  it('says what it would read, and starts', async () => {
    const s = setup(view(), {
      'brain:ways:train': () => {
        s.now.view = view({
          training: { state: 'running', done: 0, of: 42, reason: null },
        });
        return { work: 42 };
      },
    });
    expect(
      await screen.findByText(
        'Shellie can also read the 42 older tasks on this computer, in 118 sessions, back to 24 November. It shows you what it found before anything goes into the brain. Claude Code keeps sessions for about 30 days.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Read them' }));
    expect(await screen.findByText('Reading task 1 of 42')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: '1 · Shellie finds ways',
      }),
    ).toHaveFocus();
    expect(s.args('brain:ways:train')).toEqual(['b1']);
  });

  it('says for how many days Claude Code keeps sessions when its settings do', async () => {
    setup(view(), {
      'brain:ways:survey': () =>
        survey({
          work: 1,
          sessions: { claude: 1, opencode: 0 },
          claudeKeepsDays: 90,
        }),
    });
    expect(
      await screen.findByText(
        /the 1 older task on this computer, in 1 session, .* Claude Code keeps sessions for 90 days\.$/,
      ),
    ).toBeInTheDocument();
  });

  it('has nothing to start when everything was read', async () => {
    setup(view(), {
      'brain:ways:survey': () =>
        survey({ work: 0, from: null, alreadyRead: 7 }),
    });
    expect(await screen.findByText('Nothing new to read.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Read/ })).toBeNull();
  });

  it('looks at the sessions without holding up the rest, and once', async () => {
    let answer: (s: TrainingSurvey) => void = () => undefined;
    const { emit, count } = setup(view(), {
      'brain:ways:survey': () =>
        new Promise<TrainingSurvey>((r) => {
          answer = r;
        }),
    });
    expect(
      await screen.findByText('Looking at the sessions on this computer…'),
    ).toBeInTheDocument();
    await filter('Your rules · 1');
    await act(async () => answer(survey()));
    await screen.findByText(/^42 older tasks/);
    const views = count('brain:ways:view');
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(count('brain:ways:view')).toBe(views + 1));
    expect(count('brain:ways:survey')).toBe(1);
  });

  it('does not look at the sessions while the tab is not shown or the training is not idle', async () => {
    const { count, rerender, now, emit } = setup(
      view({ training: { state: 'running', done: 11, of: 42, reason: null } }),
    );
    await screen.findByText('Reading task 12 of 42');
    expect(count('brain:ways:survey')).toBe(0);
    rerender(<Host shown={false} />);
    now.view = view();
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(screen.queryByText('Reading task 12 of 42')).toBeNull(),
    );
    expect(count('brain:ways:survey')).toBe(0);
    rerender(<Host shown />);
    await screen.findByText(/^42 older tasks/);
    expect(count('brain:ways:survey')).toBe(1);
  });

  it('keeps what it said of the sessions while it looks again', async () => {
    let asks = 0;
    const { rerender } = setup(view(), {
      'brain:ways:survey': () =>
        ++asks === 1 ? survey() : new Promise<TrainingSurvey>(() => undefined),
    });
    await screen.findByText(/^42 older tasks/);
    rerender(<Host shown={false} />);
    rerender(<Host shown />);
    await waitFor(() => expect(asks).toBe(2));
    expect(screen.getByText(/^42 older tasks/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Read them' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Looking at/)).toBeNull();
  });

  it('says beside the folder why it could not be placed', async () => {
    setup(view(), {
      'brain:ways:survey': () =>
        survey({
          notPlaced: ['/src/a', '/src/b'].map((folder) => ({
            folder,
            sessions: 3,
            assignable: true,
          })),
        }),
      'brain:ways:place': () => {
        throw new Error('That folder was already given to another brain.');
      },
    });
    const row = (await screen.findByText('/src/b')).closest('li')!;
    await userEvent.click(within(row).getByRole('button'));
    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'already given to another brain',
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('forgets why an action failed once the training is in another state', async () => {
    const { now, emit } = setup(
      view({ training: { state: 'running', done: 1, of: 2, reason: null } }),
      {
        'brain:ways:stop': () => {
          throw new Error('The brain is busy.');
        },
      },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await screen.findByRole('alert');
    now.view = STAGED;
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await section('Your look');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('says what the task it reads is counted in', async () => {
    setup(
      view({ training: { state: 'running', done: 11, of: 42, reason: null } }),
    );
    await screen.findByText('Reading task 12 of 42');
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: Reading task 12 of 42' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "How many of this training's tasks have been read. A task is the sessions of one work item or branch.",
    );
  });

  it('says that the sessions could not be looked at', async () => {
    setup(view(), {
      'brain:ways:survey': () => {
        throw new Error('no');
      },
    });
    await screen.findByText('The sessions on this computer could not be read.');
    await filter('Your rules · 1');
  });

  it("lists the folders it cannot place, to say they are this project's or not", async () => {
    const byHand: string[] = [];
    const { calls } = setup(view(), {
      'brain:ways:survey': () =>
        survey({
          notPlaced: ['/src/a', '/src/b']
            .filter((f) => !byHand.includes(f))
            .map((folder) => ({ folder, sessions: 3, assignable: true })),
          byHand: [...byHand],
        }),
      'brain:ways:place': (_id, folder, mine) => {
        if (mine) byHand.push(folder);
        else byHand.splice(byHand.indexOf(folder), 1);
      },
    });
    const row = async (folder: string) =>
      within((await screen.findByText(folder)).closest('li')!);
    await userEvent.click(
      (await row('/src/a')).getByRole('button', {
        name: "This is this project's",
      }),
    );
    const back = await (
      await row('/src/a')
    ).findByRole('button', { name: "Not this project's" });
    expect(back).toHaveFocus();
    await userEvent.click(back);
    await (
      await row('/src/a')
    ).findByRole('button', { name: "This is this project's" });
    expect(
      calls.filter((c) => c.channel === 'brain:ways:place').map((c) => c.args),
    ).toEqual([
      ['b1', '/src/a', true],
      ['b1', '/src/a', false],
    ]);
  });

  it('offers no choice for a folder that cannot be given by hand', async () => {
    setup(view(), {
      'brain:ways:survey': () =>
        survey({
          notPlaced: [{ folder: '/src/a', sessions: 3, assignable: false }],
        }),
    });
    const row = within((await screen.findByText('/src/a')).closest('li')!);
    expect(row.getByText(/3 sessions/)).toBeInTheDocument();
    expect(row.queryByRole('button')).toBeNull();
  });

  it('says why it is paused, and goes on', async () => {
    const s = setup(
      view({
        training: { state: 'paused', done: 11, of: 42, reason: 'sign-in' },
      }),
      {
        'brain:ways:train': () => {
          s.now.view = view({
            training: { state: 'running', done: 11, of: 42, reason: null },
          });
          return { work: 31 };
        },
      },
    );
    expect(
      await screen.findByText(/^Paused at task 12 of 42\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/not signed in/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(s.count('brain:ways:survey')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Go on' }));
    await screen.findByText('Reading task 12 of 42');
    expect(s.count('brain:ways:train')).toBe(1);
  });

  it('stops', async () => {
    const s = setup(
      view({ training: { state: 'running', done: 11, of: 42, reason: null } }),
      {
        'brain:ways:stop': () => {
          s.now.view = view();
        },
      },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await screen.findByText(/^42 older tasks/);
    expect(s.args('brain:ways:stop')).toEqual(['b1']);
  });

  it('keeps the steps of a way when only its When is changed', async () => {
    const two = [
      { do: 'Ask.', needs: 'A key', outside: true },
      { do: 'Write.', needs: '', outside: false },
    ];
    const { args } = setup(
      view({ ways: [way('two', { steps: two, ends: 'It works' })] }),
      { 'brain:ways:save': () => undefined },
    );
    await press('When it is two', 'Change');
    fireEvent.change(screen.getByRole('textbox', { name: 'When' }), {
      target: { value: 'it is new' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(args('brain:ways:save')?.[2]).toEqual({
      when: 'it is new',
      steps: two,
      ends: 'It works',
      moment: null,
      example: null,
    });
  });
});

const INVOICE = way('invoice', {
  when: 'a total on an invoice is wrong',
  steps: [
    {
      do: 'Get the invoice with `GET /invoices/{id}`.',
      needs: 'The billing API, sign-in `billing-read`.',
      outside: true,
    },
    { do: 'Write a test.', needs: '', outside: false },
    { do: 'Fix <b>it</b>.', needs: '', outside: false },
  ],
  ends: 'the new total is confirmed.',
});
const box = (name: string) => screen.getByRole('textbox', { name });
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('BrainWays: a way as steps', () => {
  it('lists the steps in order, with needs, code, the mark and how it ends', async () => {
    setup(view({ ways: [INVOICE] }));
    const c = within(await card('When a total on an invoice is wrong'));
    const items = within(c.getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(c.getByRole('list').tagName).toBe('OL');
    expect(items[0]).toHaveTextContent('Needs: The billing API');
    expect(
      [...items[0].querySelectorAll('code')].map((x) => x.textContent),
    ).toEqual(['GET /invoices/{id}', 'billing-read']);
    expect(items[1]).not.toHaveTextContent('Needs');
    expect(items[2]).toHaveTextContent('Fix <b>it</b>.');
    expect(
      c.getByText('Ends well when the new total is confirmed.'),
    ).toBeInTheDocument();
    expect(c.getAllByText('Reaches another system')).toHaveLength(1);
    await userEvent.hover(
      c.getByRole('button', { name: 'Help: Reaches another system' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "This step uses something outside the project's repositories. The Implementer does it too; the bots that only read leave it out.",
    );
  });

  it('leaves a backtick without its pair as it is', async () => {
    setup(view({ ways: [way('x', { ...steps('Run `one` and `two.') })] }));
    const li = (await card('When it is x')).querySelector('ol > li')!;
    expect(li).toHaveTextContent('Run one and `two.');
    expect(li.querySelectorAll('code')).toHaveLength(1);
  });

  it('says of a way that does not read as steps that only the Implementer gets it', async () => {
    setup(view({ ways: [way('x', { loose: true }), way('y')] }));
    const said =
      'This page is not written as numbered steps, so only the Implementer gets it, as one step. Open Change and save it to put that right.';
    expect(
      within(await card('When it is x')).getByText(said),
    ).toBeInTheDocument();
    expect(within(await card('When it is y')).queryByText(said)).toBeNull();
  });

  it('never shows the title of a way', async () => {
    setup(view({ ways: [way('x', { when: '', title: 'Secret title' })] }));
    await card('A way that does not say when it applies');
    expect(screen.queryByText(/Secret title/)).toBeNull();
  });

  it('changes, adds, moves and removes steps, and saves them in their order', async () => {
    const { args } = setup(view({ ways: [INVOICE] }), {
      'brain:ways:save': () => undefined,
    });
    await press('When a total on an invoice is wrong', 'Change');
    expect(
      screen.getByRole('checkbox', { name: 'Step 1: reaches another system' }),
    ).toBeChecked();
    await click('Move down step 1');
    const down = screen.getByRole('button', { name: 'Move down step 2' });
    expect(down).toHaveFocus();
    expect(box('Step 2: needs')).toHaveValue(
      'The billing API, sign-in `billing-read`.',
    );
    await click('Move down step 2');
    // At the end it can go no further, and the keyboard stays on it.
    const last = screen.getByRole('button', { name: 'Move down step 3' });
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(last);
    await click('Move up step 3');
    expect(
      screen.getByRole('button', { name: 'Move up step 2' }),
    ).toHaveFocus();
    await click('Remove step 1');
    expect(box('Step 1: what to do')).toHaveFocus();
    expect(box('Step 1: what to do')).toHaveValue(
      'Get the invoice with `GET /invoices/{id}`.',
    );
    await click('Remove step 2');
    expect(screen.getByRole('button', { name: 'Add step' })).toHaveFocus();
    await click('Add step');
    expect(box('Step 2: what to do')).toHaveFocus();
    await userEvent.type(box('Step 2: what to do'), 'Compare.');
    await userEvent.type(box('Step 2: needs'), 'The export.');
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Step 2: reaches another system' }),
    );
    fireEvent.change(box('Ends well when'), {
      target: { value: 'When the totals agree' },
    });
    await click('Save');
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(args('brain:ways:save')).toEqual([
      'b1',
      'wiki/way-invoice.md',
      {
        when: 'a total on an invoice is wrong',
        steps: [
          INVOICE.steps[0],
          { do: 'Compare.', needs: 'The export.', outside: true },
        ],
        ends: 'the totals agree',
        moment: null,
        example: null,
      },
    ]);
  });

  it('refuses a way without a step, or with needs and nothing to do', async () => {
    setup();
    await press('When it is mockup', 'Change');
    await click('Remove step 1');
    expect(box('Step 1: what to do')).toHaveValue('');
    expect(box('Step 1: what to do')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(
      screen.getByText('A way needs at least one step.'),
    ).toBeInTheDocument();
    await userEvent.type(box('Step 1: needs'), 'A key');
    expect(screen.getByText('Say what to do in step 1.')).toBeInTheDocument();
    await userEvent.type(box('Step 1: what to do'), 'Ask.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('has at most eight steps, and counts only near a limit', async () => {
    setup();
    await press('When it is mockup', 'Change');
    for (let i = 0; i < 7; i++) await click('Add step');
    expect(box('Step 8: what to do')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled();
    const change = (name: string, n: number) =>
      fireEvent.change(box(name), { target: { value: 'x'.repeat(n) } });
    change('Step 1: needs', 279);
    expect(screen.queryByText(/ of 300 characters/)).toBeNull();
    change('Step 1: needs', 280);
    expect(box('Step 1: needs')).toHaveAccessibleDescription(
      '280 of 300 characters',
    );
    for (const name of ['When', 'Step 1: what to do', 'Ends well when'])
      expect(box(name)).toHaveAttribute('maxlength', '200');
    await click('Remove step 8');
    expect(screen.getByRole('button', { name: 'Add step' })).toHaveFocus();
  });
});

describe('BrainWays: the three steps', () => {
  const steps3 = async () => {
    await screen.findByRole('heading', { name: 'Ways of working' });
    return screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
      .filter((t) => /^\d · /.test(t ?? ''));
  };
  const turn = () =>
    document.querySelector('[aria-current="step"] h3')?.textContent;

  it('has reading the past sessions as the one thing to do when nothing was learned', async () => {
    const s = setup(view({ ways: [] }), {
      'brain:ways:survey': () => survey({ alreadyRead: 0 }),
      'brain:ways:train': () => ({ work: 42 }),
    });
    const button = await screen.findByRole('button', {
      name: 'Read my past sessions',
    });
    expect(await steps3()).toEqual([
      '1 · Shellie finds ways · your turn',
      '2 · You look',
      '3 · Agents use them',
    ]);
    expect(turn()).toBe('1 · Shellie finds ways · your turn');
    expect(screen.getByText('No tasks read yet')).toBeInTheDocument();
    expect(screen.getByText('Nothing waits for you')).toBeInTheDocument();
    expect(
      screen.getByText('No ways are given to agents yet'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Shellie also learns from every task you finish with "Learn from how I worked" ticked.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('The ways in this brain')).toBeNull();
    expect(screen.queryByText('Your look')).toBeNull();
    expect(screen.getAllByText(/42 older tasks/)).toHaveLength(1);
    // One button for it.
    expect(screen.queryByRole('button', { name: /^Read (them|older)/ })).toBe(
      null,
    );
    await userEvent.click(button);
    expect(s.args('brain:ways:train')).toEqual(['b1']);
  });

  it('is nobody’s turn when nothing was learned and there is nothing to read', async () => {
    setup(view({ ways: [] }), {
      'brain:ways:survey': () => survey({ work: 0, from: null }),
    });
    await screen.findByText('No sessions of this project were found.');
    expect(turn()).toBeUndefined();
  });

  it('is the turn of the look when something waits', async () => {
    setup({ ...STAGED, ways: WAYS });
    await section('Your look');
    expect(turn()).toBe('2 · You look · your turn');
    expect(screen.getByText('3 ways wait for your look')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByText('1 way waits for your look')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    // Not written yet: still theirs.
    expect(screen.getAllByText('You looked at everything')).toHaveLength(2);
    expect(turn()).toBe('2 · You look · your turn');
  });

  it('is nobody’s turn when nothing waits, and has no look', async () => {
    setup(view(), { 'brain:ways:survey': () => survey({ alreadyRead: 76 }) });
    expect(
      await screen.findByText('Read 76 of your tasks'),
    ).toBeInTheDocument();
    expect(turn()).toBeUndefined();
    expect(screen.getByText('Nothing waits for you')).toBeInTheDocument();
    expect(screen.queryByText('Your look')).toBeNull();
    // Pinned and those being tried; not the removed one.
    const line = '4 ways are given to agents';
    await userEvent.hover(
      screen.getByRole('button', { name: `Help: ${line}` }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^Your rules, the proven ways, those being tried, and the ones that work but are costly\./,
    );
  });

  it.each([
    [
      ['proven', 'trying', 'pinned', 'costly', 'costly'],
      '2 ideas, 1 rule, 2 costly',
    ],
    [['trying', 'pinned', 'pinned', 'doubtful'], '1 idea, 2 rules'],
    [['costly', 'removed'], '1 costly'],
  ] as const)(
    'splits what agents get in the words of the filters (%#)',
    async (states, line) => {
      setup(view({ ways: states.map((state, i) => way(`w${i}`, { state })) }));
      const step = within(await section('3 · Agents use them'));
      expect(step.getByText(line)).toBeInTheDocument();
    },
  );

  it('reads older tasks from under the ways too, with the keyboard on the first step', async () => {
    const s = setup(view(), {
      'brain:ways:train': () => {
        throw new Error('The brain is busy.');
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Read older tasks' }),
    );
    expect(s.args('brain:ways:train')).toEqual(['b1']);
    expect(
      screen.getByRole('heading', { name: /^1 · Shellie finds ways/ }),
    ).toHaveFocus();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy.',
    );
  });

  it.each([
    [
      [1, 1, 1],
      'Last week: 1 became proven, 1 became doubtful, feedback came back on 1 of them.',
    ],
    [[2, 0, 0], 'Last week: 2 became proven.'],
    [[0, 1, 0], 'Last week: 1 became doubtful.'],
    [[0, 0, 2], 'Last week: feedback came back on 2 of them.'],
  ])('says what changed in the last week (%j)', async ([p, d, c], line) => {
    const pages = (n: number) =>
      Array.from({ length: n }, (_, i) => `wiki/way-${i}.md`);
    setup(
      view({
        week: {
          proven: pages(p),
          doubtful: pages(d),
          // How often is not in the figure: it counts ways.
          cameBack: pages(c).map((page) => ({ page, times: 4 })),
        },
      }),
    );
    const step = within(await section('3 · Agents use them'));
    expect(step.getByText(line)).toBeInTheDocument();
    await userEvent.hover(step.getByRole('button', { name: `Help: ${line}` }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'How many ways, in the last 7 days. Proven and doubtful follow how tasks ended. Feedback came back means a reviewer asked again for something a way already says.',
    );
  });
});

describe('BrainWays: the rows', () => {
  const ALL = (
    ['removed', 'doubtful', 'trying', 'costly', 'proven', 'pinned'] as const
  ).map((state) =>
    way(state, {
      state,
      record: record(4, { good: 1, bad: 3 }),
      figures: figures(state === 'costly' ? { cost: 2, dear: true } : {}),
    }),
  );
  const rows = () =>
    screen
      .getAllByRole('listitem', { name: /^When it is/ })
      .map((li) => within(li).getAllByRole('button')[0].textContent);

  it('shows the ways of each filter, with its count and what it is', async () => {
    setup(view({ ways: ALL }));
    const given = await filter('Ideas for agents · 2');
    expect(given).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toEqual([
      'When it is provenProvenUsed in 4 tasks, 1 acceptedShow steps',
      'When it is tryingBeing triedUsed in 4 tasks, 1 acceptedShow steps',
    ]);
    expect(
      screen.getByText(
        'Agents get these as ideas for work that fits. A proven way went well in at least 3 accepted tasks; one being tried has not yet.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(await filter('Needs a decision · 2'));
    expect(given).toHaveAttribute('aria-pressed', 'false');
    expect(rows()).toEqual([
      'When it is costlyWorks, but costlyAbout twice the cost of similar workShow steps',
      'When it is doubtfulDoubtful3 of 4 tasks not acceptedShow steps',
    ]);
    expect(
      screen.getByText(
        'These work badly or cost a lot. Each says what is wrong and what you can do.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(await filter('Your rules · 1'));
    expect(rows()).toEqual([
      'When it is pinnedYour ruleUsed in 4 tasks, 1 acceptedShow steps',
    ]);
    await userEvent.click(await filter('Removed · 1'));
    expect(rows()).toEqual([
      'When it is removedRemovedUsed in 4 tasks, 1 acceptedShow steps',
    ]);
  });

  it.each([
    ['Ideas for agents', /^No way is here yet\./, 'pinned'],
    ['Needs a decision', 'No way needs a decision.', 'pinned'],
    ['Your rules', /^You have no rules yet\./, 'trying'],
    ['Removed', 'No way was removed.', 'trying'],
  ] as const)(
    'says so when %s has nothing in it',
    async (name, line, state) => {
      setup(view({ ways: [way('one', { state })] }));
      await userEvent.click(await filter(`${name} · 0`));
      expect(screen.getByText(line)).toBeInTheDocument();
      expect(screen.queryByRole('listitem', { name: /^When/ })).toBeNull();
    },
  );

  it.each([
    [record(0), figures(), 'trying', 'Not used yet'],
    [
      record(3, { good: 2, mixed: 1 }),
      figures(),
      'proven',
      'Used in 3 tasks, all accepted',
    ],
    [record(1, { good: 1 }), figures(), 'trying', 'Used in 1 task, accepted'],
    [
      record(2, { open: 2 }),
      figures(),
      'trying',
      'Used in 2 tasks, none accepted yet',
    ],
    [
      record(1, { bad: 1 }),
      figures(),
      'trying',
      'Used in 1 task, none accepted',
    ],
    [
      record(5, { good: 5 }),
      figures({ time: 1.5, slow: true }),
      'costly',
      'Takes about one and a half times as long as similar work',
    ],
    [
      record(5, { good: 5 }),
      figures({ cost: 1.6, dear: true, time: 3, slow: true }),
      'costly',
      'About one and a half times the cost of similar work, and takes more than twice as long',
    ],
  ] as const)(
    'says its record in one line (%#)',
    async (rec, figs, state, line) => {
      setup(
        view({ ways: [way('one', { record: rec, figures: figs, state })] }),
      );
      expect(await card('When it is one')).toHaveTextContent(line);
    },
  );

  it('opens one row at a time, with the keyboard, and says so', async () => {
    setup();
    const line = async (name: RegExp) => screen.findByRole('button', { name });
    const mockup = await line(/^When it is mockup/);
    expect(mockup).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Do what mockup asks.')).toBeNull();
    mockup.focus();
    await userEvent.keyboard('{Enter}');
    expect(mockup).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Do what mockup asks.')).toBeInTheDocument();
    const names = await line(/^When it is names/);
    names.focus();
    await userEvent.keyboard(' ');
    expect(names).toHaveAttribute('aria-expanded', 'true');
    expect(mockup).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Do what mockup asks.')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(names).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([
    [
      'trying',
      /^Agents get it as an idea\. It becomes proven after 3 accepted tasks/,
    ],
    ['proven', /^Agents get it as an idea: they may take a better route/],
    ['pinned', 'This is a rule: agents follow these steps.'],
    [
      'doubtful',
      /^The last 3 tasks that used it were not accepted, so agents no longer get it\. Change it, make it a rule to give it again, or remove it\.$/,
    ],
    ['removed', /^Agents do not get it\./],
  ] as const)('says of a %s way what that means', async (state, line) => {
    setup(view({ ways: [way('one', { state })] }));
    expect(within(await card('When it is one')).getByText(line)).toBeVisible();
  });

  it.each([
    [{ dear: true }, 'costs clearly more than'],
    [{ slow: true }, 'takes clearly longer than'],
    [
      { dear: true, slow: true },
      'costs clearly more and takes clearly longer than',
    ],
  ])('says of a costly way in what (%j)', async (over, words) => {
    setup(
      view({ ways: [way('one', { state: 'costly', figures: figures(over) })] }),
    );
    const one = within(await card('When it is one'));
    expect(
      one.getByText(
        `The work was accepted, but it ${words} similar work. Agents still get it, last. Change its steps, make it a rule to keep it as it is, or remove it.`,
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      one.getByRole('button', { name: 'Help: Works, but costly' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /in at least three quarters of the tasks\. Agents get these ways last\./,
    );
  });

  it('offers what fits each state', async () => {
    setup();
    const buttons = async (title: string) =>
      within(await card(title))
        .getAllByRole('button')
        .slice(1)
        .map((b) => b.textContent)
        .filter((t) => t !== '?');
    expect(await buttons('When it is tidy')).toEqual([
      'Make it an idea again',
      'Change',
      'Remove',
    ]);
    expect(await buttons('When it is mockup')).toEqual([
      'Make it a rule',
      'Change',
      'Remove',
    ]);
    expect(await buttons('When it is gone')).toEqual(['Put back']);
  });

  it('makes a rule, an idea again, removes and puts back', async () => {
    const { calls, tracked } = setup();
    await press('When it is mockup', 'Make it a rule');
    await filter('Your rules · 2');
    await press('When it is tidy', 'Make it an idea again');
    await filter('Your rules · 1');
    await press('When it is gone', 'Put back');
    await filter('Removed · 0');
    await press('When it is once', 'Remove');
    await filter('Removed · 1');
    expect(
      calls.filter((c) => c.channel === 'brain:ways:set').map((c) => c.args),
    ).toEqual([
      ['b1', 'wiki/way-mockup.md', 'pinned'],
      ['b1', 'wiki/way-tidy.md', null],
      ['b1', 'wiki/way-gone.md', null],
      ['b1', 'wiki/way-once.md', 'removed'],
    ]);
    const said = JSON.stringify(tracked);
    for (const action of [
      'ways-pin',
      'ways-unpin',
      'ways-put-back',
      'ways-remove',
    ])
      expect(said).toContain(`"${action}"`);
    expect(said).not.toContain('mockup');
  });

  it('keeps words that were not saved when another row is opened, and after another screen', async () => {
    const { unmount } = setup();
    await press('When it is tidy', 'Change');
    fireEvent.change(screen.getByRole('textbox', { name: 'When' }), {
      target: { value: 'mine' },
    });
    unmount();
    render(<Host shown />);
    expect(await screen.findByRole('textbox', { name: 'When' })).toHaveValue(
      'mine',
    );
    await card('When it is mockup');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(await filter('Your rules · 1'));
    expect(
      screen.getByRole('button', { name: /^When it is tidy/ }),
    ).toHaveTextContent('Your changes are not saved');
    await card('When it is tidy');
    expect(screen.getByRole('textbox', { name: 'When' })).toHaveValue('mine');
  });
});

describe('BrainWays: the look', () => {
  const HEAD = 'When the export of Acme is late';
  const TOTAL = `When ${INVOICE.when}`;
  const task = (
    id: string,
    title: string,
    ways: WaysView['staged'][number]['ways'],
    from: WaysView['staged'][number]['from'] = 'finish',
  ) => ({ id, work: `item-${id}`, title, from, ways });
  const N = {
    id: 'n',
    known: null,
    when: 'the export of Acme is late',
    steps: [{ do: 'Look at the queue.', needs: '`queue ls`', outside: true }],
    ends: '',
  };
  const P = {
    id: 'p',
    known: INVOICE.page,
    when: INVOICE.when,
    ...steps('Ask the billing team.'),
  };
  const N2 = {
    id: 'n2',
    known: 'staged:n',
    when: 'other words',
    ...steps('Other.'),
  };
  const Q = {
    id: 'q',
    known: INVOICE.page,
    when: 'a total is wrong',
    ...steps('Ask first.'),
  };
  const K = { id: 'k', known: INVOICE.page, when: '', steps: [], ends: '' };
  /** Two changes of the invoice way, and a new way that was found twice. */
  const LOOK = view({
    ways: [INVOICE],
    staged: [
      task('1', 'Login page', [N, P]),
      task('2', 'Export to Excel', [N2, Q]),
    ],
  });
  /** What waits once more ways came in: the new one first, as main may list it. */
  const LATE: WaysView = {
    ...LOOK,
    staged: [
      task(
        '9',
        'Late task',
        [
          {
            id: 'late',
            known: null,
            when: 'it came in late',
            ...steps('Late.'),
          },
        ],
        'training',
      ),
      ...LOOK.staged,
    ],
  };
  const M = {
    id: 'm',
    known: INVOICE.page,
    when: INVOICE.when,
    steps: [],
    ends: '',
    merge: {
      keep: INVOICE.page,
      drop: ['wiki/way-dispute.md', 'wiki/way-refund.md'],
    },
  };
  const WEEKLY = 'The weekly look at the ways';
  /** The weekly look proposes to make one way of the invoice way and two others. */
  const MERGE = view({
    ways: [
      INVOICE,
      way('dispute', { record: record(2, { good: 1, mixed: 1 }) }),
      way('refund'),
    ],
    staged: [task('w', WEEKLY, [M], 'reflect')],
  });
  const only = (...ways: WaysView['staged'][number]['ways']): WaysView => ({
    ...LOOK,
    staged: [task('1', 'Login page', ways)],
  });

  const look = async () => within(await section('Your look'));
  /** The proposal in front: its heading and its place. */
  const front = async () => {
    const l = await look();
    return [
      l.getByRole('heading', { level: 4 }).textContent,
      l.getByText(/^Proposal \d+ of \d+$/).textContent,
    ];
  };
  const keep = () => click('Keep it');
  const leave = () => click('Leave it out');
  const put = () => click('Put them in the brain');
  const accepts = (s: ReturnType<typeof setup>) =>
    s.calls.filter((c) => c.channel === 'brain:ways:accept').map((c) => c.args);
  const done = { ways: 1, changes: 0, left: 0 };
  const ACCEPT: FakeHandlers = { 'brain:ways:accept': () => done };
  const show = (s: ReturnType<typeof setup>, now: WaysView) => {
    s.now.view = now;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
  };

  describe('a way that goes against a rule of a repository', () => {
    const RULE = {
      repoId: 'r1',
      repo: 'shop-api',
      file: '.apm/instructions/tests.md',
      quote: 'Mock every call.',
      rule: 'f00d',
    };
    const CLASH = only({
      id: 'x',
      known: null,
      when: 'a test calls another system',
      ...steps('Let it connect to dev.'),
      against: [RULE],
    });
    const names = async () =>
      (await look()).getAllByRole('button').map((b) => b.textContent);

    it('shows the rule beside it, and asks which of them is right', async () => {
      const s = setup(CLASH, ACCEPT);
      const card = await look();
      expect(
        card.getByText('A way that goes against a rule'),
      ).toBeInTheDocument();
      const rule = within(
        card.getByRole('group', { name: 'The rule in shop-api' }),
      );
      expect(rule.getByText('Mock every call.')).toBeInTheDocument();
      expect(rule.getByText('.apm/instructions/tests.md')).toBeInTheDocument();
      expect((await names()).filter((n) => n && n !== '?')).toEqual([
        'Keep the rule',
        'The way is right',
        'Both, in different cases',
      ]);
      expect(
        card.getByRole('button', { name: /which of them is right/i }),
      ).toBeInTheDocument();
      await click('The way is right');
      await put();
      expect(accepts(s)).toEqual([['b1', [{ id: 'x', pin: true }], []]]);
    });

    it('asks it of a way the brain has too, with its steps', async () => {
      const s = setup(
        view({
          ways: [way('dispute')],
          staged: [
            {
              id: 'r',
              work: 'reflect-2026-w52',
              title: WEEKLY,
              from: 'reflect',
              ways: [
                {
                  id: 'k',
                  known: 'wiki/way-dispute.md',
                  when: 'it is dispute',
                  steps: [],
                  ends: '',
                  against: [RULE],
                },
              ],
            },
          ],
        }),
        ACCEPT,
      );
      const card = await look();
      expect(
        card.getByText('A way you have that goes against a rule'),
      ).toBeInTheDocument();
      expect(card.getByText('Do what dispute asks.')).toBeInTheDocument();
      await click('Both, in different cases');
      fireEvent.change(box('When'), {
        target: { value: 'it is dispute abroad' },
      });
      await click('Keep both, with these words');
      await put();
      expect(accepts(s)).toMatchObject([
        [
          'b1',
          [
            {
              id: 'k',
              way: {
                when: 'it is dispute abroad',
                steps: [{ do: 'Do what dispute asks.' }],
              },
            },
          ],
          [],
        ],
      ]);
    });

    it('can be left out when its way was folded into another', async () => {
      const s = setup(
        view({
          ways: [
            way('dispute', { state: 'removed', into: 'wiki/way-refund.md' }),
            way('refund'),
          ],
          staged: [
            task(
              'w',
              WEEKLY,
              [
                {
                  id: 'k',
                  known: 'wiki/way-dispute.md',
                  when: 'it is dispute',
                  steps: [],
                  ends: '',
                  against: [RULE],
                },
              ],
              'reflect',
            ),
          ],
        }),
        ACCEPT,
      );
      await look();
      expect(
        screen.queryByRole('button', { name: 'Keep the rule' }),
      ).toBeNull();
      await click('Leave it out');
      await click('Leave them out');
      expect(accepts(s)).toEqual([['b1', [], ['k']]]);
    });

    it('leaves the way out when the rule stays', async () => {
      const s = setup(CLASH, ACCEPT);
      await look();
      await click('Keep the rule');
      await click('Leave them out');
      expect(accepts(s)).toEqual([['b1', [], ['x']]]);
    });

    it('takes both once the way says when it applies', async () => {
      const s = setup(CLASH, ACCEPT);
      await look();
      // What was said before does not stay on it.
      await click('The way is right');
      await click('Look again');
      await click('Both, in different cases');
      const save = () =>
        screen.getByRole('button', { name: 'Keep both, with these words' });
      expect(save()).toBeDisabled();
      expect(
        screen.getByText(/Say in "When" how this case differs/),
      ).toBeInTheDocument();
      fireEvent.change(box('When'), {
        target: { value: 'A test calls  another system. ' },
      });
      expect(save()).toBeDisabled();
      fireEvent.change(box('When'), {
        target: { value: 'an integration test calls another system' },
      });
      await click('Keep both, with these words');
      await put();
      expect(accepts(s)).toMatchObject([
        [
          'b1',
          [
            {
              id: 'x',
              way: { when: 'an integration test calls another system' },
            },
          ],
          [],
        ],
      ]);
      expect(accepts(s)[0][1]).not.toMatchObject([{ pin: true }]);
    });
  });

  it('asks about all moments at once, and sends them together', async () => {
    const at = (id: string, page: string, moment: WayMoment) => ({
      id,
      known: page,
      when: '',
      steps: [],
      ends: '',
      moment,
    });
    const s = setup(
      {
        ...MERGE,
        staged: [
          {
            id: 'r',
            work: 'reflect-2026-w52',
            title: 'The weekly look at the ways',
            from: 'reflect',
            ways: [
              at('1', 'wiki/way-dispute.md', 'code'),
              at('2', 'wiki/way-refund.md', 'tests'),
            ],
          },
        ],
      },
      ACCEPT,
    );
    const card = await look();
    expect(card.getByText('When agents get your ways')).toBeInTheDocument();
    expect(card.getByText('Writing the code')).toBeInTheDocument();
    expect(card.getByText('Writing the tests')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Change the words first' }),
    ).toBeNull();
    await keep();
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: '1' }, { id: '2' }], []]]);
  });

  it('steps through four kinds, and writes only what was kept, at the end', async () => {
    const s = setup(
      {
        ...MERGE,
        staged: [
          ...MERGE.staged,
          task('1', 'Login page', [{ ...N, own: true, ownBy: 'bot' }]),
          task('2', 'Export to Excel', [
            {
              id: 'x',
              known: 'wiki/way-refund.md',
              when: 'it is refund',
              ...steps('Pay it back.'),
            },
          ]),
          task('3', 'Import', [
            { id: 'y', known: null, when: 'it is y', ...steps('Do y.') },
          ]),
        ],
      },
      ACCEPT,
    );
    const kind = async (words: string) =>
      expect((await look()).getByText(words)).toBeInTheDocument();
    expect(await front()).toEqual([HEAD, 'Proposal 1 of 4']);
    await kind("A bot's own route");
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await keep();
    expect(await front()).toEqual(['When it is y', 'Proposal 2 of 4']);
    expect(screen.getByRole('heading', { name: 'When it is y' })).toHaveFocus();
    await kind('A new way');
    await click('Change the words first');
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    await click('Keep it with these words');
    expect(await front()).toEqual(['When it is refund', 'Proposal 3 of 4']);
    expect(
      screen.getByRole('heading', { name: 'When it is refund' }),
    ).toHaveFocus();
    await kind('A change to a way you have');
    await leave();
    expect(await front()).toEqual([TOTAL, 'Proposal 4 of 4']);
    await kind('Ways that say the same');
    await click('Back');
    expect(await front()).toEqual(['When it is refund', 'Proposal 3 of 4']);
    expect(screen.getByText(/You left this out\./)).toBeInTheDocument();
    await leave();
    await keep();
    expect(accepts(s)).toEqual([]);
    const sum = within(await section('You looked at everything'));
    expect(
      sum.getByRole('heading', { name: 'You looked at everything' }),
    ).toHaveFocus();
    expect(
      sum.getByText(
        '3 kept, 1 left out. What you kept goes into the brain when you say so.',
      ),
    ).toBeInTheDocument();
    await put();
    // In the order they came in.
    expect(accepts(s)).toEqual([
      [
        'b1',
        [
          { id: 'm' },
          { id: 'n' },
          {
            id: 'y',
            way: {
              when: 'it is y',
              ...steps('Mine.'),
              moment: null,
              example: null,
            },
          },
        ],
        ['x'],
      ],
    ]);
    const said = JSON.stringify(s.tracked);
    for (const action of ['ways-look-edit', 'ways-accept'])
      expect(said).toContain(`"${action}"`);
    expect(said).not.toContain('Mine');
  });

  it('looks again from the first, with what was said kept', async () => {
    const s = setup(only(N), ACCEPT);
    await look();
    await keep();
    await click('Look again');
    expect(await front()).toEqual([HEAD, 'Proposal 1 of 1']);
    expect(screen.getByText(/You kept this\./)).toBeInTheDocument();
    await leave();
    expect(
      screen.getByText('0 kept, 1 left out. Nothing goes into the brain.'),
    ).toBeInTheDocument();
    await click('Leave them out');
    expect(accepts(s)).toEqual([['b1', [], ['n']]]);
  });

  it('takes back what was said: then it is neither kept nor dropped', async () => {
    const s = setup(LOOK, ACCEPT);
    await look();
    await keep();
    await keep();
    await click('Back');
    await click('Undo');
    expect((await look()).getByRole('heading', { level: 4 })).toHaveFocus();
    expect(screen.queryByText(/You kept this/)).toBeNull();
    await click('Finish here');
    expect(
      await screen.findByRole('heading', { name: 'You decided about 1 of 3' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^2 more wait\. They stay here/),
    ).toBeInTheDocument();
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'n' }, { id: 'n2' }], []]]);
  });

  it('can be finished early, and gone on with', async () => {
    setup(LOOK);
    await look();
    expect(screen.queryByRole('button', { name: 'Finish here' })).toBeNull();
    await leave();
    await click('Finish here');
    await click('Look at the rest');
    expect(await front()).toEqual([TOTAL, 'Proposal 2 of 3']);
  });

  it('asks about a way that was seen again as about any other, and sends all that was one row', async () => {
    const found = (id: string, known: string | null) => ({
      id,
      known,
      when: `it is ${id}`,
      ...steps(`Do ${id}.`),
    });
    const s = setup(
      view({
        ways: [INVOICE],
        staged: [
          task('1', 'Login page', [found('a', null), K]),
          task('2', 'Export to Excel', [
            found('b', 'staged:a'),
            { ...K, id: 'l' },
          ]),
          task('3', 'Nightly import', [found('c', 'staged:b')]),
        ],
      }),
      ACCEPT,
    );
    expect(await front()).toEqual(['When it is a', 'Proposal 1 of 2']);
    expect(
      screen.getByText(
        'Shellie saw you work like this in 3 tasks, "Login page", "Export to Excel" and "Nightly import".',
      ),
    ).toBeInTheDocument();
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: Seen in 3 tasks' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^How many different tasks showed this/,
    );
    await leave();
    expect(await front()).toEqual([TOTAL, 'Proposal 2 of 2']);
    const l = await look();
    expect(l.getByText('A way you have, seen again')).toBeInTheDocument();
    expect(
      l.getByText(/again in 2 tasks, "Login page" and "Export to Excel"\.$/),
    ).toBeInTheDocument();
    expect(l.getByText('Write a test.')).toBeInTheDocument();
    expect(
      l.queryByRole('button', { name: 'Change the words first' }),
    ).toBeNull();
    await keep();
    await put();
    expect(accepts(s)).toEqual([
      ['b1', [{ id: 'k' }, { id: 'l' }], ['a', 'b', 'c']],
    ]);
  });

  it('does not ask about a way that was removed, and drops it with the rest', async () => {
    const gone = { ...K, id: 'g', known: 'wiki/way-gone.md' };
    const ways = [way('gone', { state: 'removed' })];
    const s = setup({ ...only(N, gone), ways }, ACCEPT);
    expect(await front()).toEqual([HEAD, 'Proposal 1 of 1']);
    await keep();
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'n' }], ['g']]]);
    show(s, { ...only(gone), ways });
    expect(
      await screen.findByText(
        'The sessions showed only ways that were removed from the brain.',
      ),
    ).toBeInTheDocument();
    await click('Leave them out');
    expect(accepts(s)[1]).toEqual(['b1', [], ['g']]);
  });

  it('keeps what was said when it could not be put in', async () => {
    setup(LOOK, {
      'brain:ways:accept': () => {
        throw new Error('The brain is busy.');
      },
    });
    await look();
    await keep();
    await click('Finish here');
    await put();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy.',
    );
    expect(screen.getByText(/^1 kept, 0 left out\./)).toBeInTheDocument();
  });

  it('says what to check beside the buttons, and shows a new way with its steps', async () => {
    setup(LOOK);
    const l = await look();
    expect(
      l.getByText(
        'Check that no step names a customer, a person or a real record: what you keep is shared with everyone on this brain.',
      ),
    ).toBeInTheDocument();
    expect(l.getByText('Look at the queue.')).toBeInTheDocument();
    expect(l.getByText('queue ls').tagName).toBe('CODE');
    expect(l.getByText('Reaches another system')).toBeInTheDocument();
    expect(
      l.getByText(/Keep it and agents get it as an idea for similar work\./),
    ).toBeInTheDocument();
    for (const name of ['Keep it', 'Change the words first', 'Leave it out'])
      expect(l.getByRole('button', { name })).toHaveAccessibleDescription(HEAD);
    expect(l.getByRole('heading', { name: HEAD })).toHaveAccessibleDescription(
      /^A new way/,
    );
  });

  it('shows a change beside the way as the brain has it, and takes one change of a way at a time', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        s.now.view = { ...LOOK, staged: [task('2', 'Export to Excel', [Q])] };
        return done;
      },
    });
    await look();
    await keep();
    const group = (name: string) => screen.getByRole('group', { name });
    expect(group('As the brain has it')).toHaveTextContent('Write a test.');
    expect(group('As proposed')).toHaveTextContent('Ask the billing team.');
    expect(group('As proposed')).toHaveTextContent(
      'It no longer says how it ends well.',
    );
    // The when shows again only where it changes too.
    expect(group('As proposed')).not.toHaveTextContent('When a total');
    await keep();
    // The other change of the same way: not now.
    expect(group('As proposed')).toHaveTextContent('When a total is wrong');
    expect(screen.getByText(/^You kept another change/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
    await click('Decide later');
    expect(
      await screen.findByRole('heading', { name: 'You looked at everything' }),
    ).toHaveFocus();
    expect(
      screen.getByText(/^1 change waits for another of the same way\./),
    ).toBeInTheDocument();
    await put();
    expect(accepts(s)).toEqual([
      ['b1', [{ id: 'n' }, { id: 'n2' }, { id: 'p' }], []],
    ]);
    // Asked about by itself, never taken by itself.
    expect(await front()).toEqual([TOTAL, 'Proposal 1 of 1']);
    expect(
      screen.getByText('Waited for the change before it'),
    ).toBeInTheDocument();
    await waitFor(async () =>
      expect((await look()).getByRole('heading', { level: 4 })).toHaveFocus(),
    );
    expect(screen.queryByRole('button', { name: 'Finish here' })).toBeNull();
    await leave();
    await click('Leave them out');
    expect(accepts(s)[1]).toEqual(['b1', [], ['q']]);
  });

  it('leaves out a change that waits for another, and takes the second instead of the first', async () => {
    const s = setup(LOOK, ACCEPT);
    await look();
    await keep();
    await keep();
    await leave();
    await click('Look again');
    await keep();
    await leave();
    // The first is left out: the second can be kept now.
    await keep();
    await put();
    expect(accepts(s)).toEqual([
      ['b1', [{ id: 'n' }, { id: 'n2' }, { id: 'q' }], ['p']],
    ]);
  });

  const type = (what: string) =>
    fireEvent.change(box('Step 1: what to do'), { target: { value: what } });
  const NOT_IN = /^Your unfinished change to/;

  it('never sends words that were not confirmed: a kept way goes in as it was kept, and the end says so', async () => {
    const s = setup(only(N), ACCEPT);
    await look();
    await keep();
    await click('Look again');
    await click('Change the words first');
    expect(box('When')).toHaveFocus();
    expect(screen.getByRole('form', { name: HEAD })).toBeInTheDocument();
    type('Half');
    await click('Finish here');
    expect(screen.getByText(NOT_IN)).toHaveTextContent(
      'Your unfinished change to "the export of Acme is late" is not included.',
    );
    await click('Go to it');
    expect(box('Step 1: what to do')).toHaveValue('Half');
    await click('Finish here');
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'n' }], []]]);
  });

  it('sends the words confirmed before, not those in the form opened after', async () => {
    const s = setup(only(N), ACCEPT);
    await look();
    await click('Change the words first');
    type('Confirmed.');
    await click('Keep it with these words');
    expect(screen.queryByText(NOT_IN)).toBeNull();
    await click('Look again');
    await click('Change the words first');
    // Nor does what the open form lacks hold up the rest.
    await click('Remove step 1');
    await click('Finish here');
    expect(screen.getByText(NOT_IN)).toBeInTheDocument();
    await put();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(accepts(s)[0][1]).toMatchObject([
      { id: 'n', way: { steps: [{ do: 'Confirmed.' }] } },
    ]);
  });

  it('does not send a way nobody decided about for its open form', async () => {
    const s = setup(LOOK, ACCEPT);
    await look();
    await keep();
    await click('Change the words first');
    type('Half');
    await click('Finish here');
    expect(screen.getByText(NOT_IN)).toHaveTextContent(
      'Your unfinished change to "a total on an invoice is wrong" is not included.',
    );
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'n' }, { id: 'n2' }], []]]);
  });

  it('can be left out with its form open, which closes it', async () => {
    const s = setup(only(N), ACCEPT);
    await look();
    await click('Change the words first');
    type('Half');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await leave();
    expect(screen.queryByText(NOT_IN)).toBeNull();
    await click('Leave them out');
    expect(accepts(s)).toEqual([['b1', [], ['n']]]);
  });

  it('can still be left out when its way is folded while its form is open', async () => {
    const s = setup(only(P), ACCEPT);
    await look();
    await click('Change the words first');
    show(s, {
      ...only(P),
      ways: [
        { ...INVOICE, state: 'removed', into: 'wiki/way-kept.md' },
        way('kept'),
      ],
    });
    await screen.findByText(/You can only leave it out\.$/);
    expect(screen.queryByRole('form')).toBeNull();
    await leave();
    await click('Leave them out');
    expect(accepts(s)).toEqual([['b1', [], ['p']]]);
  });

  it('shows no form of a second change once the first is kept, and gives it back as it was left', async () => {
    const s = setup(only(P, Q), ACCEPT);
    await look();
    await leave();
    await click('Change the words first');
    type('Second.');
    await click('Back');
    await keep();
    expect(screen.getByText(/^You kept another change/)).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Keep it with these words' }),
    ).toBeNull();
    await click('Back');
    await leave();
    expect(box('Step 1: what to do')).toHaveValue('Second.');
    await click('Keep it with these words');
    await put();
    expect(accepts(s)).toEqual([
      [
        'b1',
        [
          {
            id: 'q',
            way: {
              when: Q.when,
              ...steps('Second.'),
              moment: null,
              example: null,
            },
          },
        ],
        ['p'],
      ],
    ]);
  });

  it('keeps the words being typed when the brain changes, and goes back to the button on Cancel', async () => {
    const s = setup(LOOK);
    await look();
    await click('Change the words first');
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    const reads = s.count('brain:ways:view');
    show(s, LATE);
    await waitFor(() => expect(s.count('brain:ways:view')).toBe(reads + 1));
    expect(box('Step 1: what to do')).toHaveValue('Mine.');
    // One came in before it: the person stays where they were.
    expect(await front()).toEqual([HEAD, 'Proposal 2 of 4']);
    await click('Cancel');
    expect(screen.getByText('Look at the queue.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Change the words first' }),
    ).toHaveFocus();
  });

  it('says what still waits, in rows, until none of it is listed', async () => {
    const s = setup(only(N, N2), {
      // The new way and the one that repeats it.
      'brain:ways:accept': () => ({ ...done, left: 2 }),
    });
    await look();
    await keep();
    await put();
    expect(
      await screen.findByText('1 way still waits: try again.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Put them in the brain' }),
    ).toBeInTheDocument();
    show(s, only(Q));
    await waitFor(() => expect(screen.queryByText(/still wait/)).toBeNull());
  });

  it('says so too when main does not list what waits, and lets go of the keyboard', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        s.now.view = view({ ways: [] });
        return { ...done, left: 2 };
      },
    });
    await look();
    await keep();
    await keep();
    await click('Finish here');
    await put();
    expect(
      await screen.findByText(/^2 ways still wait: the page in the brain/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your look')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'To look at' })).toHaveFocus(),
    );
  });

  it('neither sends nor drops a way that came in during the look, and asks about it', async () => {
    const s = setup(only(N), {
      'brain:ways:accept': () => {
        s.now.view = { ...LATE, staged: [LATE.staged[0]] };
        return done;
      },
    });
    await look();
    await keep();
    show(s, { ...LATE, staged: [LATE.staged[0], ...only(N).staged] });
    expect(
      await screen.findByRole('heading', { name: 'You decided about 1 of 2' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^1 more waits\. It stays here/)).toBeVisible();
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'n' }], []]]);
    expect(await front()).toEqual(['When it came in late', 'Proposal 1 of 1']);
    expect(screen.getByText('New since you opened this')).toBeInTheDocument();
    await leave();
    await click('Leave them out');
    expect(accepts(s)[1]).toEqual(['b1', [], ['late']]);
  });

  it('does not call new what came in before the tab was first shown', async () => {
    const s = setup(view());
    await filter('Your rules · 1');
    s.rerender(<Host shown={false} />);
    show(s, LOOK);
    await screen.findByText('Your look');
    s.rerender(<Host shown />);
    expect(await front()).toEqual([HEAD, 'Proposal 1 of 3']);
    expect(screen.queryByText('New since you opened this')).toBeNull();
  });

  const columns = () =>
    ['As the brain has it', 'As proposed'].map((name) =>
      within(within(screen.getByRole('group', { name })).getByRole('list'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    );

  it('marks what differs in a proposed change', async () => {
    setup(
      only({
        ...P,
        ends: INVOICE.ends,
        steps: [
          { ...INVOICE.steps[0], needs: 'Another sign-in.' },
          INVOICE.steps[1],
          { do: 'Tell the reporter.', needs: '', outside: false },
        ],
      }),
    );
    await look();
    const [now, then] = columns();
    expect(now.map((t) => /Left out/.test(t))).toEqual([false, false, true]);
    expect(then.map((t) => /Changed|New/.exec(t)?.[0])).toEqual([
      'Changed',
      undefined,
      'New',
    ]);
    expect(screen.queryByText(/another order/)).toBeNull();
  });

  it('says so when only the order of the steps differs', async () => {
    setup(
      only({ ...P, ends: INVOICE.ends, steps: INVOICE.steps.toReversed() }),
    );
    await look();
    expect(columns().flat().join()).not.toMatch(/Left out|Changed|New/);
    expect(
      screen.getByText('The same steps, in another order.'),
    ).toBeInTheDocument();
  });

  it('is as it was after another screen: the place, the choices and the words', async () => {
    const s = setup(LOOK, ACCEPT);
    await look();
    await click('Change the words first');
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Kept.' } });
    await click('Keep it with these words');
    await click('Change the words first');
    fireEvent.change(box('Step 1: what to do'), {
      target: { value: 'Being typed.' },
    });
    s.unmount();
    render(<Host shown />);
    expect(await front()).toEqual([TOTAL, 'Proposal 2 of 3']);
    expect(box('Step 1: what to do')).toHaveValue('Being typed.');
    await click('Cancel');
    await click('Back');
    expect(screen.getByText('Kept.')).toBeInTheDocument();
    expect(screen.getByText(/You kept this\./)).toBeInTheDocument();
  });

  it('keeps what a person said of a row that is not listed for a moment', async () => {
    const s = setup(only(N), ACCEPT);
    await look();
    await click('Change the words first');
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    await click('Keep it with these words');
    show(s, view({ ways: [INVOICE] }));
    await screen.findByText('Nothing waits for you');
    show(s, only(N));
    await screen.findByText(/^1 kept, 0 left out\./);
    await put();
    expect(accepts(s)[0][1]).toMatchObject([
      { id: 'n', way: { steps: [{ do: 'Mine.' }] } },
    ]);
  });

  it('forgets a row that is no longer among those listed', async () => {
    const s = setup(LOOK);
    await look();
    await keep();
    // Taken in another window: only the changes are left.
    show(s, only(P, Q));
    await waitFor(async () =>
      expect(await front()).toEqual([TOTAL, 'Proposal 1 of 2']),
    );
    show(s, LOOK);
    await waitFor(async () =>
      expect(await front()).toEqual([TOTAL, 'Proposal 2 of 3']),
    );
    await click('Back');
    expect(screen.queryByText(/You kept this/)).toBeNull();
    expect(screen.getByText('New since you opened this')).toBeInTheDocument();
  });

  it('forgets a row once it was sent: the page seen again later is asked about anew', async () => {
    const s = setup(only(K), {
      'brain:ways:accept': () => {
        s.now.view = view({ ways: [INVOICE] });
        return done;
      },
    });
    await look();
    await leave();
    await click('Leave them out');
    await screen.findByText('Nothing waits for you');
    show(s, only(K));
    expect(await front()).toEqual([TOTAL, 'Proposal 1 of 1']);
    expect(screen.queryByText(/You left this out/)).toBeNull();
    expect(screen.queryByText('New since you opened this')).toBeNull();
  });

  it('shows what one way would be made of', async () => {
    setup(MERGE);
    const l = await look();
    expect(l.getByRole('heading', { name: TOTAL })).toBeInTheDocument();
    expect(
      l.getByText(
        'The weekly look at the ways found that these 3 ways describe one situation.',
      ),
    ).toBeInTheDocument();
    expect(
      l.getByText(/Keep it and the other 2 are folded into the first\./),
    ).toBeInTheDocument();
    expect(l.getByText('Write a test.')).toBeInTheDocument();
    expect(l.getByText('Would be folded into it:')).toBeInTheDocument();
    const other = l.getByRole('listitem', { name: 'When it is dispute' });
    expect(other).toHaveTextContent(
      'Used in 2 tasks: 1 accepted as it was, 1 after changes.',
    );
    expect(
      l.getByRole('listitem', { name: 'When it is refund' }),
    ).toHaveTextContent('Not used in a task yet.');
    const hidden = within(other).getByText('Do what dispute asks.');
    expect(hidden).not.toBeVisible();
    await userEvent.click(within(other).getByText('Show steps'));
    expect(hidden).toBeVisible();
    expect(
      l.queryByRole('button', { name: 'Change the words first' }),
    ).toBeNull();
    await userEvent.hover(
      l.getByRole('button', { name: 'Help: Ways that say the same' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^The other ways are kept as removed pages\. What was seen and used of them counts for the way that stays\. You can put one back from Removed\.$/,
    );
  });

  it('says that a merge is no longer possible, which can only be left out, and does not come back kept', async () => {
    const s = setup(MERGE, ACCEPT);
    const lost = {
      ...MERGE,
      ways: MERGE.ways.map((w) =>
        w.page === 'wiki/way-refund.md'
          ? { ...w, state: 'removed' as const }
          : w,
      ),
    };
    await look();
    await keep();
    show(s, lost);
    expect(
      await screen.findByText(/^This is no longer possible:/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
    show(s, MERGE);
    await screen.findByRole('button', { name: 'Keep it' });
    expect(screen.queryByText(/You kept this/)).toBeNull();
    show(s, lost);
    await screen.findByText(/^This is no longer possible:/);
    await leave();
    await click('Leave them out');
    expect(accepts(s)).toEqual([['b1', [], ['m']]]);
  });

  it('says that a change was for a way that has since been folded, and shows what was seen under the way it went into', async () => {
    const s = setup(
      {
        ...only(P, K),
        ways: [
          { ...INVOICE, state: 'removed', into: 'wiki/way-kept.md' },
          way('kept'),
        ],
      },
      ACCEPT,
    );
    const l = await look();
    expect(
      l.getByText(/for a way that has since been folded into another\./),
    ).toBeInTheDocument();
    expect(l.queryByRole('button', { name: /^(Keep|Change)/ })).toBeNull();
    expect(l.queryByText('As proposed')).toBeNull();
    await click('Decide later');
    expect(await front()).toEqual(['When it is kept', 'Proposal 2 of 2']);
    await keep();
    await click('Look at the rest');
    await leave();
    await click('Finish here');
    await put();
    expect(accepts(s)).toEqual([['b1', [{ id: 'k' }], ['p']]]);
  });

  it.each([
    ['person', "The agent's own route", /^You did not ask for it; its/],
    ['bot', "A bot's own route", /^Nobody asked for it; its/],
  ] as const)(
    "says of an own route of a %s's agent what it is, in full and in plain sight",
    async (ownBy, kind, why) => {
      setup(only({ ...N, own: true, ownBy }));
      const l = await look();
      const line = l.getByText(why);
      expect(line).toHaveTextContent(
        `its pull request was merged without a change asked. Read each step. ${
          ownBy === 'bot'
            ? 'It reads from another system: check that agents may do that, and that no real customer or record is in it. '
            : ''
        }It was taken in 1 task, "Login page".`,
      );
      for (const el of [l.getByText(kind), line]) {
        expect(el).not.toHaveClass('muted');
        expect(el).not.toHaveClass('small');
      }
      expect(l.getByText(kind)).toHaveClass('is-own');
      expect(
        line.compareDocumentPosition(l.getAllByRole('list')[0]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(l.getByRole('button', { name: 'Keep it' })).toBeInTheDocument();
      expect(
        l.getByRole('button', { name: 'Change the words first' }),
      ).toBeInTheDocument();
    },
  );

  it('says of a way from a review, and of a sharper one, where it comes from', async () => {
    setup({
      ...LOOK,
      staged: [
        task('1', 'Login page', [N], 'review'),
        task('w', WEEKLY, [P], 'reflect'),
      ],
    });
    const l = await look();
    expect(l.getByText('From a review')).toBeInTheDocument();
    expect(
      l.getByText(
        'A colleague asked for it in the review of "Login page". The words come from what they wrote on the pull request.',
      ),
    ).toBeInTheDocument();
    await leave();
    expect(
      screen.getByText(
        'The weekly look at the ways proposes other words for it.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      only(N),
      'Leave it out and Shellie does not propose it for this situation again.',
    ],
    [only(P), 'Leave it out and the way stays as it is.'],
    [MERGE, 'Leave it out and the ways stay apart.'],
    [only(K), 'Leave it out and this time does not count.'],
  ])('says what leaving it out does (%#)', async (now, line) => {
    setup(now);
    expect((await look()).getByText(/Keep it and/)).toHaveTextContent(line);
  });

  it('says what the numbers at the end count', async () => {
    setup(only(N));
    await look();
    await keep();
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: 1 kept, 0 left out.' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'A way found in more than one task counts once.A way you leave out is gone for good. Shellie will not propose a way for the same situation again on this computer. One you said nothing about stays here.',
    );
  });

  it('shows what waits while a training runs', async () => {
    setup({
      ...LOOK,
      training: { state: 'running', done: 1, of: 4, reason: null },
    });
    await screen.findByText('Reading task 2 of 4');
    expect(await front()).toEqual([HEAD, 'Proposal 1 of 3']);
  });
});
