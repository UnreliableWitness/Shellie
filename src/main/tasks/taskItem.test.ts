import { mkdtempSync, rmSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import type { Connection, Repo, Task, WorkItemRef } from '../../shared/types';
import { TaskStore } from '../services/TaskStore';
import { createTaskItem } from './taskItem';
import { createTaskOps } from './taskOps';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'task-item-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ref = (id: string, title = `Item ${id}`): WorkItemRef => ({
  id,
  type: 'Bug',
  title,
  url: null,
  project: 'Shop',
});
const BRIEF = [
  '# Task: yak-shave',
  '',
  '- Branch: `feature/yak-shave`',
  '',
  'Put notes for the task here.',
  '',
  'My own note.',
].join('\n');

async function setup(
  over: Partial<Task> = {},
  o: { state?: string; provider?: 'github'; records?: CostRecord[] } = {},
) {
  const store = new TaskStore(path.join(dir, 'state.json'));
  await store.load();
  const conn = {
    id: 'c1',
    provider: o.provider ?? 'azure-devops',
    organizationUrl: 'https://dev.azure.com/acme',
    project: 'Shop',
  } as Connection;
  const repo = {
    id: 'r1',
    name: 'web',
    path: path.join(dir, 'web'),
    connectionId: 'c1',
  } as Repo;
  const one = (id: string, more: Partial<Task>): Task =>
    ({
      id,
      repoId: 'r1',
      name: 'yak-shave',
      slug: 'yak-shave',
      branch: 'feature/yak-shave',
      workItem: null,
      worktreePath: path.join(dir, id),
      taskFolder: null,
      status: 'ready',
      connectionId: null,
      baseRef: 'origin/main',
      setup: {
        copy: false,
        commands: [],
        startClaude: false,
        openShell: false,
      },
      finishedAt: null,
      pullRequest: null,
      extraWorkspaces: [],
      terminals: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      ...more,
    }) as unknown as Task;
  await store.update((s) => {
    s.tasks = [one('t1', over), one('t2', { workItem: ref('7'), name: 'b' })];
  });
  const brief = path.join(dir, 't1', '.shellie', 'task.md');
  await fs.mkdir(path.dirname(brief), { recursive: true });
  await fs.writeFile(brief, BRIEF);
  const ops = createTaskOps({ store, broadcast: () => {} });
  const items = {
    forStart: vi.fn(async () => ({
      type: 'Bug',
      state: o.state ?? 'To Do',
      assignedTo: null,
    })),
    typeStates: vi.fn(async () => [
      { name: 'To Do', category: 'todo' },
      { name: 'Doing', category: 'doing' },
      { name: 'Done', category: 'done' },
    ]),
    details: vi.fn(async (k: { id: number }) => ({
      url: null,
      headline: [
        { label: 'State', value: 'To Do' },
        { label: 'Number', value: String(k.id) },
      ],
      links: [],
      texts: [],
      other: [],
      comments: [],
    })),
  };
  const startWorkItem = vi.fn(async () => ({
    detail: '',
    state: 'Doing',
    moved: true,
  }));
  const recordBaseline = vi.fn(async () => {});
  const event = vi.fn();
  const moved = vi.fn();
  const api = createTaskItem({
    ops,
    store,
    repos: {
      list: () => [repo],
      find: (id: string) => (id === 'r1' ? repo : undefined),
    },
    connections: { find: (id: string) => (id === 'c1' ? conn : undefined) },
    tracker: () => ({ items }) as never,
    startsItem: () => true,
    startWorkItem,
    recordBaseline,
    records: async () => o.records ?? [],
    moveCost: moved,
    telemetry: { event },
    now: () => Date.parse('2027-01-02T12:00:00.000Z'),
  } as never);
  const t = (id = 't1') => store.state.tasks.find((x) => x.id === id)!;
  const text = () => fs.readFile(brief, 'utf8');
  return {
    api,
    store,
    items,
    startWorkItem,
    recordBaseline,
    event,
    moved,
    t,
    text,
    brief,
  };
}

