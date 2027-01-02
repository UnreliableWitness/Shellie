import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Connection,
  NumberedItem,
  WorkItemSummary,
} from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { WorkItemPicker } from './WorkItemPicker';

const item = (id: string, title: string, type = 'Issue'): WorkItemSummary => ({
  id,
  type,
  title,
  state: 'To Do',
  areaPath: 'Shellie',
  iterationPath: 'Shellie\\Sprint 1',
  assignedTo: null,
  url: `https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/${id}`,
  project: 'Shellie',
  tags: [],
});

beforeEach(() => useStore.setState({ notices: [], connections: [] }));
afterEach(() => vi.useRealTimers());

describe('WorkItemPicker', () => {
  it('searches the current sprint on open and lists results', async () => {
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => ({
        path: 'Shellie\\Sprint 1',
        name: 'Sprint 1',
      }),
      'workItems:search': () => [
        item('12', 'Save address'),
        item('7', 'Tidy', 'Task'),
      ],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    expect(await screen.findByText('Save address')).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /Save address/ });
    expect(row).toHaveTextContent('12');
    expect(row).toHaveTextContent('To Do');
    expect(row).toHaveTextContent('Unassigned');
    expect(screen.getAllByRole('img', { name: 'Issue' })).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Task' })).toBeInTheDocument();
    expect(calls.find((c) => c.channel === 'workItems:search')?.args).toEqual([
      'c1',
      { scope: 'sprint', text: '', screen: 'picker' },
    ]);
    expect(
      screen.getByRole('button', { name: 'Current sprint' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('switches to assigned to me', async () => {
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'Sprint 1' }),
      'workItems:search': () => [],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'workItems:search')).toBe(true),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Assigned to me' }),
    );
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'workItems:search').at(-1)?.args,
      ).toEqual(['c1', { scope: 'mine', text: '', screen: 'picker' }]),
    );
  });

  it('falls back to assigned to me when there is no current sprint', async () => {
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => null,
      'workItems:search': () => [],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    expect(await screen.findByText(/No current sprint/)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'workItems:search')?.args).toEqual(
        ['c1', { scope: 'mine', text: '', screen: 'picker' }],
      ),
    );
    expect(
      screen.getByRole('button', { name: 'Current sprint' }),
    ).toBeDisabled();
  });

  it('debounces typed search text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
      'workItems:search': () => [],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    await userEvent.type(screen.getByLabelText('Search work items'), 'addr');
    const texts = () =>
      calls
        .filter((c) => c.channel === 'workItems:search')
        .map((c) => (c.args[1] as { text: string }).text);
    await vi.advanceTimersByTimeAsync(200);
    expect(texts()).not.toContain('addr');
    await vi.advanceTimersByTimeAsync(200);
    await waitFor(() => expect(texts().at(-1)).toBe('addr'));
    for (const partial of ['a', 'ad', 'add'])
      expect(texts()).not.toContain(partial);
  });

  it('ignores a stale search response', async () => {
    let releaseFirst: (v: WorkItemSummary[]) => void = () => {};
    const first = new Promise<WorkItemSummary[]>((res) => {
      releaseFirst = res;
    });
    let n = 0;
    installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
      'workItems:search': () => (++n === 1 ? first : [item('2', 'Item B')]),
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    await waitFor(() => expect(n).toBe(1));
    await userEvent.click(
      screen.getByRole('button', { name: 'Assigned to me' }),
    );
    expect(await screen.findByText('Item B')).toBeInTheDocument();
    releaseFirst([item('1', 'Item A')]);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Item A')).not.toBeInTheDocument();
    expect(screen.getByText('Item B')).toBeInTheDocument();
  });

  it('picks an item', async () => {
    const onPick = vi.fn();
    installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
      'workItems:search': () => [item('12', 'Save address')],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={onPick} />,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Save address/ }),
    );
    // With the state and assignee the list showed, for the summary of what Start will change.
    expect(onPick).toHaveBeenCalledWith(
      {
        id: '12',
        type: 'Issue',
        title: 'Save address',
        url: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
        project: 'Shellie',
      },
      undefined,
      { state: 'To Do', assignedTo: null },
    );
  });

  it('a sprint that cannot be read is said once, in place, and Try again reads it again', async () => {
    let fail = true;
    const a = installFakeApi({
      'workItems:currentIteration': () =>
        fail
          ? Promise.reject(new Error('fetch failed'))
          : { path: 'p', name: 'S' },
      'workItems:search': () =>
        fail ? Promise.reject(new Error('fetch failed')) : [],
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    expect(
      await screen.findByText('The work items could not be read.'),
    ).toBeInTheDocument();
    expect(useStore.getState().notices).toEqual([]);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(
        a.calls.filter((c) => c.channel === 'workItems:currentIteration')
          .length,
      ).toBe(2),
    );
  });

  it('shows the error and an empty list when search fails', async () => {
    installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
      'workItems:search': () => {
        throw new Error('Azure DevOps rejected the token');
      },
    });
    render(
      <WorkItemPicker connectionId="c1" selectedId={null} onPick={() => {}} />,
    );
    expect(
      await screen.findByText('The work items could not be read.'),
    ).toBeInTheDocument();
    // Said once, in place, with the reason: no notice as well.
    expect(
      screen.getByText('Azure DevOps rejected the token'),
    ).toBeInTheDocument();
    expect(useStore.getState().notices).toEqual([]);
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument();
  });
});

