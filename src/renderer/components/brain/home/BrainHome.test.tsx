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
import type {
  BrainConflictRow,
  BrainSearchHit,
} from '../../../../shared/brain';
import type { BrainActivityEntry } from '../../../../shared/brainShare';
import { useStore } from '../../../store';
import { brainJob, brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { NO_CONFLICTS } from '../settle/useBrainConflicts';
import { BrainHome } from './BrainHome';
import {
  ANSWERED_ALREADY,
  type PageLinksView,
} from '../../../../shared/pageLinks';
import { usePageLinks } from './usePageLinks';
import { FakeScene, pagesOf, repo, row, SHOP } from './homeFixture';

const conflict: BrainConflictRow = {
  id: 'k1',
  kind: 'contradiction',
  page: 'wiki/returns.md',
  detail: '',
  at: '2026-12-01T10:00:00.000Z',
  conflict: {
    id: 'k1',
    question: 'How long can a customer return an order?',
    claims: {
      a: { page: 'wiki/returns.md', quote: '', source: null, date: null },
      b: { page: 'wiki/refunds.md', quote: '', source: null, date: null },
    },
    suggestion: null,
    reopens: null,
  },
};
const entry = (
  id: string,
  over: Partial<BrainActivityEntry> = {},
): BrainActivityEntry => ({
  id,
  at: '2026-12-20T10:00:00.000Z',
  who: 'Anna',
  me: false,
  kind: 'source',
  subject: `${id}.pdf`,
  pages: [],
  morePages: 0,
  ...over,
});
const NO_LINKS: PageLinksView = {
  ready: true,
  offer: null,
  running: null,
  runningElsewhere: false,
  last: null,
  unsure: [],
  reasons: {},
};
const healthy = brainView({ name: 'Shop', health: null });
const fns = {
  onOpenPage: vi.fn(),
  onRead: vi.fn(),
  onProject: vi.fn(),
  onOntology: vi.fn(),
  onWays: vi.fn(),
  onBots: vi.fn(),
  onSettle: vi.fn(),
  onAdd: vi.fn(),
  onHistory: vi.fn(),
  onTakeBack: vi.fn(),
  onTerminal: vi.fn(),
  onUpdateSkills: vi.fn(),
};
type Props = Partial<Parameters<typeof BrainHome>[0]>;

/** Home as the screen gives it: with the links it reads once for the brain. */
function WithLinks(props: Omit<Parameters<typeof BrainHome>[0], 'links'>) {
  const links = usePageLinks(props.brain.id, true);
  return <BrainHome {...props} links={links} />;
}

async function show(props: Props = {}, handlers: FakeHandlers = {}) {
  const api = installFakeApi({
    'brain:search': () => [],
    'brain:links:view': () => NO_LINKS,
    ...handlers,
  });
  const all: Omit<Parameters<typeof BrainHome>[0], 'links'> = {
    brain: healthy,
    pages: pagesOf(SHOP),
    conflicts: NO_CONFLICTS,
    ontologyWaits: false,
    waysWaiting: 0,
    keeper: { proposals: 0, questions: 0 },
    offersProject: false,
    activity: { entries: [], failed: false, reload: vi.fn() },
    fresh: new Set(),
    titles: new Map(),
    since: null,
    active: true,
    askFocus: 0,
    loadScene: FakeScene.load,
    ...fns,
  };
  const view = render(<WithLinks {...all} {...props} />);
  if (
    (props.pages ?? all.pages).loaded &&
    (props.pages ?? all.pages).rows.length
  )
    await waitFor(() => expect(FakeScene.last()?.sky).toBeTruthy());
  return {
    api,
    rerender: (next: Props) =>
      view.rerender(<WithLinks {...all} {...props} {...next} />),
  };
}
const box = () =>
  screen.getByRole('combobox', {
    name: 'What do you want to know about Shop?',
  });
const scene = () => FakeScene.last();
const card = (name: string) => screen.getByRole('button', { name });
const panel = () => screen.getByRole('region', { name: 'Chosen' });
const pickStar = (title: string) =>
  act(() => scene().handlers.onPick(scene().star(title)));

beforeEach(() => {
  FakeScene.made = [];
  for (const f of Object.values(fns)) f.mockClear();
  useStore.setState({
    notices: [],
    brainAsksByTask: {},
    brainAskThread: {},
    brainAskEarlier: [],
    askFocus: null,
  });
});

describe('BrainHome, the box', () => {
  it('finds pages while typing and lights their stars and cards', async () => {
    const hit: BrainSearchHit = {
      path: 'wiki/shipping.md',
      kind: 'page',
      title: 'Shipping',
      line: 4,
      text: 'A return goes by parcel',
      anchor: null,
    };
    const { api } = await show({}, { 'brain:search': () => [hit] });
    await userEvent.type(box(), 'r');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.type(box(), 'et');
    const list = screen.getByRole('listbox');
    expect(within(list).getAllByRole('option')[0]).toHaveTextContent(
      'ReturnsHow a customer sends something back',
    );
    await waitFor(() =>
      expect(scene().names(scene().focus!.matches!)).toEqual([
        'Returns',
        'Shipping',
      ]),
    );
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'ReturnsHow a customer sends something back',
      'ShippingA return goes by parcel',
      'Ask “ret”Shellie reads the pages and writes an answer',
    ]);
    expect(api.calls.some((c) => c.channel === 'brain:ask')).toBe(false);
    // The word is in no card.
    expect(card('web, we work on it')).toHaveClass('is-dim');
  });

  it('Enter on a word goes to the page whose title starts with it', async () => {
    const { api } = await show();
    await userEvent.type(box(), 'retu{Enter}');
    expect(
      within(panel()).getByRole('heading', { level: 2 }),
    ).toHaveTextContent('Returns');
    expect(box()).toHaveValue('');
    expect(api.calls.some((c) => c.channel === 'brain:ask')).toBe(false);
  });

  it('the box points at its list only while the list is there', async () => {
    await show();
    expect(box()).not.toHaveAttribute('aria-controls');
    await userEvent.type(box(), 'ret');
    expect(box()).toHaveAttribute(
      'aria-controls',
      screen.getByRole('listbox').id,
    );
    await userEvent.keyboard('{Escape}');
    expect(box()).not.toHaveAttribute('aria-controls');
  });

  it('Enter on one word that found nothing does nothing: one word never asks', async () => {
    const { api } = await show();
    await userEvent.type(box(), 'zebra{Enter}');
    expect(box()).toHaveValue('zebra');
    expect(screen.queryByRole('region', { name: 'Chosen' })).toBeNull();
    expect(api.calls.some((c) => c.channel === 'brain:ask')).toBe(false);
    // The Ask row still asks it.
    await userEvent.click(screen.getByRole('option', { name: /Ask “zebra”/ }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.channel === 'brain:ask')).toBe(true),
    );
  });

  it('Enter on a question asks it, and Home shows the answer view with a way back', async () => {
    const { api } = await show(
      {},
      { 'brain:ask': () => new Promise<never>(() => undefined) },
    );
    await userEvent.type(box(), 'returns?{Enter}');
    await waitFor(() =>
      expect(api.calls.find((c) => c.channel === 'brain:ask')?.args[2]).toBe(
        'returns?',
      ),
    );
    expect(scene().running).toBe(false);
    await userEvent.click(card('Back to Home'));
    expect(scene().running).toBe(true);
    // One at a time: the box says so and does not start another.
    expect(
      screen.getByText('Shellie is still working on your last question.'),
    ).toBeInTheDocument();
    await userEvent.type(box(), 'and refunds?{Enter}');
    expect(api.calls.filter((c) => c.channel === 'brain:ask')).toHaveLength(1);
    expect(box()).toHaveValue('and refunds?');
    expect(card('Ask')).toBeDisabled();
    await userEvent.click(card('See it'));
    expect(card('Back to Home')).toBeInTheDocument();
  });

  it('a new question from Home starts a thread of its own and keeps the earlier one', async () => {
    const answer = { ok: false as const, message: 'no agent', stopped: false };
    const { api } = await show({}, { 'brain:ask': () => answer as never });
    await userEvent.type(box(), 'first one?{Enter}');
    await waitFor(() =>
      expect(useStore.getState().brainAsksByTask['brain:b1']?.[0].status).toBe(
        'failed',
      ),
    );
    await userEvent.click(card('Back to Home'));
    await userEvent.type(box(), 'second one?{Enter}');
    await waitFor(() =>
      expect(api.calls.filter((c) => c.channel === 'brain:ask')).toHaveLength(
        2,
      ),
    );
    expect(useStore.getState().brainAsksByTask['brain:b1']).toHaveLength(1);
    expect(useStore.getState().brainAskEarlier).toHaveLength(1);
    await userEvent.click(card('Back to Home'));
    await userEvent.click(card('Your earlier questions'));
    expect(
      screen.getByRole('navigation', { name: 'Questions' }),
    ).toHaveTextContent('first one?');
  });

  it('a follow-up typed under an answer is still there after Back to Home and back', async () => {
    await show(
      {},
      {
        'brain:ask': () =>
          ({ ok: false, message: 'no agent', stopped: false }) as never,
      },
    );
    await userEvent.type(box(), 'first one?{Enter}');
    const followUp = await screen.findByRole('textbox', {
      name: /follow-up/i,
    });
    await userEvent.type(followUp, 'and then');
    await userEvent.click(card('Back to Home'));
    // Hidden, not gone: the same box, so the thread's view and scroll are kept.
    expect(followUp).toBeInTheDocument();
    expect(followUp).not.toBeVisible();
    await userEvent.click(card('Your earlier questions'));
    expect(screen.getByRole('textbox', { name: /follow-up/i })).toBe(followUp);
    expect(followUp).toHaveValue('and then');
  });

  it('the arrow keys mark a row, Enter takes it, Escape closes and then clears', async () => {
    await show();
    await userEvent.type(box(), 're{ArrowDown}{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.keyboard('{Enter}');
    expect(
      within(panel()).getByRole('heading', { level: 2 }),
    ).toHaveTextContent('Returns');
    await userEvent.type(box(), 're');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box()).toHaveValue('re');
    await userEvent.keyboard('{Escape}');
    expect(box()).toHaveValue('');
    // Nothing left to close in the box: the panel.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Chosen' })).toBeNull();
  });

  it('opens a source, which is no star, in Read', async () => {
    await show(
      {},
      {
        'brain:search': () => [
          {
            path: 'sources/zebra.md',
            kind: 'source',
            title: 'zebra',
            line: 1,
            text: 'zebra crossing',
            anchor: null,
          },
        ],
      },
    );
    await userEvent.type(box(), 'zebra');
    await userEvent.click(
      await screen.findByRole('option', { name: /crossing/ }),
    );
    expect(fns.onOpenPage).toHaveBeenCalledWith('sources/zebra.md');
  });

  it('says when no page has the words, and when the search failed', async () => {
    let fail = false;
    await show(
      {},
      {
        'brain:search': () => (fail ? Promise.reject(new Error('EACCES')) : []),
      },
    );
    await userEvent.type(box(), 'zebra');
    expect(
      await screen.findByText('No page has exactly these words.'),
    ).toBeInTheDocument();
    fail = true;
    await userEvent.type(box(), 's');
    expect(
      await screen.findByText('The text of the pages could not be searched.'),
    ).toBeInTheDocument();
  });

  it('"/" and Mod+K put the cursor in it, not while something else has the keyboard', async () => {
    await show();
    await userEvent.keyboard('/');
    expect(box()).toHaveFocus();
    expect(box()).toHaveValue('');
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(box()).toHaveFocus();
    act(() => (document.activeElement as HTMLElement).blur());
    const other = document.createElement('textarea');
    document.body.append(other);
    other.focus();
    await userEvent.keyboard('/');
    expect(other).toHaveFocus();
    other.remove();
  });

  it('opens on the answers or the history when the screen asks, and again on another ask', async () => {
    // No scene is made while Home's sky is not in front: there are no stars to wait for.
    const { rerender } = await show({
      pages: pagesOf([]),
      show: { view: 'ask', n: 1 },
      activity: { entries: [entry('one')], failed: false, reload: vi.fn() },
    });
    const question = screen.getByRole('textbox', {
      name: 'Question for the brain',
    });
    await waitFor(() => expect(question).toHaveFocus());
    expect(box).toThrow();
    rerender({ show: { view: 'history', n: 2 } });
    expect(screen.getByText(/added one\.pdf/)).toBeVisible();
    await userEvent.click(card('Back to Home'));
    expect(box()).toBeVisible();
    // The same ask again changes nothing; another one does.
    rerender({ show: { view: 'history', n: 2 } });
    expect(box()).toBeVisible();
    rerender({ show: { view: 'ask', n: 3 } });
    expect(question).toBeVisible();
  });

  it('leaves an Escape that a menu or a dialog already took', async () => {
    await show();
    pickStar('Returns');
    // A menu closed itself on this Escape: the panel behind it stays open.
    const taken = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    taken.preventDefault();
    act(() => void document.body.dispatchEvent(taken));
    expect(panel()).toBeInTheDocument();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const button = document.createElement('button');
    dialog.appendChild(button);
    document.body.appendChild(dialog);
    button.focus();
    await userEvent.keyboard('{Escape}');
    expect(panel()).toBeInTheDocument();
    dialog.remove();
  });

  it('leaves Mod+K to a terminal', async () => {
    await show();
    const terminal = document.createElement('div');
    terminal.className = 'brain-terminal';
    const shell = document.createElement('textarea');
    terminal.appendChild(shell);
    document.body.appendChild(terminal);
    shell.focus();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(shell).toHaveFocus();
    terminal.remove();
  });

  it('Mod+L (the screen asks for it) puts the cursor in it, from the changes too', async () => {
    const { rerender } = await show({
      activity: { entries: [entry('one')], failed: false, reload: vi.fn() },
    });
    await userEvent.click(card('See everything'));
    rerender({ askFocus: 1 });
    expect(box()).toHaveFocus();
  });
});

