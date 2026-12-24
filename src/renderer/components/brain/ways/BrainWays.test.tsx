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
  when: `When it is ${page}.`,
  do: `Do what ${page} asks.`,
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
    state: 'new',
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
const STAGED: WaysView = view({
  ways: [],
  training: { state: 'review', done: 2, of: 2, reason: null },
  staged: [
    {
      id: 's1',
      work: 'item-1',
      title: 'Login page',
      ways: [
        { id: 'a', known: null, title: 'A', when: 'When a.', do: 'Do a.' },
        { id: 'b', known: null, title: 'B', when: 'When b.', do: 'Do b.' },
      ],
    },
    {
      id: 's2',
      work: 'item-2',
      title: 'Export to Excel',
      ways: [
        { id: 'c', known: null, title: 'C', when: 'When c.', do: 'Do c.' },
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
      within(await section('Pinned · 1')).getByText('When it is tidy.'),
    ).toBeInTheDocument();
    expect(
      within(await section('Worth trying · 2')).getAllByRole('listitem', {
        name: /^Title of/,
      }),
    ).toHaveLength(2);
    expect(
      within(await section('Seen once · 1')).getByText('Do what once asks.'),
    ).toBeInTheDocument();
    await section('Removed · 1');
    expect(screen.queryByText('When it is gone.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    expect(screen.getByText('When it is gone.')).toBeInTheDocument();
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
    expect(await buttons('Title of tidy')).toEqual([
      'Unpin',
      'Change',
      'Remove',
    ]);
    expect(await buttons('Title of mockup')).toEqual([
      'Pin',
      'Change',
      'Remove',
    ]);
    expect(await buttons('Title of once')).toEqual(['Pin', 'Change', 'Remove']);
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    expect(await buttons('Title of gone')).toEqual(['Put back']);
  });

  it('pins, unpins, removes and puts back', async () => {
    const { calls, tracked } = setup();
    await press('Title of mockup', 'Pin');
    await section('Pinned · 2');
    await press('Title of tidy', 'Unpin');
    await section('Pinned · 1');
    await userEvent.click(screen.getByRole('button', { name: 'Removed · 1' }));
    await press('Title of gone', 'Put back');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: /^Removed/ })).toBeNull(),
    );
    await press('Title of once', 'Remove');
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
    await press('Title of one', 'Remove');
    await section('Worth trying · 1');
    await waitFor(async () => expect(await card('Title of two')).toHaveFocus());
    await press('Title of two', 'Remove');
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
    await press('Title of mockup', 'Pin');
    expect(
      await within(await card('Title of mockup')).findByRole('alert'),
    ).toHaveTextContent('The brain is busy.');
  });

  it('changes the words of a way in place', async () => {
    const { args } = setup(view(), { 'brain:ways:save': () => undefined });
    await press('Title of mockup', 'Change');
    const when = screen.getByRole('textbox', { name: 'When' });
    expect(when).toHaveValue('When it is mockup.');
    expect(when).toHaveFocus();
    await userEvent.clear(when);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(when, 'A screen changes.');
    const what = screen.getByRole('textbox', { name: 'What to do' });
    fireEvent.change(what, { target: { value: 'Make a mockup first.' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(args('brain:ways:save')).toEqual([
      'b1',
      'wiki/way-mockup.md',
      { when: 'A screen changes.', do: 'Make a mockup first.' },
    ]);
    expect(
      within(await card('Title of mockup')).getByRole('button', {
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
    await press('Title of mockup', 'Change');
    const when = screen.getByRole('textbox', { name: 'When' });
    fireEvent.change(when, { target: { value: 'Mine.' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That page is gone.',
    );
    expect(when).toHaveValue('Mine.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says in how many tasks a way was seen, and which, behind the ?', async () => {
    setup();
    const mockup = within(await card('Title of mockup'));
    expect(mockup.getByText('Seen in 2 tasks')).toBeInTheDocument();
    expect(
      within(await card('Title of once')).getByText('Seen in 1 task'),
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
        return { ways: 2 };
      },
    });
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).toBeChecked();
    const b = screen.getByRole('checkbox', { name: /When b\./ });
    expect(b.closest('li')).toHaveTextContent('Do b.');
    expect(b.closest('li')).toHaveTextContent('Login page');
    await userEvent.click(b);
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    await section('Pinned · 1');
    expect(s.args('brain:ways:accept')).toEqual(['b1', ['a', 'c'], ['b']]);
  });

  it('keeps the list and the ticks when it could not be added', async () => {
    setup(STAGED, {
      'brain:ways:accept': () => {
        throw new Error('The brain is busy.');
      },
    });
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /When b\./ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy.',
    );
    expect(
      screen.getByRole('checkbox', { name: /When b\./ }),
    ).not.toBeChecked();
  });
});
