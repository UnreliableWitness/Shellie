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
  WayRecord,
  WayRow,
  WaysView,
} from '../../../../shared/ways';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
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
function Host({ shown }: { shown: boolean }) {
  return (
    <BrainWays
      brainId="b1"
      ways={useWays('b1', true)}
      shown={shown}
      agent="claude"
      onUpdateSkills={onUpdateSkills}
    />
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
const card = (title: string) => screen.findByRole('listitem', { name: title });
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
    await section('Pinned · 1');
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
  it('shows the sections with their counts, Removed closed', async () => {
    setup();
    expect(
      within(await section('Pinned · 1')).getByText('When it is tidy'),
    ).toBeInTheDocument();
    expect(
      within(await section('Worth trying · 3')).getAllByRole('listitem', {
        name: /^When it is/,
      }),
    ).toHaveLength(3);
    expect(
      within(await section('Worth trying · 3')).getByText('Do what once asks.'),
    ).toBeInTheDocument();
    await section('Removed · 1');
    expect(screen.queryByText('When it is gone')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    expect(screen.getByText('When it is gone')).toBeInTheDocument();
    // Pinned ways and the like have no empty sections, and the words for a brain without ways are not there.
    expect(screen.queryByText(/A way of working is/)).toBeNull();
  });

  it('shows proven and doubtful ways in sections of their own', async () => {
    setup(
      view({
        ways: [
          way('sure', { state: 'proven' }),
          way('shaky', { state: 'doubtful' }),
        ],
      }),
    );
    for (const [name, title] of [
      ['Proven · 1', 'When it is sure'],
      ['Doubtful · 1', 'When it is shaky'],
    ])
      expect(within(await section(name)).getByText(title)).toBeInTheDocument();
  });

  it('says beside the costly ways what that means', async () => {
    setup(
      view({
        ways: [
          way('dear', { state: 'costly', figures: figures({ dear: true }) }),
        ],
      }),
    );
    const costly = within(await section('Costly · 1'));
    expect(costly.getByText('When it is dear')).toBeInTheDocument();
    await userEvent.click(
      costly.getByRole('button', { name: 'Help: Costly · 1' }),
    );
    expect(screen.getByRole('tooltip').textContent).toBe(
      'The work was accepted, but it cost or took clearly more than similar work, in at least three quarters of the tasks. Agents get these ways last. Change a way or pin it to count afresh or keep it.',
    );
  });

  it.each([
    [{ dear: true }, 'Accepted, but dear'],
    [{ slow: true }, 'Accepted, but slow'],
    [{ dear: true, slow: true }, 'Accepted, but dear and slow'],
  ])('says of a costly way in what (%j)', async (over, words) => {
    setup(
      view({
        ways: [way('one', { state: 'costly', figures: figures(over) })],
      }),
    );
    expect(
      within(await card('When it is one')).getByText(words),
    ).toBeInTheDocument();
  });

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
        'Compared with tasks of the same size that were looked back at, done by a person or by a bot as this one was, that ended in the last 180 days. Cost is the AI cost of the task until it ended; time is the days from its first session to the merge. Counted from 5 tasks on. A way counts as costly only when at least three quarters of its tasks cost or took more than similar work.',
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

  it('lists pinned, proven, costly, trying, doubtful, then removed, whatever order they come in', async () => {
    setup(
      view({
        ways: (
          [
            'removed',
            'doubtful',
            'trying',
            'costly',
            'proven',
            'pinned',
          ] as const
        ).map((state) => way(state, { state })),
      }),
    );
    await section('Pinned · 1');
    expect(
      screen
        .getAllByRole('region', { name: / · 1$/ })
        .map((r) => r.getAttribute('aria-label')),
    ).toEqual([
      'Pinned · 1',
      'Proven · 1',
      'Costly · 1',
      'Worth trying · 1',
      'Doubtful · 1',
      'Removed · 1',
    ]);
  });

  it.each([
    ['pinned', 'Pinned'],
    ['proven', 'Proven'],
    ['trying', 'Worth trying'],
    ['doubtful', 'Doubtful: not given to agents'],
    ['removed', 'Removed'],
  ] as const)('says on a %s card what it is', async (state, words) => {
    setup(view({ ways: [way('one', { state })] }));
    if (state === 'removed')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Removed · 1' }),
      );
    const one = within(await card('When it is one'));
    expect(one.getByText(words)).toBeInTheDocument();
    const again = one.queryByText(
      'Change it or pin it to give it to agents again.',
    );
    if (state === 'doubtful') expect(again).toBeInTheDocument();
    else expect(again).toBeNull();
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
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /"followed 5 of 6" beside a step: it was followed in 5 of the 6 tasks since the way last changed where Shellie knows which steps were\.$/,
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
      'Do a. followed 5 of 6',
      'Do b. followed 6 of 6',
      'Do c. followed 0 of 6',
    ]);
    for (const title of ['When it is other', 'When it is never'])
      expect(within(await card(title)).queryByText(/followed \d/)).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('offers what fits each state', async () => {
    setup();
    const buttons = async (title: string) =>
      within(await card(title))
        .getAllByRole('button')
        .map((b) => b.textContent)
        .filter((t) => t !== '?');
    expect(await buttons('When it is tidy')).toEqual([
      'Unpin',
      'Change',
      'Remove',
    ]);
    expect(await buttons('When it is mockup')).toEqual([
      'Pin',
      'Change',
      'Remove',
    ]);
    expect(await buttons('When it is once')).toEqual([
      'Pin',
      'Change',
      'Remove',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    expect(await buttons('When it is gone')).toEqual(['Put back']);
  });

  it('pins, unpins, removes and puts back', async () => {
    const { calls, tracked } = setup();
    await press('When it is mockup', 'Pin');
    await section('Pinned · 2');
    await press('When it is tidy', 'Unpin');
    await section('Pinned · 1');
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    await press('When it is gone', 'Put back');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: /^Removed/ })).toBeNull(),
    );
    await press('When it is once', 'Remove');
    await section('Removed · 1');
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

  it('puts the keyboard on the next card after Remove, on the view when there is none', async () => {
    setup(view({ ways: [way('one'), way('two')] }));
    await press('When it is one', 'Remove');
    await section('Worth trying · 1');
    await waitFor(async () =>
      expect(await card('When it is two')).toHaveFocus(),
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
    await press('When it is mockup', 'Pin');
    expect(
      await within(await card('When it is mockup')).findByRole('alert'),
    ).toHaveTextContent('The brain is busy.');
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
      { when: 'a screen changes', ...steps('Make a mockup first.') },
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
    await section('Pinned · 2');
    const moved = screen.getByRole('textbox', { name: 'Step 1: what to do' });
    expect(moved).toHaveValue('Mine');
    expect(moved).toHaveFocus();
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
    await press('When it is mockup', 'Pin');
    await waitFor(() => expect(reads).toBe(2));
    const pin = within(await card('When it is mockup')).getByRole('button', {
      name: 'Pin',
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
    await section('Worth trying · 2');
    expect(document.body).toHaveFocus();
  });

  it('names what each button is about', async () => {
    setup();
    for (const name of ['Pin', 'Change', 'Remove'])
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
    await userEvent.hover(mockup.getByRole('button', { name: /^Help:/ }));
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
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 5' }));
    expect(await card('When it is x')).toHaveTextContent(
      'Folded into: When it is kept',
    );
    expect(await card('When it is plain')).not.toHaveTextContent('Folded');
    expect(await card('When it is lost')).toHaveTextContent(
      'Folded into a way that was removed',
    );
  });

  it.each([
    [
      [1, 1, 1],
      'This week: 1 way became proven, 1 became doubtful, feedback came back on 1 way.',
    ],
    [
      [2, 3, 2],
      'This week: 2 ways became proven, 3 became doubtful, feedback came back on 2 ways.',
    ],
    [[1, 0, 0], 'This week: 1 way became proven.'],
    [[0, 1, 0], 'This week: 1 way became doubtful.'],
    [
      [0, 2, 1],
      'This week: 2 ways became doubtful, feedback came back on 1 way.',
    ],
    [[0, 0, 2], 'This week: feedback came back on 2 ways.'],
  ])('says what changed this week (%j)', async ([p, d, c], line) => {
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
    expect(await screen.findByText(line)).toBeInTheDocument();
    await userEvent.hover(
      screen.getByRole('button', { name: `Help: ${line}` }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^Proven and doubtful follow how tasks ended\. Feedback came back means a reviewer asked again for something a way already says\.$/,
    );
  });

  it('says nothing of a week in which nothing changed', async () => {
    setup();
    await section('Pinned · 1');
    expect(screen.queryByText(/This week/)).toBeNull();
  });

  it('asks only for newer skills when the brain does not know ways', async () => {
    const { count } = setup(view({ ready: false, ways: [] }));
    expect(
      await screen.findByText(
        "Update this brain's skills to learn ways of working.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(count('brain:ways:survey')).toBe(0);
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(onUpdateSkills).toHaveBeenCalled();
  });

  it('says what a way is when the brain has none', async () => {
    setup(view({ ways: [] }));
    expect(await screen.findByText(/A way of working is/)).toBeInTheDocument();
    await section('Train on the sessions on this computer');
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
    await section('Pinned · 1');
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
        '42 tasks in 118 sessions, back to 24 November. Claude Code keeps sessions for about 30 days.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Reading task 1 of 42')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Train on the sessions on this computer',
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
        '1 task in 1 session, back to 24 November. Claude Code keeps sessions for 90 days.',
      ),
    ).toBeInTheDocument();
  });

  it('has nothing to start when everything was read', async () => {
    setup(view(), {
      'brain:ways:survey': () =>
        survey({ work: 0, from: null, alreadyRead: 7 }),
    });
    expect(
      await screen.findByText(
        /Nothing new to read: 7 tasks were read before\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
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
    await section('Pinned · 1');
    await act(async () => answer(survey()));
    await screen.findByText(/^42 tasks/);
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
    await screen.findByText(/^42 tasks/);
    expect(count('brain:ways:survey')).toBe(1);
  });

  it('keeps what it said of the sessions while it looks again', async () => {
    let asks = 0;
    const { rerender } = setup(view(), {
      'brain:ways:survey': () =>
        ++asks === 1 ? survey() : new Promise<TrainingSurvey>(() => undefined),
    });
    await screen.findByText(/^42 tasks/);
    rerender(<Host shown={false} />);
    rerender(<Host shown />);
    await waitFor(() => expect(asks).toBe(2));
    expect(screen.getByText(/^42 tasks/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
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
    await screen.findByRole('heading', { name: 'Waits for your look' });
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
    await section('Pinned · 1');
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
    await screen.findByText(/^42 tasks/);
    expect(s.args('brain:ways:stop')).toEqual(['b1']);
  });

  it('puts what was learned in the brain after a look, without what was unticked', async () => {
    const s = setup(STAGED, {
      'brain:ways:accept': () => {
        s.now.view = view();
        return { ways: 2, changes: 0, left: 0 };
      },
    });
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const b of boxes) {
      expect(b).not.toBeChecked();
      await userEvent.click(b);
    }
    const b = screen.getByRole('checkbox', { name: /When it is b/ });
    expect(b.closest('li')).toHaveTextContent('Do b.');
    expect(b.closest('li')).toHaveTextContent('Login page');
    await userEvent.click(b);
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    await section('Pinned · 1');
    expect(s.args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'a' }, { id: 'c' }],
      ['b'],
    ]);
  });

  it('shows what waits while a training runs, a proposed change apart', async () => {
    const [first] = STAGED.staged;
    setup({
      ...STAGED,
      ways: [way('tidy')],
      training: { state: 'running', done: 1, of: 4, reason: null },
      staged: [
        {
          ...first,
          ways: [
            first.ways[0],
            { ...first.ways[1], known: 'wiki/way-tidy.md' },
          ],
        },
      ],
    });
    await screen.findByText('Reading task 2 of 4');
    expect(screen.getByRole('list', { name: 'New' })).toHaveTextContent(
      'When it is a',
    );
    expect(
      screen.getByRole('list', { name: 'Proposed changes' }),
    ).toHaveTextContent(
      /When it is tidy.*Do what tidy asks\..*When it is b.*Do b\./,
    );
    expect(screen.queryByText('Already in the brain, seen again')).toBeNull();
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
    });
  });

  it('has one row for a way that was found more than once, and one tick for all of it', async () => {
    const found = (id: string, known: string | null) => ({
      id,
      known,
      when: `it is ${id}`,
      ...steps(`Do ${id}.`),
    });
    const { args } = setup(
      view({
        ways: [way('tidy')],
        training: { state: 'idle', done: 3, of: 3, reason: null },
        staged: [
          {
            id: 's1',
            work: 'item-1',
            title: 'Login page',
            from: 'finish',
            ways: [
              found('a', null),
              { ...found('k', 'wiki/way-tidy.md'), steps: [] },
            ],
          },
          {
            id: 's2',
            work: 'item-2',
            title: 'Export to Excel',
            from: 'finish',
            ways: [
              found('b', 'staged:a'),
              { ...found('m', 'wiki/way-tidy.md'), steps: [] },
            ],
          },
          {
            id: 's3',
            work: 'item-3',
            title: 'Nightly import',
            from: 'finish',
            ways: [found('c', 'staged:b'), found('d', null)],
          },
        ],
      }),
      { 'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }) },
    );
    const a = await screen.findByRole('checkbox', { name: /When it is a/ });
    expect(a.closest('li')).toHaveTextContent(
      'Seen in 3 tasks: Login page, Export to Excel, Nightly import',
    );
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    // Only what was seen again starts ticked.
    expect(screen.getByText('1 of 3 ticked')).toBeInTheDocument();
    const again = screen.getByRole('list', {
      name: 'Already in the brain, seen again',
    });
    expect(within(again).getByRole('checkbox')).toBeChecked();
    expect(again).toHaveTextContent(
      'Seen in 2 tasks: Login page, Export to Excel',
    );
    expect(
      within(screen.getByRole('list', { name: 'New' })).getAllByRole(
        'checkbox',
      ),
    ).toHaveLength(2);
    await userEvent.click(a);
    await userEvent.click(
      screen.getByRole('checkbox', { name: /When it is d/ }),
    );
    expect(screen.getByText('3 of 3 ticked')).toBeInTheDocument();
    await userEvent.click(a);
    expect(screen.getByText('2 of 3 ticked')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    const [, keep, drop] = args('brain:ways:accept') as [
      string,
      { id: string }[],
      string[],
    ];
    expect(keep.map((k) => k.id).toSorted()).toEqual(['d', 'k', 'm']);
    expect(drop.toSorted()).toEqual(['a', 'b', 'c']);
  });

  it('does not ask about a way that was removed, and drops it with the rest', async () => {
    const found = (id: string, known: string | null) => ({
      id,
      known,
      when: `it is ${id}`,
      ...steps(`Do ${id}.`),
    });
    const { args } = setup(
      view({
        ways: [way('gone', { state: 'removed' })],
        training: { state: 'idle', done: 1, of: 1, reason: null },
        staged: [
          {
            id: 's1',
            work: 'item-1',
            title: 'Login page',
            from: 'finish',
            ways: [found('a', null), found('g', 'wiki/way-gone.md')],
          },
        ],
      }),
      { 'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }) },
    );
    expect(await screen.findByText('0 of 1 ticked')).toBeInTheDocument();
    // Nothing to press yet: what goes along with the rest is not shown.
    expect(screen.queryByRole('button', { name: /brain$|out$/ })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    expect(args('brain:ways:accept')).toEqual(['b1', [{ id: 'a' }], ['g']]);
  });

  it('keeps the list and the ticks when it could not be added', async () => {
    setup(STAGED, {
      'brain:ways:accept': () => {
        throw new Error('The brain is busy.');
      },
    });
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /When it is b/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy.',
    );
    expect(
      screen.getByRole('checkbox', { name: /When it is b/ }),
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: /When it is a/ }),
    ).not.toBeChecked();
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
      "This step uses something outside the project's repositories. A bot leaves it out and says so.",
    );
  });

  it('leaves a backtick without its pair as it is', async () => {
    setup(view({ ways: [way('x', { ...steps('Run `one` and `two.') })] }));
    const li = (await card('When it is x')).querySelector('ol > li')!;
    expect(li).toHaveTextContent('Run one and `two.');
    expect(li.querySelectorAll('code')).toHaveLength(1);
  });

  it('says of a way that does not read as steps that bots do not get it', async () => {
    setup(view({ ways: [way('x', { loose: true }), way('y')] }));
    const said =
      'This page is not written as numbered steps, so bots do not get it. Open Change and save it to put that right.';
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

describe('BrainWays: the look', () => {
  /** Two changes of the invoice way, and a new way that was found twice. */
  const LOOK = view({
    ways: [INVOICE],
    staged: [
      {
        id: 's1',
        work: 'item-1',
        title: 'Login page',
        from: 'finish',
        ways: [
          {
            id: 'n',
            known: null,
            when: 'the export of Acme is late',
            steps: [
              { do: 'Look at the queue.', needs: '`queue ls`', outside: true },
            ],
            ends: '',
          },
          {
            id: 'p',
            known: INVOICE.page,
            when: INVOICE.when,
            ...steps('Ask the billing team.'),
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
            id: 'n2',
            known: 'staged:n',
            when: 'other words',
            ...steps('Other.'),
          },
          {
            id: 'q',
            known: INVOICE.page,
            when: 'a total is wrong',
            ...steps('Ask first.'),
          },
        ],
      },
    ],
  });
  const HELD =
    'Only one change of a way is taken at a time. You are asked about this one after.';
  const WAITED = 'Waited for the change before it';
  /** What waits once more ways came in: the new one first, as main may list it. */
  const LATE: WaysView = {
    ...LOOK,
    staged: [
      {
        id: 's0',
        work: 'item-9',
        title: 'Late task',
        from: 'training',
        ways: [
          {
            id: 'late',
            known: null,
            when: 'it came in late',
            ...steps('Late.'),
          },
        ],
      },
      ...LOOK.staged,
    ],
  };
  const row = async (list: string, at = 0) =>
    within(
      (await screen.findByRole('list', { name: list })).children[
        at
      ] as HTMLElement,
    );

  const tick = async (list: string, at = 0) =>
    userEvent.click((await row(list, at)).getAllByRole('checkbox')[0]);
  /** The new way and the first change, read and ticked. */
  const tickBoth = async () => {
    await tick('New');
    await tick('Proposed changes');
    await screen.findByText('2 of 2 ticked');
  };

  it('starts with nothing ticked that has words of its own, and sends nothing of a row nobody touched', async () => {
    const s = setup(
      {
        ...LOOK,
        staged: [
          ...LOOK.staged,
          {
            id: 's3',
            work: 'item-3',
            title: 'Nightly import',
            from: 'finish',
            ways: [
              { id: 'k', known: INVOICE.page, when: '', steps: [], ends: '' },
            ],
          },
        ],
      },
      { 'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }) },
    );
    expect(await screen.findByText('1 of 4 ticked')).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('checkbox')
        .map((b) => (b as HTMLInputElement).checked),
    ).toEqual([false, false, false, true]);
    expect(screen.queryByText('New since you opened this')).toBeNull();
    expect(screen.queryByText(WAITED)).toBeNull();
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [{ id: 'k' }], []]);
  });

  it('says that it leaves out only what was marked', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 0, changes: 0, left: 0 }),
    });
    await tick('New');
    await tick('New');
    await click('Leave out what you marked');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [], ['n', 'n2']]);
  });

  it('leaves a row out with its button, and takes that back', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }),
    });
    const heading = 'When the export of Acme is late';
    const out = await screen.findByRole('button', {
      name: `Leave out ${heading}`,
    });
    out.focus();
    await userEvent.keyboard('{Enter}');
    const r = await row('New');
    expect(r.getByText('Left out')).toHaveClass('muted');
    expect(r.getByRole('checkbox')).not.toBeChecked();
    // The keyboard stays where it was.
    const undo = r.getByRole('button', { name: `Undo ${heading}` });
    expect(undo).toHaveFocus();
    await screen.findByRole('button', { name: 'Leave out what you marked' });
    // Untouched again: there is nothing to send.
    await userEvent.keyboard('{Enter}');
    expect(r.queryByText('Left out')).toBeNull();
    expect(screen.queryByRole('button', { name: /brain$|marked$/ })).toBeNull();
    await userEvent.click(out);
    await tick('Proposed changes');
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'p' }],
      ['n', 'n2'],
    ]);
  });

  it('leaves out a change that waits for another, whatever becomes of that one', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 0, changes: 1, left: 0 }),
    });
    await tick('Proposed changes');
    const second = await row('Proposed changes', 1);
    await userEvent.click(second.getByRole('button', { name: /^Leave out/ }));
    await tick('Proposed changes');
    await tick('Proposed changes');
    expect(second.getByRole('button', { name: /^Undo/ })).toBeInTheDocument();
    // Ticked beside the first, it only waits again, and never goes in by itself.
    await tick('Proposed changes', 1);
    expect(second.getByRole('checkbox')).toBeDisabled();
    await tick('Proposed changes');
    expect(second.getByRole('checkbox')).not.toBeChecked();
    await userEvent.click(second.getByRole('button', { name: /^Leave out/ }));
    await tick('Proposed changes');
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [{ id: 'p' }], ['q']]);
  });

  it('has no such button for a way that was only seen again', async () => {
    setup({
      ...LOOK,
      staged: [
        {
          ...LOOK.staged[0],
          ways: [
            { id: 'k', known: INVOICE.page, when: '', steps: [], ends: '' },
          ],
        },
      ],
    });
    await row('Already in the brain, seen again');
    expect(screen.queryByRole('button', { name: /^Leave out/ })).toBeNull();
  });

  it('says what to check, and shows a new way with its steps', async () => {
    setup(LOOK);
    await section('Waits for your look');
    expect(
      screen.getByText(
        'Read each way and tick the ones to keep. Check that no step names a customer, a person or a real record: what you tick is shared with everyone who uses this brain. A way from a review comes from what a colleague wrote on a pull request.',
      ),
    ).toBeInTheDocument();
    const r = await row('New');
    expect(r.getByText('Look at the queue.')).toBeInTheDocument();
    expect(r.getByText('queue ls').tagName).toBe('CODE');
    expect(r.getByText('Reaches another system')).toBeInTheDocument();
    expect(
      r.getByText('Seen in 2 tasks: Login page, Export to Excel'),
    ).toBeInTheDocument();
  });

  it('shows a change beside the way as the brain has it, and that another waits', async () => {
    setup(LOOK);
    await tick('Proposed changes');
    const first = await row('Proposed changes');
    expect(
      first.getByRole('group', { name: 'As the brain has it' }),
    ).toHaveTextContent('Write a test.');
    const proposed = first.getByRole('group', { name: 'As proposed' });
    expect(proposed).toHaveTextContent('Ask the billing team.');
    expect(proposed).toHaveTextContent('It no longer says how it ends well.');
    // The when shows again only where it changes too.
    expect(proposed).not.toHaveTextContent('When a total');
    const second = await row('Proposed changes', 1);
    expect(
      second.getByRole('group', { name: 'As proposed' }),
    ).toHaveTextContent('When a total is wrong');
    expect(first.queryByText(HELD)).toBeNull();
    expect(second.getByText(HELD)).toBeInTheDocument();
    expect(second.getByRole('checkbox')).toBeDisabled();
    expect(second.getByRole('checkbox')).not.toBeChecked();
    expect(second.getByRole('checkbox')).toHaveAccessibleDescription(HELD);
  });

  it("sends the words a person made of it, with the way's own id", async () => {
    const { args, tracked } = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 1, changes: 1, left: 0 }),
    });
    const r = await row('New');
    await userEvent.click(r.getByRole('button', { name: 'Change the words' }));
    expect(box('When')).toHaveFocus();
    fireEvent.change(box('When'), { target: { value: 'an export is late' } });
    await click('Done');
    expect(
      r.getByRole('checkbox', { name: 'When an export is late' }),
    ).toBeChecked();
    expect(r.getByRole('button', { name: 'Change the words' })).toHaveFocus();
    await tick('Proposed changes');
    await click('Add to the brain');
    expect(args('brain:ways:accept')).toEqual([
      'b1',
      [
        {
          id: 'n',
          way: {
            when: 'an export is late',
            steps: LOOK.staged[0].ways[0].steps,
            ends: '',
          },
        },
        { id: 'n2' },
        { id: 'p' },
      ],
      [],
    ]);
    const said = JSON.stringify(tracked);
    expect(said).toContain('"ways-look-edit"');
    expect(said).not.toContain('export is late');
  });

  it('sends what stands in an open form, never the words from before', async () => {
    const { args, count } = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 1, changes: 1, left: 0 }),
    });
    await tickBoth();
    await userEvent.click(
      (await row('New')).getByRole('button', { name: 'Change the words' }),
    );
    fireEvent.change(box('When'), { target: { value: '' } });
    await click('Add to the brain');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Say when it applies. Or untick it.',
    );
    expect(count('brain:ways:accept')).toBe(0);
    fireEvent.change(box('When'), { target: { value: 'an export is late' } });
    expect(screen.queryByRole('alert')).toBeNull();
    await click('Add to the brain');
    expect(args('brain:ways:accept')?.[1]).toMatchObject([
      { id: 'n', way: { when: 'an export is late' } },
      { id: 'n2' },
      { id: 'p' },
    ]);
  });

  it('keeps the words being typed when the brain changes', async () => {
    const { emit, count } = setup(LOOK);
    await userEvent.click(
      (await row('New')).getByRole('button', { name: 'Change the words' }),
    );
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    const reads = count('brain:ways:view');
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(count('brain:ways:view')).toBe(reads + 1));
    expect(box('Step 1: what to do')).toHaveValue('Mine.');
    await click('Cancel');
    expect(screen.getByText('Look at the queue.')).toBeInTheDocument();
  });

  it('says what still waits, in rows, until none of it is listed', async () => {
    const [first, second] = LOOK.staged;
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        s.now.view = {
          ...LOOK,
          staged: [{ ...first, ways: [first.ways[0]] }, second],
        };
        // The new way and the one that repeats it.
        return { ways: 0, changes: 1, left: 2 };
      },
    });
    await tickBoth();
    await click('Add to the brain');
    expect(
      await screen.findByText('1 way still waits: try again.'),
    ).toBeInTheDocument();
    s.now.view = { ...LOOK, staged: [{ ...second, ways: [second.ways[1]] }] };
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(screen.queryByText(/still wait/)).toBeNull());
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('says so too when main does not list what waits, and lets go of the keyboard', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        s.now.view = view({ ways: [] });
        return { ways: 1, changes: 0, left: 2 };
      },
    });
    await tickBoth();
    await click('Add to the brain');
    expect(
      await screen.findByText(/^2 ways still wait: the page in the brain/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Waits for your look')).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Ways of working' }),
      ).toHaveFocus(),
    );
  });

  it('takes one change of a way at a time, and never the next by itself', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        s.now.view = {
          ...LOOK,
          staged: [{ ...LOOK.staged[1], ways: [LOOK.staged[1].ways[1]] }],
        };
        return { ways: 1, changes: 1, left: 0 };
      },
    });
    await tickBoth();
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'n' }, { id: 'n2' }, { id: 'p' }],
      [],
    ]);
    expect(await screen.findByText('0 of 1 ticked')).toBeInTheDocument();
    const next = (await row('Proposed changes')).getByRole('checkbox');
    expect(next).toBeEnabled();
    expect(next).not.toBeChecked();
    expect(screen.queryByText(HELD)).toBeNull();
    expect(screen.queryByText(/still wait/)).toBeNull();
    expect(screen.getByText(WAITED)).toBeInTheDocument();
    // There is nothing to press again: only a tick or an untick decides about it.
    expect(screen.queryByRole('button', { name: /brain$|out$/ })).toBeNull();
    await userEvent.click(next);
    expect(screen.queryByText(WAITED)).toBeNull();
    await userEvent.click(next);
    await click('Leave all of them out');
    const calls = s.calls.filter((c) => c.channel === 'brain:ways:accept');
    expect(calls[1].args).toEqual(['b1', [], ['q']]);
  });

  it('neither keeps nor drops a change that waited when Add is pressed again', async () => {
    const [first, second] = LOOK.staged;
    const s = setup(LOOK, {
      'brain:ways:accept': () => {
        // The new way could not be added, so there is something to press again for.
        s.now.view = {
          ...LOOK,
          staged: [{ ...first, ways: [first.ways[0]] }, second],
        };
        return { ways: 0, changes: 1, left: 2 };
      },
    });
    await tickBoth();
    await click('Add to the brain');
    await screen.findByText(WAITED);
    await click('Add to the brain');
    // Also when the rest is left out.
    await userEvent.click((await row('New')).getByRole('checkbox'));
    await click('Leave out what you marked');
    const calls = s.calls.filter((c) => c.channel === 'brain:ways:accept');
    expect(calls.slice(1).map((c) => c.args)).toEqual([
      ['b1', [{ id: 'n' }, { id: 'n2' }], []],
      ['b1', [], ['n', 'n2']],
    ]);
  });

  it('lets a person take the second change instead of the first', async () => {
    const { args } = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 0, changes: 1, left: 0 }),
    });
    const first = (await row('Proposed changes')).getByRole('checkbox');
    const second = (await row('Proposed changes', 1)).getByRole('checkbox');
    await tick('New');
    // Neither waits for the other before one is ticked.
    expect(second).toBeEnabled();
    await userEvent.click(first);
    expect(second).toBeDisabled();
    await userEvent.click(first);
    expect(second).toBeEnabled();
    expect(second).not.toBeChecked();
    await userEvent.click(second);
    // The first one again: the second waits for its turn, and is not ticked when it comes.
    await userEvent.click(first);
    expect(second).toBeDisabled();
    await userEvent.click(first);
    expect(second).not.toBeChecked();
    await userEvent.click(second);
    await click('Add to the brain');
    expect(args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'n' }, { id: 'n2' }, { id: 'q' }],
      ['p'],
    ]);
  });

  it('neither sends nor drops a way that came in during the look', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 1, changes: 1, left: 0 }),
    });
    await tickBoth();
    s.now.view = LATE;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    expect(await screen.findByText('2 of 3 ticked')).toBeInTheDocument();
    const late = await row('New');
    expect(late.getByRole('checkbox')).not.toBeChecked();
    expect(late.getByText('New since you opened this')).toBeInTheDocument();
    expect(screen.getAllByText('New since you opened this')).toHaveLength(1);
    expect(
      screen.getByText(
        '1 way came in since you opened this. It stays here until you tick it or leave it out.',
      ),
    ).toBeInTheDocument();
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'n' }, { id: 'n2' }, { id: 'p' }],
      [],
    ]);
  });

  it('takes a way that came in once it was ticked, without its mark', async () => {
    const s = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 1, changes: 1, left: 0 }),
    });
    await tickBoth();
    s.now.view = LATE;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await screen.findByText('New since you opened this');
    const box = (await row('New')).getByRole('checkbox');
    await userEvent.click(box);
    expect(screen.queryByText('New since you opened this')).toBeNull();
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')?.[1]).toContainEqual({ id: 'late' });
    // Touched and left unticked, it is dropped like any other.
    await userEvent.click(box);
    await click('Add to the brain');
    const calls = s.calls.filter((c) => c.channel === 'brain:ways:accept');
    expect(calls[1].args[2]).toEqual(['late']);
  });

  it('does not call new what came in before the tab was first shown', async () => {
    const s = setup(view());
    await section('Pinned · 1');
    s.rerender(<Host shown={false} />);
    s.now.view = LOOK;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await screen.findByRole('checkbox', { name: /late/, hidden: true });
    s.rerender(<Host shown />);
    expect(await screen.findByText('0 of 3 ticked')).toBeInTheDocument();
    expect(screen.queryByText('New since you opened this')).toBeNull();
  });

  /** One proposed change of the invoice way, to these steps. */
  const proposing = (to: WayRow['steps']): WaysView => ({
    ...LOOK,
    staged: [
      {
        ...LOOK.staged[0],
        ways: [{ ...LOOK.staged[0].ways[1], steps: to, ends: INVOICE.ends }],
      },
    ],
  });
  const columns = async () => {
    const r = await row('Proposed changes');
    return ['As the brain has it', 'As proposed'].map((name) =>
      within(within(r.getByRole('group', { name })).getByRole('list'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    );
  };

  it('marks what differs in a proposed change', async () => {
    setup(
      view(
        proposing([
          { ...INVOICE.steps[0], needs: 'Another sign-in.' },
          INVOICE.steps[1],
          { do: 'Tell the reporter.', needs: '', outside: false },
        ]),
      ),
    );
    const [now, then] = await columns();
    expect(now.map((t) => /Left out/.test(t))).toEqual([false, false, true]);
    expect(then.map((t) => /Changed|New/.exec(t)?.[0])).toEqual([
      'Changed',
      undefined,
      'New',
    ]);
    expect(screen.queryByText(/another order/)).toBeNull();
  });

  it('says so when only the order of the steps differs', async () => {
    setup(view(proposing(INVOICE.steps.toReversed())));
    const all = (await columns()).flat().join();
    expect(all).not.toMatch(/Left out|Changed|New/);
    expect(
      screen.getByText('The same steps, in another order.'),
    ).toBeInTheDocument();
  });

  it('sends a proposed change as edited, and drops an edited one that is unticked', async () => {
    const { args, count, emit } = setup(LOOK, {
      'brain:ways:accept': () => ({ ways: 0, changes: 1, left: 0 }),
    });
    const edit = async (list: string, what: string) => {
      const r = await row(list);
      await userEvent.click(
        r.getByRole('button', { name: 'Change the words' }),
      );
      fireEvent.change(box('Step 1: what to do'), { target: { value: what } });
      await click('Done');
    };
    await edit('New', 'Look twice.');
    await edit('Proposed changes', 'Ask the team.');
    // What was made of them stands when the brain changes.
    const reads = count('brain:ways:view');
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(count('brain:ways:view')).toBe(reads + 1));
    expect(screen.getByText('Look twice.')).toBeInTheDocument();
    expect(screen.getByText('Ask the team.')).toBeInTheDocument();
    await userEvent.click((await row('New')).getByRole('checkbox'));
    await click('Add to the brain');
    expect(args('brain:ways:accept')).toEqual([
      'b1',
      [{ id: 'p', way: { when: INVOICE.when, ...steps('Ask the team.') } }],
      ['n', 'n2'],
    ]);
  });

  it('names a form by the way it changes', async () => {
    setup(LOOK);
    await userEvent.click(
      (await row('New')).getByRole('button', { name: 'Change the words' }),
    );
    expect(
      screen.getByRole('form', { name: 'When the export of Acme is late' }),
    ).toBeInTheDocument();
    await press('When a total on an invoice is wrong', 'Change');
    expect(
      screen.getByRole('form', {
        name: 'When a total on an invoice is wrong',
      }),
    ).toBeInTheDocument();
  });

  it('shows code in the line that says what a way lacks', async () => {
    const [first] = LOOK.staged;
    setup({
      ...LOOK,
      staged: [
        { ...first, ways: [{ ...first.ways[0], when: 'run `npm test`' }] },
      ],
    });
    await tick('New');
    await userEvent.click(
      (await row('New')).getByRole('button', { name: 'Change the words' }),
    );
    await click('Remove step 1');
    await click('Add to the brain');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      'When run npm test: A way needs at least one step. Or untick it.',
    );
    expect(within(alert).getByText('npm test').tagName).toBe('CODE');
  });

  it('says what the ticked figure counts', async () => {
    setup(LOOK);
    await userEvent.hover(
      await screen.findByRole('button', { name: 'Help: What is ticked' }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'How many of the ways listed here go into the brain. A way found in more than one task counts once. A change that you are asked about after another is not counted, nor is a row that is no longer possible.A way you leave out is gone for good. Shellie will not propose a way for the same situation again on this computer. One you have not touched stays here.',
    );
  });

  /** The look with a way that came in during it. */
  const withLate = async (over: FakeHandlers = {}) => {
    const s = setup(LOOK, over);
    await tickBoth();
    s.now.view = LATE;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await screen.findByText('New since you opened this');
    return s;
  };
  const accepts = (s: ReturnType<typeof setup>) =>
    s.calls.filter((c) => c.channel === 'brain:ways:accept').map((c) => c.args);

  it('has no button to press again when only a way that came in is left', async () => {
    const s = await withLate({
      'brain:ways:accept': () => {
        s.now.view = { ...LATE, staged: [LATE.staged[0]] };
        return { ways: 1, changes: 1, left: 0 };
      },
    });
    await click('Add to the brain');
    expect(await screen.findByText('0 of 1 ticked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /brain$|out$/ })).toBeNull();
    expect(screen.getByText(/^1 way came in since/)).toBeInTheDocument();
    // The button that had the keyboard is gone.
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Waits for your look' }),
      ).toHaveFocus(),
    );
    // Ticked and unticked, a person said it: now it can be left out.
    const late = (await row('New')).getByRole('checkbox');
    await userEvent.click(late);
    await userEvent.click(late);
    await click('Leave all of them out');
    expect(accepts(s)[1]).toEqual(['b1', [], ['late']]);
  });

  it('is as it was after another screen: ticks, late ways and words', async () => {
    const s = await withLate();
    const edit = async (at: number, what: string) => {
      await userEvent.click(
        (await row('New', at)).getByRole('button', {
          name: 'Change the words',
        }),
      );
      fireEvent.change(box('Step 1: what to do'), { target: { value: what } });
    };
    await edit(1, 'Kept.');
    await click('Done');
    await userEvent.click((await row('New', 1)).getByRole('checkbox'));
    await edit(1, 'Being typed.');
    s.unmount();
    render(<Host shown />);
    expect(await screen.findByText('1 of 3 ticked')).toBeInTheDocument();
    const late = await row('New');
    expect(late.getByRole('checkbox')).not.toBeChecked();
    expect(late.getByText('New since you opened this')).toBeInTheDocument();
    // The first box is the row's tick; the others are in its open form.
    expect((await row('New', 1)).getAllByRole('checkbox')[0]).not.toBeChecked();
    expect(box('Step 1: what to do')).toHaveValue('Being typed.');
    await click('Cancel');
    expect(screen.getByText('Kept.')).toBeInTheDocument();
  });

  it('keeps what a person said of a row that is not listed for a moment', async () => {
    const [first] = LOOK.staged;
    const only: WaysView = {
      ...LOOK,
      staged: [{ ...first, ways: [first.ways[0]] }],
    };
    const s = setup(only, {
      'brain:ways:accept': () => ({ ways: 0, changes: 0, left: 0 }),
    });
    const flicker = async () => {
      s.now.view = view({ ways: [INVOICE] });
      act(() => s.emit('brain:changed', { brainId: 'b1' }));
      await waitFor(() =>
        expect(screen.queryByText('Waits for your look')).toBeNull(),
      );
      s.now.view = only;
      act(() => s.emit('brain:changed', { brainId: 'b1' }));
      return (await row('New')).getByRole('checkbox');
    };
    // Its own words stay with the tick: else Add would send those from before.
    await userEvent.click(
      (await row('New')).getByRole('button', { name: 'Change the words' }),
    );
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    await click('Done');
    expect(await flicker()).toBeChecked();
    expect(screen.getByText('Mine.')).toBeInTheDocument();
    await tick('New');
    expect(await flicker()).not.toBeChecked();
    expect(screen.queryByText('New since you opened this')).toBeNull();
    // Unticked, not untouched: it can be left out.
    await click('Leave all of them out');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [], ['n']]);
  });

  it('forgets a row that is no longer among those listed, sent or not', async () => {
    const s = setup(LOOK);
    await tick('New');
    // Taken in another window: only the changes are left.
    const [first, second] = LOOK.staged;
    s.now.view = {
      ...LOOK,
      staged: [
        { ...first, ways: [first.ways[1]] },
        { ...second, ways: [second.ways[1]] },
      ],
    };
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'New' })).toBeNull(),
    );
    s.now.view = LOOK;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    expect((await row('New')).getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByText('New since you opened this')).toBeInTheDocument();
  });

  it('forgets a row once it was sent: the page seen again later is asked about anew', async () => {
    const again: WaysView = {
      ...LOOK,
      staged: [
        {
          ...LOOK.staged[0],
          ways: [
            { id: 'k', known: INVOICE.page, when: '', steps: [], ends: '' },
          ],
        },
      ],
    };
    const s = setup(again, {
      'brain:ways:accept': () => {
        s.now.view = view({ ways: [INVOICE] });
        return { ways: 0, changes: 0, left: 0 };
      },
    });
    const name = 'Already in the brain, seen again';
    await tick(name);
    await click('Leave all of them out');
    await waitFor(() =>
      expect(screen.queryByText('Waits for your look')).toBeNull(),
    );
    s.now.view = again;
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    expect(await screen.findByText('1 of 1 ticked')).toBeInTheDocument();
    expect(screen.queryByText('New since you opened this')).toBeNull();
  });

  it('keeps a way that came in late while its words are open, and ticks it on Done', async () => {
    const s = await withLate({
      'brain:ways:accept': () => ({ ways: 1, changes: 1, left: 0 }),
    });
    const open = async () =>
      userEvent.click(
        (await row('New')).getByRole('button', { name: 'Change the words' }),
      );
    await open();
    expect(screen.getByText('New since you opened this')).toBeInTheDocument();
    await click('Cancel');
    await click('Add to the brain');
    const sent = () => JSON.stringify(accepts(s).at(-1));
    expect(sent()).not.toContain('late');
    await open();
    fireEvent.change(box('Step 1: what to do'), { target: { value: 'Mine.' } });
    await click('Done');
    expect((await row('New')).getByRole('checkbox')).toBeChecked();
    expect(screen.queryByText('New since you opened this')).toBeNull();
    await click('Add to the brain');
    expect(accepts(s).at(-1)?.[1]).toContainEqual({
      id: 'late',
      way: { when: 'it came in late', ...steps('Mine.') },
    });
  });

  /** The weekly look proposes to make one way of the invoice way and two others. */
  const MERGE = view({
    ways: [
      INVOICE,
      way('dispute', { record: record(2, { good: 1, mixed: 1 }) }),
      way('refund'),
    ],
    staged: [
      {
        id: 'w',
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        from: 'reflect',
        ways: [
          {
            id: 'm',
            known: INVOICE.page,
            when: INVOICE.when,
            steps: [],
            ends: '',
            merge: {
              keep: INVOICE.page,
              drop: ['wiki/way-dispute.md', 'wiki/way-refund.md'],
            },
          },
        ],
      },
    ],
  });
  const again = (page: string) => ({
    id: 's9',
    work: 'item-9',
    title: 'Nightly import',
    from: 'finish' as const,
    ways: [{ id: 'k', known: page, when: '', steps: [], ends: '' }],
  });
  const ONE_WAY = 'Make one way of these';

  it('lists the groups in order, each with its rows', async () => {
    setup({
      ...LOOK,
      ways: MERGE.ways,
      staged: [again(INVOICE.page), ...MERGE.staged, ...LOOK.staged],
    });
    const look = within(await section('Waits for your look'));
    expect(
      look.getAllByRole('heading', { level: 3 }).map((h) => h.textContent),
    ).toEqual([
      'New',
      'Proposed changes',
      ONE_WAY,
      'Already in the brain, seen again',
    ]);
  });

  it('shows what one way would be made of', async () => {
    setup(MERGE);
    const r = await row(ONE_WAY);
    expect(
      r.getByRole('checkbox', { name: `When ${INVOICE.when}` }),
    ).not.toBeChecked();
    expect(r.getByText('Write a test.')).toBeInTheDocument();
    expect(r.getByText('Would be folded into it:')).toBeInTheDocument();
    const other = r.getByRole('listitem', { name: 'When it is dispute' });
    expect(other).toHaveTextContent(
      'Used in 2 tasks: 1 accepted as it was, 1 after changes.',
    );
    expect(
      r.getByRole('listitem', { name: 'When it is refund' }),
    ).toHaveTextContent('Not used in a task yet.');
    const steps = within(other).getByText('Do what dispute asks.');
    expect(steps).not.toBeVisible();
    await userEvent.click(within(other).getByText('Show steps'));
    expect(steps).toBeVisible();
    expect(r.getByText('From the weekly look at the ways')).toBeInTheDocument();
    expect(r.queryByText(/^Seen in/)).toBeNull();
    expect(r.queryByRole('button', { name: 'Change the words' })).toBeNull();
    await userEvent.hover(
      screen.getByRole('button', { name: `Help: ${ONE_WAY}` }),
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /^The other ways are kept as removed pages\. What was seen and used of them counts for the way that stays\. You can put one back from Removed\.$/,
    );
  });

  it('never merges what nobody ticked', async () => {
    const s = setup(
      { ...MERGE, staged: [...MERGE.staged, again(INVOICE.page)] },
      { 'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }) },
    );
    expect(await screen.findByText('1 of 2 ticked')).toBeInTheDocument();
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [{ id: 'k' }], []]);
  });

  it('merges what was ticked, and leaves out what was left out', async () => {
    const s = setup(MERGE, {
      'brain:ways:accept': () => ({ ways: 0, changes: 1, left: 0 }),
    });
    await row(ONE_WAY);
    expect(screen.queryByRole('button', { name: /brain$|out$/ })).toBeNull();
    await tick(ONE_WAY);
    await click('Add to the brain');
    expect(accepts(s).at(-1)).toEqual(['b1', [{ id: 'm' }], []]);
    await userEvent.click(
      (await row(ONE_WAY)).getByRole('button', { name: /^Leave out/ }),
    );
    await click('Leave all of them out');
    expect(accepts(s).at(-1)).toEqual(['b1', [], ['m']]);
  });

  it('says that a merge is no longer possible, which can only be left out', async () => {
    const s = setup(MERGE, {
      'brain:ways:accept': () => ({ ways: 0, changes: 0, left: 0 }),
    });
    await row(ONE_WAY);
    await tick(ONE_WAY);
    s.now.view = {
      ...MERGE,
      ways: MERGE.ways.map((w) =>
        w.page === 'wiki/way-refund.md' ? { ...w, state: 'removed' } : w,
      ),
    };
    act(() => s.emit('brain:changed', { brainId: 'b1' }));
    await screen.findByText('No longer possible');
    const r = await row(ONE_WAY);
    expect(r.getByRole('checkbox')).toBeDisabled();
    expect(r.getByRole('checkbox')).not.toBeChecked();
    expect(screen.queryByText(/ticked$/)).toBeNull();
    expect(screen.queryByRole('button', { name: /brain$|out$/ })).toBeNull();
    await userEvent.click(r.getByRole('button', { name: /^Leave out/ }));
    await click('Leave all of them out');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [], ['m']]);
  });

  it('does not come back ticked when a merge is possible once more', async () => {
    const s = setup(MERGE);
    await row(ONE_WAY);
    await tick(ONE_WAY);
    expect(await screen.findByText('1 of 1 ticked')).toBeInTheDocument();
    const show = (now: WaysView) => {
      s.now.view = now;
      act(() => s.emit('brain:changed', { brainId: 'b1' }));
    };
    show({
      ...MERGE,
      ways: MERGE.ways.map((w) =>
        w.page === 'wiki/way-refund.md' ? { ...w, state: 'removed' } : w,
      ),
    });
    await screen.findByText('No longer possible');
    show(MERGE);
    expect(await screen.findByText('0 of 1 ticked')).toBeInTheDocument();
    expect((await row(ONE_WAY)).getByRole('checkbox')).not.toBeChecked();
    expect(screen.queryByText(/came in since/)).toBeNull();
  });

  it('says that a change was for a way that has since been folded, and shows a sighting under the way it went into', async () => {
    const s = setup(
      {
        ...LOOK,
        ways: [
          { ...INVOICE, state: 'removed', into: 'wiki/way-kept.md' },
          way('kept'),
        ],
        staged: [
          {
            ...LOOK.staged[0],
            ways: LOOK.staged[0].ways.filter((w) => w.id === 'p'),
          },
          again(INVOICE.page),
        ],
      },
      { 'brain:ways:accept': () => ({ ways: 1, changes: 0, left: 0 }) },
    );
    const seen = await row('Already in the brain, seen again');
    expect(
      seen.getByRole('checkbox', { name: 'When it is kept' }),
    ).toBeChecked();
    const r = await row('Proposed changes');
    expect(
      r.getByText(
        'This change was for a way that has since been folded into another.',
      ),
    ).toBeInTheDocument();
    expect(r.getByRole('checkbox')).toBeDisabled();
    expect(r.queryByRole('button', { name: 'Change the words' })).toBeNull();
    expect(r.queryByText('As proposed')).toBeNull();
    expect(screen.getByText('1 of 1 ticked')).toBeInTheDocument();
    await userEvent.click(r.getByRole('button', { name: /^Leave out/ }));
    await click('Add to the brain');
    expect(s.args('brain:ways:accept')).toEqual(['b1', [{ id: 'k' }], ['p']]);
  });

  it.each([
    [
      'person',
      "The agent's own route. You did not ask for it; its pull request was merged without a change asked. Read each step.",
    ],
    [
      'bot',
      "A bot's own route. Nobody asked for it; its pull request was merged without a change asked. Read each step.",
    ],
  ] as const)(
    "says of an own route of a %s's agent what it is, and takes it as any other",
    async (ownBy, line) => {
      const [first] = LOOK.staged;
      const s = setup({
        ...LOOK,
        staged: [
          {
            ...first,
            ways: [{ ...first.ways[0], own: true, ownBy }, first.ways[1]],
          },
        ],
      });
      const fresh = await row('New');
      const label = fresh.getByText(line);
      expect(label).not.toHaveClass('muted');
      expect(label).not.toHaveClass('small');
      expect(
        label.compareDocumentPosition(fresh.getAllByRole('list')[0]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect((await row('Proposed changes')).queryByText(line)).toBeNull();
      expect(fresh.getByRole('checkbox')).not.toBeChecked();
      expect(
        fresh.getByRole('button', { name: 'Change the words' }),
      ).toBeInTheDocument();
      await userEvent.click(fresh.getByRole('checkbox'));
      await click('Add to the brain');
      expect(s.args('brain:ways:accept')).toEqual([
        'b1',
        [{ id: first.ways[0].id }],
        [],
      ]);
    },
  );

  it('says of a way from a review, and of a sharper one, where it comes from', async () => {
    const [first] = LOOK.staged;
    setup({
      ...LOOK,
      staged: [
        { ...first, from: 'review', ways: [first.ways[0]] },
        {
          ...MERGE.staged[0],
          ways: [{ ...first.ways[1], when: 'a total on an invoice is wrong' }],
        },
      ],
    });
    const fresh = await row('New');
    expect(
      fresh.getByText('From the review of: Login page'),
    ).toBeInTheDocument();
    expect(fresh.queryByText(/^Seen in/)).toBeNull();
    const change = await row('Proposed changes');
    expect(
      change.getByText('From the weekly look at the ways'),
    ).toBeInTheDocument();
    expect(change.queryByText(/The weekly look at the ways/)).toBeNull();
    expect(
      change.getByRole('button', { name: 'Change the words' }),
    ).toBeInTheDocument();
  });
});