describe('BrainHome, a chosen star or part', () => {
  it('says the kind, the line and what it goes with, most linked first, and goes on from there', async () => {
    await show();
    pickStar('Returns');
    expect(panel()).toHaveTextContent('Subject');
    expect(panel()).toHaveTextContent('How a customer sends something back');
    const names = within(
      within(panel()).getByRole('list', { name: 'Goes with' }),
    )
      .getAllByRole('button')
      .map((b) => b.textContent);
    // The line to the part it lives in has a Remove beside its reason.
    expect(names).toEqual(['Refunds', 'Shipping', 'web', 'Remove']);
    // It takes the place of the column beside the sky.
    expect(screen.queryByRole('heading', { name: 'What changed' })).toBeNull();
    await userEvent.click(within(panel()).getByRole('button', { name: 'web' }));
    expect(panel()).toHaveTextContent('Part of the project');
    expect(scene().focus!.selectedPart).not.toBeNull();
    await userEvent.click(card('See how it fits in'));
    expect(fns.onProject).toHaveBeenCalled();
  });

  it('opens the page in Read, and Close, Escape and a click beside the stars go back', async () => {
    await show();
    pickStar('Returns');
    await userEvent.click(card('Open this page'));
    expect(fns.onOpenPage).toHaveBeenCalledWith('wiki/returns.md');
    await userEvent.click(card('Close'));
    expect(screen.getByRole('heading', { name: 'What changed' })).toBeVisible();
    pickStar('Returns');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Chosen' })).toBeNull();
    pickStar('Returns');
    act(() => scene().handlers.onPick(null));
    expect(screen.queryByRole('region', { name: 'Chosen' })).toBeNull();
  });

  it('lists at most nine, and says how many more there are', async () => {
    const others = Array.from({ length: 12 }, (_, i) => row(`Page ${i}`));
    await show({
      pages: pagesOf([
        row('Hub', { linkedFrom: others.map((o) => o.path) }),
        ...others,
      ]),
    });
    pickStar('Hub');
    const list = within(panel()).getByRole('list', { name: 'Goes with' });
    expect(within(list).getAllByRole('button')).toHaveLength(9);
    expect(panel()).toHaveTextContent('and 3 more');
  });

  it('says that there is a question about it, and answers it', async () => {
    await show({ conflicts: { ...NO_CONFLICTS, open: [conflict] } });
    pickStar('Returns');
    expect(panel()).toHaveTextContent('Shellie has a question about this.');
    await userEvent.click(card('Answer'));
    expect(fns.onSettle).toHaveBeenCalledWith('k1');
  });

  it('a half-typed question and the open panel survive a change of the brain; a page that left closes it', async () => {
    const { rerender } = await show();
    pickStar('Shipping');
    await userEvent.type(box(), 'how lo');
    // Another page first: every star has another number.
    rerender({ pages: pagesOf([row('About'), ...SHOP]) });
    expect(box()).toHaveValue('how lo');
    expect(
      within(panel()).getByRole('heading', { level: 2 }),
    ).toHaveTextContent('Shipping');
    expect(scene().names([scene().focus!.selected!])).toEqual(['Shipping']);
    rerender({
      pages: pagesOf(SHOP.filter((r) => r.title !== 'Shipping')),
    });
    expect(screen.queryByRole('region', { name: 'Chosen' })).toBeNull();
  });
});

