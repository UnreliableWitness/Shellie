import { partOf } from '../test-helpers/projectScreen';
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
import { useBots } from '../components/bots/useBots';
import { shortcutCommands } from '../commands/registry';
import { useStore } from '../store';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { listedBrain, brainJob, brainView } from '../test-helpers/brainFixture';
import { sample as ontologySample } from '../test-helpers/ontologySample';
import { projectView, viewRepo } from '../test-helpers/projectViewFixture';
import { forgetShareWaiting } from '../components/brain/share/shareWait';
import { BrainScreen } from './BrainScreen';
import {
  botsView,
  keeperCard,
  keeperProposal,
} from '../test-helpers/botFixtures';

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
  repositories: [],
  repository: null,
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

  it('has a tab for what dreaming proposes, which counts what waits for a look', async () => {
    const staged = (id: string) => ({
      id,
      work: `item-${id}`,
      title: 'Login page',
      from: 'finish' as const,
      ways: ['1', '2'].map((n) => ({
        id: id + n,
        known: id === 'b' && n === '2' ? 'staged:a2' : null,
        when: `it is ${id}${n}`,
        steps: [{ do: 'Do it.', needs: '', outside: false }],
        ends: '',
      })),
    });
    let waits = 3;
    const a = setup(brainView({ templatesVersion: 23 }), {
      'brain:ways:count': () => waits,
      'brain:ways:view': () => ({
        ready: true,
        ways: [],
        training: { state: 'idle', done: 2, of: 2, reason: null },
        staged: [staged('a'), staged('b')],
        week: { proven: [], doubtful: [], cameBack: [] },
        notWanted: 0,
        waits: [],
        byItself: null,
      }),
    });
    render(<BrainScreen brainId="b1" />);
    const tab = await screen.findByRole('tab', {
      name: 'Dreams, 3 to look at',
    });
    expect(tab).toHaveTextContent('Dreams3');
    // The number follows the brain; the ways themselves are read once the tab is opened.
    waits = 4;
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(tab).toHaveTextContent('Dreams4'));
    const reads = () => names(a).filter((c) => c === 'brain:ways:view').length;
    expect(reads()).toBe(0);
    await userEvent.click(tab);
    // Now it is the length of the list.
    await waitFor(() => expect(tab).toHaveTextContent('Dreams3'));
    expect(await screen.findByText('When it is a1')).toBeInTheDocument();
    expect(JSON.stringify(a.tracked)).toContain('"view-dreams"');
    // What was kept survives a look elsewhere.
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByText('Proposal 2 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Sources' }));
    waits = 5;
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(tab).toHaveTextContent('Dreams5'));
    expect(reads()).toBe(1);
    await userEvent.click(screen.getByRole('tab', { name: /^Dreams/ }));
    expect(screen.getByText('Proposal 2 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(/You kept this\./)).toBeInTheDocument();
    // What changed meanwhile is read once.
    await waitFor(() => expect(tab).toHaveTextContent('Dreams3'));
    expect(reads()).toBe(2);
  });

  it('opens on the ways of working when the route asks', async () => {
    setup();
    render(<BrainScreen brainId="b1" focus="ways" />);
    expect(
      await screen.findByText(
        "Update this brain's skills to learn ways of working.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Ways of working' }),
    ).toHaveAttribute('aria-selected', 'true');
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

  it("offers questions to start from on Home's empty answers, put in the box and not sent", async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" focus="ask" />);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'What has been decided so far?',
      }),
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
    render(<BrainScreen brainId="b1" focus="wiki" />);
    expect(
      await screen.findByText('The pages could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^No pages yet/)).toBeNull();
  });

  it('history that cannot be read says so on Home, not that nothing was added', async () => {
    setup(brainView(), {
      'brain:activity': () => Promise.reject(new Error('EACCES')),
    });
    render(<BrainScreen brainId="b1" />);
    expect(
      await screen.findByText('The changes could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has been added/)).toBeNull();
  });

  it('never reads the links of a brain without parts', async () => {
    const api = setup(brainView(), {
      'brain:pages': () => [page('wiki/a.md', 'Page A')],
    });
    render(<BrainScreen brainId="b1" />);
    await waitFor(() => expect(names(api)).toContain('brain:pages'));
    await screen.findByRole('tab', { name: /^Home/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(names(api)).not.toContain('brain:links:view');
  });

  it('counts the pages Shellie was unsure about in the Home tab', async () => {
    setup(brainView(), {
      'brain:pages': () => [
        page('wiki/a.md', 'A'),
        {
          ...page('wiki/web.md', 'web'),
          repository: { role: 'work' as const, relations: [] },
        },
      ],
      'brain:links:view': () => ({
        ready: true,
        offer: null,
        running: null,
        runningElsewhere: false,
        last: null,
        unsure: [
          {
            page: 'wiki/a.md',
            title: 'A',
            repository: 'wiki/web.md',
            repositoryTitle: 'web',
            reason: '',
          },
        ],
        reasons: {},
      }),
    });
    render(<BrainScreen brainId="b1" />);
    const home = await screen.findByRole('tab', { name: /^Home/ });
    await waitFor(() => expect(home).toHaveTextContent('1'));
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

  it('the Home tab says how many questions wait, as the list on Home does', async () => {
    setup(brainView({ templatesVersion: 9 }), {
      'brain:conflicts': () => ({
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
      }),
      'bot:get': () =>
        botsView({
          brain: { id: 'b1', name: 'Brain', shared: false },
          bots: [keeperCard()],
          proposals: [
            keeperProposal({ id: 'p1' }),
            keeperProposal({ id: 'p2' }),
          ],
        }),
    });
    render(<BrainScreen brainId="b1" focus="wiki" />);
    const home = await screen.findByRole('tab', { name: 'Home, 3 questions' });
    expect(home).toHaveTextContent('Home3');
  });

  it('the Home tab is only Home when nothing asks', async () => {
    setup();
    render(<BrainScreen brainId="b1" />);
    expect(await screen.findByRole('tab', { name: 'Home' })).toHaveTextContent(
      /^Home$/,
    );
  });

  it('says before a run that Codex is too old for it', async () => {
    const options = { ...brainView().options, agent: 'codex' as const };
    setup(brainView({ options }), {
      'setup:cached': () => ({
        checkedAt: 'x',
        checks: [{ id: 'codex', state: 'ok', detail: '0.179.0', needed: true }],
      }),
    });
    render(<BrainScreen brainId="b1" />);
    const run = await openAdd();
    expect(await run.findByTestId('agent-setup-line')).toHaveTextContent(
      'This needs Codex 0.180.0 or later, and this computer has 0.179.0. Install on This computer',
    );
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

  it("answers a question in place on Home's answers, without a terminal", async () => {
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
    render(<BrainScreen brainId="b1" focus="ask" />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Question for the brain' }),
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

  it("opens on Home's answers with the cursor in the box when the route asks for Ask", async () => {
    const a = setup();
    render(<BrainScreen brainId="b1" focus="ask" />);
    const box = await screen.findByRole('textbox', {
      name: 'Question for the brain',
    });
    expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: /Back to Home/ })).toBeVisible();
    await waitFor(() => expect(box).toHaveFocus());
    expect(a.tracked).toContainEqual(
      expect.objectContaining({
        name: 'brain.screen.action',
        props: { action: 'view-home' },
      }),
    );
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
    render(<BrainScreen brainId="b1" focus="ask" />);
    const list = within(
      await screen.findByRole('navigation', { name: 'Questions' }),
    );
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

  describe('the tabs and the routes', () => {
    const withPages = () =>
      setup(brainView(), {
        'brain:pages': () => [
          page('wiki/a.md', 'Page A'),
          { ...page('wiki/b.md', 'Page B'), linkedFrom: ['wiki/a.md'] },
        ],
        'brain:sources': () => [],
        'brain:search': () => [],
        'brain:read': (_id, rel) => ({ text: `Text of ${rel}\n` }),
      });
    const selected = () =>
      within(screen.getByRole('tablist', { name: 'View' })).getByRole('tab', {
        selected: true,
      }).textContent;
    const sky = () => screen.findByRole('region', { name: 'The brain' });

    it('has eight tabs, Home first, and opens a brain not opened before on Home', async () => {
      const a = withPages();
      render(<BrainScreen brainId="b1" />);
      await sky();
      expect(
        within(screen.getByRole('tablist', { name: 'View' }))
          .getAllByRole('tab')
          .map((t) => t.firstChild?.textContent),
      ).toEqual([
        'Home',
        'Project',
        'Read',
        'Add',
        'Sources',
        'Ontology',
        'Dreams',
        'Ways of working',
      ]);
      expect(selected()).toBe('Home');
      expect(a.tracked).toContainEqual(
        expect.objectContaining({
          name: 'brain.screen.action',
          props: { action: 'view-home' },
        }),
      );
    });

    it.each([
      ['explore', 'Home'],
      ['home', 'Home'],
      ['wiki', 'Read'],
      ['drop', 'Add'],
      ['sources', 'Sources'],
      ['ontology', 'Ontology'],
      ['project', 'Project'],
    ] as const)('a route with focus %s opens %s', async (focus, tab) => {
      withPages();
      render(<BrainScreen brainId="b1" focus={focus} />);
      await screen.findByRole('tab', { name: /^Home/ });
      expect(selected()).toMatch(new RegExp(`^${tab}`));
    });

    it('a remembered view that is gone opens Home; Read and Add are still opened on', async () => {
      withPages();
      for (const [remembered, tab] of [
        ['explore', 'Home'],
        ['ask', 'Home'],
        ['history', 'Home'],
        ['read', 'Read'],
        ['add', 'Add'],
      ]) {
        localStorage.setItem('shellie.brain.view.b1', remembered);
        render(<BrainScreen brainId="b1" />);
        await screen.findByRole('tab', { name: /^Home/ });
        expect(selected(), remembered).toMatch(new RegExp(`^${tab}`));
        cleanup();
      }
    });

    it('Home chosen is remembered, and so is Read; the sky waits until Home shows', async () => {
      withPages();
      render(<BrainScreen brainId="b1" focus="wiki" />);
      await screen.findByRole('button', { name: /Page A/ });
      expect(screen.queryByRole('region', { name: 'The brain' })).toBeNull();
      await userEvent.click(screen.getByRole('tab', { name: 'Home' }));
      expect(await sky()).toBeVisible();
      expect(localStorage.getItem('shellie.brain.view.b1')).toBe('home');
      await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
      expect(localStorage.getItem('shellie.brain.view.b1')).toBe('read');
      cleanup();
      render(<BrainScreen brainId="b1" />);
      await screen.findByRole('tab', { name: 'Home' });
      expect(selected()).toBe('Read');
    });

    it('Read is not made until it is first chosen; a page Home opens opens in it and stays open', async () => {
      withPages();
      render(<BrainScreen brainId="b1" />);
      await sky();
      expect(document.querySelector('.brain-view-read')).toBeNull();
      expect(screen.queryByLabelText('Search the brain')).toBeNull();
      // From Home's panel: a chosen star, then Open.
      await userEvent.type(
        screen.getByRole('combobox', { name: /What do you want to know/ }),
        'Page B{ArrowDown}{Enter}',
      );
      await userEvent.click(
        within(screen.getByRole('region', { name: 'Chosen' })).getByRole(
          'button',
          { name: /^Open/ },
        ),
      );
      expect(selected()).toBe('Read');
      expect(await screen.findByText('Text of wiki/b.md')).toBeVisible();
      await userEvent.click(screen.getByRole('tab', { name: 'Home' }));
      expect(screen.getByText('Text of wiki/b.md')).not.toBeVisible();
      await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
      expect(screen.getByText('Text of wiki/b.md')).toBeVisible();
    });

    it('Read has no sky: it is for reading, and Home has the sky', async () => {
      withPages();
      render(<BrainScreen brainId="b1" focus="wiki" />);
      await screen.findByRole('button', { name: /Page A/ });
      expect(
        screen.queryByRole('button', { name: 'See the brain on Home' }),
      ).toBeNull();
    });

    it("Mod+L on another view opens Home's answers with the cursor in the box", async () => {
      withPages();
      render(<BrainScreen brainId="b1" focus="wiki" />);
      await screen.findByRole('button', { name: /Page A/ });
      const command = shortcutCommands().find((c) => c.id === 'ask.focus')!;
      act(() => command.run());
      expect(selected()).toBe('Home');
      await waitFor(() =>
        expect(
          screen.getByRole('textbox', { name: 'Question for the brain' }),
        ).toHaveFocus(),
      );
    });

    it("Health's What changed after a tidy opens Home's history", async () => {
      const healthy = brainView();
      const tidied = brainView({
        health: {
          ...healthy.health!,
          tidy: {
            ...healthy.health!.tidy,
            last: { commit: 'abc', at: '2026-12-10T10:00:00.000Z' },
          },
        },
      });
      setup(tidied, {
        'brain:activity': () => [
          {
            id: 'c1',
            at: new Date().toISOString(),
            who: 'Me',
            me: true,
            kind: 'fixed',
            subject: null,
            pages: [],
            morePages: 0,
          },
        ],
      });
      render(<BrainScreen brainId="b1" focus="drop" />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'What changed' }),
      );
      expect(selected()).toBe('Home');
      expect(
        screen.getByRole('button', { name: /Back to Home/ }),
      ).toBeVisible();
      // The whole history, in Home's words; the side column with the same entry is hidden.
      const history = document.querySelector<HTMLElement>('.bhome-history')!;
      expect(
        await within(history).findByText(/repaired small mistakes/),
      ).toBeVisible();
    });

    it('sends no view words for Ask, Explore or History any more', async () => {
      const a = withPages();
      render(<BrainScreen brainId="b1" focus="ask" />);
      await userEvent.click(await screen.findByRole('tab', { name: 'Read' }));
      await userEvent.click(screen.getByRole('tab', { name: 'Home' }));
      const views = a.tracked
        .map((t) => (t.props as { action?: string } | undefined)?.action)
        .filter((x) => x?.startsWith('view-'));
      expect(views).toEqual(['view-home', 'view-read', 'view-home']);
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
    render(<BrainScreen brainId="b1" focus="wiki" />);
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
    render(<BrainScreen brainId="b1" focus="wiki" />);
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
    render(<BrainScreen brainId="b1" focus="ask" />);
    const question = await screen.findByRole('textbox', {
      name: 'Question for the brain',
    });
    question.focus();
    await userEvent.keyboard('{Meta>}k{/Meta}');
    expect(question).toHaveFocus();
  });

  it('opens on Read for its route, opens a page from the tree, and renders the log', async () => {
    const a = setup(brainView(), {
      'brain:pages': () => [page('wiki/a.md', 'Page A')],
      'brain:read': (_id, rel) => ({
        text:
          rel === 'log.md'
            ? '# Log\n\n- did a thing'
            : '---\ntitle: Page A\n---\n\n# Page A\n\nBody of A.',
      }),
    });
    render(<BrainScreen brainId="b1" focus="wiki" />);
    expect(await screen.findByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Page A/ }),
    );
    expect(await screen.findByText('Body of A.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Contents' }));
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
    expect(await screen.findByRole('tab', { name: 'Home' })).toHaveAttribute(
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

  it('an empty brain offers Add a source on Read, which opens Add', async () => {
    setup(brainView(), { 'brain:pages': () => [] });
    render(<BrainScreen brainId="b1" focus="wiki" />);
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
    render(<BrainScreen brainId="b1" focus="wiki" />);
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
  it.each([
    ['not shared', null, ['Share with colleagues']],
    ['shared through git', 'company', ['Join link']],
    ['shared through Teams', 'folder', []],
  ] as const)('%s: offers %s what it can', async (_, home, offered) => {
    const b = sharedBrain();
    setup(home ? { ...b, sharing: { ...b.sharing!, home } } : undefined);
    render(<BrainScreen brainId="b1" />);
    await screen.findByRole('button', { name: 'More' });
    expect(
      ['Share with colleagues', 'Join link'].filter((name) =>
        screen.queryByRole('button', { name }),
      ),
    ).toEqual(offered);
  });
  it('opens on sharing when it was asked for, but not a brain that is shared', async () => {
    forgetShareWaiting();
    setup();
    const at = { kind: 'brain', brainId: 'b1', focus: 'home' } as const;
    useStore.setState({ screen: { ...at, share: true } });
    const { unmount } = render(<BrainScreen brainId="b1" share />);
    await screen.findByRole('dialog', { name: 'Share with colleagues' });
    // Asked once: the way back to this page does not open it again.
    expect(useStore.getState().screen).toEqual(at);
    unmount();
    setup(sharedBrain());
    render(<BrainScreen brainId="b1" share />);
    await screen.findByRole('button', { name: 'Join link' });
    expect(
      screen.queryByRole('dialog', { name: 'Share with colleagues' }),
    ).toBeNull();
  });
  it('a share goes on when the card closes, and the card comes back with its result', async () => {
    forgetShareWaiting();
    let done: (r: { status: 'shared'; joinLink: string }) => void = () =>
      undefined;
    const a = setup(brainView(), {
      // A list without the brain would say that it is gone, and end the share.
      'brain:list': () => [listedBrain({ id: 'b1' })],
      'brain:share': () =>
        new Promise<{ status: 'shared'; joinLink: string }>((r) => (done = r)),
    });
    const first = render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Share with colleagues' }),
    );
    const on = await screen.findByRole('button', { name: 'Continue' });
    await waitFor(() => expect(on).toBeEnabled());
    await userEvent.click(on);
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    first.unmount();
    // Another page and back: the card is there, at the same share.
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(
      screen.queryByRole('dialog', { name: 'Share with colleagues' }),
    ).toBeNull();
    await act(async () => done({ status: 'shared', joinLink: 'shellie://x' }));
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://x',
    );
    expect(names(a).filter((c) => c === 'brain:share')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(
      screen.queryByRole('dialog', { name: 'Share with colleagues' }),
    ).toBeNull();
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
  it('asks a colleague of a GitHub project for access to the repo, not to Azure DevOps', async () => {
    const b = sharedBrain();
    setup({
      ...b,
      sharing: {
        ...b.sharing!,
        home: 'customer',
        homeOrganizationUrl: 'https://github.com/acme',
      },
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Join link' }),
    );
    expect(
      await screen.findByText(/They need access to the repo\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Azure DevOps/)).not.toBeInTheDocument();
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
      await screen.findByText('read plan.md and updated 2 pages'),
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

describe('BrainScreen of a brain in a Teams folder', () => {
  const inTeams = (over: object = {}, folder: object = {}) => {
    const b = sharedBrain();
    return {
      ...b,
      sharing: {
        ...b.sharing!,
        home: 'folder' as const,
        lastPushAt: null,
        ...over,
        folder: {
          path: '/od/Shellie brain - Acme',
          id: 'x',
          installDir: 'me-1',
          waiting: [],
          dirtySince: null,
          dirtyFile: null,
          missing: 0,
          wholeError: null,
          failedSince: null,
          left: 0,
          synced: true,
          ...folder,
        },
      },
    };
  };
  const scrub = { status: 'held' as const, heldReason: 'scrub' as const };
  const field = () => screen.findByLabelText('Value to redact');

  it('Remove it opens the scrub form with the cursor in its field', async () => {
    setup(inTeams(scrub));
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove it' }),
    );
    expect(await field()).toHaveFocus();
    expect(screen.getByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // again, from another view, with the form still open
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove it' }));
    expect(await field()).toHaveFocus();
  });
  it('Remove it in Sources goes there too', async () => {
    setup(inTeams(scrub));
    render(<BrainScreen brainId="b1" focus="sources" source="team" />);
    const detail = within(
      await screen.findByRole('region', { name: 'Source: Colleagues' }),
    );
    await userEvent.click(detail.getByRole('button', { name: 'Remove it' }));
    expect(await field()).toHaveFocus();
  });
  it('the trouble stands once while Sources shows it', async () => {
    setup(inTeams({ status: 'noFolder' }));
    render(<BrainScreen brainId="b1" focus="sources" source="team" />);
    await screen.findByRole('region', { name: 'Source: Colleagues' });
    const again = () =>
      screen.getAllByRole('button', { name: 'Choose it again' });
    await waitFor(() => expect(again()).toHaveLength(1));
    // another source's panel does not show it, nor does another view
    await userEvent.click(
      screen
        .getByText('Wiki', { selector: '.brain-sources-name' })
        .closest('button')!,
    );
    expect(again()).toHaveLength(1);
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(again()).toHaveLength(1);
  });
  it('Sources fills the folder again, after it asked', async () => {
    const a = setup(inTeams({}, { missing: 2 }));
    render(<BrainScreen brainId="b1" focus="sources" source="team" />);
    const detail = within(
      await screen.findByRole('region', { name: 'Source: Colleagues' }),
    );
    await userEvent.click(
      detail.getByRole('button', { name: 'Fill the folder again' }),
    );
    expect(names(a)).not.toContain('brain:fillFolderAgain');
    await userEvent.click(
      detail.getByRole('button', { name: 'Fill it again' }),
    );
    expect(names(a)).toContain('brain:fillFolderAgain');
  });
  const doScrub = async (result: object) => {
    setup(inTeams(scrub), {
      'brain:scrub': () => ({ files: 0, skipped: 0, ...result }),
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove it' }),
    );
    await userEvent.type(await field(), 'hunter2x!');
    await userEvent.click(
      screen.getByRole('button', { name: 'Redact everywhere' }),
    );
  };
  const said = () => useStore.getState().notices.map((n) => n.message);
  it('a scrub that ended the hold says so', async () => {
    await doScrub({ released: true });
    await waitFor(() =>
      expect(said()).toContain('Done. Nothing that waits holds it any more.'),
    );
    expect(said().join()).not.toContain('No file held that value');
  });
  it('does not say Done when a file was not scanned', async () => {
    const note =
      '1 file over 20 MB was not scanned. Nothing is sent until you have checked it.';
    await doScrub({ skipped: 1, released: true, note });
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(said().join()).not.toContain('Done');
  });
  it('the scrub form speaks of the Teams folder, not of a server', async () => {
    setup(inTeams(scrub));
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove it' }),
    );
    expect(
      screen.getByText(
        "This brain is shared. Files already sent stay in the Teams folder and in SharePoint's history; a real secret that got out must be changed.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The server keeps/)).not.toBeInTheDocument();
  });
  it('what stays in Teams after a scrub is said until the person closes it', async () => {
    const note = 'Files already sent stay in the Teams folder.';
    await doScrub({ files: 1, sentBefore: true, note });
    expect(await screen.findByText(note)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close note' }));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Scrub a value…' }),
    ).toHaveFocus();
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
    return screen.findByText(/^(Wiki|Azure DevOps wiki|Confluence)$/, {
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

  it('Remove N pages on a Confluence wiki refreshes, and lets that many go', async () => {
    const confluence = {
      kind: 'confluence' as const,
      siteUrl: 'https://acme.atlassian.net',
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    };
    const at = new Date().toISOString();
    const a = setup(
      brainView({ confluence, confluenceEmail: 'ann@acme.example' }),
      {
        'brain:refresh': refreshed,
        'brain:runs': () => ({
          since: at,
          runs: [
            {
              id: 'r1',
              brainId: 'b1',
              channel: 'wiki',
              outcome: 'failed',
              startedAt: null,
              at,
              sessionId: null,
              byHand: false,
              agent: false,
              counts: { lost: 38 },
              tokens: 0,
              costEur: 0,
            },
          ],
        }),
      },
    );
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Confluence'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove 38 pages' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:refresh',
        args: ['b1', false, 38],
      }),
    );
  });

  it('Refresh all leaves Confluence to the keeper’s computer', async () => {
    const a = setup(
      brainView({
        confluence: {
          kind: 'confluence',
          siteUrl: 'https://acme.atlassian.net',
          spaceId: '1',
          spaceKey: 'HB',
          spaceName: 'Handbook',
          rootPageId: null,
          rootTitle: null,
        },
        keeper: { installId: 'k', name: 'Anna', me: false, members: [] },
      }),
    );
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh all' }));
    expect(a.calls.some((c) => c.channel === 'brain:refresh')).toBe(false);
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
    // The Sources page's status (which runs `az`) waits.
    expect(names(a)).not.toContain('brain:azure:status');
    await openSources();
    expect(names(a)).toContain('brain:runs');
  });

  it('Brain settings in the panel goes to the brain settings of its project', async () => {
    setup(
      brainView({
        templatesVersion: 6,
        sharing: {
          home: 'company',
          remoteUrl: 'https://dev.azure.com/acme/Brains/_git/acme',
          repositoryId: 'repo',
          homeOrganizationUrl: 'https://dev.azure.com/acme',
          homeProject: 'Brains',
          joinedAt: '2026-12-01T09:00:00Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'unauthorized',
          heldFile: null,
          heldReason: null,
        },
      }),
    );
    render(<BrainScreen brainId="b1" />);
    await openSources();
    await userEvent.click(row('Colleagues'));
    const panel = within(
      screen.getByRole('region', { name: 'Source: Colleagues' }),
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

describe('BrainScreen Project', () => {
  it('the Project tab, after Home, keeps an edit while another view is looked at', async () => {
    const a = setup(brainView({ templatesVersion: 20 }), {
      'brain:project:get': () => projectView({ repositories: [viewRepo()] }),
    });
    render(<BrainScreen brainId="b1" />);
    const tab = await screen.findByRole('tab', { name: 'Project' });
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs.indexOf('Project')).toBe(tabs.indexOf('Home') + 1);
    await userEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(names(a)).toContain('brain:project:get');
    const card = within(await partOf('api'));
    await userEvent.click(
      card.getByRole('radio', { name: /^It is an example/ }),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Project' }));
    expect(
      (
        card.getByRole('radio', {
          name: /^It is an example/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  const offerSetup = (v = 20) =>
    setup(brainView({ templatesVersion: v }), {
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(),
            viewRepo({ state: 'proposed', path: 'wiki/shellie-repo-new.md' }),
          ],
        }),
    });

  it('offers Describe the project in the header, asked once, and the chip opens the view', async () => {
    useStore.setState({ connections: [{ id: 'c1' } as never] });
    const a = offerSetup();
    render(<BrainScreen brainId="b1" />);
    const chip = await screen.findByRole('button', {
      name: 'Describe the project',
    });
    expect(names(a).filter((c) => c === 'brain:project:get')).toHaveLength(1);
    await userEvent.click(chip);
    // The Project view takes the offer's read: still one request.
    await screen.findAllByRole('region', { name: /^Part / });
    expect(names(a).filter((c) => c === 'brain:project:get')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Project' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      screen.queryByRole('button', { name: 'Describe the project' }),
    ).toBeNull();
  });

  it('offers nothing, and reads nothing, for a brain not ready or whose connection is not here', async () => {
    useStore.setState({ connections: [{ id: 'c1' } as never] });
    const old = offerSetup(19);
    const first = render(<BrainScreen brainId="b1" />);
    await screen.findByText('Acme');
    expect(names(old)).not.toContain('brain:project:get');
    first.unmount();
    useStore.setState({ connections: [] });
    const away = offerSetup();
    render(<BrainScreen brainId="b1" />);
    await screen.findByText('Acme');
    expect(names(away)).not.toContain('brain:project:get');
    expect(
      screen.queryByRole('button', { name: 'Describe the project' }),
    ).toBeNull();
  });

  it('a route with focus project opens on it', async () => {
    setup(brainView({ templatesVersion: 19 }));
    render(<BrainScreen brainId="b1" focus="project" />);
    expect(
      await screen.findByText(
        'This brain’s skills are older than this view needs.',
      ),
    ).toBeInTheDocument();
  });
});

describe('BrainScreen Ontology', () => {
  it('the Ontology tab, after Sources, asks its data only once chosen and shows it', async () => {
    const a = setup(brainView({ templatesVersion: 18 }), {
      'brain:ontology:map': () => ontologySample(),
    });
    render(<BrainScreen brainId="b1" />);
    const tab = await screen.findByRole('tab', { name: 'Ontology' });
    expect(names(a)).not.toContain('brain:ontology:map');
    await userEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByRole('navigation', { name: 'Kinds in this brain' }),
    ).toBeInTheDocument();
    expect(names(a)).toContain('brain:ontology:map');
  });

  it('keeps an unsaved ontology text while another view is looked at', async () => {
    setup(brainView({ templatesVersion: 18 }), {
      'brain:ontology:map': () => ontologySample(),
      'brain:ontology:text': () => ({
        own: 'A gap is a page.',
        ownFile: 'ontology/sample.yaml',
        builtIn: '',
        yaml: 'module: sample\nversion: 1\n',
        sayable: true,
        version: 1,
      }),
      'brain:ontology:check': () => ({ map: ontologySample(), stopFitting: 0 }),
    });
    render(<BrainScreen brainId="b1" />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Ontology' }));
    const box = await screen.findByLabelText('This brain’s own ontology');
    fireEvent.change(box, { target: { value: 'A gap is a page.\n  A hole.' } });
    await userEvent.click(screen.getByRole('tab', { name: 'Home' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Ontology' }));
    expect(
      await screen.findByLabelText('This brain’s own ontology'),
    ).toHaveValue('A gap is a page.\n  A hole.');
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

describe('BrainScreen, Home', () => {
  const PAGES = [
    page('wiki/returns.md', 'Returns'),
    {
      ...page('wiki/shipping.md', 'Shipping'),
      linkedFrom: ['wiki/returns.md'],
    },
  ];
  const home = async (over: FakeHandlers = {}, brain = brainView()) => {
    const a = setup(brain, {
      'brain:pages': () => PAGES,
      'brain:search': () => [],
      ...over,
    });
    render(<BrainScreen brainId="b1" focus="home" />);
    await screen.findByRole('region', { name: 'The brain' });
    return a;
  };
  const box = () => screen.getByRole('combobox', { name: /want to know/ });

  it('opens on Home for its link, with its tab chosen', async () => {
    await home();
    expect(box()).toBeVisible();
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
      'Home',
    );
  });

  it('reads nothing twice', async () => {
    const a = await home();
    await screen.findByRole('button', { name: 'Read as a book' });
    for (const channel of [
      'brain:pages',
      'brain:conflicts',
      'brain:activity',
      'brain:project:get',
    ])
      expect(
        names(a).filter((c) => c === channel).length,
        channel,
      ).toBeLessThanOrEqual(1);
  });

  it('a change of the long reads is read when Read shows, not behind Home', async () => {
    const a = await home();
    const count = () => names(a).filter((c) => c === 'brain:reads').length;
    await waitFor(() => expect(count()).toBe(1));
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(count()).toBe(1);
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    await waitFor(() => expect(count()).toBe(2));
  });

  it("a change asks for the project's bots once, for the navigation and Home together", async () => {
    function Nav() {
      useBots('c1');
      return null;
    }
    const a = await home({}, brainView({ connectionId: 'c1' }));
    render(<Nav />);
    await waitFor(() => expect(names(a)).toContain('bot:get'));
    const count = () => names(a).filter((c) => c === 'bot:get').length;
    const before = count();
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(count() - before).toBe(1);
  });

  it('a history nobody can see is read when Home shows again', async () => {
    const a = await home();
    const count = () => names(a).filter((c) => c === 'brain:activity').length;
    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(count()).toBe(1);
    act(() => a.emit('brain:changed', { brainId: 'b1' }));
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(count()).toBe(1);
    await userEvent.click(screen.getByRole('tab', { name: 'Home' }));
    await waitFor(() => expect(count()).toBe(2));
  });

  it('a chosen page opens in Read, and Home is as it was on the way back', async () => {
    await home();
    await userEvent.type(box(), 'retu{Enter}');
    await userEvent.type(box(), 'how l');
    await userEvent.click(
      screen.getByRole('button', { name: 'Open this page' }),
    );
    expect(screen.getByRole('tab', { name: 'Read' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(box).toThrow();
    // Kept, not shown.
    expect(
      screen.getByRole('combobox', { name: /want to know/, hidden: true }),
    ).toHaveValue('how l');
  });

  it('a file dropped on Home waits in the box of Add', async () => {
    await home();
    const file = new File(['x'], 'returns.pdf');
    fireEvent.drop(screen.getByRole('region', { name: 'The brain' }), {
      dataTransfer: { types: ['Files'], files: [file] },
    });
    expect(screen.getByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('returns.pdf')).toBeVisible();
  });

  it('a file without a path is said on Add, not lost', async () => {
    await home();
    const mail = Object.assign(new File(['x'], 'mail'), { path: '' });
    fireEvent.drop(screen.getByRole('region', { name: 'The brain' }), {
      dataTransfer: { types: ['Files'], files: [mail] },
    });
    expect(await screen.findByText(/mail: not a file on disk/)).toBeVisible();
  });

  it('See everything marks what colleagues brought as seen, like History', async () => {
    const entry = (id: string): BrainActivityEntry => ({
      id,
      at: '2026-12-20T10:00:00.000Z',
      who: 'Anna',
      me: false,
      kind: 'source',
      subject: `${id}.pdf`,
      pages: [],
      morePages: 0,
    });
    localStorage.setItem('shellie.brain.seen.b1', JSON.stringify(['old']));
    await home({ 'brain:activity': () => [entry('new'), entry('old')] });
    await userEvent.click(
      await screen.findByRole('button', { name: 'See everything' }),
    );
    expect(screen.getByText('New')).toBeVisible();
    expect(
      JSON.parse(localStorage.getItem('shellie.brain.seen.b1')!),
    ).toContain('new');
  });

  it('what waits opens Settle', async () => {
    await home({
      'brain:conflicts': () => ({
        open: [
          {
            id: 'k1',
            kind: 'contradiction',
            page: 'wiki/returns.md',
            detail: 'x',
            at: '2026-12-01T10:00:00.000Z',
            conflict: null,
          },
        ],
        parked: [],
        settled: [],
        answers: [],
      }),
    });
    await userEvent.click(
      await screen.findByText('Two of your documents disagree'),
    );
    expect(screen.getByRole('tab', { name: /^Add/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // Settle, over Add.
    expect(screen.getByLabelText('Note for the agent')).not.toBeVisible();
  });

  it('Mod+L puts the cursor in the box of Home', async () => {
    await home();
    const command = shortcutCommands().find((c) => c.id === 'ask.focus')!;
    act(() => command.run());
    expect(box()).toHaveFocus();
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
      'Home',
    );
  });
});
