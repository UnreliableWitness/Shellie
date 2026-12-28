import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HomeSnapshot } from '../../shared/home';
import type { Connection, Repo } from '../../shared/types';
import { useStore } from '../store';
import {
  installFakeApi,
  noOverrides,
  type FakeHandlers,
} from '../test-helpers/fakeApi';
import { FirstTaskScreen } from './FirstTaskScreen';

const conn = (id: string, project: string) =>
  ({
    id,
    name: 'acme',
    project,
    provider: 'azure-devops',
    status: 'ok',
  }) as Connection;
const repo = { id: 'r1', name: 'webshop', connectionId: 'c1' } as Repo;

const item = (id: string, title: string, over: object = {}) => ({
  id,
  type: 'Bug',
  title,
  state: 'New',
  areaPath: '',
  iterationPath: '',
  assignedTo: 'me',
  url: `https://x/${id}`,
  project: null,
  tags: [],
  remainingWork: null,
  originalEstimate: null,
  completedWork: null,
  ...over,
});
const part = (connectionId: string, items: object[], over: object = {}) => ({
  connectionId,
  name: 'acme',
  project: 'Webshop',
  provider: 'azure-devops',
  status: 'ok',
  error: null,
  fetchedAt: null,
  sprints: [
    {
      iterationId: 'i',
      name: 'Sprint 1',
      path: '',
      startDate: null,
      finishDate: null,
      items,
    },
  ],
  sprintsError: null,
  reviews: [],
  teamReviews: [],
  myPrs: [],
  prsError: null,
  ...over,
});
const home = (...connections: object[]) =>
  ({ builtAt: new Date().toISOString(), connections }) as HomeSnapshot;

function open(handlers: FakeHandlers = {}, connectionId?: string) {
  const fake = installFakeApi({
    'home:get': () => null,
    'home:refresh': () => home(part('c1', [])),
    'workItems:types': () => [],
    ...handlers,
  });
  render(<FirstTaskScreen connectionId={connectionId} />);
  return fake;
}

beforeEach(() =>
  useStore.setState({
    screen: { kind: 'first-task' },
    previous: null,
    connections: [conn('c1', 'Webshop')],
    connectionId: 'c1',
    selectedTaskId: null,
    repos: [repo],
    tasks: [],
    notices: [],
    settings: null,
  }),
);

const NOTHING = 'Nothing small of yours is still to do in this sprint.';

