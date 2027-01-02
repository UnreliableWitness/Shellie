import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TaskView } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { TaskItemScreen } from './TaskItemScreen';

const task = (o: Partial<TaskView> = {}) =>
  ({
    id: 't1',
    name: 'heisenbug',
    repoId: 'r1',
    connectionId: 'c1',
    workItem: null,
    status: 'ready',
    terminals: [],
    extraWorkspaces: [],
    pullRequest: null,
    worktreePath: '/w',
    branch: 'feature/heisenbug',
    ...o,
  }) as unknown as TaskView;
const row = (id: string, title: string) => ({
  id,
  type: 'Bug',
  title,
  state: 'New',
  assignedTo: null,
  url: 'https://tracker/1',
  areaPath: 'Shop',
  iterationPath: 'Shop',
  tags: [],
  project: 'Shop',
});
const OLD = { id: '41', type: 'Bug', title: 'Old', url: null, project: 'Shop' };
const FORM = {
  types: ['Issue', 'Bug'],
  type: 'Issue',
  places: [{ repo: null, isPublic: false }],
  repo: null,
};
const NONE = { otherTask: null, earlier: [], hasPullRequest: false };

const open = (
  o: {
    task?: Partial<TaskView>;
    provider?: 'github';
    api?: Parameters<typeof installFakeApi>[0];
  } = {},
) => {
  const t = task(o.task);
  useStore.setState({
    ...useStore.getInitialState(),
    tasks: [t],
    connections: [
      {
        id: 'c1',
        name: 'uw',
        project: 'Shop',
        provider: o.provider ?? 'azure-devops',
      },
    ] as never,
    connectionId: 'c1',
    screen: { kind: 'task-item', taskId: 't1' },
  });
  const a = installFakeApi({
    'workItems:currentIteration': () => ({ name: 'Sprint 1' }) as never,
    'workItems:search': () => [row('42', 'Fix it')] as never,
    'workItems:byNumber': () => [],
    'repos:githubNames': () => [{ name: 'Shop', repoId: 'r1' }] as never,
    'tasks:workItemFacts': () => NONE,
    'tasks:setWorkItem': () => ({ task: t, note: null }),
    'tasks:makeWorkItem': () => ({ task: t, note: null }),
    'tasks:itemForm': () => FORM,
    'tasks:itemFields': () => [],
    'tasks:draftItem': () => ({ title: 'Drafted', text: 'What was done' }),
    'tasks:stopItemDraft': () => undefined,
    ...o.api,
  });
  const view = render(<TaskItemScreen taskId="t1" />);
  const sent = (channel: string) =>
    a.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { ...a, ...view, sent };
};
const click = (name: string | RegExp) =>
  userEvent.click(screen.getByRole('button', { name }));
const pick = async (title: string) =>
  userEvent.click(
    await screen.findByRole('button', { name: new RegExp(title) }),
  );

beforeEach(() => {
  useStore.setState(useStore.getInitialState());
});

