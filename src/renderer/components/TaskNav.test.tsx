import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repo, TaskView } from '../../shared/types';
import { allCommands } from '../commands/registry';
import { NeedsProvider } from '../home/useNeeds';
import { useStore } from '../store';
import { listedBrain } from '../test-helpers/brainFixture';
import { withResults } from '../test-helpers/dreamFixtures';
import { botsView } from '../test-helpers/botFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import { readingBrain, readingRead } from '../test-helpers/readingFixture';
import { type PrPulse, type PulseSnapshot } from '../../shared/pulse';
import { listTasks } from '../taskList';
import { TaskNav } from './TaskNav';

const repos: Repo[] = [
  {
    id: 'r1',
    name: 'webshop',
    path: '/src/webshop',
    baseBranch: 'main',
    connectionId: null,
    configFound: true,
    discovered: false,
    managed: false,
    overrides: {},
    workItemOnStart: {
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    },
  },
  {
    id: 'r2',
    name: 'backoffice-api',
    path: '/src/api',
    baseBranch: 'develop',
    connectionId: null,
    configFound: false,
    discovered: false,
    managed: false,
    overrides: {},
    workItemOnStart: {
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    },
  },
];
const base = {
  setup: {
    copy: true,
    commands: [],
    startClaude: true,
    openShell: true,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: 'now',
  openPeriods: [],
  time: null,
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: null,
  mainCheckoutEdits: [],
  environment: 'development' as const,
  environmentUntil: null,
  pendingCleanup: [],
  worktreeMissing: false,
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
};
const tasks: TaskView[] = [
  {
    ...base,
    id: 'a',
    repoId: 'r1',
    name: '',
    workItem: {
      id: '48213',
      type: 'User Story',
      title: 'Checkout: save address',
      url: null,
      project: null,
    },
    slug: 'a',
    branch: 'feature/48213-a',
    worktreePath: '/w/a',
    status: 'ready',
  },
  {
    ...base,
    id: 'b',
    repoId: 'r1',
    name: 'spike-new-search',
    workItem: null,
    slug: 'b',
    branch: 'feature/spike',
    worktreePath: '/w/b',
    status: 'setting-up',
  },
  {
    ...base,
    id: 'c',
    repoId: 'r2',
    name: '',
    workItem: {
      id: '47988',
      type: 'Task',
      title: 'Export orders',
      url: null,
      project: null,
    },
    slug: 'c',
    branch: 'feature/47988-c',
    worktreePath: '/w/c',
    status: 'done',
    finishedAt: 'then',
    usageSyncedAt: null,
    usageSyncError: null,
    usageCommentId: null,
    summary: null,
    pullRequest: null,
    closedTerminals: [],
    reopen: null,
    extraWorkspaces: [],
    detachedPaths: [],
    homeDropped: false,
    connectionId: null,
    mainCheckoutEdits: [],
    environment: 'development',
    environmentUntil: null,
    pendingCleanup: [],
  },
  {
    ...base,
    id: 'd',
    repoId: 'r1',
    name: '',
    workItem: {
      id: '1',
      type: 'Bug',
      title: 'Broken',
      url: null,
      project: null,
    },
    slug: 'd',
    branch: 'bugfix/1-d',
    worktreePath: '/w/d',
    status: 'setup-failed',
  },
];

const conn = (id: string, project: string) => ({
  id,
  name: 'unreliablewitness',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project,
  user: 'D',
  status: 'ok' as const,
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

beforeEach(() => {
  localStorage.clear();
  useStore.setState({
    attention: {},
    working: [],
    reading: [],
    settings: null,
    navCollapsed: false,
    navWidth: 240,
    repos,
    tasks,
    connections: [],
    notices: [],
    screen: { kind: 'task' },
    connectionId: null,
    selectedTaskId: 'a',
  });
});

describe('attention', () => {
  const withAgent = (reason: 'blocked' | 'done') => {
    installFakeApi();
    const withTerminal = {
      ...tasks[0],
      terminals: [{ id: 'c1', kind: 'claude', label: 'Claude Code' }],
    } as unknown as TaskView;
    useStore.setState({
      tasks: [withTerminal],
      // Not the current task: there Finish and Discard take the mark's place.
      selectedTaskId: null,
      attention: {
        c1: {
          reason,
          kind: 'permission',
          message: 'approve Bash: ls',
          since: 1,
        },
      },
    });
    render(<TaskNav />);
  };

  it('draws an amber line for a blocked agent, its ask in the tooltip, and no right-hand mark', () => {
    withAgent('blocked');
    expect(document.querySelector('.navglow-waits')).not.toBeNull();
    expect(document.querySelector('.navmark')).toBeNull();
    expect(
      screen.getByTitle(/^Needs permission: approve Bash: ls/),
    ).toBeInTheDocument();
  });

  it('shows the face of a bot that has the task, saying what it does', () => {
    const bot = {
      state: 'busy',
      yours: false,
      says: 'Bot is building',
      project: 'c1',
      buildId: 'b1',
    } as const;
    useStore.setState({ botWork: { [tasks[0].id]: bot } });
    render(<TaskNav />);
    expect(screen.getByRole('img', { name: 'Bot is building' })).toBeVisible();
    act(() => useStore.setState({ botWork: {} }));
    expect(screen.queryByRole('img', { name: 'Bot is building' })).toBeNull();
  });
  it('draws a blue line, not a dot, for an agent that finished its turn', () => {
    withAgent('done');
    expect(document.querySelector('.navglow-done')).not.toBeNull();
    expect(document.querySelector('.navmark')).toBeNull();
    expect(document.querySelector('.attention-dot')).toBeNull();
  });
});

describe('the quiet nav', () => {
  const conn = (id: string, project: string) =>
    ({
      id,
      name: 'acme',
      organizationUrl: 'https://dev.azure.com/acme',
      project,
      user: 'D',
      status: 'ok',
      checkedAt: null,
      userUniqueName: null,
      provider: 'azure-devops',
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: true,
        stateOverrides: {},
      },
    }) as never;
  const needsYou = () =>
    screen.queryByRole('group', { name: /^(Needs you|Now)$/ });
  const withNeeds = { wrapper: NeedsProvider };

  it('shows the palette field, My work, the tasks and New task, and of the places only Home, Sprint, the brain, Bots and Settings', async () => {
    installFakeApi({ 'brain:list': () => [listedBrain()] });
    useStore.setState({ connections: [conn('c1', 'Shellie')], reading: [] });
    render(<TaskNav />);
    expect(
      screen.getByRole('button', { name: 'Go to or run' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My work' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /New task/ }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(allCommands().map((c) => c.title)).toContain('Brain: Acme'),
    );
    for (const name of ['Week', 'Project', 'Overview', 'Dreams'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(within(needsYou()!).queryAllByRole('button')).toHaveLength(0);
  });

  it('has the project’s Home under the switcher and above Sprint, one click away', async () => {
    installFakeApi();
    useStore.setState({
      screen: { kind: 'home' },
      connections: [conn('c1', 'Shellie'), conn('c2', 'Oslo')],
      connectionId: 'c1',
    });
    render(<TaskNav />);
    const names = screen
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    const at = names.indexOf('My work');
    expect(names.slice(at, at + 4)).toEqual([
      'My work',
      'Project Shellie, switch project',
      'Home',
      'Sprint',
    ]);
    const home = screen.getByRole('button', { name: 'Home' });
    const mine = screen.getByRole('button', { name: 'My work' });
    expect(mine).toHaveAttribute('aria-current', 'page');
    expect(home).not.toHaveAttribute('aria-current');
    await userEvent.click(home);
    expect(useStore.getState().screen).toEqual({ kind: 'project' });
    expect(home).toHaveAttribute('aria-current', 'page');
    expect(mine).not.toHaveAttribute('aria-current');
  });

  it('has no Home while there is no project', () => {
    installFakeApi();
    useStore.setState({ connections: [], connectionId: null });
    render(<TaskNav />);
    expect(screen.getByRole('button', { name: 'My work' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull();
  });

  it('names the Sprint place Issues for a GitHub project', async () => {
    installFakeApi({});
    useStore.setState({
      connections: [
        { ...(conn('g1', 'Shellie Test') as object), provider: 'github' },
      ] as never,
      reading: [],
    });
    render(<TaskNav />);
    expect(screen.queryByRole('button', { name: 'Sprint' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Issues' }));
    expect(useStore.getState().screen.kind).toBe('sprint');
  });

  it('names the place Sprint for a GitHub project whose board has sprints', async () => {
    installFakeApi({});
    useStore.setState({
      connections: [
        {
          ...(conn('g1', 'Shellie Test') as object),
          provider: 'github',
          github: {
            owner: 'acme',
            ownerKind: 'organization',
            board: {
              number: 3,
              id: 'PVT',
              title: 'Shellie Test',
              statusFieldId: 'F_status',
              iterationFieldId: 'F_iter',
            },
          },
        },
      ] as never,
      reading: [],
    });
    render(<TaskNav />);
    expect(screen.queryByRole('button', { name: 'Issues' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sprint' })).toBeInTheDocument();
  });

  it('has a Bots line below the brain that says when a bot is working here', async () => {
    installFakeApi({
      'brain:list': () => [listedBrain()],
      'bot:get': () =>
        botsView({
          running: {
            runId: 'r2',
            botId: 'triage',
            itemId: 418,
            itemTitle: 'Export fails',
            startedAt: new Date().toISOString(),
            kind: 'run',
            step: null,
          },
        }),
    });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      connectionId: 'c1',
      reading: [],
    });
    render(<TaskNav />);
    const line = await screen.findByRole('button', {
      name: 'Bots, working on #418',
    });
    expect(within(line).getByText('Working')).toBeInTheDocument();
    const brain = await screen.findByRole('button', { name: 'Acme' });
    expect(
      brain.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.click(line);
    expect(useStore.getState().screen).toEqual({ kind: 'bots' });
    expect(line).toHaveAttribute('aria-current', 'page');
  });

  it('has a line per brain, with a dot while it has something to read, and a Settings line', async () => {
    installFakeApi({ 'brain:list': () => [listedBrain()] });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [
        readingBrain({
          reads: [readingRead({ work: [{ id: 412, title: 'Return flow' }] })],
        }),
      ],
    });
    render(<TaskNav />);
    const line = await screen.findByRole('button', {
      name: 'Acme, something to read',
    });
    expect(needsYou()).not.toContainElement(line);
    await userEvent.click(line);
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
    });
    expect(line).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(useStore.getState().screen.kind).toBe('settings');
    await userEvent.click(screen.getByRole('button', { name: 'Sprint' }));
    expect(useStore.getState().screen.kind).toBe('sprint');
  });

  it('lays Needs you over the foot of the list, so a line coming or going moves no task', async () => {
    installFakeApi({ 'dream:get': () => withResults() });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [],
      screen: { kind: 'sprint' },
    });
    const { container } = render(<TaskNav />, withNeeds);
    const line = await screen.findByRole('button', {
      name: /from dreaming to look at/,
    });
    // Not in the scrolling list, and not a sibling that takes height from it: both sit in one box, the block on top.
    const list = container.querySelector('.leftnav-scroll')!;
    expect(list).not.toContainElement(line);
    expect(list.parentElement).toBe(needsYou()!.parentElement);
    expect(list.parentElement).toHaveClass('leftnav-main');
    const css = readFileSync(
      path.join(__dirname, '..', 'styles', 'shell.css'),
      'utf8',
    );
    const rule = (selector: string) =>
      new RegExp(`\\n${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('\\.nav-foryou')).toContain('position: absolute;');
    expect(rule('\\.leftnav-main')).toContain('position: relative;');
    // Room at the end of the list, always there, so its last rows can be scrolled clear of the block.
    expect(rule('\\.leftnav-main \\.leftnav-scroll')).toMatch(
      /padding-bottom: \d+px;/,
    );
  });

  it('shows a Needs you line in the rail as an icon named by what waits', async () => {
    installFakeApi({ 'dream:get': () => withResults() });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [],
      navCollapsed: true,
      screen: { kind: 'sprint' },
    });
    render(<TaskNav />, withNeeds);
    const line = await screen.findByRole('button', {
      name: /from dreaming to look at/,
    });
    expect(line.title).toMatch(/from dreaming to look at/);
    expect(line).toHaveTextContent('');
    useStore.setState({ navCollapsed: false });
  });

  it('a used-up budget opens its page, and spends nothing before a person says so', async () => {
    const { calls } = installFakeApi({
      'budget:unattended': () => ({
        usedUp: [
          {
            vendor: 'claude',
            budgetEur: 150,
            spentEur: 152,
            unattendedEur: 21,
            nextDay: '2027-01-01',
            company: false,
            goesOn: false,
          },
        ],
        spentEur: 21,
        from: '2026-12-01',
        until: '2026-12-31',
        aboutEur: null,
        atMostEur: null,
        noLimit: [],
      }),
    });
    useStore.setState({ reading: [], screen: { kind: 'sprint' } });
    render(<TaskNav />, withNeeds);
    await userEvent.click(
      await screen.findByRole('button', { name: /budget is used up/ }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'cost', tab: 'limits' });
    expect(calls.some((c) => c.channel === 'budget:goOn')).toBe(false);
  });

  it('says under Needs you that a dream waits for review, opens it, and leaves the list to Home on Home', async () => {
    installFakeApi({ 'dream:get': () => withResults() });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [],
      screen: { kind: 'sprint' },
    });
    render(<TaskNav />, withNeeds);
    const line = await screen.findByRole('button', {
      name: /from dreaming to look at/,
    });
    expect(needsYou()).toContainElement(line);
    await userEvent.click(line);
    expect(useStore.getState().screen).toEqual({ kind: 'dreams' });
    expect(needsYou()).toHaveAccessibleName('Needs you');
    act(() => useStore.setState({ screen: { kind: 'home' } }));
    expect(
      screen.queryByRole('button', { name: /from dreaming to look at/ }),
    ).toBeNull();
  });
});

describe('brains', () => {
  const conn = (id: string, project: string) => ({
    id,
    name: 'unreliablewitness',
    organizationUrl: 'https://dev.azure.com/unreliablewitness',
    project,
    user: 'D',
    status: 'ok' as const,
    checkedAt: null,
    userUniqueName: null,
    provider: 'azure-devops' as const,
    workItemOnStart: {
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    },
  });

  it('offers the shared brain of the project only when there is none of its own', async () => {
    const found = [
      { repositoryId: 'r', name: 'Acme', joinLink: 'shellie://join?a' },
    ];
    useStore.setState({ connections: [conn('c1', 'Shellie')] });
    installFakeApi({ 'brain:discover': () => found });
    const first = render(<TaskNav />);
    expect(
      await screen.findByText('Your team has a brain for Shellie. Join?'),
    ).toBeInTheDocument();
    first.unmount();
    installFakeApi({
      'brain:discover': () => found,
      'brain:list': () => [listedBrain()],
    });
    render(<TaskNav />);
    await waitFor(() =>
      expect(allCommands().map((c) => c.title)).toContain('Brain: Acme'),
    );
    expect(screen.queryByText(/Your team has a brain/)).not.toBeInTheDocument();
  });

  it('offers each brain as a place to go to, with what waits to be read', async () => {
    installFakeApi({
      'brain:list': () => [
        listedBrain(),
        listedBrain({ id: 'b2', name: 'Globex' }),
      ],
    });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [
        readingBrain({
          reads: [readingRead({ work: [{ id: 412, title: 'Return flow' }] })],
        }),
      ],
    });
    render(<TaskNav />);
    await waitFor(() =>
      expect(
        allCommands().filter((c) => /^goto\.brain\.\d/.test(c.id)),
      ).toHaveLength(2),
    );
    const brains = allCommands().filter((c) => /^goto\.brain\.\d/.test(c.id));
    expect(brains.map((c) => [c.id, c.title, c.note, c.noteTone])).toEqual([
      ['goto.brain.0', 'Brain: Acme', 'something to read', 'accent'],
      ['goto.brain.1', 'Brain: Globex', undefined, undefined],
    ]);
    // The first brain has the key (Mod+Shift+B), unless a task's Brain tab has it.
    expect(brains.map((c) => c.shortcut)).toEqual([
      { code: 'KeyB', shift: true },
      undefined,
    ]);
    act(() => brains[1].run());
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b2',
    });
    // Each brain can also be opened on Home (Explore's place since 2026-12-21), whichever view was last chosen.
    const explore = allCommands().filter((c) =>
      c.id.startsWith('goto.brain.explore.'),
    );
    expect(explore.map((c) => c.title)).toEqual([
      'Explore Acme',
      'Explore Globex',
    ]);
    act(() => explore[0].run());
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'explore',
    });
  });

  it('marks a brain with something for the work or a change to read, unless the nudges are off', async () => {
    installFakeApi({
      'brain:list': () => [
        listedBrain(),
        listedBrain({ id: 'b2', name: 'Globex' }),
      ],
    });
    useStore.setState({
      connections: [conn('c1', 'Shellie')],
      reading: [
        readingBrain({
          reads: [readingRead({ work: [{ id: 412, title: 'Return flow' }] })],
        }),
        // Unread foundations are the pile, not an event.
        readingBrain({
          brainId: 'b2',
          reads: [readingRead({ chapter: 'Orders' })],
        }),
      ],
    });
    render(<TaskNav />);
    expect(
      await screen.findByRole('button', { name: 'Acme, something to read' }),
    ).toBeInTheDocument();
    act(() =>
      useStore.setState({ settings: { readingNudges: false } as never }),
    );
    expect(
      screen.queryByRole('button', { name: /something to read/ }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Acme' })).toBeInTheDocument();
  });

  it('shows only the active project’s brains (#229)', async () => {
    installFakeApi({
      'brain:list': () => [
        listedBrain({ id: 'b1', name: 'IML HUB brain', connectionId: 'c1' }),
        listedBrain({ id: 'b2', name: 'DXP brain', connectionId: 'c2' }),
      ],
    });
    useStore.setState({
      connections: [conn('c1', 'IML Hub'), conn('c2', 'DXP')],
      connectionId: 'c2',
      selectedTaskId: null,
      screen: { kind: 'sprint' },
    });
    render(<TaskNav />);
    const brainTitles = () =>
      allCommands()
        .filter((c) => /^goto\.brain\.\d/.test(c.id))
        .map((c) => c.title);
    await waitFor(() => expect(brainTitles()).toEqual(['Brain: DXP brain']));
    await userEvent.click(
      screen.getByRole('button', { name: 'Project DXP, switch project' }),
    );
    await userEvent.click(
      within(screen.getByRole('menu', { name: 'Projects' })).getByRole(
        'menuitemradio',
        { name: /IML Hub/ },
      ),
    );
    await waitFor(() =>
      expect(brainTitles()).toEqual(['Brain: IML HUB brain']),
    );
  });
});

const ids = (list: TaskView[]) => list.map((t) => t.id);

describe('listTasks', () => {
  const at = (id: string, createdAt: string): TaskView => ({
    ...tasks[0],
    id,
    createdAt,
  });
  const openIds = (list: TaskView[]) =>
    ids(listTasks(list, repos, null, undefined).open);

  it('lists open tasks newest first and collects done tasks apart', () => {
    const l = listTasks(
      [
        at('old', '2026-11-01T08:00:00.000Z'),
        at('new', '2026-11-20T08:00:00.000Z'),
        at('mid', '2026-11-10T08:00:00.000Z'),
        tasks[2],
      ],
      repos,
      null,
      undefined,
    );
    expect(ids(l.open)).toEqual(['new', 'mid', 'old']);
    expect(ids(l.done)).toEqual(['c']);
  });

  it('orders tasks created at the same moment by id', () => {
    const t = '2026-11-20T08:00:00.000Z';
    expect(openIds([at('z', t), at('x', t), at('y', t)])).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('keeps one order for unreadable dates, whatever order they arrive in', () => {
    const list = [at('z', 'now'), at('x', 'now'), at('y', 'now')];
    expect(openIds(list)).toEqual(['x', 'y', 'z']);
    expect(openIds([...list].reverse())).toEqual(['x', 'y', 'z']);
  });

  it('does not order by status: a setting-up task keeps its place', () => {
    expect(
      openIds([
        at('old', '2026-11-01T08:00:00.000Z'),
        { ...at('busy', '2026-11-02T08:00:00.000Z'), status: 'setting-up' },
        at('new', '2026-11-20T08:00:00.000Z'),
      ]),
    ).toEqual(['new', 'busy', 'old']);
  });

  it('lets tasks without a repo join the list like any other (#225)', () => {
    const scratch: TaskView = {
      ...tasks[0],
      id: 'n',
      repoId: null,
      branch: '',
      baseRef: '',
      connectionId: 'A',
    };
    const l = listTasks(
      [scratch, { ...scratch, id: 'm', status: 'done' }],
      repos,
      null,
      undefined,
    );
    expect(ids(l.open)).toEqual(['n']);
    expect(ids(l.done)).toEqual(['m']);
    expect(listTasks([scratch], repos, 'B', ['A', 'B']).open).toEqual([]);
  });

  it('keeps only the connection’s tasks and tasks without one (#219)', () => {
    const split: Repo[] = [
      { ...repos[0], connectionId: 'A' },
      { ...repos[1], connectionId: 'B' },
      { ...repos[1], id: 'r3', name: 'scratch', connectionId: null },
    ];
    const mixed: TaskView[] = [
      { ...tasks[0], id: 'a1' },
      { ...tasks[0], id: 'b1', connectionId: 'B' },
      { ...tasks[0], id: 'a2', repoId: 'r2', connectionId: 'A' },
      { ...tasks[2], id: 'a3', repoId: 'r1' },
      { ...tasks[2], id: 'b2' },
      { ...tasks[1], id: 'n1', repoId: 'r3' },
      { ...tasks[2], id: 'n2', repoId: 'r3' },
    ];
    const l = listTasks(mixed, split, 'A', undefined);
    expect(ids(l.open)).toEqual(['a1', 'a2', 'n1']);
    expect(ids(l.done)).toEqual(['a3', 'n2']);
    const all = listTasks(mixed, split, null, undefined);
    expect(all.open).toHaveLength(4);
    expect(all.done).toHaveLength(3);
  });

  it('shows a task whose own connection was removed under every project (#219)', () => {
    const split: Repo[] = [{ ...repos[0], connectionId: 'A' }];
    const orphan: TaskView = {
      ...tasks[0],
      id: 'o1',
      repoId: 'r1',
      connectionId: 'B',
    };
    expect(ids(listTasks([orphan], split, 'A', ['A']).open)).toEqual(['o1']);
    expect(listTasks([orphan], split, 'A', ['A', 'B']).open).toEqual([]);
  });
});

const pulseOf = (
  workspaceId: string,
  over: Partial<PrPulse> = {},
): PrPulse => ({
  workspaceId,
  pr: {
    id: 7,
    url: 'https://dev.azure.com/o/p/_git/r/pullrequest/7',
    status: 'active',
    isDraft: false,
    createdAt: '2026-11-17T08:00:00.000Z',
    closedAt: null,
  },
  ci: 'none',
  ciFailedName: null,
  review: 'waiting',
  approvals: { have: 0, need: 2 },
  conflict: false,
  unanswered: 0,
  checkedAt: '2026-11-18T08:00:00.000Z',
  ...over,
});
const pulseView = (
  over: Partial<PulseSnapshot> & { tasks: PulseSnapshot['tasks'] },
): PulseSnapshot => ({
  error: null,
  checkedAt: null,
  ...over,
});
const withPulse = (view: PulseSnapshot) =>
  installFakeApi({ 'pulse:get': () => view });

const mergedPulse = (workspaceId: string) =>
  pulseOf(workspaceId, {
    pr: {
      id: 9,
      url: 'https://x/9',
      status: 'completed',
      isDraft: false,
      createdAt: '2026-11-16T08:00:00.000Z',
      closedAt: '2026-11-17T08:00:00.000Z',
    },
  });
const EUR = String.fromCharCode(0x20ac);
const rowOf = (name: RegExp) =>
  screen.getByRole('button', { name }).closest('.navrow') as HTMLElement;
const settle = () =>
  act(async () => {
    await Promise.resolve();
  });

describe('TaskNav calm list', () => {
  const mk = (id: string, title: string, createdAt = 'now'): TaskView => ({
    ...tasks[0],
    id,
    createdAt,
    workItem: { ...tasks[0].workItem!, id: `9${id}`, title },
  });
  const three = () => [
    mk('t1', 'One', '2026-11-01T08:00:00.000Z'),
    mk('t2', 'Two', '2026-11-10T08:00:00.000Z'),
    mk('t3', 'Three', '2026-11-20T08:00:00.000Z'),
  ];
  const titles = () =>
    [...document.querySelectorAll('.navrow-title')].map((e) => e.textContent);

  it('has no group headings, counts or chips, whatever the PRs say', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    withPulse(
      pulseView({
        tasks: {
          t1: [pulseOf('t1', { ci: 'failing' })],
          t2: [pulseOf('t2', { review: 'approved' })],
          t3: [mergedPulse('t3')],
        },
      }),
    );
    render(<TaskNav />);
    await screen.findByRole('button', { name: /CI failing/ });
    for (const heading of [
      'Needs you',
      'Active',
      'In review',
      'Merged · close me',
      'Parked',
    ])
      expect(screen.queryByText(heading)).toBeNull();
    expect(document.querySelector('.nav-subhead')).toBeNull();
    expect(document.querySelector('.navchip')).toBeNull();
    expect(document.querySelector('.is-muted')).toBeNull();
  });

  it('keeps every task in its place when a task is opened and when PR status changes', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    let view = pulseView({ tasks: {} });
    const { emit } = installFakeApi({ 'pulse:get': () => view });
    render(<TaskNav />);
    await settle();
    expect(titles()).toEqual(['Three', 'Two', 'One']);
    await userEvent.click(screen.getByRole('button', { name: /One/ }));
    expect(useStore.getState().selectedTaskId).toBe('t1');
    expect(titles()).toEqual(['Three', 'Two', 'One']);
    view = pulseView({
      tasks: {
        t2: [pulseOf('t2', { ci: 'failing' })],
        t1: [mergedPulse('t1')],
      },
    });
    act(() => emit('pulse:changed', view));
    await screen.findByRole('button', { name: /CI failing/ });
    expect(titles()).toEqual(['Three', 'Two', 'One']);
  });

  it('puts Finish and Discard inside the current row, on no line of their own', () => {
    installFakeApi();
    useStore.setState({
      tasks: three(),
      selectedTaskId: 't2',
      screen: { kind: 'task' },
    });
    render(<TaskNav />);
    expect(document.querySelector('.nav-task-action')).toBeNull();
    const row = rowOf(/Two/);
    expect(
      within(row).getByRole('button', { name: 'Finish task' }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole('button', { name: 'Discard task' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Finish task' })).toHaveLength(
      1,
    );
  });

  it('opens the PR from an amber mark and tracks it, without opening the task', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    const { calls, tracked } = withPulse(
      pulseView({
        tasks: {
          t1: [pulseOf('t1', { ci: 'failing', ciFailedName: 'PR build' })],
        },
      }),
    );
    render(<TaskNav />);
    const mark = await screen.findByRole('button', {
      name: /CI failing: PR build/,
    });
    expect(mark).toHaveClass('navmark', 'navmark-waits');
    expect(rowOf(/One/)).toContainElement(mark);
    await userEvent.click(mark);
    expect(calls).toContainEqual({
      channel: 'links:open',
      args: ['https://dev.azure.com/o/p/_git/r/pullrequest/7'],
    });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'nav.chipClicked',
      props: { kind: 'waits' },
    });
    expect(useStore.getState().selectedTaskId).toBeNull();
  });

  it('uses one amber mark for a conflict, changes asked and comments alike', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    withPulse(
      pulseView({
        tasks: {
          t1: [pulseOf('t1', { conflict: true })],
          t2: [pulseOf('t2', { review: 'changes-asked' })],
          t3: [pulseOf('t3', { unanswered: 2 })],
        },
      }),
    );
    render(<TaskNav />);
    await screen.findByRole('button', { name: /merge conflict/ });
    expect(document.querySelectorAll('.navmark-waits')).toHaveLength(3);
    expect(document.querySelectorAll('.navmark')).toHaveLength(3);
  });

  it('gives a merged task a green check that opens its Finish page', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    withPulse(pulseView({ tasks: { t1: [mergedPulse('t1')] } }));
    render(<TaskNav />);
    const check = await screen.findByRole('button', {
      name: 'Merged: finish this task',
    });
    expect(check).toHaveClass('navmark-merged');
    await userEvent.click(check);
    expect(useStore.getState().screen).toEqual({
      kind: 'finish',
      taskId: 't1',
    });
  });

  it('shows one Finish control on a current task that is merged', async () => {
    useStore.setState({
      tasks: three(),
      selectedTaskId: 't1',
      screen: { kind: 'task', taskId: 't1' } as never,
    });
    withPulse(pulseView({ tasks: { t1: [mergedPulse('t1')] } }));
    render(<TaskNav />);
    await settle();
    expect(
      within(rowOf(/One/)).getAllByRole('button', { name: /finish/i }),
    ).toHaveLength(1);
    expect(document.querySelector('.navmark-merged')).toBeNull();
  });

  it("lets Finish and Discard take the amber mark's place on the current task, and keeps its story in the tooltip", async () => {
    useStore.setState({
      tasks: three(),
      selectedTaskId: 't1',
      screen: { kind: 'task', taskId: 't1' } as never,
    });
    withPulse(pulseView({ tasks: { t1: [pulseOf('t1', { ci: 'failing' })] } }));
    render(<TaskNav />);
    const row = rowOf(/One/);
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: /One/ })).toHaveAttribute(
        'title',
        expect.stringMatching(/CI failing/),
      ),
    );
    expect(row.querySelector('.navmark')).toBeNull();
    expect(
      within(row).getByRole('button', { name: 'Finish task' }),
    ).toBeInTheDocument();
  });

  it('shows a blocked agent on a merged task', async () => {
    useStore.setState({
      tasks: [
        {
          ...mk('t1', 'One'),
          terminals: [{ id: 'c1', kind: 'claude', label: 'Claude Code' }],
        } as unknown as TaskView,
      ],
      attention: { c1: { reason: 'blocked', kind: 'question', since: 1 } },
      selectedTaskId: null,
    });
    withPulse(pulseView({ tasks: { t1: [mergedPulse('t1')] } }));
    render(<TaskNav />);
    await settle();
    const row = rowOf(/One/);
    expect(row.querySelector('.navglow-waits')).not.toBeNull();
    expect(row.querySelector('.navmark')).toBeNull();
    expect(within(row).getByRole('button', { name: /One/ })).toHaveAttribute(
      'title',
      expect.stringMatching(/^Has a question/),
    );
  });

  it('leaves a quiet task without any mark, in review or not', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    withPulse(
      pulseView({
        tasks: {
          t1: [pulseOf('t1', { ci: 'failing' })],
          t2: [pulseOf('t2', { review: 'approved' })],
        },
      }),
    );
    render(<TaskNav />);
    await screen.findByRole('button', { name: /CI failing/ });
    for (const name of [/Two/, /Three/]) {
      expect(rowOf(name).querySelector('.navmark')).toBeNull();
      expect(rowOf(name).querySelector('.dot')).toBeNull();
    }
  });

  it('shows no marks before any pulse', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    installFakeApi({ 'pulse:get': () => null as never });
    render(<TaskNav />);
    await settle();
    expect(titles()).toEqual(['Three', 'Two', 'One']);
    expect(document.querySelector('.navmark')).toBeNull();
  });

  it('lets a setting-up task show its own dot, not a stale pulse', async () => {
    useStore.setState({
      tasks: [{ ...tasks[0], status: 'setting-up' }],
      selectedTaskId: null,
    });
    withPulse(pulseView({ tasks: { a: [pulseOf('a', { ci: 'failing' })] } }));
    render(<TaskNav />);
    await settle();
    expect(document.querySelector('.navglow-busy')).not.toBeNull();
    expect(document.querySelector('.navglow-waits')).toBeNull();
    expect(document.querySelector('.navmark-waits')).toBeNull();
    expect(
      screen.getByRole('button', { name: /Checkout/ }).getAttribute('title'),
    ).not.toMatch(/CI failing/);
  });

  it('starts a busy sweep at the clock’s phase and keeps it when the row is drawn again', () => {
    installFakeApi();
    vi.spyOn(Date, 'now').mockReturnValue(10_000 * 4500 + 1234);
    useStore.setState({
      tasks: [{ ...tasks[0], status: 'finishing' }],
      selectedTaskId: null,
    });
    render(<TaskNav />);
    const glow = () => document.querySelector<HTMLElement>('.navglow-busy')!;
    expect(glow().style.animationDelay).toBe('-1234ms');
    vi.spyOn(Date, 'now').mockReturnValue(10_000 * 4500 + 3000);
    act(() =>
      useStore.setState({
        tasks: [{ ...tasks[0], status: 'finishing', name: 'Renamed' }],
      }),
    );
    expect(glow().style.animationDelay).toBe('-1234ms');
    vi.restoreAllMocks();
  });

  it('marks a failed setup and a missing worktree folder in red', () => {
    installFakeApi();
    useStore.setState({
      tasks: [
        { ...tasks[3] },
        { ...tasks[0], id: 'gone', worktreeMissing: true },
      ],
      selectedTaskId: null,
    });
    render(<TaskNav />);
    expect(document.querySelectorAll('.navglow-broken')).toHaveLength(2);
    expect(screen.getByTitle(/^Setup failed/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Worktree folder missing/)).toBeInTheDocument();
  });

  it('shows Finishing as a busy line on the current task, with no Finish button', () => {
    installFakeApi();
    useStore.setState({
      tasks: [{ ...tasks[0], status: 'finishing' }],
      selectedTaskId: 'a',
      screen: { kind: 'finish', taskId: 'a' },
    });
    render(<TaskNav />);
    expect(document.querySelector('.navglow-busy')).not.toBeNull();
    expect(screen.getByTitle(/^Finishing/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Finish/ })).toBeNull();
  });

  it('keeps repo and cost in the tooltip, not on the row', async () => {
    const w = (id: string) => ({ id, repoId: 'r2', dropped: false }) as never;
    useStore.setState({
      tasks: [
        { ...mk('t1', 'One'), extraWorkspaces: [w('w1')] },
        { ...mk('t2', 'Two'), extraWorkspaces: [w('w2'), w('w3')] },
        mk('t3', 'Three'),
      ],
      selectedTaskId: null,
    });
    installFakeApi({
      'pulse:get': () => pulseView({ tasks: {} }),
      'usage:costs': () => ({ t1: 1.5 }),
    });
    render(<TaskNav />);
    const title = (name: RegExp) =>
      screen.getByRole('button', { name }).getAttribute('title');
    await waitFor(() => expect(title(/One/)).toContain(`${EUR}1.50`));
    expect(title(/One/)).toContain('webshop +1 repo');
    expect(title(/Two/)).toBe('webshop +2 repos');
    expect(title(/Three/)).toBe('webshop');
    expect(screen.queryByText(`${EUR}1.50`)).toBeNull();
    expect(screen.queryByText('webshop')).toBeNull();
    expect(screen.queryByText('+1 repo')).toBeNull();
  });

  it('still shows the cost on a done task', async () => {
    installFakeApi({ 'usage:costs': () => ({ c: 2.5 }) });
    render(<TaskNav />);
    await userEvent.click(screen.getByRole('button', { name: /Done \(1\)/ }));
    expect(await screen.findByText(`${EUR}2.50`)).toBeInTheDocument();
  });

  it('keeps the auth note in the footer', async () => {
    useStore.setState({ tasks: three(), selectedTaskId: null });
    installFakeApi({
      'pulse:get': () => pulseView({ error: 'auth', tasks: {} }),
    });
    render(<TaskNav />);
    expect(
      await screen.findByText(
        'PR status unavailable: check the Azure DevOps token',
      ),
    ).toBeInTheDocument();
  });
});

describe('TaskNav collapsed rail', () => {
  const mk = (id: string, title: string): TaskView => ({
    ...tasks[0],
    id,
    workItem: { ...tasks[0].workItem!, id: `9${id}`, title },
  });
  const setup = async (current: string | null = null) => {
    useStore.setState({
      tasks: ['t1', 't2', 't3', 't4', 't5', 't6'].map((id, i) =>
        mk(id, `Title${i + 1}`),
      ),
      selectedTaskId: current,
      screen: { kind: 'task' },
      navCollapsed: true,
    });
    withPulse(
      pulseView({
        tasks: {
          t1: [pulseOf('t1', { ci: 'failing', ciFailedName: 'PR build' })],
          t2: [pulseOf('t2', { conflict: true })],
          t3: [pulseOf('t3', { review: 'changes-asked' })],
          t4: [
            pulseOf('t4', {
              review: 'approved',
              approvals: { have: 2, need: 2 },
            }),
          ],
          t5: [mergedPulse('t5')],
        },
      }),
    );
    render(<TaskNav />);
    await waitFor(() =>
      expect(document.querySelector('.navglow-waits')).not.toBeNull(),
    );
  };
  const icon = (name: RegExp) => screen.getByRole('button', { name });
  const edgeOf = (name: RegExp) =>
    icon(name).closest('.railitem')!.querySelector('.navglow');
  afterEach(() => useStore.setState({ navCollapsed: false }));

  it('has no count pill, separators, dimming or hollow Finish square', async () => {
    await setup();
    for (const gone of [
      '.rail-count',
      '.rail-sep',
      '.is-dim',
      '.rail-finish-hollow',
    ])
      expect(document.querySelector(gone)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Finish/ })).toBeNull();
  });

  it('draws an amber line for anything that waits, a green check for merged, nothing on a quiet task', async () => {
    await setup();
    for (const name of [/Title1/, /Title2/, /Title3/])
      expect(edgeOf(name)).toHaveClass('navglow-waits');
    expect(icon(/Title5/).querySelector('.rail-check')).not.toBeNull();
    expect(edgeOf(/Title5/)).toBeNull();
    for (const name of [/Title4/, /Title6/]) {
      expect(edgeOf(name)).toBeNull();
      expect(icon(name).querySelector('.rail-check')).toBeNull();
    }
    expect(document.querySelector('.rail-dot')).toBeNull();
  });

  it('keeps the icons in the list order', async () => {
    await setup();
    expect(
      [...document.querySelectorAll('.railrow[aria-label^="9t"]')].map(
        (e) => e.getAttribute('aria-label')!.split(',')[0],
      ),
    ).toEqual([1, 2, 3, 4, 5, 6].map((n) => `9t${n} Title${n}`));
  });

  it('names an icon by the id and title plus what its mark means, and shows the same in its fly-out', async () => {
    await setup();
    expect(icon(/Title1/).getAttribute('aria-label')).toMatch(
      /^9t1 Title1, CI failing: PR build/,
    );
    expect(icon(/Title5/)).toHaveAccessibleName(
      '9t5 Title5, Merged: finish this task',
    );
    expect(icon(/Title6/)).toHaveAccessibleName('9t6 Title6');
    expect(icon(/Title5/)).not.toHaveAttribute('title');
    await userEvent.hover(icon(/Title5/));
    expect(document.querySelector('.rail-fly')).toHaveTextContent(
      '9t5Title5Merged: finish this task',
    );
  });

  it('shows a setting-up task its own line, not a stale pulse, and a failed setup in red', async () => {
    useStore.setState({
      tasks: [
        { ...mk('t1', 'Busy'), status: 'setting-up' },
        { ...mk('t2', 'Broken'), status: 'setup-failed' },
      ],
      selectedTaskId: null,
      navCollapsed: true,
    });
    withPulse(pulseView({ tasks: { t1: [pulseOf('t1', { ci: 'failing' })] } }));
    render(<TaskNav />);
    await settle();
    expect(edgeOf(/Busy/)).toHaveClass('navglow-busy');
    expect(edgeOf(/Broken/)).toHaveClass('navglow-broken');
    expect(document.querySelector('.navglow-waits')).toBeNull();
  });

  it('shows one Finish and one Discard in the fly-out of a current task that is merged', async () => {
    await setup('t5');
    await userEvent.hover(icon(/Title5/));
    expect(screen.getAllByRole('button', { name: /^Finish/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Discard/ })).toHaveLength(1);
  });
});

describe('TaskNav', () => {
  it('shows the selected task repo connection status in the footer', () => {
    installFakeApi();
    useStore.setState({
      repos: [{ ...repos[0], connectionId: 'c1' }, repos[1]],
      connections: [
        {
          id: 'c1',
          name: 'unreliablewitness',
          organizationUrl: 'https://dev.azure.com/unreliablewitness',
          project: 'Shellie',
          user: 'D',
          status: 'unauthorized',
          checkedAt: null,
          userUniqueName: null,
          provider: 'azure-devops' as const,
          workItemOnStart: {
            moveToInProgress: true,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    });
    render(<TaskNav />);
    expect(
      screen.getByText('unreliablewitness: token rejected'),
    ).toBeInTheDocument();
  });
  it('shows no connection line in the footer while the connection is fine', () => {
    installFakeApi();
    useStore.setState({ connections: [conn('c1', 'Shellie')] });
    const { unmount } = render(<TaskNav />);
    expect(screen.queryByText('unreliablewitness: Shellie')).toBeNull();
    expect(
      document.querySelector('.leftnav-foot .nav-status > .dot'),
    ).toBeNull();
    unmount();
    useStore.setState({ navCollapsed: true });
    render(<TaskNav />);
    expect(
      document.querySelector('.leftnav-foot .nav-status > .dot'),
    ).toBeNull();
    useStore.setState({ navCollapsed: false });
  });

  it('has no footer line while there is no project: the button to add one says so', () => {
    installFakeApi();
    render(<TaskNav />);
    expect(screen.queryByText(/not connected/)).toBeNull();
  });

  it('renders rows with id or name, state lines and selects on click', async () => {
    installFakeApi();
    render(<TaskNav />);
    expect(screen.getByText('48213')).toBeInTheDocument();
    expect(screen.getByText('spike-new-search')).toBeInTheDocument();
    expect(document.querySelector('.navglow-busy')).not.toBeNull();
    expect(document.querySelector('.navglow-broken')).not.toBeNull();
    // A ready task gets no status dot.
    expect(
      screen
        .getByRole('button', { name: /Checkout: save address/ })
        .querySelector('.dot'),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: /Checkout: save address/ }),
    ).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('button', { name: /Broken/ }));
    expect(useStore.getState().selectedTaskId).toBe('d');
    expect(useStore.getState().screen).toEqual({ kind: 'setup', taskId: 'd' });
  });

  it('hides done tasks behind a toggle', async () => {
    installFakeApi();
    render(<TaskNav />);
    expect(screen.queryByText('47988')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Done \(1\)/ }));
    expect(screen.getByText('47988')).toBeInTheDocument();
  });

  it('opens the palette from the field at the top, and from its icon on the rail', async () => {
    installFakeApi();
    useStore.setState({ paletteOpen: false, navCollapsed: false });
    const { unmount } = render(<TaskNav />);
    const field = screen.getByRole('button', { name: 'Go to or run' });
    expect(field).toHaveTextContent(/Go to or run.*(Ctrl|Cmd)\+Shift\+P/);
    await userEvent.click(field);
    expect(useStore.getState().paletteOpen).toBe(true);
    unmount();
    useStore.setState({ paletteOpen: false, navCollapsed: true });
    render(<TaskNav />);
    await userEvent.click(screen.getByRole('button', { name: 'Go to or run' }));
    expect(useStore.getState().paletteOpen).toBe(true);
    useStore.setState({ paletteOpen: false, navCollapsed: false });
  });

  it('offers Done tasks as a command that opens the list, also from the rail', async () => {
    installFakeApi();
    useStore.setState({ navCollapsed: true });
    render(<TaskNav />);
    const done = () => allCommands().find((c) => c.id === 'goto.done');
    await waitFor(() => expect(done()?.title).toBe('Done tasks'));
    act(() => done()?.run());
    expect(useStore.getState().navCollapsed).toBe(false);
    expect(screen.getByRole('button', { name: 'Done (1)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('draws Done as a section header aligned with Tasks, with a chevron (#11)', async () => {
    installFakeApi();
    render(<TaskNav />);
    const tasksHeader = screen.getByText('Tasks').closest('.nav-section')!;
    const done = screen.getByRole('button', { name: 'Done (1)' });
    expect(done).toHaveClass('nav-section');
    expect(tasksHeader).toHaveClass('nav-section');
    expect(done.parentElement).toBe(tasksHeader.parentElement);
    expect(done).toHaveAttribute('aria-expanded', 'false');
    expect(done.querySelector('svg')).not.toBeNull();
    await userEvent.click(done);
    expect(done).toHaveAttribute('aria-expanded', 'true');
  });

  it('switches project when there is more than one connection', async () => {
    installFakeApi();
    useStore.setState({
      connections: [conn('c1', 'Shellie'), conn('c2', 'DXP')],
      selectedTaskId: null,
      screen: { kind: 'sprint' },
    });
    render(<TaskNav />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Project Shellie, switch project' }),
    );
    const menu = screen.getByRole('menu', { name: 'Projects' });
    await userEvent.click(
      within(menu).getByRole('menuitemradio', { name: /DXP/ }),
    );
    expect(useStore.getState().connectionId).toBe('c2');
    // The page stays: Sprint is now the other project's.
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
    expect(
      screen.getByRole('button', { name: 'Project DXP, switch project' }),
    ).toBeInTheDocument();
    // The footer stays quiet while the connection is fine.
    expect(screen.queryByText('unreliablewitness: DXP')).toBeNull();
  });

  it('shows only the switched-to project’s open and done tasks (#219)', async () => {
    installFakeApi();
    const conn = (id: string, project: string) => ({
      id,
      name: 'unreliablewitness',
      organizationUrl: 'https://dev.azure.com/unreliablewitness',
      project,
      user: 'D',
      status: 'ok' as const,
      checkedAt: null,
      userUniqueName: null,
      provider: 'azure-devops' as const,
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: true,
        stateOverrides: {},
      },
    });
    useStore.setState({
      repos: [
        { ...repos[0], connectionId: 'c1' },
        { ...repos[1], connectionId: 'c2' },
      ],
      tasks: [
        tasks[0],
        {
          ...tasks[0],
          id: 'x',
          repoId: 'r2',
          workItem: null,
          name: 'dxp-open',
        },
        tasks[2],
        {
          ...tasks[2],
          id: 'y',
          repoId: 'r1',
          workItem: null,
          name: 'iml-done',
        },
      ],
      connections: [conn('c1', 'IML Hub'), conn('c2', 'DXP')],
      connectionId: 'c2',
      selectedTaskId: null,
      screen: { kind: 'sprint' },
    });
    render(<TaskNav />);
    expect(screen.getByText('dxp-open')).toBeInTheDocument();
    expect(screen.queryByText('48213')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Done (1)' }));
    expect(screen.getByText('47988')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Project DXP, switch project' }),
    );
    await userEvent.click(
      within(screen.getByRole('menu', { name: 'Projects' })).getByRole(
        'menuitemradio',
        { name: /IML Hub/ },
      ),
    );
    expect(screen.getByText('48213')).toBeInTheDocument();
    expect(screen.queryByText('dxp-open')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Done (1)' }),
    ).toBeInTheDocument();
    expect(screen.getByText('iml-done')).toBeInTheDocument();
    expect(screen.queryByText('47988')).toBeNull();
  });

  it('the project switcher is a keyboard menu: focus moves in, arrows move, Escape and outside clicks close', async () => {
    installFakeApi();
    const conn = (id: string, project: string) => ({
      id,
      name: 'unreliablewitness',
      organizationUrl: 'https://dev.azure.com/unreliablewitness',
      project,
      user: 'D',
      status: 'ok' as const,
      checkedAt: null,
      userUniqueName: null,
      provider: 'azure-devops' as const,
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: true,
        stateOverrides: {},
      },
    });
    useStore.setState({
      connections: [conn('c1', 'Shellie'), conn('c2', 'DXP')],
      connectionId: 'c1',
      selectedTaskId: null,
    });
    render(<TaskNav />);
    const trigger = screen.getByRole('button', {
      name: 'Project Shellie, switch project',
    });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const items = within(
      screen.getByRole('menu', { name: 'Projects' }),
    ).getAllByRole('menuitemradio');
    // Focus lands on the current project.
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();
    // Past the projects comes Add project, then round again.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(items[1]).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
    await userEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(useStore.getState().connectionId).toBe('c1');
  });

  it('is the rail in a narrow window whatever the setting, which it leaves alone', () => {
    installFakeApi();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 859px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      render(<TaskNav />);
      expect(screen.getByRole('navigation', { name: 'Tasks' })).toHaveClass(
        'is-rail',
      );
      // Nothing to expand into: the button would do nothing the eye can see.
      expect(screen.queryByRole('button', { name: /task list/ })).toBeNull();
      expect(useStore.getState().navCollapsed).toBe(false);
      expect(localStorage.getItem('shellie.ui.navCollapsed')).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });

  it('collapses to a rail of task tags and back, and remembers it', async () => {
    installFakeApi();
    render(<TaskNav />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Collapse task list' }),
    );
    expect(screen.getByRole('navigation', { name: 'Tasks' })).toHaveClass(
      'is-rail',
    );
    expect(localStorage.getItem('shellie.ui.navCollapsed')).toBe('true');
    const rail = screen.getByRole('button', { name: /48213 Checkout/ });
    // The tag tells the tasks apart; the type icon is in the fly-out.
    expect(rail.querySelector('.rail-tag')).toHaveTextContent('48213');
    expect(within(rail).queryByRole('img')).toBeNull();
    await userEvent.hover(rail);
    expect(
      within(document.querySelector<HTMLElement>('.rail-fly')!).getByRole(
        'img',
        { name: 'User Story', hidden: true },
      ),
    ).toBeInTheDocument();
    await userEvent.unhover(rail);
    // The rail keeps the palette, My work and Sprint; the other places are behind them.
    expect(
      screen.getByRole('button', { name: 'Go to or run' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My work' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sprint' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Week' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Expand task list' }),
    );
    expect(screen.getByRole('navigation', { name: 'Tasks' })).not.toHaveClass(
      'is-rail',
    );
  });

  it('shows one dense row per task with id, title and cost', () => {
    installFakeApi();
    render(<TaskNav />);
    const row = screen.getByRole('button', { name: /48213/ });
    expect(row).toHaveTextContent('Checkout: save address');
    expect(row).not.toHaveTextContent('feature/48213-a');
  });
});

describe('TaskNav task actions (#95)', () => {
  beforeEach(() => {
    installFakeApi();
    useStore.setState({ repos, tasks, connections: [], navCollapsed: false });
  });

  it('has New task at the Tasks header, marked current on its page', async () => {
    useStore.setState({ screen: { kind: 'sprint' } });
    render(<TaskNav />);
    const head = screen.getByText('Tasks').closest('.nav-section')!;
    const add = within(head as HTMLElement).getByRole('button', {
      name: 'New task',
    });
    await userEvent.click(add);
    expect(useStore.getState().screen).toEqual({ kind: 'new-task' });
    expect(add).toHaveAttribute('aria-current', 'page');
  });

  it('shows Finish task in the row of the current ready task only', async () => {
    useStore.setState({ selectedTaskId: 'a', screen: { kind: 'task' } });
    render(<TaskNav />);
    const finish = screen.getAllByRole('button', { name: 'Finish task' });
    expect(finish).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: /48213/ }).closest('.navrow'),
    ).toContainElement(finish[0]);
    await userEvent.click(finish[0]);
    expect(useStore.getState().screen).toEqual({ kind: 'finish', taskId: 'a' });
    // On the Finish page itself it steps aside.
    expect(screen.queryByRole('button', { name: 'Finish task' })).toBeNull();
  });

  it('has no Finish away from a task', () => {
    useStore.setState({ selectedTaskId: 'a', screen: { kind: 'sprint' } });
    render(<TaskNav />);
    expect(screen.queryByRole('button', { name: 'Finish task' })).toBeNull();
  });

  it('has a Discard task button next to Finish that asks on the task page (#124)', async () => {
    useStore.setState({
      selectedTaskId: 'a',
      screen: { kind: 'finish', taskId: 'x' },
      discardTaskId: null,
    });
    const { unmount } = render(<TaskNav />);
    // Not on another task's page.
    expect(screen.queryByRole('button', { name: 'Discard task' })).toBeNull();
    unmount();
    useStore.setState({ screen: { kind: 'task' } });
    render(<TaskNav />);
    const discard = screen.getByRole('button', { name: 'Discard task' });
    const finish = screen.getByRole('button', { name: 'Finish task' });
    expect(discard.parentElement).toBe(finish.parentElement);
    await userEvent.click(discard);
    expect(useStore.getState().discardTaskId).toBe('a');
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });

  it('folds a rail task open on hover: its name, Finish and Discard, and folds it again on leaving', async () => {
    useStore.setState({
      selectedTaskId: 'a',
      screen: { kind: 'task' },
      navCollapsed: true,
      discardTaskId: null,
    });
    render(<TaskNav />);
    // Nothing of Finish or Discard shows until a task is pointed at, the current one included.
    expect(screen.queryByRole('button', { name: 'Finish task' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard task' })).toBeNull();
    const row = document.querySelector<HTMLElement>(
      '.railrow[aria-current="true"]',
    )!;
    expect(row).not.toHaveAttribute('title');
    await userEvent.hover(row);
    const fly = document.querySelector<HTMLElement>('.rail-fly')!;
    expect(fly.textContent).not.toBe('');
    const discard = within(fly).getByRole('button', { name: 'Discard task' });
    expect(discard).toHaveAttribute('title', 'Discard task');
    expect(
      within(fly).getByRole('button', { name: 'Finish task' })
        .nextElementSibling,
    ).toBe(discard);
    await userEvent.click(discard);
    expect(useStore.getState().discardTaskId).toBe('a');
    expect(document.querySelector('.rail-fly')).toBeNull();

    await userEvent.hover(row);
    expect(document.querySelector('.rail-fly')).not.toBeNull();
    await userEvent.unhover(row);
    expect(document.querySelector('.rail-fly')).toBeNull();
  });

  it('opens the fly-out for the keyboard too, and Escape folds it', async () => {
    useStore.setState({
      selectedTaskId: 'a',
      screen: { kind: 'task' },
      navCollapsed: true,
    });
    render(<TaskNav />);
    const row = document.querySelector<HTMLElement>(
      '.railrow[aria-current="true"]',
    )!;
    act(() => row.focus());
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Finish task' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(document.querySelector('.rail-fly')).toBeNull();
  });

  const URL_6748 = 'https://dev.azure.com/o/p/_workitems/edit/6748';
  const withWorkItem = (navCollapsed: boolean) => {
    const { calls } = installFakeApi();
    useStore.setState({
      tasks: [
        {
          ...tasks[0],
          workItem: {
            ...tasks[0].workItem!,
            id: '6748',
            title: 'Webshop user migration',
            url: URL_6748,
          },
        },
        { ...tasks[1], name: 'deploy', status: 'ready' },
      ],
      selectedTaskId: 'a',
      screen: { kind: 'task' },
      navCollapsed,
    });
    return calls;
  };

  it('opens the current task’s work item in the browser from a button before Finish (#384)', async () => {
    const calls = withWorkItem(false);
    render(<TaskNav />);
    const open = screen.getByRole('button', {
      name: 'Open 6748 in Azure DevOps',
    });
    expect(open).toHaveAttribute('title', 'Open 6748 in Azure DevOps');
    expect(open.nextElementSibling).toBe(
      screen.getByRole('button', { name: 'Finish task' }),
    );
    await userEvent.click(open);
    expect(calls).toContainEqual({
      channel: 'shell:openExternal',
      args: [URL_6748],
    });
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });

  it('names GitHub on the work item button of a GitHub task', () => {
    withWorkItem(false);
    useStore.setState((st) => ({
      tasks: st.tasks.map((t) =>
        t.id === 'a' ? { ...t, connectionId: 'g1' } : t,
      ),
      connections: [
        { ...(conn('g1', 'Shellie Test') as object), provider: 'github' },
      ] as never,
    }));
    render(<TaskNav />);
    expect(
      screen.getByRole('button', { name: 'Open 6748 on GitHub' }),
    ).toHaveAttribute('title', 'Open 6748 on GitHub');
  });

  it('has no work item button for a task without one (#384)', async () => {
    withWorkItem(false);
    useStore.setState({ selectedTaskId: 'b' });
    render(<TaskNav />);
    expect(
      screen.getByRole('button', { name: 'Finish task' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /in Azure DevOps/ }),
    ).toBeNull();
  });

  it('offers a task without one a work item there, not one of no project', async () => {
    withWorkItem(false);
    useStore.setState((st) => ({
      selectedTaskId: 'b',
      tasks: st.tasks.map((t) =>
        t.id === 'b' ? { ...t, workItem: null, connectionId: 'g1' } : t,
      ),
      connections: [
        { ...(conn('g1', 'Shellie Test') as object), provider: 'github' },
      ] as never,
    }));
    const view = render(<TaskNav />);
    const give = screen.getByRole('button', { name: 'Give it an issue…' });
    expect(give.nextElementSibling).toBe(
      screen.getByRole('button', { name: 'Finish task' }),
    );
    await userEvent.click(give);
    expect(useStore.getState().screen).toEqual({
      kind: 'task-item',
      taskId: 'b',
    });
    view.unmount();
    useStore.setState({ screen: { kind: 'task' }, connections: [] });
    render(<TaskNav />);
    expect(screen.queryByRole('button', { name: /^Give it/ })).toBeNull();
  });

  it('opens the work item from the rail fly-out too (#384)', async () => {
    const calls = withWorkItem(true);
    render(<TaskNav />);
    await userEvent.hover(
      document.querySelector<HTMLElement>('.railrow[aria-current="true"]')!,
    );
    const fly = document.querySelector<HTMLElement>('.rail-fly')!;
    await userEvent.click(
      within(fly).getByRole('button', { name: 'Open 6748 in Azure DevOps' }),
    );
    expect(calls).toContainEqual({
      channel: 'shell:openExternal',
      args: [URL_6748],
    });
    expect(document.querySelector('.rail-fly')).toBeNull();
    act(() => useStore.setState({ selectedTaskId: 'b' }));
    await userEvent.hover(
      document.querySelector<HTMLElement>('.railrow[aria-current="true"]')!,
    );
    expect(
      within(document.querySelector<HTMLElement>('.rail-fly')!).queryByRole(
        'button',
        { name: /in Azure DevOps/ },
      ),
    ).toBeNull();
  });

  it("keeps New task in the collapsed rail, and Finish in a task's fly-out", async () => {
    useStore.setState({
      selectedTaskId: 'a',
      screen: { kind: 'task' },
      navCollapsed: true,
    });
    render(<TaskNav />);
    await userEvent.hover(
      document.querySelector<HTMLElement>('.railrow[aria-current="true"]')!,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Finish task' }));
    expect(useStore.getState().screen).toEqual({ kind: 'finish', taskId: 'a' });
    const add = screen.getByRole('button', { name: 'New task' });
    expect(add).toHaveAttribute('title', 'New task');
    await userEvent.click(add);
    expect(useStore.getState().screen).toEqual({ kind: 'new-task' });
  });
});

describe('TaskNav width (#160)', () => {
  beforeEach(() => installFakeApi());

  const nav = () => screen.getByRole('navigation', { name: 'Tasks' });
  const handle = () =>
    screen.getByRole('separator', { name: 'Resize task list' });

  it('grows and shrinks with the arrow keys and remembers it', async () => {
    render(<TaskNav />);
    expect(nav()).toHaveStyle({ width: '240px' });
    expect(handle()).toHaveAttribute('aria-valuenow', '240');
    handle().focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(nav()).toHaveStyle({ width: '256px' });
    expect(localStorage.getItem('shellie.ui.navWidth')).toBe('256');
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(nav()).toHaveStyle({ width: '224px' });
    expect(useStore.getState().navWidth).toBe(224);
  });

  it('follows a drag and stores the width on release', () => {
    render(<TaskNav />);
    fireEvent.pointerDown(handle(), { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(handle(), { clientX: 300, pointerId: 1 });
    expect(nav()).toHaveStyle({ width: '300px' });
    expect(localStorage.getItem('shellie.ui.navWidth')).toBeNull();
    fireEvent.pointerMove(handle(), { clientX: 2000, pointerId: 1 });
    fireEvent.pointerUp(handle(), { clientX: 2000, pointerId: 1 });
    expect(nav()).toHaveStyle({ width: '480px' });
    expect(localStorage.getItem('shellie.ui.navWidth')).toBe('480');
  });

  it('resets to 240 on double-click', () => {
    useStore.setState({ navWidth: 400 });
    render(<TaskNav />);
    expect(nav()).toHaveStyle({ width: '400px' });
    fireEvent.doubleClick(handle());
    expect(nav()).toHaveStyle({ width: '240px' });
    expect(localStorage.getItem('shellie.ui.navWidth')).toBe('240');
  });

  it('has no handle and keeps the rail width when collapsed', () => {
    useStore.setState({ navCollapsed: true, navWidth: 400 });
    render(<TaskNav />);
    expect(screen.queryByRole('separator')).toBeNull();
    expect(nav().style.width).toBe('');
  });
});

describe('TaskNav edge light', () => {
  const agentTask = (id: string, title: string): TaskView =>
    ({
      ...tasks[0],
      id,
      workItem: { ...tasks[0].workItem!, id: Number(`7${id.length}`), title },
      terminals: [{ id: `${id}-c`, kind: 'claude', label: 'Claude Code' }],
    }) as unknown as TaskView;
  const edgeOf = (row: Element) => row.querySelector('.navglow');

  it('draws an amber line for a blocked agent, with no dot on the right', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: null,
      attention: {
        't1-c': {
          reason: 'blocked',
          kind: 'permission',
          message: 'approve Bash: ls',
          since: 1,
        },
      },
    });
    render(<TaskNav />);
    await settle();
    const row = rowOf(/One/);
    expect(edgeOf(row)).toHaveClass('navglow-waits');
    expect(row.querySelector('.navmark')).toBeNull();
    expect(within(row).getByRole('button', { name: /One/ })).toHaveAttribute(
      'title',
      expect.stringMatching(/^Needs permission: approve Bash: ls/),
    );
  });

  it('draws a blue line for an agent that finished its turn', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: null,
      attention: { 't1-c': { reason: 'done', since: 1 } },
    });
    render(<TaskNav />);
    await settle();
    expect(edgeOf(rowOf(/One/))).toHaveClass('navglow-done');
    expect(document.querySelector('.navmark')).toBeNull();
  });

  it('draws a busy line while an agent works', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: null,
      working: ['t1-c'],
    });
    render(<TaskNav />);
    await settle();
    const row = rowOf(/One/);
    expect(edgeOf(row)).toHaveClass('navglow-busy');
    expect(within(row).getByRole('button', { name: /One/ })).toHaveAttribute(
      'title',
      expect.stringMatching(/^Claude Code is working/),
    );
  });

  it("keeps the PR's clickable amber dot beside the amber line", async () => {
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: null,
    });
    withPulse(pulseView({ tasks: { t1: [pulseOf('t1', { ci: 'failing' })] } }));
    render(<TaskNav />);
    const mark = await screen.findByRole('button', { name: /CI failing/ });
    expect(mark).toHaveClass('navmark-waits');
    expect(edgeOf(rowOf(/One/))).toHaveClass('navglow-waits');
  });

  it('shows the line on the current row beside Finish and Discard', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: 't1',
      screen: { kind: 'task', taskId: 't1' } as never,
      working: ['t1-c'],
    });
    render(<TaskNav />);
    await settle();
    const row = rowOf(/One/);
    expect(edgeOf(row)).toHaveClass('navglow-busy');
    expect(
      within(row).getByRole('button', { name: 'Finish task' }),
    ).toBeInTheDocument();
  });

  it('paints the glow under the row content, inside the row', () => {
    const css = readFileSync(
      path.join(__dirname, '..', 'styles', 'shell.css'),
      'utf8',
    );
    const rule = /\n\.navglow \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('z-index: -1;');
    expect(rule).toContain('inset: 0;');
    expect(css).toMatch(/\.navrow,\n\.railitem \{\n  isolation: isolate;/);
  });

  it('draws the line in the collapsed rail, without the old dots', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [agentTask('t1', 'One')],
      selectedTaskId: null,
      navCollapsed: true,
      working: ['t1-c'],
    });
    render(<TaskNav />);
    await settle();
    expect(document.querySelector('.railitem .navglow-busy')).not.toBeNull();
    expect(document.querySelector('.rail-dot')).toBeNull();
    useStore.setState({ navCollapsed: false });
  });
});

describe('the place to add a project', () => {
  const nav = (connections: ReturnType<typeof conn>[], rail = false) => {
    const { tracked } = installFakeApi();
    useStore.setState({
      screen: { kind: 'sprint' },
      connections,
      connectionId: connections[0]?.id ?? null,
      selectedTaskId: null,
      navCollapsed: rail,
    });
    render(<TaskNav />);
    return tracked;
  };
  const opened = (from: string) => ({
    type: 'event',
    name: 'project.addOpened',
    props: { from },
  });

  it('is the end of the project’s menu, with one project too', async () => {
    const tracked = nav([conn('c1', 'Shellie')]);
    await userEvent.click(
      screen.getByRole('button', { name: 'Project Shellie, switch project' }),
    );
    const menu = screen.getByRole('menu', { name: 'Projects' });
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(1);
    const add = within(menu).getByRole('menuitem', { name: 'Add project' });
    expect(add.previousElementSibling).toHaveAttribute('role', 'separator');
    await userEvent.keyboard('{ArrowDown}');
    expect(add).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(add).not.toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(add).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      returnTo: { kind: 'sprint' },
    });
    expect(tracked).toContainEqual(opened('switcher'));
  });

  it.each([false, true])(
    'is a button of its own without a project (rail: %s)',
    async (rail) => {
      const tracked = nav([], rail);
      await userEvent.click(
        screen.getByRole('button', { name: 'Add your first project' }),
      );
      expect(useStore.getState().screen.kind).toBe('add-project');
      expect(tracked).toContainEqual(opened('nav'));
    },
  );

  it('pressed on the page itself, Cancel still goes back to before it', async () => {
    nav([]);
    const add = screen.getByRole('button', { name: 'Add your first project' });
    await userEvent.click(add);
    await userEvent.click(add);
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      returnTo: { kind: 'sprint' },
    });
  });
});