describe('FirstTaskScreen', () => {
  it('lists the small items with what is known of their size', async () => {
    open({
      'home:refresh': () =>
        home(
          part('c1', [
            item('398', 'Rename the menu entry', { originalEstimate: 2 }),
            item('412', 'Date shows wrong', { tags: ['size-s'] }),
          ]),
        ),
    });
    expect(
      screen.getByRole('heading', { name: 'Your first task' }),
    ).toBeTruthy();
    const rows = within(
      await screen.findByRole('list', { name: 'Small work items' }),
    ).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/412 Date shows wrong.*size S.*Start/),
      expect.stringMatching(/398 Rename the menu entry.*2 h.*Start/),
    ]);
  });

  it('does not say there is nothing before the tracker answered, whatever an older Home holds', async () => {
    let answer: (h: HomeSnapshot) => void = () => undefined;
    open({
      'home:get': () => home(part('c1', [])),
      'home:refresh': () => new Promise((r) => (answer = r)),
    });
    await act(async () => {});
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(await screen.findByText('Reading your work items…')).toBeTruthy();
    await act(async () => answer(home(part('c1', []))));
    expect(await screen.findByText(NOTHING)).toBeTruthy();
  });

  it('says so when the items could not be read, and tries again', async () => {
    let bad = true;
    open({
      'home:refresh': () =>
        home(
          bad
            ? part('c1', [], { status: 'error', error: 'offline' })
            : part('c1', [item('412', 'Date shows wrong')]),
        ),
    });
    expect(
      await screen.findByText('Your work items could not be read.'),
    ).toBeTruthy();
    expect(screen.queryByText(NOTHING)).toBeNull();
    bad = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/412 Date shows wrong/)).toBeTruthy();
  });

  it('shows only the items of the project setup was about', async () => {
    useStore.setState({
      connections: [conn('c1', 'Webshop'), conn('c2', 'Infra')],
      repos: [{ ...repo, connectionId: 'c2' }],
    });
    open(
      {
        'home:refresh': () =>
          home(
            part('c1', [item('1', 'Other')]),
            part('c2', [item('2', 'Mine')]),
          ),
      },
      'c2',
    );
    expect(await screen.findByText(/2 Mine/)).toBeTruthy();
    expect(screen.queryByText(/1 Other/)).toBeNull();
  });

  it('Start makes the task and opens its setup', async () => {
    const { calls, tracked } = open({
      'home:refresh': () => home(part('c1', [item('412', 'Date shows wrong')])),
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
      'tasks:create': () => ({ id: 't9' }) as never,
    });
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Start a task for Bug 412 Date shows wrong',
      }),
    );
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'setup',
        taskId: 't9',
      }),
    );
    expect(calls.filter((c) => c.channel === 'tasks:create')).toHaveLength(1);
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.firstTask',
      props: { outcome: 'suggested' },
    });
  });

  it.each([
    [
      'Something else…',
      { kind: 'new-task', connectionId: 'c1' },
      'other',
      'continued',
    ],
    ['Not now', { kind: 'home' }, 'later', 'skipped'],
  ] as const)('%s leaves the page', async (name, to, outcome, step) => {
    const { tracked } = open();
    await userEvent.click(await screen.findByRole('button', { name }));
    expect(useStore.getState().screen).toEqual(to);
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.firstTask',
      props: { outcome },
    });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'first-task', outcome: step },
    });
  });

  it('without a repository it asks for one first', async () => {
    useStore.setState({ repos: [] });
    open({
      'home:refresh': () => home(part('c1', [item('412', 'Date shows wrong')])),
    });
    expect(
      await screen.findByText('A task needs a repository. Add one first.'),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add a repository' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'add-repo',
      from: 'get-started',
      connectionId: 'c1',
    });
  });

  it('while the repositories are being fetched it says to wait, and Start waits too', async () => {
    useStore.setState({ repos: [] });
    open({
      'home:refresh': () => home(part('c1', [item('412', 'Date shows wrong')])),
      'project:fetchStates': () => ({ x: { state: 'waiting' } }),
    });
    expect(
      await screen.findByText(
        'Shellie is still fetching your project’s repositories. You can start once the first one is here.',
      ),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: /^Start/ }),
    ).toBeDisabled();
  });

  it('without a tracker it offers a task of your own', async () => {
    useStore.setState({ connections: [], connectionId: null });
    const { calls } = open();
    expect(
      screen.getByText(
        'Give it a name, and your agents work on a branch of its own.',
      ),
    ).toBeTruthy();
    expect(calls.some((c) => c.channel === 'home:refresh')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'New task…' }));
    expect(useStore.getState().screen).toEqual({ kind: 'new-task' });
  });

  it('a repository of another project does not hide that this one’s are being fetched', async () => {
    useStore.setState({ repos: [{ ...repo, connectionId: 'other' }] });
    open({
      'home:refresh': () => home(part('c1', [item('412', 'Date shows wrong')])),
      'project:fetchStates': () => ({ x: { state: 'waiting' } }),
    });
    expect(await screen.findByText(/still fetching/)).toBeTruthy();
    expect(screen.queryByText(/Add one first/)).toBeNull();
  });

  it('a Start that failed is not counted as a first task', async () => {
    const { calls, tracked } = open({
      'home:refresh': () => home(part('c1', [item('412', 'Date shows wrong')])),
      'repos:config': () => {
        throw new Error('broken');
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /^Start a task for/ }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'repos:config')).toBe(true),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Start a task for/ }),
      ).toBeEnabled(),
    );
    const names = tracked.map((t) => ('name' in t ? t.name : t.type));
    expect(names).not.toContain('onboarding.firstTask');
    expect(names).not.toContain('onboarding.step');
  });

  it('without a current sprint it says that, not that nothing is to do', async () => {
    open({ 'home:refresh': () => home(part('c1', [], { sprints: [] })) });
    expect(
      await screen.findByText(
        'This project has no current sprint to pick from.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });
});
