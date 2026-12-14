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
import type { BrainSourceRow } from '../../shared/brain';
import type { BrainActivityEntry } from '../../shared/brainShare';
import type { TaskView } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { brainJob, brainView } from '../test-helpers/brainFixture';
import { sample as ontologySample } from '../test-helpers/ontologySample';
import { BrainScreen } from './BrainScreen';

vi.mock('../review/loadMonaco', () => ({
  loadMonaco: () => new Promise<never>(() => undefined),
}));
vi.mock('../components/TerminalView', () => ({
  TerminalView: (p: { terminalId: string; taskId: string }) => (
    <div data-testid="terminal">{`${p.taskId}/${p.terminalId}`}</div>
  ),
}));

// jsdom has no WebGL: the sky gives way to its flat map, as on a machine without it.
vi.mock('../components/brain/sky/SkyScene', () => ({
  SkyScene: class {
    constructor() {
      throw new Error('no WebGL');
    }
  },
}));

const def = { id: 'bt1', kind: 'claude' as const, label: 'Brain' };
const setup = (brain = brainView(), over: FakeHandlers = {}) =>
  installFakeApi({
    'brain:get': () => brain,
    'brain:run': (brainId, kind) => brainJob({ brainId, kind }),
    'brain:terminal': () => def,
    'terminals:write': () => undefined,
    // The Sources page's inputs; dream:get, bot:get and brain:azure:status answer from the shared defaults.
    'brain:runs': () => ({ since: '2026-11-01T09:00:00.000Z', runs: [] }),
    ...over,
  });
const names = (a: { calls: { channel: string }[] }) =>
  a.calls.map((c) => c.channel);
/** Switches to the Add view (Run now, Health, the inbox) and returns its Run now card. */
const openAdd = async () => {
  await userEvent.click(await screen.findByRole('tab', { name: /^Add/ }));
  return within(screen.getByRole('region', { name: 'Run now' }));
};
const page = (path: string, title: string) => ({
  path,
  title,
  summary: '',
  type: 'other' as const,
  lastUpdated: null,
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
});
const source = (path: string): BrainSourceRow => ({
  path,
  type: 'doc',
  ingestedAt: '2026-11-04T09:00:00.000Z',
  captured: false,
  original: null,
  contents: null,
  note: null,
});

beforeEach(() => {
  localStorage.clear();
  useStore.setState({
    notices: [],
    screen: { kind: 'brain', brainId: 'b1' },
    brainAsksByTask: {},
    brainAskOpenByTask: {},
    brainAskThread: {},
    brainAskEarlier: [],
  });
});

