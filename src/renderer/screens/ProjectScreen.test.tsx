import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeItem, HomeSnapshot } from '../../shared/home';
import type {
  Connection,
  Repo,
  Sprint,
  SprintItem,
  TaskView,
} from '../../shared/types';
import { Shell } from '../App';
import { useStore } from '../store';
import { listedBrain, brainView } from '../test-helpers/brainFixture';
import {
  type FakeHandlers,
  installFakeApi,
  noOverrides,
} from '../test-helpers/fakeApi';

vi.mock('../components/TerminalView', () => ({ TerminalView: () => null }));

const connection: Connection = {
  id: 'c1',
  name: 'uw',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project: 'Shellie',
  user: 'D',
  status: 'ok',
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};
const other: Connection = { ...connection, id: 'c2', project: 'Platform' };
const repo = (over: Partial<Repo>): Repo => ({
  id: 'r1',
  name: 'webshop',
  path: '/src/webshop',
  baseBranch: 'main',
  connectionId: 'c1',
  configFound: true,
  discovered: false,
  managed: false,
  overrides: {},
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
  ...over,
});
const repos = [
  repo({}),
  repo({ id: 'r2', name: 'api', path: '/src/api' }),
  repo({
    id: 'r3',
    name: 'design-system',
    path: '/src/ds',
    connectionId: 'c2',
  }),
];
const item = (
  id: number,
  type: string,
  title: string,
  over: Partial<SprintItem> = {},
): SprintItem => ({
  id: String(id),
  type,
  title,
  state: 'To Do',
  areaPath: 'Shellie',
  iterationPath: 'Shellie\\Sprint 1',
  assignedTo: 'Dries Hoebeke',
  url: `https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/${id}`,
  project: 'Shellie',
  tags: [],
  remainingWork: null,
  originalEstimate: null,
  completedWork: null,
  ...over,
});
const items = [
  item(1, 'Issue', 'Save a delivery address'),
  item(5, 'Task', 'Store the address', { state: 'Doing' }),
  item(2, 'Issue', 'Estimated delivery date', { assignedTo: 'Anna' }),
  item(4, 'Task', 'Upgrade payment SDK', { state: 'Done', assignedTo: null }),
];
const sprint: Sprint = {
  iteration: {
    id: 'it-1',
    name: 'Sprint 1',
    path: 'Shellie\\Sprint 1',
    startDate: '2026-10-15T00:00:00Z',
    finishDate: '2026-10-28T00:00:00Z',
  },
  rows: items.map((i) => ({
    item: i,
    depth: 0,
    parentId: null,
    hasChildren: false,
  })),
};
const task = (over: Partial<TaskView>): TaskView => ({
  id: 't1',
  repoId: 'r1',
  name: '',
  workItem: {
    id: '2',
    type: 'Issue',
    title: 'Estimated delivery date',
    url: null,
    project: null,
  },
  slug: 's',
  branch: 'feature/2-estimated-delivery-date',
  worktreePath: '/w/2',
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'ready',
  setup: {
    copy: false,
    commands: [],
    startClaude: false,
    openShell: false,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: '2026-10-15T08:00:00.000Z',
  finishedAt: null,
  worktreeMissing: false,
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
  ...over,
});
const extra = (repoId: string) => ({
  id: `w-${repoId}`,
  repoId,
  branch: 'feature/x',
  worktreePath: `/w/${repoId}`,
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  source: 'detected' as const,
  summary: null,
  pullRequest: null,
  reopen: null,
  dropped: false,
});
const recent = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString();
const tasks = [
  task({ extraWorkspaces: [extra('r3')] }),
  task({
    id: 't2',
    workItem: {
      id: '9',
      type: 'Issue',
      title: 'Old checkout',
      url: null,
      project: null,
    },
    status: 'done',
    finishedAt: recent(2),
  }),
];
const mine: HomeItem[] = [items[0], items[1]];
// Home's snapshot (HomeScreen.test.tsx has the same shape): my items in the current sprint.
const home = (): HomeSnapshot => ({
  version: 1,
  builtAt: new Date().toISOString(),
  connections: [
    {
      connectionId: 'c1',
      name: 'uw',
      project: 'Shellie',
      provider: 'azure-devops',
      status: 'ok',
      error: null,
      fetchedAt: new Date().toISOString(),
      sprintsError: null,
      reviews: [],
      teamReviews: [],
      myPrs: [],
      prsError: null,
      sprints: [
        {
          iterationId: 'it-1',
          name: 'Sprint 1',
          path: 'Shellie\\Sprint 1',
          startDate: '2026-10-15T00:00:00Z',
          finishDate: '2026-10-28T00:00:00Z',
          items: mine,
        },
      ],
    },
  ],
});

beforeEach(() => {
  localStorage.clear();
  useStore.setState({
    repos,
    tasks,
    connections: [connection, other],
    connectionId: 'c1',
    notices: [],
    selectedTaskId: null,
    previous: null,
    sprints: {},
    screen: { kind: 'project' },
  });
});

const fake = (over: FakeHandlers = {}) =>
  installFakeApi({
    'workItems:sprint': () => sprint,
    'home:get': () => home(),
    'brain:list': () => [
      listedBrain(),
      listedBrain({ id: 'b2', name: 'Elsewhere', connectionId: 'c2' }),
      listedBrain({ id: 'b3', name: 'Old', archived: true }),
    ],
    'brain:counts': () => ({ pages: 7, sources: 0 }),
    'usage:costs': () => ({ t1: 1.5, t2: 0.25 }),
    'repos:config': () => ({
      worktreeRoot: '/w',
      ...noOverrides,
      config: {
        base: 'main',
        branch: '{type}/{id}-{slug}',
        copy: [],
        setup: [],
        run: {},
        found: true,
      },
    }),
    'workItems:currentIteration': () => sprint.iteration,
    'workItems:search': () => [],
    ...over,
  });

const band = (name: string) => screen.findByRole('region', { name });

describe('Project page', () => {
  it('shows the sprint band with whole-sprint counts and my items', async () => {
    const a = fake();
    render(<Shell />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Shellie' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('uw · dev.azure.com · Connected as D'),
    ).toBeInTheDocument();
    const s = await band('Sprint');
    expect(await within(s).findByText('Sprint 1')).toBeInTheDocument();
    expect(await within(s).findByText('Mine 2')).toBeInTheDocument();
    expect(within(s).getByText('In progress 1')).toBeInTheDocument();
    expect(within(s).getByText('Done 1 / 4')).toBeInTheDocument();
    expect(
      await within(s).findByText('AI this sprint €1.50'),
    ).toBeInTheDocument();
    // Counted inside the sprint's days, not over the tasks' whole life.
    const asked = a.calls.find(
      (c) => c.channel === 'usage:costs' && c.args[1] !== undefined,
    );
    expect(asked?.args[1]).toEqual({
      from: new Date('2026-10-15T00:00:00').toISOString(),
      to: new Date('2026-10-29T00:00:00').toISOString(),
    });
    expect(within(s).getByText(/Save a delivery address/)).toBeInTheDocument();
    expect(within(s).getByText(/Store the address/)).toBeInTheDocument();
    // Not mine: only in the whole-sprint counts.
    expect(within(s).queryByText(/Upgrade payment SDK/)).toBeNull();
    await userEvent.click(
      within(s).getByRole('button', { name: 'Open sprint' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });

  it('my items without a task offer Start alone, and none once the item is done', async () => {
    const snapshot = home();
    snapshot.connections[0].sprints[0].items = [
      items[0],
      items[1],
      { ...items[3], assignedTo: 'Dries Hoebeke' },
    ];
    fake({ 'home:get': () => snapshot });
    render(<Shell />);
    const s = await band('Sprint');
    await within(s).findByText(/Upgrade payment SDK/);
    expect(s.textContent).not.toContain('To do ·');
    expect(
      within(s).getByRole('button', { name: 'Start a task for Issue 1' }),
    ).toHaveTextContent('Start');
    expect(
      within(s).getByRole('button', { name: 'Start a task for Task 5' }),
    ).toBeInTheDocument();
    expect(
      within(s).queryByRole('button', { name: 'Start a task for Task 4' }),
    ).toBeNull();
    await userEvent.click(
      within(s).getByRole('button', { name: 'Start a task for Issue 1' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'new-task',
      connectionId: 'c1',
      workItem: { id: '1' },
    });
  });

  it('more than five of my items: the rest wait behind Show all', async () => {
    const snapshot = home();
    snapshot.connections[0].sprints[0].items = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      item(100 + n, 'Task', `Later item ${n}`),
    );
    fake({ 'home:get': () => snapshot });
    render(<Shell />);
    const s = await band('Sprint');
    await within(s).findByText(/Later item 1$/);
    expect(within(s).queryByText(/Later item 6$/)).toBeNull();
    await userEvent.click(
      within(s).getByRole('button', { name: 'Show all 7' }),
    );
    expect(within(s).getByText(/Later item 6$/)).toBeInTheDocument();
    expect(within(s).getByText(/Later item 7$/)).toBeInTheDocument();
    expect(within(s).queryByRole('button', { name: 'Show all 7' })).toBeNull();
  });

  it('brains band links to the brain screen with a focus', async () => {
    const source = (path: string) => ({
      path,
      type: 'doc' as const,
      ingestedAt: '2026-11-02T09:00:00.000Z',
      captured: true,
      original: null,
      contents: null,
      note: null,
    });
    fake({ 'brain:counts': () => ({ pages: 7, sources: 2 }) });
    render(<Shell />);
    const b = await band('Brains');
    expect(await within(b).findByText('Acme')).toBeInTheDocument();
    // Another project's brain and an archived one are not listed.
    expect(within(b).queryByText('Elsewhere')).toBeNull();
    expect(within(b).queryByText('Old')).toBeNull();
    expect(
      await within(b).findByText(/7 pages · 2 sources · refreshed/),
    ).toBeInTheDocument();
    await userEvent.click(within(b).getByRole('button', { name: 'Browse' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'wiki',
    });
  });

  it('brains band manages brains in settings; recently finished tasks have their own card', async () => {
    fake();
    render(<Shell />);
    const f = await band('Recently finished');
    expect(
      await within(f).findByRole('button', { name: /Old checkout/ }),
    ).toHaveTextContent('€0.25');
    const b = await band('Brains');
    await userEvent.click(within(b).getByRole('button', { name: 'Manage' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });

  it('+ New brain opens Settings with the create form', async () => {
    fake();
    render(<Shell />);
    const b = await band('Brains');
    await userEvent.click(
      within(b).getByRole('button', { name: '+ New brain' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains-new',
    });
  });

  it('recently finished lists the last five finished tasks, newest first, with their pull request', async () => {
    const done = (
      id: string,
      title: string,
      days: number,
      pr: string | null = null,
    ) =>
      task({
        id,
        workItem: { id, type: 'Issue', title, url: null, project: null },
        status: 'done',
        finishedAt: recent(days),
        pullRequest: pr ? ({ id: 9, url: pr } as never) : null,
      });
    const a = fake();
    render(<Shell />);
    act(() =>
      useStore.setState({
        tasks: [
          done('d1', 'Oldest', 400),
          done('d2', 'Last spring', 200),
          done('d3', 'Last year', 300),
          done('d4', 'Last month', 30, 'https://x/pr/9'),
          done('d5', 'Last week', 7),
          done('d6', 'Yesterday', 1),
        ],
      }),
    );
    const b = await band('Recently finished');
    const rows = within(b).getAllByRole('listitem');
    expect(
      rows.map((x) => x.querySelector('.project-row-title')?.textContent),
    ).toEqual([
      '#d6 Yesterday',
      '#d5 Last week',
      '#d4 Last month',
      '#d2 Last spring',
      '#d3 Last year',
    ]);
    await userEvent.click(
      within(rows[2]).getByRole('button', { name: 'Pull request 9' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'shell:openExternal',
      args: ['https://x/pr/9'],
    });
    // Not in the Brains band any more.
    expect(
      within(await band('Brains')).queryByText('Recently finished'),
    ).toBeNull();
  });

  it('lists the repositories with their tasks and setup, and keeps the graph behind a switch', async () => {
    fake();
    render(<Shell />);
    const r = await band('Repositories');
    const list = within(r).getByRole('list', { name: 'Repositories' });
    const first = within(list).getAllByRole('listitem')[0];
    expect(first).toHaveTextContent(/open task|no tasks/);
    expect(first).toHaveTextContent(/setup ready|no \.shellie\.yml/);
    await userEvent.click(within(first).getByRole('button'));
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      scope: 'repo',
    });
    act(() => useStore.setState({ screen: { kind: 'project' } }));
    const r2 = await band('Repositories');
    expect(
      within(r2).queryByRole('button', { name: 'Repository design-system' }),
    ).toBeNull();
    await userEvent.click(
      within(r2).getByRole('button', { name: 'Show as a graph' }),
    );
    expect(
      within(r2).getByRole('button', { name: 'Repository design-system' }),
    ).toBeInTheDocument();
    expect(localStorage.getItem('shellie.project.reposView')).toBe('graph');
  });

  it('the facts say their values: sprint, tasks, cost, pages, and dreams off as Set up', async () => {
    const a = fake({
      'home:stats': (period) => ({
        period,
        from: '',
        to: '',
        costEur: 3,
        costByTool: { 'claude-code': 3, 'copilot-cli': 0, opencode: 0 },
        costByConnection: [{ connectionId: 'c1', costEur: 2.5, tasks: 2 }],
        activeSeconds: 0,
        activeByTask: {},
        agentSeconds: 0,
        accuracy: null,
        accuracyTasks: 0,
        tasksFinished: 0,
        prsOpened: 0,
      }),
    });
    render(<Shell />);
    const facts = await screen.findByRole('list', {
      name: 'How the project stands',
    });
    const fact = (label: string) =>
      within(facts)
        .getAllByRole('button')
        .find(
          (b) => b.querySelector('.project-fact-label')?.textContent === label,
        )!;
    await waitFor(() =>
      expect(fact('AI cost this month')).toHaveTextContent('€2.50'),
    );
    expect(fact('AI cost this month')).toHaveTextContent('2 tasks');
    await waitFor(() => expect(fact('Brains')).toHaveTextContent('7 pages'));
    await waitFor(() => expect(fact('Dreams')).toHaveTextContent('Off'));
    expect(fact('Dreams')).toHaveTextContent('Set up');
    await userEvent.click(fact('Dreams'));
    expect(useStore.getState().screen).toEqual({ kind: 'dream-setup' });
    // One sprint request, though the facts and the sprint band both read it.
    expect(
      a.calls.filter((c) => c.channel === 'workItems:sprint'),
    ).toHaveLength(1);
  });

  it('a fact still loading shows a dash, and Tasks with nothing waiting is not a button that does nothing', async () => {
    fake({ 'home:stats': () => new Promise(() => undefined) });
    render(<Shell />);
    const facts = await screen.findByRole('list', {
      name: 'How the project stands',
    });
    const cost = within(facts).getByText('AI cost this month').closest('li')!;
    expect(cost).toHaveTextContent('–');
    const tasks = within(facts).getByText('Tasks').closest('li')!;
    expect(within(tasks).queryByRole('button')).toBeNull();
  });

  it('says how the project stands in five facts, each a way in', async () => {
    fake();
    render(<Shell />);
    const facts = await screen.findByRole('list', {
      name: 'How the project stands',
    });
    const names = Array.from(facts.querySelectorAll('.project-fact-label')).map(
      (x) => x.textContent,
    );
    expect(names).toEqual([
      'Sprint',
      'Tasks',
      'AI cost this month',
      'Brains',
      'Dreams',
    ]);
    await userEvent.click(within(facts).getAllByRole('button')[0]);
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });

  it('repositories band meta counts linked and elsewhere', async () => {
    fake();
    localStorage.setItem('shellie.project.reposView', 'graph');
    render(<Shell />);
    const r = await band('Repositories');
    expect(
      within(r).getByText('2 linked · 1 used from elsewhere'),
    ).toBeInTheDocument();
    expect(
      within(r).getByRole('button', { name: 'Repository design-system' }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(r).getByRole('button', {
        name: '1 task in webshop and design-system',
      }),
    );
    const menu = await screen.findByRole('menu');
    await userEvent.click(
      within(menu).getByRole('menuitem', {
        name: /#2 Estimated delivery date/,
      }),
    );
    expect(useStore.getState().selectedTaskId).toBe('t1');
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });

  it('clicking a repository opens its settings', async () => {
    localStorage.setItem('shellie.project.reposView', 'graph');
    fake();
    render(<Shell />);
    const r = await band('Repositories');
    await userEvent.click(
      within(r).getByRole('button', { name: 'Repository api' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'repo',
      repoId: 'r2',
    });
  });

  it('New task opens with the project preselected', async () => {
    fake();
    render(<Shell />);
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Shellie',
    });
    const head = title.closest('header') as HTMLElement;
    await userEvent.click(
      within(head).getByRole('button', { name: 'New task' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'new-task',
      connectionId: 'c1',
    });
  });

  it('shows the repositories empty state', async () => {
    fake();
    useStore.setState({ repos: [], tasks: [] });
    render(<Shell />);
    const r = await band('Repositories');
    expect(
      within(r).getByText('No repositories in this project yet'),
    ).toBeInTheDocument();
    await userEvent.click(
      within(r).getByRole('button', { name: 'Add repository' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'add-repo',
      from: 'settings',
      connectionId: 'c1',
    });
  });

  it('empty state without a connection', async () => {
    fake();
    useStore.setState({ connections: [], connectionId: null, repos: [] });
    render(<Shell />);
    const empty = (await screen.findByText('Add a project in Settings'))
      .parentElement as HTMLElement;
    await userEvent.click(
      within(empty).getByRole('button', { name: 'Settings' }),
    );
    expect(useStore.getState().screen.kind).toBe('settings');
  });

  it('a sprint that cannot be read says so in the band, with Try again', async () => {
    const a = fake({
      'workItems:sprint': () => Promise.reject(new Error('fetch failed')),
    });
    render(<Shell />);
    const s = await band('Sprint');
    expect(
      await within(s).findByText('The sprint could not be read.'),
    ).toBeInTheDocument();
    await userEvent.click(within(s).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(
        a.calls.filter((c) => c.channel === 'workItems:sprint').length,
      ).toBeGreaterThan(1),
    );
  });

  it('an unauthorized project still renders and the sprint band offers Update token', async () => {
    fake({
      'workItems:sprint': () => {
        throw new Error('Azure DevOps refused the token');
      },
    });
    useStore.setState({
      connections: [{ ...connection, status: 'unauthorized' }, other],
    });
    render(<Shell />);
    const s = await band('Sprint');
    expect(
      await within(s).findByText(/Not connected: Token rejected/),
    ).toBeInTheDocument();
    await waitFor(() => expect(within(s).queryByText('Loading')).toBeNull());
    expect(await band('Brains')).toBeInTheDocument();
    const r = await band('Repositories');
    expect(
      within(r).getByRole('button', { name: /^webshop/ }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(s).getByRole('button', { name: 'Update token' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-connection',
    });
  });
});

describe('Project page for a GitHub project', () => {
  const gh = (iterationFieldId: string | null): Connection => ({
    ...connection,
    organizationUrl: 'https://github.com/acme',
    project: 'Shellie Test',
    provider: 'github',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: {
        number: 3,
        id: 'PVT',
        title: 'Shellie Test',
        statusFieldId: 'F_status',
        iterationFieldId,
      },
    },
  });
  const facts = async () =>
    Array.from(
      (
        await screen.findByRole('list', { name: 'How the project stands' })
      ).querySelectorAll('.project-fact-label'),
    ).map((x) => x.textContent);

  it('with sprints, shows the Sprint band and fact from the board', async () => {
    fake();
    useStore.setState({ connections: [gh('F_iter'), other] });
    render(<Shell />);
    const s = await band('Sprint');
    expect(await within(s).findByText('Sprint 1')).toBeInTheDocument();
    expect(await facts()).toContain('Sprint');
  });

  it("lists my issues as repo#number, two repositories' #3 apart", async () => {
    const snapshot = home();
    snapshot.connections[0].sprints[0].items = [
      { ...items[0], id: '3', title: 'Save address', project: 'webshop' },
      { ...items[0], id: '3', title: 'Faster API', project: 'api' },
    ];
    fake({ 'home:get': () => snapshot });
    useStore.setState({ connections: [gh('F_iter'), other] });
    render(<Shell />);
    const s = await band('Sprint');
    expect(
      await within(s).findByText('webshop#3 Save address'),
    ).toBeInTheDocument();
    expect(within(s).getByText('api#3 Faster API')).toBeInTheDocument();
  });

  it('without sprints, says Issues, reads no sprint and leads to the open issues', async () => {
    const a = fake();
    useStore.setState({ connections: [gh(null), other] });
    render(<Shell />);
    const s = await band('Issues');
    expect(
      within(s).getByText(
        /This project has no board with an iteration field\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Sprint' })).toBeNull();
    const names = await facts();
    expect(names).toContain('Issues');
    expect(names).not.toContain('Sprint');
    expect(a.calls.some((c) => c.channel === 'workItems:sprint')).toBe(false);
    await userEvent.click(
      within(s).getByRole('button', { name: 'Open issues' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });
});

describe('ProjectScreen join card', () => {
  it('offers to join the project’s shared brain', async () => {
    useStore.setState({
      connections: [connection],
      screen: { kind: 'project' },
    });
    installFakeApi({
      'brain:discover': () => [
        { repositoryId: 'r', name: 'Acme', joinLink: 'shellie://join?a' },
      ],
    });
    render(<Shell />);
    // In the project's Brains band and in the nav.
    expect(
      await screen.findAllByText('Your team has a brain for Shellie. Join?'),
    ).toHaveLength(2);
  });
});