describe('giving a task a work item', () => {
  it('gives the picked one and goes back to the task', async () => {
    const { sent } = open();
    expect(
      screen.getByRole('heading', { name: 'Give it a work item' }),
    ).toBeVisible();
    expect(screen.getByText(/hours and cost/)).toBeVisible();
    const give = screen.getByRole('button', { name: 'Give it this work item' });
    expect(give).toBeDisabled();
    await pick('Fix it');
    await waitFor(() => expect(give).toBeEnabled());
    await userEvent.click(give);
    expect(sent('tasks:setWorkItem')).toEqual([
      [
        't1',
        {
          id: '42',
          type: 'Bug',
          title: 'Fix it',
          url: 'https://tracker/1',
          project: 'Shop',
        },
      ],
    ]);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'task' }),
    );
    expect(sent('tasks:draftItem')).toEqual([]);
  });

  it('can pick a closed one by its number', async () => {
    const { sent } = open({
      api: {
        'workItems:search': () => [],
        'workItems:byNumber': () => [{ ...row('9', 'Was done'), closed: true }],
      },
    });
    await userEvent.type(
      await screen.findByLabelText('Search work items'),
      '9',
    );
    await pick('Was done');
    expect(screen.getByText(/is closed, and stays closed/)).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Give it this work item' }),
      ).toBeEnabled(),
    );
    await click('Give it this work item');
    expect(sent('tasks:setWorkItem')[0][1]).toMatchObject({ id: '9' });
  });

  it('says what the person should know first', async () => {
    open({
      task: { workItem: OLD },
      api: {
        'tasks:workItemFacts': () => ({
          otherTask: 'yak-shave',
          earlier: [
            { month: '2026-11', costEur: 1 },
            { month: '2026-12', costEur: 2.1 },
          ],
          hasPullRequest: true,
        }),
      },
    });
    await pick('Fix it');
    expect(await screen.findByText(/yak-shave/)).toBeVisible();
    expect(
      screen.getByText(
        /€3\.10 of its cost is from November 2026 and December 2026/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/pull request.*keeps/i)).toBeVisible();
    expect(
      screen.getByText(/Bug 41 keeps the state and the person it has now/),
    ).toBeVisible();
  });

  it('takes the item off', async () => {
    const { sent } = open({ task: { workItem: OLD } });
    expect(
      screen.getByRole('heading', { name: 'Change work item' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Take Bug 41 off' }),
      ).toBeEnabled(),
    );
    await click('Take Bug 41 off');
    expect(sent('tasks:setWorkItem')).toEqual([['t1', null]]);
  });

  it('waits for what the person should know, and says when that cannot be told', async () => {
    let fail: () => void = () => {};
    open({
      task: { workItem: OLD },
      api: {
        'tasks:workItemFacts': () =>
          new Promise((_r, no) => {
            fail = () => no(new Error('x'));
          }),
      },
    });
    const off = screen.getByRole('button', { name: 'Take Bug 41 off' });
    expect(off).toBeDisabled();
    await act(async () => fail());
    expect(off).toBeEnabled();
    expect(screen.getByText(/could not look up what it cost/)).toBeVisible();
  });

  it('still says that it failed when the person went elsewhere', async () => {
    let fail: () => void = () => {};
    open({
      task: { workItem: OLD },
      api: {
        'tasks:setWorkItem': () =>
          new Promise((_r, no) => {
            fail = () => no(new Error('Timed out'));
          }),
      },
    });
    const off = screen.getByRole('button', { name: 'Take Bug 41 off' });
    await waitFor(() => expect(off).toBeEnabled());
    await userEvent.click(off);
    act(() => useStore.getState().go({ kind: 'sprint' }));
    await act(async () => fail());
    expect(
      useStore.getState().notices.some((n) => /Timed out/.test(n.message)),
    ).toBe(true);
  });

  it('stays, and says why, when it did not go; tells what was left undone when it did', async () => {
    let fail = true;
    open({
      api: {
        'tasks:setWorkItem': () =>
          fail
            ? Promise.reject(new Error('Not found'))
            : ({ task: task(), note: 'It could not be started' } as never),
      },
    });
    await pick('Fix it');
    const give = screen.getByRole('button', { name: 'Give it this work item' });
    await waitFor(() => expect(give).toBeEnabled());
    await userEvent.click(give);
    expect(await screen.findByText(/Not found/)).toBeVisible();
    expect(useStore.getState().screen.kind).toBe('task-item');
    fail = false;
    await userEvent.click(give);
    await waitFor(() =>
      expect(
        useStore
          .getState()
          .notices.some((n) => /not be started/.test(n.message)),
      ).toBe(true),
    );
  });
});