describe('BrainScreen', () => {
  it('shows the brain name, health and the inbox', async () => {
    setup();
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Needs you · 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Note for the agent')).toBeInTheDocument();
    expect(screen.getByText(/3 uncaptured/)).toBeInTheDocument();
    expect(screen.getByText(/12 pages/)).toBeInTheDocument();
  });

  it('says the project beside the name only when it is another name', async () => {
    setup();
    const { unmount } = render(<BrainScreen brainId="b1" />);
    const head = (await screen.findByRole('heading', { name: 'Acme' }))
      .parentElement as HTMLElement;
    expect(within(head).getByText('Shellie')).toBeInTheDocument();
    unmount();
    setup(brainView({ name: 'shellie' }));
    render(<BrainScreen brainId="b1" />);
    const same = (await screen.findByRole('heading', { name: 'shellie' }))
      .parentElement as HTMLElement;
    expect(within(same).queryByText('Shellie')).toBeNull();
  });

  it('offers questions to start from on an empty Ask view, put in the box and not sent', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Ask' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'What has been decided so far?' }),
    );
    expect(
      screen.getByRole('textbox', { name: 'Question for the brain' }),
    ).toHaveValue('What has been decided so far?');
    expect(a.calls.some((c) => c.channel === 'brain:ask')).toBe(false);
    expect(
      screen.getByRole('button', { name: 'What is in scope and what is not?' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'What changed in the last two weeks?',
      }),
    ).toBeInTheDocument();
  });

  it('a brain that cannot be read says so, with Try again, never Loading for good', async () => {
    let fail = true;
    const a = setup(brainView(), {
      'brain:get': () =>
        fail ? Promise.reject(new Error('EACCES')) : brainView(),
      'brain:list': () => [],
    });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByText('This brain could not be read.'),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    expect(names(a).filter((c) => c === 'brain:get').length).toBeGreaterThan(1);
  });

  it('keeps a brain it showed when reading it again fails, and says so', async () => {
    let fail = false;
    const a = setup(brainView(), {
      'brain:get': () =>
        fail ? Promise.reject(new Error('EACCES')) : brainView(),
    });
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    fail = true;
    act(() => a.emit('brain:changed', { brainId: 'b1' } as never));
    expect(
      await screen.findByText(
        /^Showing the brain as of \d\d:\d\d\. It could not be read again\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });

  it('pages that cannot be read show as failed, not as an empty brain', async () => {
    setup(brainView(), {
      'brain:pages': () => Promise.reject(new Error('EACCES')),
    });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByText('The pages could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^No pages yet/)).toBeNull();
  });

  it('history that cannot be read says so, not that nothing was added', async () => {
    setup(brainView(), {
      'brain:activity': () => Promise.reject(new Error('EACCES')),
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('tab', { name: /^History/ }));
    expect(
      await screen.findByText('The history could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has been added/)).toBeNull();
  });

  it('counts open conflicts in the Add badge and settles them from Add', async () => {
    const conflicts = {
      open: [
        {
          id: 'c1',
          kind: 'contradiction' as const,
          page: 'wiki/a.md',
          detail: 'dates differ',
          at: '2026-11-10T08:00:00.000Z',
          conflict: null,
        },
      ],
      parked: [],
      settled: [],
      answers: [],
    };
    setup(brainView({ templatesVersion: 9 }), {
      'brain:conflicts': () => conflicts,
      'brain:sources': () => [],
    });
    render(<BrainScreen brainId="b1" />);
    const add = await screen.findByRole('tab', { name: /^Add/ });
    await waitFor(() => expect(add).toHaveTextContent('1'));
    await userEvent.click(add);
    const needs = await screen.findByRole('list', { name: 'Needs you' });
    await userEvent.click(
      within(needs).getByRole('button', { name: 'Settle' }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Settle conflicts' }),
    ).toBeInTheDocument();
    expect(screen.getByText('dates differ')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '← Add' }));
    expect(
      screen.queryByRole('heading', { name: 'Settle conflicts' }),
    ).toBeNull();
  });

  it('Lint button queues a lint', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      (await openAdd()).getByRole('button', { name: 'Lint' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:run',
      args: ['b1', 'lint'],
    });
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'lint' },
      }),
    );
  });

  it('Digest and Refresh wiki call their channels', async () => {
    const wiki = {
      wikiId: 'w1',
      wikiName: 'Shellie.wiki',
      type: 'projectWiki' as const,
      repositoryId: 'r1',
      gitUrl: 'https://dev.azure.com/x/_git/w',
      version: 'wikiMaster',
      mappedPath: '/',
      rootPath: '/',
    };
    const a = setup(brainView({ wiki }), {
      'brain:refresh': () => ({
        ok: true,
        added: 1,
        changed: 0,
        removed: 0,
        pages: 4,
        attachments: 0,
      }),
    });
    render(<BrainScreen brainId="b1" />);
    const run = await openAdd();
    await userEvent.click(run.getByRole('button', { name: 'Digest' }));
    await userEvent.click(run.getByRole('button', { name: 'Refresh wiki' }));
    expect(a.calls).toContainEqual({
      channel: 'brain:run',
      args: ['b1', 'digest'],
    });
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:refresh',
        args: ['b1'],
      }),
    );
  });

  it('answers a question in place on the Ask view, without a terminal', async () => {
    const a = setup(brainView(), {
      'brain:ask': () => ({
        ok: true,
        answer: {
          sessionId: 's1',
          answer: 'Finance owns billing.',
          durationMs: 1000,
          costEur: null,
          changed: false,
        },
      }),
    });
    render(<BrainScreen brainId="b1" />);
    // The head has no Ask box any more: Ask is a view.
    await userEvent.click(await screen.findByRole('tab', { name: 'Ask' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Question for the brain' }),
      'who owns billing?{Enter}',
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:ask',
      args: ['b1', null, 'who owns billing?', null, 'brain:b1', null],
    });
    expect(
      await screen.findByText('Finance owns billing.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'who owns billing?' }),
    ).toBeInTheDocument();
    expect(names(a)).not.toContain('brain:terminal');
    expect(screen.queryByTestId('terminal')).not.toBeInTheDocument();
    // No start to go back to here.
    expect(
      screen.queryByRole('button', { name: "Back to the brain's start" }),
    ).toBeNull();
  });

  it('opens on the Ask view with the cursor in the box when the route asks for it', async () => {
    setup();
    render(<BrainScreen brainId="b1" focus="ask" />);
    const box = await screen.findByRole('textbox', {
      name: 'Question for the brain',
    });
    expect(screen.getByRole('tab', { name: 'Ask' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() => expect(box).toHaveFocus());
  });

  it('puts the cursor in the follow-up box when the route asks for Ask and a thread is open', async () => {
    setup();
    useStore.setState({
      brainAsksByTask: {
        'brain:b1': [
          {
            id: 'e1',
            question: 'Why is cost local?',
            status: 'done',
            startedAt: 5,
            answer: null,
            error: null,
            refused: null,
          },
        ],
      },
      brainAskThread: {
        'brain:b1': { id: 'own', brainId: 'b1', startedAt: 9 },
      },
    });
    render(<BrainScreen brainId="b1" focus="ask" />);
    const box = await screen.findByRole('textbox', { name: 'Ask a follow-up' });
    await waitFor(() => expect(box).toHaveFocus());
  });

  it("lists the brain's questions and those asked in tasks, a task's to read only", async () => {
    setup();
    const done = (id: string, question: string) => ({
      id,
      question,
      status: 'done' as const,
      startedAt: 5,
      answer: {
        sessionId: 's1',
        answer: `Answer to ${question}`,
        durationMs: 1000,
        costEur: null,
        changed: false,
      },
      error: null,
      refused: null,
    });
    useStore.setState({
      tasks: [
        { id: 't1', name: 'invoice-export', workItem: { id: '412' } },
      ] as unknown as TaskView[],
      brainAsksByTask: {
        'brain:b1': [done('e1', 'Why is cost local?')],
        t1: [done('e2', 'How do we refresh the token?')],
      },
      brainAskThread: {
        'brain:b1': { id: 'own', brainId: 'b1', startedAt: 9 },
        t1: { id: 'task', brainId: 'b1', startedAt: 8 },
      },
      brainAskEarlier: [
        {
          id: 'old',
          brainId: 'b1',
          taskId: null,
          startedAt: 3,
          current: false,
          exchanges: [done('e3', 'Who owns the rate table?')],
        },
        {
          id: 'other-brain',
          brainId: 'b9',
          taskId: null,
          startedAt: 3,
          current: false,
          exchanges: [done('e4', 'Not this brain')],
        },
      ],
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Ask' }));
    const list = within(screen.getByRole('navigation', { name: 'Questions' }));
    expect(
      list.getByRole('button', { name: /Why is cost local\?/ }),
    ).toHaveAttribute('aria-current', 'true');
    expect(list.queryByText('Not this brain')).toBeNull();
    // An earlier one of the brain's own comes back as the thread to ask in.
    await userEvent.click(
      list.getByRole('button', { name: /Who owns the rate table\?/ }),
    );
    expect(
      screen.getByRole('heading', { name: 'Who owns the rate table?' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Ask a follow-up' }),
    ).toBeInTheDocument();
    // One New question on the page, and it leaves the cursor in the empty box.
    expect(
      screen.getAllByRole('button', { name: 'New question' }),
    ).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'New question' }));
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Question for the brain' }),
      ).toHaveFocus(),
    );
    await userEvent.click(
      list.getByRole('button', { name: /Who owns the rate table\?/ }),
    );
    // A task's: read only, with the way to the task.
    await userEvent.click(
      list.getByRole('button', { name: /How do we refresh the token\?/ }),
    );
    expect(
      screen.getByRole('heading', { name: 'How do we refresh the token?' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: 'Ask a follow-up' }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the task' }),
    );
    expect(useStore.getState().selectedTaskId).toBe('t1');
  });

  it('Open terminal shows the brain terminal; Close kills it', async () => {
    const a = setup(brainView(), { 'terminals:kill': () => undefined });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      (await openAdd()).getByRole('button', { name: 'Open terminal' }),
    );
    expect(await screen.findByTestId('terminal')).toHaveTextContent(
      'brain:b1/bt1',
    );
    expect(a.calls).toContainEqual({ channel: 'brain:terminal', args: ['b1'] });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('terminal')).not.toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'terminals:kill',
      args: ['bt1'],
    });
  });

  it('Capture on an uncaptured finding queues a capture job, no terminal', async () => {
    const view = brainView();
    view.health!.findings = [
      {
        kind: 'uncaptured',
        page: 'sources/2026-11-04-deck.md',
        detail: 'not captured yet',
        at: '2026-11-04T10:00:00.000Z',
      },
    ];
    const a = setup(view);
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Capture sources/2026-11-04-deck.md',
      }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:run',
        args: ['b1', 'capture', 'sources/2026-11-04-deck.md'],
      }),
    );
    expect(names(a)).not.toContain('brain:terminal');
  });

  it('no finding offers a terminal: what Shellie tidies is listed in plain words', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    expect(
      await screen.findByText(/1 small thing Shellie can fix/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Resolve in terminal/ }),
    ).not.toBeInTheDocument();
    expect(names(a)).not.toContain('brain:terminal');
  });

  it('shows the cap pause in What runs by itself and resumes the queue', async () => {
    const paused = brainView();
    paused.health!.queuePaused = 'cap';
    const a = setup(paused);
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    const auto = await screen.findByRole('region', {
      name: 'What runs by itself',
    });
    expect(within(auto).getByText('paused')).toBeInTheDocument();
    await userEvent.click(within(auto).getByRole('button', { name: 'Resume' }));
    expect(a.calls).toContainEqual({
      channel: 'brain:resumeQueue',
      args: ['b1'],
    });
  });

  describe('Explore', () => {
    const withPages = () =>
      setup(brainView(), {
        'brain:pages': () => [
          page('wiki/a.md', 'Page A'),
          { ...page('wiki/b.md', 'Page B'), linkedFrom: ['wiki/a.md'] },
        ],
        'brain:sources': () => [],
        'brain:read': (_id, rel) => ({ text: `Text of ${rel}\n` }),
      });
    const glance = () =>
      screen.findByRole('complementary', { name: 'The brain at a glance' });

    it('has an Explore tab that shows the sky and does not change the remembered view', async () => {
      const a = withPages();
      render(<BrainScreen brainId="b1" />);
      await userEvent.click(await screen.findByRole('tab', { name: /^Add/ }));
      await userEvent.click(screen.getByRole('tab', { name: 'Explore' }));
      expect(screen.getByRole('tab', { name: 'Explore' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(
        within(await glance()).getByRole('heading', {
          name: '2 pages in 1 cluster',
        }),
      ).toBeInTheDocument();
      expect(localStorage.getItem('shellie.brain.view.b1')).toBe('add');
      expect(a.tracked).toContainEqual(
        expect.objectContaining({
          name: 'brain.screen.action',
          props: { action: 'view-explore' },
        }),
      );
    });

    it('does not load the sky until Explore is chosen', async () => {
      withPages();
      render(<BrainScreen brainId="b1" />);
      await screen.findByRole('tab', { name: 'Explore' });
      expect(screen.queryByRole('complementary')).toBeNull();
    });

    it('opens on Explore when the route asks for it', async () => {
      withPages();
      render(<BrainScreen brainId="b1" focus="explore" />);
      expect(await glance()).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Explore' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });

    it('Open in Read from the sky shows the Read view on that page', async () => {
      withPages();
      render(<BrainScreen brainId="b1" focus="explore" />);
      await userEvent.click(
        within(await glance()).getByRole('button', { name: 'Page B' }),
      );
      await userEvent.click(
        await screen.findByRole('button', { name: 'Open in Read' }),
      );
      expect(screen.getByRole('tab', { name: 'Read' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(
        await within(
          screen.getByRole('region', { name: 'Reading' }),
        ).findByText('Text of wiki/b.md'),
      ).toBeInTheDocument();
    });
  });

  it('refetches when the brain changes', async () => {
    let name = 'Acme';
    const a = installFakeApi({ 'brain:get': () => brainView({ name }) });
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    name = 'Acme 2';
    a.emit('brain:changed', { brainId: 'other' });
    a.emit('brain:changed', { brainId: 'b1' });
    expect(await screen.findByText('Acme 2')).toBeInTheDocument();
    expect(names(a).filter((c) => c === 'brain:get')).toHaveLength(2);
  });

  it('loads pages, sources and the log once for both views, and once more per change', async () => {
    const a = setup(brainView(), {
      'brain:pages': () => [page('wiki/a.md', 'Page A')],
      'brain:sources': () => [],
      'brain:read': () => ({ text: '# Log\n' }),
    });
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('button', { name: /Page A/ });
    const count = (channel: string) =>
      names(a).filter((c) => c === channel).length;
    await waitFor(() => expect(count('brain:read')).toBe(1));
    expect(count('brain:pages')).toBe(1);
    expect(count('brain:sources')).toBe(1);
    a.emit('brain:changed', { brainId: 'b1' });
    await waitFor(() => expect(count('brain:pages')).toBe(2));
    expect(count('brain:sources')).toBe(2);
    expect(count('brain:read')).toBe(2);
  });

  it('Cmd+K or Ctrl+K anywhere focuses the Read search, but not while Add is shown', async () => {
    setup(brainView(), { 'brain:pages': () => [page('wiki/a.md', 'Page A')] });
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('button', { name: /Page A/ });
    const search = screen.getByLabelText('Search the brain');
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Meta>}k{/Meta}');
    expect(search).toHaveFocus();
    search.blur();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(search).toHaveFocus();
    await openAdd();
    (document.activeElement as HTMLElement | null)?.blur();
    // fireEvent answers false when a handler took the key (preventDefault).
    expect(fireEvent.keyDown(document.body, { key: 'k', metaKey: true })).toBe(
      true,
    );
    expect(search).not.toHaveFocus();
  });

  it('Cmd+K typed in another field stays there', async () => {
    setup(brainView(), { 'brain:pages': () => [page('wiki/a.md', 'Page A')] });
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('button', { name: /Page A/ });
    await userEvent.click(screen.getByRole('tab', { name: 'Ask' }));
    const question = screen.getByRole('textbox', {
      name: 'Question for the brain',
    });
    question.focus();
    await userEvent.keyboard('{Meta>}k{/Meta}');
    expect(question).toHaveFocus();
  });

  it('opens on Read, opens a page from the tree, and renders the log', async () => {
    const a = setup(brainView(), {
      'brain:pages': () => [page('wiki/a.md', 'Page A')],
      'brain:read': (_id, rel) => ({
        text:
          rel === 'log.md'
            ? '# Log\n\n- did a thing'
            : '---\ntitle: Page A\n---\n\n# Page A\n\nBody of A.',
      }),
    });
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Page A/ }),
    );
    expect(await screen.findByText('Body of A.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('did a thing')).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:read',
      args: ['b1', 'log.md'],
    });
  });

  it('a route that names a piece opens it in Read, also when Add was the view, and again on another ask', async () => {
    setup(brainView(), {
      'brain:pages': () => [
        page('wiki/a.md', 'Page A'),
        page('wiki/b.md', 'B'),
      ],
      'brain:read': (_id, rel) => ({
        text:
          rel === 'wiki/b.md'
            ? '---\ntitle: B\n---\n\n# B\n\nBody of B.'
            : '---\ntitle: Page A\n---\n\n# Page A\n\nBody of A.',
      }),
    });
    const { rerender } = render(
      <BrainScreen
        brainId="b1"
        focus="drop"
        open={{ path: 'wiki/a.md', n: 1 }}
      />,
    );
    expect(await screen.findByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Body of A.')).toBeVisible();
    await openAdd();
    rerender(<BrainScreen brainId="b1" open={{ path: 'wiki/b.md', n: 2 }} />);
    expect(await screen.findByText('Body of B.')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('focus drop opens on Add; the chosen view is remembered across remounts', async () => {
    setup();
    const first = render(<BrainScreen brainId="b1" focus="drop" />);
    expect(await screen.findByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    first.unmount();
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await openAdd();
    cleanup();
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('switching tracks the view', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'view-add' },
      }),
    );
  });

  it('an empty brain offers Add a source, which opens Add', async () => {
    setup(brainView(), { 'brain:pages': () => [] });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a source' }),
    );
    expect(screen.getByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('the Add tab counts the sources waiting to capture, and shows nothing at zero', async () => {
    let sources = [source('sources/a.md'), source('sources/b.md')];
    const a = setup(brainView(), { 'brain:sources': () => sources });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByRole('tab', { name: 'Add, 2 waiting' }),
    ).toBeInTheDocument();
    sources = [];
    a.emit('brain:changed', { brainId: 'b1' });
    expect(await screen.findByRole('tab', { name: 'Add' })).toBeInTheDocument();
  });

  it('keeps the open page when switching to Add and back', async () => {
    setup(brainView(), {
      'brain:pages': () => [page('wiki/a.md', 'Page A')],
      'brain:read': () => ({
        text: '---\ntitle: Page A\n---\n\n# Page A\n\nBody of A.',
      }),
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Page A/ }),
    );
    expect(await screen.findByText('Body of A.')).toBeVisible();
    await openAdd();
    expect(screen.getByText('Body of A.')).not.toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(screen.getByText('Body of A.')).toBeVisible();
  });

  it("a done capture's pages-changed link switches to Read with the page open", async () => {
    setup(
      brainView({
        jobs: [
          brainJob({
            status: 'done',
            error: null,
            source: 'sources/2026-11-02-sow.md',
          }),
        ],
      }),
      {
        'brain:pages': () => [page('wiki/a.md', 'A')],
        'brain:read': (_id, rel) => ({
          text:
            rel === 'log.md'
              ? '- 2026-11-02T10:00:30.000Z /capture sources/2026-11-02-sow.md → pages: a; takeaway: x\n'
              : '---\ntitle: A\n---\n\n# A\n\nBody of A.',
        }),
      },
    );
    render(<BrainScreen brainId="b1" focus="drop" />);
    await userEvent.click(
      await screen.findByRole('button', { name: '1 page changed' }),
    );
    expect(screen.getByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Body of A.')).toBeVisible();
  });

  it('More holds Open folder and Brain settings', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Open folder' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:openFolder',
      args: ['b1'],
    });
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Brain settings' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });

  it('the header has no maintenance buttons', async () => {
    setup();
    render(<BrainScreen brainId="b1" />);
    const head = within(await screen.findByRole('banner'));
    for (const name of ['Lint', 'Digest', 'Refresh wiki', 'Open terminal'])
      expect(head.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});

describe('BrainScreen scrub', () => {
  it('sends the value to main and reports the count, never writing it anywhere else', async () => {
    const a = setup(brainView(), {
      'brain:scrub': () => ({ files: 3, skipped: 0 }),
    });
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Scrub a value…' }),
    );
    await userEvent.type(screen.getByLabelText('Value to redact'), 'hunter2x!');
    await userEvent.click(
      screen.getByRole('button', { name: 'Redact everywhere' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:scrub',
        args: ['b1', 'hunter2x!'],
      }),
    );
    expect(useStore.getState().notices.map((n) => n.message)).toContainEqual(
      expect.stringContaining('Redacted in 3 files'),
    );
  });
});

const sharedBrain = (over = {}) =>
  brainView({
    sharing: {
      home: 'company',
      remoteUrl: 'https://dev.azure.com/acme/Brains/_git/x',
      repositoryId: 'r',
      homeOrganizationUrl: 'https://dev.azure.com/acme',
      homeProject: 'Brains',
      joinedAt: '2026-11-13T09:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok',
      heldFile: null,
    },
    keeper: { installId: 'i1', name: 'Dries', me: true, members: [] },
    ...over,
  });

describe('BrainScreen sharing', () => {
  it('offers Share with colleagues on a local brain, not on a shared one', async () => {
    setup();
    const { unmount } = render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByRole('button', { name: 'Share with colleagues' }),
    ).toBeInTheDocument();
    unmount();
    cleanup();
    setup(sharedBrain());
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Shared · up to date',
    );
    expect(
      screen.queryByRole('button', { name: 'Share with colleagues' }),
    ).not.toBeInTheDocument();
  });
  it('pulls when a shared brain opens, and shows the join link in a box to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    const a = setup(sharedBrain());
    render(<BrainScreen brainId="b1" />);
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:syncNow',
        args: ['b1'],
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Join link' }),
    );
    expect(
      await screen.findByRole('textbox', { name: 'Join link' }),
    ).toHaveValue('shellie://join?org=o&project=p&repo=r');
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        'shellie://join?org=o&project=p&repo=r',
      ),
    );
  });
  it('lights up when a colleague added pages, and History marks them new', async () => {
    const entry = (over: Partial<BrainActivityEntry>): BrainActivityEntry => ({
      id: 'c0',
      at: new Date().toISOString(),
      who: 'Dries',
      me: true,
      kind: 'source',
      subject: 'notes.md',
      pages: [],
      morePages: 0,
      ...over,
    });
    let list = [entry({})];
    const a = setup(sharedBrain(), { 'brain:activity': () => list });
    render(<BrainScreen brainId="b1" />);
    await waitFor(() => expect(names(a)).toContain('brain:activity'));
    // The first look: nothing is announced.
    expect(
      screen.queryByRole('button', { name: /added \d+ (page|source)/ }),
    ).not.toBeInTheDocument();
    list = [
      entry({
        id: 'c1',
        who: 'Anna',
        me: false,
        kind: 'captured',
        subject: 'plan.md',
        pages: [
          { path: 'wiki/plan.md', added: true },
          { path: 'wiki/team.md', added: false },
        ],
      }),
      ...list,
    ];
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Anna added 2 pages' }),
    );
    expect(
      await screen.findByText('turned plan.md into pages'),
    ).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getByText('added notes.md')).toBeInTheDocument();
    // Looked at: the light is out, and stays out the next time.
    expect(
      screen.queryByRole('button', { name: 'Anna added 2 pages' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(
      screen.queryByRole('button', { name: 'Anna added 2 pages' }),
    ).not.toBeInTheDocument();
  });
  it('shows the brain as the list has it while its health is still being read', async () => {
    const quick = { ...sharedBrain(), health: null };
    setup(sharedBrain(), {
      'brain:list': () => [quick],
      // The full answer never comes in this test.
      'brain:get': () => new Promise<never>(() => undefined),
    });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByRole('tab', { name: 'Read' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Join link' }),
    ).toBeInTheDocument();
  });
  it('does not sync a local brain', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('button', { name: 'Share with colleagues' });
    expect(names(a)).not.toContain('brain:syncNow');
  });
  it('warns in Scrub only when the brain is shared', async () => {
    const warning =
      /This brain is shared\. The server keeps what was already sent/;
    setup(sharedBrain());
    const { unmount } = render(<BrainScreen brainId="b1" />);
    await openAdd();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Scrub a value…' }),
    );
    expect(screen.getByText(warning)).toBeInTheDocument();
    unmount();
    cleanup();
    setup();
    render(<BrainScreen brainId="b1" />);
    await openAdd();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Scrub a value…' }),
    );
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });
});

