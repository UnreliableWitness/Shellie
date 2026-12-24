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
import type { TrainingSurvey, WayRow, WaysView } from '../../../../shared/ways';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { BrainWays } from './BrainWays';
import { useWays } from './useWays';

const way = (page: string, over: Partial<WayRow> = {}): WayRow => ({
  page: `wiki/way-${page}.md`,
  title: `Title of ${page}`,
  when: `it is ${page}`,
  steps: [{ do: `Do what ${page} asks.`, needs: '', outside: false }],
  ends: '',
  state: 'trying',
  setByPerson: false,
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
          title: 'A',
          when: 'it is a',
          ...steps('Do a.'),
        },
        {
          id: 'b',
          known: null,
          title: 'B',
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
          title: 'C',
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
    const what = screen.getByRole('textbox', { name: 'What to do' });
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
    const what = screen.getByRole('textbox', { name: 'What to do' });
    await userEvent.clear(what);
    await userEvent.type(what, 'Mine');
    now.view = view({
      ways: WAYS.map((w) =>
        w.page === 'wiki/way-once.md' ? { ...w, state: 'pinned' } : w,
      ),
    });
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await section('Pinned · 2');
    const moved = screen.getByRole('textbox', { name: 'What to do' });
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
      'How many different tasks a person asked their agent for this in. Tasks of bots are not counted.',
    );
    expect(tip).toHaveTextContent('Login page');
    expect(tip).toHaveTextContent('Export to Excel');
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
    await screen.findByRole('button', { name: 'Add to the brain' });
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
    for (const b of boxes) expect(b).toBeChecked();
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
    ).toHaveTextContent('When it is b Do b.');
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
      title: id,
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
    expect(screen.getByText('3 of 3 ticked')).toBeInTheDocument();
    const again = screen.getByRole('list', {
      name: 'Already in the brain, seen again',
    });
    expect(within(again).getAllByRole('checkbox')).toHaveLength(1);
    expect(again).toHaveTextContent(
      'Seen in 2 tasks: Login page, Export to Excel',
    );
    expect(
      within(screen.getByRole('list', { name: 'New' })).getAllByRole(
        'checkbox',
      ),
    ).toHaveLength(2);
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
      title: id,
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
    expect(await screen.findByText('1 of 1 ticked')).toBeInTheDocument();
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
    ).not.toBeChecked();
  });
});