describe('setWorkItem', () => {
  it('gives the task the item and its cost the place, and keeps its branch and folder', async () => {
    const s = await setup();
    const was = s.t();
    const update = vi.spyOn(s.store, 'update');
    const r = await s.api.setWorkItem('t1', ref('42', 'Fix'));
    expect(r.note).toBeNull();
    expect(s.t()).toEqual({
      ...was,
      workItem: ref('42', 'Fix'),
      itemPlace: {
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        workItemId: 42,
        workItemTitle: 'Fix',
        workItemType: 'Bug',
      },
    });
    // One write: a crash never leaves the one without the other.
    expect(update).toHaveBeenCalledTimes(1);
    expect(s.moved).toHaveBeenCalledTimes(1);
    expect(s.recordBaseline).toHaveBeenCalledWith(s.t());
    expect(s.startWorkItem).toHaveBeenCalledWith(s.t());
    expect(s.t('t2').itemPlace).toBeUndefined();
    expect(s.event).toHaveBeenCalledWith('task.itemChanged', {
      how: 'given',
      finished: false,
    });
  });

  it('writes the item into task.md and keeps the notes', async () => {
    const s = await setup();
    await s.api.setWorkItem('t1', ref('42', 'Fix'));
    const first = await s.text();
    expect(first).toMatch(/^# Bug 42: Fix\n/);
    expect(first).toContain('My own note.');
    expect(first).toContain('## Work item\n\n- State: Doing\n- Number: 42');
    await fs.appendFile(s.brief, '\nA note below it.\n');
    await s.api.setWorkItem('t1', ref('43', 'Other'));
    const second = await s.text();
    expect(second).toMatch(/^# Bug 43: Other\n/);
    expect(second.match(/^## Work item$/gm)).toHaveLength(1);
    // The old text may hold notes: kept, under a name that says it is not the task's any more.
    expect(second.indexOf('- Number: 43')).toBeLessThan(
      second.indexOf('## Earlier work item'),
    );
    expect(second).toContain('A note below it.');
    await s.api.setWorkItem('t1', null);
    const third = await s.text();
    expect(third).toMatch(/^# Task: yak-shave\n/);
    expect(third).not.toMatch(/^## Work item$/m);
    expect(third).toContain('My own note.');
    expect(third).toContain('A note below it.');
  });

  it('takes the item off, its cost back to the project', async () => {
    const s = await setup({ workItem: ref('41') });
    await s.api.setWorkItem('t1', null);
    expect(s.t().workItem).toBeNull();
    expect(s.t().itemPlace).toMatchObject({
      project: 'Shop',
      workItemId: null,
      workItemTitle: null,
    });
    expect(s.startWorkItem).not.toHaveBeenCalled();
  });

  it.each([
    ['of a finished task', { status: 'done' as const }, 'To Do'],
    ['that is closed', {}, 'Done'],
  ])('leaves an item %s as it is', async (_w, over, state) => {
    const s = await setup(over, { state });
    await s.api.setWorkItem('t1', ref('42'));
    expect(s.t().workItem?.id).toBe('42');
    expect(s.startWorkItem).not.toHaveBeenCalled();
  });

  it('keeps the link when the item could not be started, and says so', async () => {
    const s = await setup();
    s.startWorkItem.mockRejectedValue(new Error('No rights'));
    const r = await s.api.setWorkItem('t1', ref('42'));
    expect(r.note).toContain('No rights');
    expect(r.task.workItem?.id).toBe('42');
  });

  it('changes nothing when the item cannot be read', async () => {
    const s = await setup();
    s.items.forStart.mockRejectedValue(new Error('Not found'));
    await expect(s.api.setWorkItem('t1', ref('42'))).rejects.toThrow(
      'Not found',
    );
    expect(s.t().workItem).toBeNull();
    expect(s.t().itemPlace).toBeUndefined();
  });

  it.each([
    ['of the Implementer', { botBuild: 'b1' }, /Implementer/],
    ['without a project', { repoId: null }, /project/],
    ['that is set up now', { status: 'setting-up' as const }, /setting-up/],
  ])('refuses a task %s', async (_w, over, message) => {
    const s = await setup(over);
    await expect(s.api.setWorkItem('t1', ref('42'))).rejects.toThrow(message);
    expect(s.t().workItem).toBeNull();
  });

  it('never mixes two changes at the same moment', async () => {
    const s = await setup();
    const r = await Promise.allSettled([
      s.api.setWorkItem('t1', ref('42')),
      s.api.setWorkItem('t1', ref('43')),
    ]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect(s.t().workItem?.id).toBe('42');
    expect(s.t().itemPlace?.workItemId).toBe(42);
  });
});

describe('workItemFacts', () => {
  const cost = (taskId: string, at: string, costEur: number | null) =>
    ({ at, costEur, attribution: { level: 'task', taskId } }) as CostRecord;

  it('names another open task with the item, and the cost of earlier months', async () => {
    const s = await setup(
      {},
      {
        records: [
          cost('t1', '2026-12-10T10:00:00.000Z', 3),
          cost('t1', '2026-12-11T10:00:00.000Z', 0.1),
          cost('t1', '2026-11-11T10:00:00.000Z', null),
          cost('t1', '2027-01-02T10:00:00.000Z', 5),
          cost('t2', '2026-12-10T10:00:00.000Z', 9),
        ],
      },
    );
    expect(await s.api.workItemFacts('t1', ref('7'))).toEqual({
      otherTask: 'b',
      earlier: [{ month: '2026-12', costEur: 3.1 }],
      hasPullRequest: false,
    });
    await s.store.update((st) => {
      st.tasks[1].status = 'done';
    });
    expect((await s.api.workItemFacts('t1', ref('7'))).otherTask).toBeNull();
  });

  it('knows a pull request of any of its repositories', async () => {
    const pullRequest = {
      id: 1,
      url: 'u',
      repositoryId: 'r',
      project: 'Shop',
      repo: 'web',
      status: 'active' as const,
      isDraft: false,
    };
    const s = await setup({ pullRequest });
    expect((await s.api.workItemFacts('t1', null)).hasPullRequest).toBe(true);
    await s.store.update((st) => {
      st.tasks[0].pullRequest = null;
      st.tasks[0].extraWorkspaces = [
        {
          id: 'w2',
          repoId: 'r2',
          branch: 'b',
          worktreePath: '/w2',
          baseRef: 'main',
          source: 'manual',
          pullRequest,
        } as never,
      ];
    });
    expect((await s.api.workItemFacts('t1', null)).hasPullRequest).toBe(true);
  });
});