describe('making one', () => {
  const make = async () => {
    await click('Make one');
    const form = within(await screen.findByRole('group', { name: /^The / }));
    await form.findByRole('combobox', { name: 'Type' });
    return form;
  };

  it('drafts it, and makes what the person leaves there', async () => {
    const { sent } = open();
    const form = await make();
    const title = form.getByRole('textbox', { name: 'Title' });
    await waitFor(() => expect(title).toHaveValue('Drafted'));
    await userEvent.type(title, '!');
    await click('Make it');
    expect(sent('tasks:makeWorkItem')).toEqual([
      [
        't1',
        {
          title: 'Drafted!',
          text: 'What was done',
          type: 'Issue',
          repo: null,
          publicOk: false,
        },
      ],
    ]);
    expect(sent('tasks:draftItem')).toHaveLength(1);
  });

  it('never writes over what the person typed', async () => {
    let done: (d: { title: string; text: string }) => void = () => {};
    open({
      api: {
        'tasks:draftItem': () =>
          new Promise((r) => {
            done = r;
          }),
      },
    });
    const form = await make();
    expect(screen.getByText(/Drafting it from what was done/)).toBeVisible();
    const title = form.getByRole('textbox', { name: 'Title' });
    await userEvent.type(title, 'Mine');
    await act(async () => done({ title: 'Drafted', text: 'What was done' }));
    expect(title).toHaveValue('Mine');
    expect(form.getByRole('textbox', { name: 'Text' })).toHaveValue(
      'What was done',
    );
  });

  it('keeps nothing of it once the task has an item', async () => {
    open();
    const form = await make();
    await waitFor(() =>
      expect(form.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Drafted',
      ),
    );
    expect(useStore.getState().newItems.t1?.title).toBe('Drafted');
    await click('Make it');
    await waitFor(() =>
      expect(useStore.getState().newItems.t1).toBeUndefined(),
    );
  });

  it('works without a draft', async () => {
    open({ api: { 'tasks:draftItem': () => ({ error: 'No agent' }) } });
    const form = await make();
    expect(await screen.findByText(/No draft.*No agent/)).toBeVisible();
    await userEvent.type(form.getByRole('textbox', { name: 'Title' }), 'A');
    await userEvent.type(form.getByRole('textbox', { name: 'Text' }), 'B');
    expect(screen.getByRole('button', { name: 'Make it' })).toBeEnabled();
  });

  it('asks first where everyone can read it, and for what the project asks', async () => {
    open({
      api: {
        'tasks:itemForm': () => ({
          ...FORM,
          places: [{ repo: null, isPublic: true }],
        }),
        'tasks:itemFields': () => [
          { id: 'k', name: 'Kind', required: true, values: [] },
        ],
      },
    });
    const form = await make();
    expect(screen.getByText(/will be assigned to you/)).toBeVisible();
    await waitFor(() =>
      expect(form.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Drafted',
      ),
    );
    const press = screen.getByRole('button', { name: 'Make it' });
    await userEvent.type(form.getByRole('textbox', { name: 'Kind' }), 'x');
    expect(press).toBeDisabled();
    await userEvent.click(form.getByRole('checkbox'));
    expect(press).toBeEnabled();
  });

  it('says why it cannot be made when no repository is added here', async () => {
    open({
      provider: 'github',
      api: { 'tasks:itemForm': () => ({ ...FORM, places: [] }) },
    });
    await make();
    expect(
      screen.getByText(/no repository of this project on this computer/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Make it' })).toBeDisabled();
  });

  it('stops the draft when the page is left', async () => {
    const { sent, unmount } = open({
      api: { 'tasks:draftItem': () => new Promise(() => {}) },
    });
    await make();
    unmount();
    expect(sent('tasks:stopItemDraft')).toEqual([['t1']]);
    expect(sent('tasks:makeWorkItem')).toEqual([]);
  });
});

it('says issue on GitHub everywhere', async () => {
  const { container } = open({
    provider: 'github',
    task: { workItem: { ...OLD, project: 'app' } },
  });
  await pick('Fix it');
  await click('Make one');
  await screen.findByRole('combobox', { name: 'Type' });
  expect(container.textContent).not.toMatch(/work item/i);
  expect(screen.getByRole('heading', { name: 'Change issue' })).toBeVisible();
});