describe('BrainHome, beside the sky', () => {
  it('is quiet when nothing waits', async () => {
    await show();
    expect(screen.queryByText(/questions? for you/)).toBeNull();
  });

  it('lists what waits, each opening where it is answered, and rings the pages in doubt', async () => {
    await show({
      brain: brainView({
        name: 'Shop',
        health: { ...brainView().health!, queuePaused: 'cap' },
      }),
      conflicts: { ...NO_CONFLICTS, open: [conflict] },
      ontologyWaits: true,
      keeper: { proposals: 2, questions: 0 },
      pages: pagesOf(SHOP, {
        sources: [
          {
            path: 'sources/a.md',
            type: 'doc',
            ingestedAt: '',
            captured: false,
            original: null,
            contents: null,
            note: null,
          },
        ],
      }),
    });
    expect(
      await screen.findByRole('heading', {
        name: 'Shellie has 4 questions for you',
      }),
    ).toBeVisible();
    expect(scene().names(scene().ringed)).toEqual(['Refunds', 'Returns']);
    await userEvent.click(
      card('2 changes suggested after finished work Say yes or no to each'),
    );
    expect(fns.onBots).toHaveBeenCalled();
    await userEvent.click(screen.getByText('Two of your documents disagree'));
    expect(fns.onSettle).toHaveBeenCalledWith(null);
    await userEvent.click(
      screen.getByText('Shellie suggests what to keep track of'),
    );
    expect(fns.onOntology).toHaveBeenCalled();
    await userEvent.click(screen.getByText('1 file is not read yet'));
    await userEvent.click(screen.getByText(/^Today's limit is reached/));
    expect(fns.onAdd).toHaveBeenCalledTimes(2);
  });

  it('rings a card when the question is about that part', async () => {
    await show({
      conflicts: {
        ...NO_CONFLICTS,
        open: [{ ...conflict, page: 'wiki/web.md', conflict: null }],
      },
    });
    // A screen reader hears the ring too.
    expect(
      card('web, we work on it, Shellie has a question about it'),
    ).toHaveClass('is-asked');
    expect(card('api, we work on it')).not.toHaveClass('is-asked');
  });

  it('shows the last three changes that say something, and everything', async () => {
    const entries = [
      entry('fix', { kind: 'fixed', subject: null, me: true }),
      entry('quiet', { kind: 'changed', subject: null }),
      entry('azure', { kind: 'azure', subject: null, lines: [] }),
      entry('one'),
      entry('two'),
      entry('three'),
    ];
    await show({ activity: { entries, failed: false, reload: vi.fn() } });
    const list = screen.getByRole('list', { name: 'What changed' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'You repaired small mistakesTake back',
      'Anna added one.pdf',
      'Anna added two.pdf',
    ]);
    await userEvent.click(card('Take back'));
    expect(fns.onTakeBack).toHaveBeenCalledWith('fix');
    await userEvent.click(card('See everything'));
    expect(fns.onHistory).toHaveBeenCalled();
    expect(card('Back to Home')).toHaveFocus();
    expect(screen.getByText(/added three\.pdf/)).toBeVisible();
    await userEvent.click(card('Back to Home'));
    expect(box()).toHaveFocus();
  });

  it('says when the changes could not be read', async () => {
    const reload = vi.fn();
    await show({ activity: { entries: null, failed: true, reload } });
    expect(
      screen.getByText('The changes could not be read.'),
    ).toBeInTheDocument();
    await userEvent.click(card('Try again'));
    expect(reload).toHaveBeenCalled();
  });

  it('Add opens Add, and a file dropped anywhere goes there with it', async () => {
    await show();
    await userEvent.click(card('Add'));
    expect(fns.onAdd).toHaveBeenCalledWith();
    const file = new File(['x'], 'returns.pdf');
    const sky = screen.getByRole('region', { name: 'The brain' });
    fireEvent.dragOver(sky, {
      dataTransfer: { types: ['Files'], items: [{}] },
    });
    expect(screen.getByText('Drop to add it to Shop')).toBeVisible();
    fireEvent.drop(sky, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(fns.onAdd).toHaveBeenLastCalledWith([file]);
    expect(screen.queryByText('Drop to add it to Shop')).toBeNull();
  });
});

describe('BrainHome, the legend and the sky', () => {
  it('has a button for each kind there is, which lights its stars', async () => {
    await show();
    const kinds = screen.getByRole('group', { name: 'Kinds of page' });
    expect(
      within(kinds)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Decisions', 'Subjects']);
    await userEvent.click(card('Decisions'));
    expect(card('Decisions')).toHaveAttribute('aria-pressed', 'true');
    expect(scene().names(scene().focus!.matches!)).toEqual(['Refunds']);
    await userEvent.click(card('Decisions'));
    expect(scene().focus!.matches).toBeNull();
    expect(
      screen.getByText(/^In the middle: the parts Shop is made of\./),
    ).toBeVisible();
  });

  it('goes closer, further away, and to the pages as a book', async () => {
    await show();
    await userEvent.click(card('Closer'));
    await userEvent.click(card('Further away'));
    expect(scene().zooms[0]).toBeGreaterThan(1);
    expect(scene().zooms[1]).toBeLessThan(1);
    await userEvent.click(card('Read as a book'));
    expect(fns.onRead).toHaveBeenCalled();
  });

  it('the parts there is no room for open the project', async () => {
    await show({
      pages: pagesOf([
        ...SHOP,
        ...Array.from({ length: 9 }, (_, i) => repo(`r${i}`)),
      ]),
    });
    await userEvent.click(card('+ 3 more'));
    expect(fns.onProject).toHaveBeenCalled();
  });

  it('loading: the box and the column are there, the sky says nothing', async () => {
    await show({ pages: pagesOf([], { loaded: false }) });
    expect(box()).toBeVisible();
    expect(card('Add')).toBeVisible();
    expect(screen.queryByText(/first document/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Kinds of page' })).toBeNull();
    expect(FakeScene.made).toHaveLength(0);
  });

  it('no page yet: a first document, and while one is read it says so', async () => {
    const { rerender } = await show({ pages: pagesOf([]) });
    await userEvent.click(card('Add a first document'));
    expect(fns.onAdd).toHaveBeenCalled();
    rerender({
      brain: brainView({
        name: 'Shop',
        jobs: [brainJob({ status: 'running' })],
      }),
    });
    expect(
      screen.getByText('Shellie is reading what you added.'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Add a first document' }),
    ).toBeNull();
  });

  it('a project nobody described: its parts can be added; a described one without parts is left alone', async () => {
    const pages = SHOP.filter((r) => !r.repository);
    const { rerender } = await show({ pages: pagesOf(pages) });
    await userEvent.click(card('Add the parts of this project'));
    expect(fns.onProject).toHaveBeenCalled();
    const described = pagesOf([
      ...pages,
      row('Shop', { type: 'shellieProject' }),
    ]);
    rerender({ pages: described });
    expect(
      screen.queryByRole('button', { name: 'Add the parts of this project' }),
    ).toBeNull();
    rerender({ pages: described, offersProject: true });
    expect(card('Add the parts of this project')).toBeVisible();
  });

  it('pages that could not be read are not an empty brain', async () => {
    const reload = vi.fn();
    await show({ pages: pagesOf([], { failed: true, reload }) });
    expect(screen.getByText('The pages could not be read.')).toBeVisible();
    expect(screen.queryByText(/first document/)).toBeNull();
    await userEvent.click(card('Try again'));
    expect(reload).toHaveBeenCalled();
  });

  it('another view in front stops the sky', async () => {
    const { rerender } = await show();
    expect(scene().running).toBe(true);
    rerender({ active: false });
    expect(scene().running).toBe(false);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(box()).not.toHaveFocus();
  });
});

describe('BrainHome, connecting the pages to the parts', () => {
  const UNSURE = [
    {
      page: 'wiki/shipping.md',
      title: 'Shipping',
      repository: 'wiki/web.md',
      repositoryTitle: 'web',
      reason: 'It talks about the checkout',
    },
    {
      page: 'wiki/refunds.md',
      title: 'Refunds',
      repository: 'wiki/api.md',
      repositoryTitle: 'api',
      reason: '',
    },
  ];

  it('counts the pages Shellie was unsure about, not the questions', async () => {
    const unsure = [
      ...UNSURE,
      { ...UNSURE[0], repository: 'wiki/api.md', repositoryTitle: 'api' },
    ];
    await show({}, { 'brain:links:view': () => ({ ...NO_LINKS, unsure }) });
    await userEvent.click(
      await screen.findByRole('button', {
        name: /3 questions about which part/,
      }),
    );
    expect(
      screen.getByRole('heading', { name: 'Shellie was unsure about 2 pages' }),
    ).toBeInTheDocument();
  });

  it('puts the card above What changed', async () => {
    await show(
      {},
      {
        'brain:links:view': () => ({
          ...NO_LINKS,
          offer: { pages: 5, repositories: 2, tokens: 9000, euros: null },
        }),
      },
    );
    const head = await screen.findByRole('heading', {
      name: 'Connect your pages to the parts',
    });
    const changed = screen.getByRole('heading', { name: 'What changed' });
    expect(
      head.compareDocumentPosition(changed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('lists the unsure pages as a waiting row, opens the questions, and answers them', async () => {
    let unsure = UNSURE;
    const { api } = await show(
      {},
      {
        'brain:links:view': () => ({ ...NO_LINKS, unsure }),
        'brain:links:answer': (_b, page) => {
          unsure = unsure.filter((q) => q.page !== page);
        },
      },
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: /2 questions about which part a page belongs with/,
      }),
    );
    expect(screen.queryByRole('heading', { name: 'What changed' })).toBeNull();
    expect(screen.getByText('Shipping')).toBeInTheDocument();
    expect(screen.getByText('It talks about the checkout')).toBeInTheDocument();
    const yes = screen.getAllByRole('button', { name: 'Yes, it is' });
    await userEvent.click(yes[0]);
    expect(
      api.calls.find((c) => c.channel === 'brain:links:answer')?.args,
    ).toEqual([healthy.id, 'wiki/shipping.md', 'wiki/web.md', true]);
    await waitFor(() => expect(screen.queryByText('Shipping')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(
      api.calls.findLast((c) => c.channel === 'brain:links:answer')?.args,
    ).toEqual([healthy.id, 'wiki/refunds.md', 'wiki/api.md', false]);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'What changed' })).toBeVisible();
  });

  it('shows one line with Try again when an answer fails, and does it again', async () => {
    let n = 0;
    await show(
      {},
      {
        'brain:links:view': () => ({ ...NO_LINKS, unsure: UNSURE }),
        'brain:links:answer': () => {
          if (n++ === 0) throw new Error('The disk is full.');
        },
      },
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: /2 questions about which part/,
      }),
    );
    await userEvent.click(screen.getAllByRole('button', { name: 'No' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The disk is full.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('says an answered question so, with Close and no Try again', async () => {
    await show(
      {},
      {
        'brain:links:view': () => ({ ...NO_LINKS, unsure: UNSURE }),
        'brain:links:answer': () => {
          throw new Error(ANSWERED_ALREADY);
        },
      },
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: /2 questions about which part/,
      }),
    );
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Yes, it is' })[0],
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ANSWERED_ALREADY,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('refetches when the brain changes', async () => {
    let unsure: typeof UNSURE = [];
    const { api } = await show(
      {},
      { 'brain:links:view': () => ({ ...NO_LINKS, unsure }) },
    );
    expect(
      screen.queryByText(/about which part a page belongs with/),
    ).toBeNull();
    unsure = UNSURE;
    act(() => api.emit('brain:changed', { brainId: healthy.id } as never));
    expect(
      await screen.findByText(
        /2 questions about which part a page belongs with/,
      ),
    ).toBeInTheDocument();
  });

  it('shows the reason under a part a page lives in, and Remove takes them apart', async () => {
    const { api } = await show(
      {},
      {
        'brain:links:view': () => ({
          ...NO_LINKS,
          reasons: {
            'wiki/returns.md': { 'wiki/web.md': 'It is about the web shop' },
          },
        }),
      },
    );
    pickStar('Returns');
    await waitFor(() =>
      expect(panel()).toHaveTextContent('It is about the web shop'),
    );
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Remove the line to web' }),
    );
    expect(
      api.calls.find((c) => c.channel === 'brain:links:remove')?.args,
    ).toEqual([healthy.id, 'wiki/returns.md', 'wiki/web.md']);
  });

  it('says it was noted when the page was written, on a part too, and gives text links no Remove', async () => {
    await show();
    pickStar('Returns');
    expect(panel()).toHaveTextContent('Noted when this page was written');
    // Refunds and Shipping are links in text.
    expect(
      within(panel()).getAllByRole('button', { name: /^Remove/ }),
    ).toHaveLength(1);
    await userEvent.click(within(panel()).getByRole('button', { name: 'web' }));
    expect(panel()).toHaveTextContent('Noted when this page was written');
    expect(
      within(panel()).getByRole('button', {
        name: 'Remove the line to Returns',
      }),
    ).toBeInTheDocument();
  });

  it('shows one line with Try again in the panel when Remove fails', async () => {
    let n = 0;
    await show(
      {},
      {
        'brain:links:remove': () => {
          if (n++ === 0) throw new Error('The disk is full.');
        },
      },
    );
    pickStar('Returns');
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Remove the line to web' }),
    );
    expect(await within(panel()).findByRole('alert')).toHaveTextContent(
      'The disk is full.',
    );
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() =>
      expect(within(panel()).queryByRole('alert')).toBeNull(),
    );
  });

  it('moves the keyboard to the next question after an answer, to the heading after the last, and back to the row', async () => {
    let unsure = UNSURE;
    await show(
      {},
      {
        'brain:links:view': () => ({ ...NO_LINKS, unsure }),
        'brain:links:answer': (_b, page) => {
          unsure = unsure.filter((q) => q.page !== page);
        },
      },
    );
    const row = await screen.findByRole('button', {
      name: /2 questions about which part/,
    });
    await userEvent.click(row);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Yes, it is' })[0],
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Yes, it is' }),
      ).toHaveLength(1),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Yes, it is' }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Nothing left to say' }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen
          .getByRole('heading', { name: 'What changed' })
          .closest('section')
          ?.parentElement?.querySelector('h2') ?? null,
      ),
    );
  });

  it('goes back to the waiting row when questions remain', async () => {
    await show(
      {},
      { 'brain:links:view': () => ({ ...NO_LINKS, unsure: UNSURE }) },
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: /2 questions about which part/,
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /2 questions about which part/ }),
      ),
    );
  });

  it('draws again, with the links changing from none to some and back, without a hook error', async () => {
    let unsure: typeof UNSURE = [];
    const { api, rerender } = await show(
      {},
      { 'brain:links:view': () => ({ ...NO_LINKS, unsure }) },
    );
    unsure = UNSURE;
    act(() => api.emit('brain:changed', { brainId: healthy.id } as never));
    await screen.findByText(/2 questions about which part a page belongs with/);
    rerender({ pages: pagesOf([]) });
    rerender({ pages: pagesOf(SHOP) });
    unsure = [];
    act(() => api.emit('brain:changed', { brainId: healthy.id } as never));
    await waitFor(() =>
      expect(
        screen.queryByText(/about which part a page belongs with/),
      ).toBeNull(),
    );
  });
});