describe('WorkItemPicker beyond the sprint', () => {
  const at = { path: 'p', name: 'S' };
  const shown = () =>
    screen
      .queryAllByRole('button', { name: /Shellie|To Do/ })
      .map((r) => r.querySelector('.grid-id')?.textContent);
  const type = (text: string) =>
    userEvent.type(screen.getByLabelText('Search work items'), text);
  const open = (
    answers: Parameters<typeof installFakeApi>[0],
    initialSearch?: string,
  ) => {
    const onPick = vi.fn();
    const a = installFakeApi({
      'workItems:currentIteration': () => at,
      'workItems:search': () => [],
      ...answers,
    });
    render(
      <WorkItemPicker
        connectionId="c1"
        selectedId={null}
        onPick={onPick}
        initialSearch={initialSearch}
      />,
    );
    const lastSearch = () =>
      a.calls.filter((c) => c.channel === 'workItems:search').at(-1)?.args[1];
    return { ...a, onPick, lastSearch };
  };

  it('searches everything open', async () => {
    const { lastSearch } = open({});
    await userEvent.click(
      screen.getByRole('button', { name: 'Everything open' }),
    );
    await waitFor(() =>
      expect(lastSearch()).toEqual({
        scope: 'all',
        text: '',
        screen: 'picker',
      }),
    );
  });

  it('finds an item by its number outside the sprint, and picks it', async () => {
    const { onPick, calls } = open({
      'workItems:byNumber': () => [
        { ...item('412', 'Login redirect'), closed: false },
      ],
    });
    await type('412');
    await userEvent.click(
      await screen.findByRole('button', { name: /Login redirect/ }),
    );
    expect(onPick.mock.calls[0][0]).toMatchObject({ id: '412' });
    expect(
      calls.filter((c) => c.channel === 'workItems:byNumber').at(-1)?.args,
    ).toEqual(['c1', 412]);
  });

  it('puts the item with that number before the titles, once', async () => {
    open({
      'workItems:search': () => [
        item('7', 'Plan for 2026'),
        item('2026', 'Old one'),
      ],
      'workItems:byNumber': () => [
        { ...item('2026', 'Old one'), closed: false },
      ],
    });
    await type('2026');
    await waitFor(() => expect(shown()).toEqual(['2026', '7']));
  });

  it('says that an item is closed, without a row for it', async () => {
    open({
      'workItems:byNumber': () => [
        { ...item('412', 'Login redirect'), closed: true },
      ],
    });
    await type('#412');
    expect(await screen.findByText('#412 is closed.')).toBeInTheDocument();
    expect(screen.queryByText('Login redirect')).not.toBeInTheDocument();
  });

  it('gives a closed item no row, also when the search has it', async () => {
    open({
      'workItems:search': () => [item('412', 'Login redirect')],
      'workItems:byNumber': () => [
        { ...item('412', 'Login redirect'), closed: true },
      ],
    });
    await type('412');
    await screen.findByText('#412 is closed.');
    expect(screen.queryByText('Login redirect')).not.toBeInTheDocument();
  });

  it('does not say that nothing matches while a number is looked up', async () => {
    let answer: (v: NumberedItem[]) => void = () => {};
    const { calls } = open({
      'workItems:byNumber': () =>
        new Promise<NumberedItem[]>((r) => (answer = r)),
    });
    await type('412');
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'workItems:byNumber')).toBe(true),
    );
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.queryByText(/No open work items match/)).toBeNull();
    await act(async () => answer([]));
    expect(screen.getByText(/No open work items match/)).toBeInTheDocument();
  });

  it('says that a number could not be looked up, and tries again', async () => {
    let fail = true;
    open({
      'workItems:byNumber': () =>
        fail
          ? Promise.reject(new Error('down'))
          : [{ ...item('412', 'Login redirect'), closed: false }],
    });
    await type('412');
    await screen.findByText('#412 could not be looked up.');
    expect(screen.queryByText(/No open work items match/)).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Login redirect')).toBeInTheDocument();
  });

  it('shows the list when the number could not be looked up', async () => {
    open({
      'workItems:search': () => [item('7', 'Plan for 2026')],
      'workItems:byNumber': () => Promise.reject(new Error('down')),
    });
    await type('2026');
    await waitFor(() => expect(shown()).toEqual(['7']));
    expect(
      screen.queryByText('The work items could not be read.'),
    ).not.toBeInTheDocument();
  });

  it('ignores the answer for a number typed before', async () => {
    let late: (v: NumberedItem[]) => void = () => {};
    open({
      'workItems:byNumber': (_c, n) =>
        n === 41
          ? new Promise<NumberedItem[]>((r) => (late = r))
          : [{ ...item('412', 'The right one'), closed: false }],
    });
    await type('41');
    await new Promise((r) => setTimeout(r, 350));
    await type('2');
    await screen.findByText('The right one');
    await act(async () => late([{ ...item('41', 'Too late'), closed: false }]));
    expect(screen.queryByText('Too late')).not.toBeInTheDocument();
    expect(screen.getByText('The right one')).toBeInTheDocument();
  });

  it('offers to search everything open when the sprint has no match', async () => {
    const { lastSearch } = open({});
    await type('login');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Search everything open' }),
    );
    await waitFor(() =>
      expect(lastSearch()).toEqual({
        scope: 'all',
        text: 'login',
        screen: 'picker',
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Search everything open' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('says when the list stops at 50', async () => {
    open({
      'workItems:search': (_c, s) =>
        s.scope === 'all'
          ? Array.from({ length: 50 }, (_, i) => item(String(i + 1), `T${i}`))
          : [],
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Everything open' }),
    );
    expect(
      await screen.findByText(
        'These are the 50 that changed last. Type to find others.',
      ),
    ).toBeInTheDocument();
  });

  it('opens on everything open with a given text, also without a sprint', async () => {
    const { calls } = open(
      { 'workItems:currentIteration': () => null },
      'login',
    );
    await waitFor(() =>
      expect(
        calls
          .filter((c) => c.channel === 'workItems:search')
          .map((c) => c.args[1]),
      ).toEqual([{ scope: 'all', text: 'login', screen: 'picker' }]),
    );
    expect(screen.getByLabelText('Search work items')).toHaveValue('login');
  });
});

describe('WorkItemPicker for a GitHub project', () => {
  const gh = {
    id: 'g1',
    name: 'Acme',
    organizationUrl: 'https://github.com/acme',
    project: 'Shellie Test',
    provider: 'github',
    github: { owner: 'acme', ownerKind: 'organization', board: null },
  } as Connection;
  const issue = (id: string, title: string, repo: string): WorkItemSummary => ({
    ...item(id, title),
    state: 'Todo',
    url: `https://github.com/acme/${repo}/issues/${id}`,
    project: repo,
  });
  beforeEach(() => useStore.setState({ connections: [gh] }));

  it('lists open issues by default, as repo#number, without a sprint', async () => {
    const { calls } = installFakeApi({
      'workItems:search': () => [issue('12', 'Save address', 'web')],
      'repos:githubNames': () => [{ repoId: 'r1', name: 'Web' }],
    });
    render(
      <WorkItemPicker connectionId="g1" selectedId={null} onPick={() => {}} />,
    );
    const row = await screen.findByRole('button', { name: /Save address/ });
    expect(row).toHaveTextContent('web#12');
    expect(calls.find((c) => c.channel === 'workItems:search')?.args).toEqual([
      'g1',
      { scope: 'all', text: '', screen: 'picker' },
    ]);
    expect(calls.some((c) => c.channel === 'workItems:currentIteration')).toBe(
      false,
    );
    expect(screen.getByRole('button', { name: 'Open issues' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.queryByRole('button', { name: 'Current sprint' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/No current sprint/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Assigned to me' }),
    );
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'workItems:search').at(-1)?.args,
      ).toEqual(['g1', { scope: 'mine', text: '', screen: 'picker' }]),
    );
  });

  it('turns to open issues when the connection is known to be GitHub only after it opened', async () => {
    useStore.setState({ connections: [] });
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
      'workItems:search': () => [],
    });
    render(
      <WorkItemPicker connectionId="g1" selectedId={null} onPick={() => {}} />,
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'workItems:search')).toBe(true),
    );
    act(() => useStore.setState({ connections: [gh] }));
    expect(
      await screen.findByRole('button', { name: 'Open issues' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'workItems:search').at(-1)?.args,
      ).toEqual(['g1', { scope: 'all', text: '', screen: 'picker' }]),
    );
  });

  it('offers the current sprint first when the board has sprints', async () => {
    useStore.setState({
      connections: [
        {
          ...gh,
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
      ],
    });
    const { calls } = installFakeApi({
      'workItems:currentIteration': () => ({ path: 'it2', name: 'Sprint 2' }),
      'workItems:search': () => [issue('12', 'Save address', 'web')],
      'repos:githubNames': () => [{ repoId: 'r1', name: 'web' }],
    });
    render(
      <WorkItemPicker connectionId="g1" selectedId={null} onPick={() => {}} />,
    );
    const row = await screen.findByRole('button', { name: /Save address/ });
    expect(row).toHaveTextContent('web#12');
    expect(calls.find((c) => c.channel === 'workItems:search')?.args).toEqual([
      'g1',
      { scope: 'sprint', text: '', screen: 'picker' },
    ]);
    expect(
      screen.getByRole('button', { name: 'Current sprint' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Sprint 2')).toBeInTheDocument();
    // An issue in no sprint is still one click away.
    await userEvent.click(screen.getByRole('button', { name: 'Open issues' }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'workItems:search').at(-1)?.args,
      ).toEqual(['g1', { scope: 'all', text: '', screen: 'picker' }]),
    );
  });

  it('picks an issue with its repository', async () => {
    const onPick = vi.fn();
    installFakeApi({
      'workItems:search': () => [issue('12', 'Save address', 'web')],
      'repos:githubNames': () => [{ repoId: 'r1', name: 'web' }],
    });
    render(
      <WorkItemPicker connectionId="g1" selectedId={null} onPick={onPick} />,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Save address/ }),
    );
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ id: '12', project: 'web' }),
      'r1',
      { state: 'Todo', assignedTo: null },
    );
  });

  it('offers to add the repository of an issue whose repository is not added', async () => {
    const onPick = vi.fn();
    installFakeApi({
      'workItems:search': () => [
        issue('12', 'Save address', 'web'),
        issue('3', 'Faster API', 'api'),
      ],
      'repos:githubNames': () => [{ repoId: 'r1', name: 'web' }],
    });
    render(
      <WorkItemPicker connectionId="g1" selectedId={null} onPick={onPick} />,
    );
    const returnTo = useStore.getState().screen;
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add its repository' }),
    );
    expect(
      screen.queryByRole('button', { name: /Faster API/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Faster API')).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      step: 'choose',
      into: 'g1',
      link: 'https://github.com/acme/api',
      returnTo,
    });
  });
});