describe('BrainScreen Sources', () => {
  const wiki = {
    wikiId: 'w1',
    wikiName: 'Shellie.wiki',
    type: 'projectWiki' as const,
    repositoryId: 'r1',
    gitUrl: 'https://dev.azure.com/x/_git/w',
    version: 'wikiMaster',
    mappedPath: '/',
    rootPath: '/',
  };
  const refreshed = () => ({
    ok: true as const,
    added: 0,
    changed: 0,
    removed: 0,
    pages: 4,
    attachments: 0,
  });
  const azureWith =
    (az: 'ok' | 'missing' = 'ok') =>
    () => ({
      az,
      account: null,
      config: {
        environments: [
          {
            name: 'dev',
            subscriptionId: 's',
            subscriptionName: '',
            resourceGroups: ['rg'],
          },
        ],
      },
      overviews: [],
      last: null,
      reading: null,
    });
  const azureRead = () => ({
    ok: true,
    problem: null,
    at: '2026-12-14T10:00:00.000Z',
    environments: [],
    committed: false,
  });
  const openSources = async () => {
    await userEvent.click(await screen.findByRole('tab', { name: 'Sources' }));
    return screen.findByText('Azure DevOps wiki', {
      selector: '.brain-sources-name',
    });
  };
  const row = (name: string) =>
    screen
      .getByText(name, { selector: '.brain-sources-name' })
      .closest('button') as HTMLElement;

  it('has a Sources tab that shows the page', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await openSources();
    expect(screen.getByRole('tab', { name: 'Sources' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Sources' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Refresh all' }),
    ).toBeInTheDocument();
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'view-sources' },
      }),
    );
    // Only Add is remembered as the view to open on.
    expect(localStorage.getItem('shellie.brain.view.b1')).toBeNull();
  });

  it('a link with focus sources and source azure opens it on the Azure row', async () => {
    // Files wait to be captured (a row that needs you): the link still opens on Azure.
    setup();
    render(<BrainScreen brainId="b1" focus="sources" source="azure" />);
    await screen.findByText('Azure', { selector: '.brain-sources-name' });
    expect(screen.getByRole('tab', { name: 'Sources' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(row('Azure')).toHaveAttribute('aria-pressed', 'true');
    expect(row('Files and notes you add')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('Refresh now on the wiki row calls brain:refresh', async () => {
    const a = setup(brainView({ wiki }), { 'brain:refresh': refreshed });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Azure DevOps wiki'));
    await userEvent.click(
      within(
        screen.getByRole('region', { name: 'Source: Azure DevOps wiki' }),
      ).getByRole('button', { name: 'Refresh now' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:refresh',
        args: ['b1'],
      }),
    );
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: {
          action: 'sources-action',
          step: 'refresh-wiki',
          source: 'wiki',
        },
      }),
    );
  });

  it('Capture N files queues one capture per uncaptured source', async () => {
    const a = setup(brainView(), {
      'brain:sources': () => [
        source('sources/2026-11-04-deck.md'),
        source('sources/2026-11-05-notes.md'),
        { ...source('sources/2026-11-01-old.md'), captured: true },
      ],
    });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Files and notes you add'));
    await userEvent.click(
      within(
        screen.getByRole('region', { name: 'Source: Files and notes you add' }),
      ).getByRole('button', { name: /^Capture \d+ files$/ }),
    );
    await waitFor(() =>
      expect(a.calls.filter((c) => c.channel === 'brain:run')).toEqual([
        {
          channel: 'brain:run',
          args: ['b1', 'capture', 'sources/2026-11-04-deck.md'],
        },
        {
          channel: 'brain:run',
          args: ['b1', 'capture', 'sources/2026-11-05-notes.md'],
        },
      ]),
    );
    // It stays on the page.
    expect(screen.getByRole('tab', { name: 'Sources' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('Capture N files with nothing left to queue says so', async () => {
    // The count comes from the brain's health; the sources list is already empty (captured meanwhile).
    const a = setup(brainView(), { 'brain:sources': () => [] });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Files and notes you add'));
    await userEvent.click(
      within(
        screen.getByRole('region', { name: 'Source: Files and notes you add' }),
      ).getByRole('button', { name: /^Capture \d+ files$/ }),
    );
    await waitFor(() =>
      expect(useStore.getState().notices.map((n) => n.message)).toContain(
        'Nothing waits to be captured now.',
      ),
    );
    expect(names(a)).not.toContain('brain:run');
  });

  it('Refresh all on an archived brain refreshes neither the wiki nor Azure', async () => {
    const a = setup(brainView({ wiki, templatesVersion: 99, archived: true }), {
      'brain:refresh': refreshed,
      'brain:azure:status': azureWith('ok'),
      'brain:azure:read': azureRead,
    });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    const button = screen.getByRole('button', { name: 'Refresh all' });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(names(a)).not.toContain('brain:refresh');
    expect(names(a)).not.toContain('brain:azure:read');
  });

  it('Refresh all starts the wiki refresh, the sync and the Azure read and no brain:run', async () => {
    const a = setup(sharedBrain({ wiki, templatesVersion: 99 }), {
      'brain:refresh': refreshed,
      'brain:azure:status': azureWith('ok'),
      'brain:azure:read': azureRead,
    });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    const syncs = () => names(a).filter((c) => c === 'brain:syncNow').length;
    const before = syncs();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh all' }));
    await waitFor(() => {
      expect(names(a)).toContain('brain:refresh');
      expect(names(a)).toContain('brain:azure:read');
      expect(syncs()).toBe(before + 1);
    });
    expect(names(a)).not.toContain('brain:run');
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'sources-refresh-all' },
      }),
    );
  });

  it('Refresh all reports a failure in its own words and still starts the others', async () => {
    const a = setup(brainView({ wiki, templatesVersion: 99 }), {
      'brain:refresh': () => Promise.reject(new Error('offline')),
      'brain:azure:status': azureWith('ok'),
      'brain:azure:read': () => ({
        ...azureRead(),
        ok: false,
        problem: 'signed-out' as const,
      }),
    });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh all' }));
    await waitFor(() => expect(names(a)).toContain('brain:azure:read'));
    await waitFor(() =>
      expect(useStore.getState().notices.map((n) => n.message)).toEqual(
        expect.arrayContaining([
          'offline',
          'The Azure read did not get through: not signed in to Azure.',
        ]),
      ),
    );
  });

  it('Refresh all does not read Azure while Azure CLI is missing', async () => {
    const a = setup(brainView({ templatesVersion: 99 }), {
      'brain:azure:status': azureWith('missing'),
      'brain:azure:read': azureRead,
    });
    render(<BrainScreen brainId="b1" />);
    await openSources();
    const button = screen.getByRole('button', { name: 'Refresh all' });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(names(a)).not.toContain('brain:azure:read');
  });

  it('Refresh all on a brain with no wiki, not shared and no Azure calls nothing', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await openSources();
    const button = screen.getByRole('button', { name: 'Refresh all' });
    const before = a.calls.length;
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    const after = a.calls.slice(before).map((c) => c.channel);
    for (const channel of [
      'brain:refresh',
      'brain:syncNow',
      'brain:azure:read',
      'brain:run',
    ])
      expect(after).not.toContain(channel);
  });

  it('opening the tab does not fetch its inputs before it is chosen', async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('tab', { name: 'Sources' });
    expect(names(a)).not.toContain('brain:runs');
    // The System tab asks the files whether Azure was read; the Sources page's status (which runs `az`) waits.
    expect(names(a)).not.toContain('brain:azure:status');
    await openSources();
    expect(names(a)).toContain('brain:runs');
  });

  it('Brain settings in the panel goes to the brain settings of its project', async () => {
    setup(brainView({ templatesVersion: 6 }));
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Azure DevOps wiki'));
    const panel = within(
      screen.getByRole('region', { name: 'Source: Azure DevOps wiki' }),
    );
    await userEvent.click(panel.getByRole('button', { name: 'Open settings' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });
});

describe('BrainScreen System', () => {
  const kv = {
    key: 'dev/vaults-kv-orders-dev',
    file: 'sources/azure/dev/vaults-kv-orders-dev.md',
    id: '/subscriptions/s/resourceGroups/rg-orders-dev/providers/microsoft.keyvault/vaults/kv-orders-dev',
    name: 'kv-orders-dev',
    type: 'microsoft.keyvault/vaults',
    group: 'rg-orders-dev',
    location: 'westeurope',
    facts: [],
    parts: [],
    moreNotListed: [],
  };
  const map = () => ({
    environments: [
      {
        slug: 'dev',
        name: 'dev',
        readOn: '2026-12-14 07:12 UTC',
        notRefreshed: false,
        subscription: 'Contoso dev',
        groups: ['rg-orders-dev'],
        resources: [kv],
        lines: [],
        notReadable: [],
        failed: [],
      },
    ],
    pagesByResource: { 'kv-orders-dev': ['wiki/secrets.md'] },
    resourcesByPage: { 'wiki/secrets.md': ['kv-orders-dev'] },
  });

  it('has no System tab for a brain without Azure overviews', async () => {
    const a = setup(brainView(), { 'brain:azure:overviews': () => [] });
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('tab', { name: 'Sources' });
    await waitFor(() => expect(names(a)).toContain('brain:azure:overviews'));
    expect(screen.queryByRole('tab', { name: 'System' })).toBeNull();
    // Asked from files, never through `az`.
    expect(names(a)).not.toContain('brain:azure:status');
  });

  it('shows the System tab after Sources when Azure was read, and opens the map', async () => {
    const a = setup(brainView(), {
      'brain:azure:overviews': () => ['dev'],
      'brain:azure:map': map,
    });
    render(<BrainScreen brainId="b1" />);
    const tab = await screen.findByRole('tab', { name: 'System' });
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs.indexOf('System')).toBe(tabs.indexOf('Sources') + 1);
    await userEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByRole('button', { name: /^rg-orders-dev\b/ }),
    ).toBeInTheDocument();
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'view-system' },
      }),
    );
    // Like Sources and Explore, System is never the remembered view.
    expect(localStorage.getItem('shellie.brain.view.b1')).toBeNull();
  });

  it('the tab appears when the brain changes and Azure has been read since', async () => {
    let overviews: string[] = [];
    const a = setup(brainView(), {
      'brain:azure:overviews': () => overviews,
      'brain:azure:map': map,
    });
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('tab', { name: 'Sources' });
    await waitFor(() => expect(names(a)).toContain('brain:azure:overviews'));
    expect(screen.queryByRole('tab', { name: 'System' })).toBeNull();
    overviews = ['dev'];
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    expect(
      await screen.findByRole('tab', { name: 'System' }, { timeout: 2000 }),
    ).toBeInTheDocument();
  });

  it('a resource from the route is not selected again after leaving System and coming back', async () => {
    setup(brainView(), {
      'brain:azure:overviews': () => ['dev'],
      'brain:azure:map': map,
    });
    useStore.setState({
      screen: {
        kind: 'brain',
        brainId: 'b1',
        focus: 'system',
        resource: 'dev/vaults-kv-orders-dev',
      },
    });
    /** What App does: the screen's props come from the route. */
    function Routed() {
      const s = useStore((st) => st.screen);
      return s.kind === 'brain' ? (
        <BrainScreen
          brainId={s.brainId}
          focus={s.focus}
          resource={s.resource}
        />
      ) : null;
    }
    render(<Routed />);
    expect(
      await screen.findByRole('button', { name: /^kv-orders-dev\b/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'system',
    });
    await userEvent.click(screen.getByRole('tab', { name: 'System' }));
    expect(
      await screen.findByRole('button', { name: /^rg-orders-dev\b/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^kv-orders-dev\b/ }),
    ).toBeNull();
  });

  it('a route with focus system and a resource opens the map on it, its page opens in Read', async () => {
    const a = setup(brainView(), {
      'brain:azure:overviews': () => ['dev'],
      'brain:azure:map': map,
      'brain:pages': () => [page('wiki/secrets.md', 'Secrets')],
    });
    render(
      <BrainScreen
        brainId="b1"
        focus="system"
        resource="dev/vaults-kv-orders-dev"
      />,
    );
    const card = await screen.findByRole('button', {
      name: /^kv-orders-dev\b/,
    });
    expect(card).toHaveAttribute('aria-pressed', 'true');
    const strip = within(screen.getByRole('region', { name: 'Details' }));
    await userEvent.click(
      strip.getByRole('button', { name: 'Open in the brain' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:openSource',
      args: ['b1', 'sources/azure/dev/vaults-kv-orders-dev.md'],
    });
    await userEvent.click(
      await strip.findByRole('button', { name: 'Secrets' }),
    );
    expect(screen.getByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('asks for the map only when the brain has Azure overviews', async () => {
    const a = setup(brainView(), {
      'brain:azure:overviews': () => [],
      'brain:azure:map': map,
    });
    render(<BrainScreen brainId="b1" />);
    await waitFor(() => expect(names(a)).toContain('brain:azure:overviews'));
    await new Promise((r) => setTimeout(r, 30));
    expect(names(a)).not.toContain('brain:azure:map');
  });

  it('a page that names a resource has a Runs on chip that opens the map on it', async () => {
    const a = setup(brainView(), {
      'brain:azure:overviews': () => ['dev'],
      'brain:azure:map': map,
      'brain:pages': () => [page('wiki/secrets.md', 'Secrets')],
      'brain:read': () => ({ text: '---\ntitle: Secrets\n---\n\nBody.\n' }),
    });
    // The route's resource reaches the screen as a prop, as App passes it.
    function Routed() {
      const route = useStore((st) => st.screen);
      return (
        <BrainScreen
          brainId="b1"
          open={{ path: 'wiki/secrets.md', n: 1 }}
          focus={route.kind === 'brain' ? route.focus : undefined}
          resource={route.kind === 'brain' ? route.resource : undefined}
        />
      );
    }
    render(<Routed />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'kv-orders-dev' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'system',
      resource: 'dev/vaults-kv-orders-dev',
    });
    const card = await screen.findByRole('button', {
      name: /^kv-orders-dev\b/,
    });
    expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'system-from-page' },
      }),
    );
  });

  it('a route to System on a brain never read shows the one line and goes to Sources › Azure', async () => {
    setup(brainView(), {
      'brain:azure:overviews': () => [],
      'brain:azure:map': () => ({
        environments: [],
        pagesByResource: {},
        resourcesByPage: {},
      }),
    });
    render(<BrainScreen brainId="b1" focus="system" />);
    expect(await screen.findByRole('tab', { name: 'System' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await screen.findByText('Shellie has not read Azure for this brain yet.');
    await userEvent.click(
      screen.getByRole('button', { name: 'Set up in Sources' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'sources',
      source: 'azure',
    });
  });
});

describe('BrainScreen Ontology', () => {
  it('the Ontology tab, after System, asks the map only once chosen and draws it', async () => {
    const a = setup(brainView({ templatesVersion: 18 }), {
      'brain:ontology:map': () => ontologySample(),
    });
    render(<BrainScreen brainId="b1" />);
    const tab = await screen.findByRole('tab', { name: 'Ontology' });
    expect(names(a)).not.toContain('brain:ontology:map');
    await userEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByText('Facts inside pages · core'),
    ).toBeInTheDocument();
    expect(names(a)).toContain('brain:ontology:map');
  });

  it('marks the Ontology tab while a proposal waits, from the status and not the map', async () => {
    const a = setup(brainView({ templatesVersion: 18 }), {
      'brain:ontology:status': () => ({
        proposalWaits: true,
        proposalInvalid: null,
        canTakeBack: false,
        backfill: null,
        proposeGaveUp: false,
      }),
    });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByRole('tab', { name: 'Ontology, a proposal waits' }),
    ).toBeInTheDocument();
    expect(names(a)).not.toContain('brain:ontology:map');
  });

  it('asks no ontology status for a brain below templates 18', async () => {
    const a = setup(brainView({ templatesVersion: 17 }));
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('tab', { name: 'Ontology' });
    await new Promise((r) => setTimeout(r, 20));
    expect(names(a)).not.toContain('brain:ontology:status');
  });

  it('a route with focus ontology opens on it; below templates 18 it says to update skills', async () => {
    setup(brainView({ templatesVersion: 17 }), {
      'brain:ontology:map': () => ontologySample(),
    });
    render(<BrainScreen brainId="b1" focus="ontology" />);
    expect(
      await screen.findByText('Update skills to get the ontology'),
    ).toBeInTheDocument();
  });
});
