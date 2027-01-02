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
  o: {
    state?: string;
    provider?: 'github';
    records?: CostRecord[];
    repos?: string[];
    isPublic?: boolean;
    /** Whose the connection's sign-in is. */
    me?: string | null;
  } = {},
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
    types: vi.fn(async () => [
      { name: 'Epic' },
      { name: 'Issue' },
      { name: 'Bug' },
    ]),
    newIn: vi.fn(async () => o.repos ?? null),
    fields: vi.fn(async () => []),
    create: vi.fn(async (place: string, a: { repo: string | null }) => ({
      id: 42,
      place: a.repo ?? place,
    })),
    link: (k: { id: number }) => `https://t/${k.id}`,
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
  const draft = vi.fn(
    async (_id: string, _signal: AbortSignal) =>
      ({ title: 'T', text: 'X' }) as
        | { title: string; text: string }
        | { error: string },
  );
  const moved = vi.fn();
  const namesRead = vi.fn(async () => {});
  const api = createTaskItem({
    ops,
    store,
    repos: {
      list: () => [repo],
      find: (id: string) => (id === 'r1' ? repo : undefined),
    },
    connections: { find: (id: string) => (id === 'c1' ? conn : undefined) },
    tracker: () =>
      ({
        items,
        repos: { isPublic: async () => o.isPublic ?? false },
      }) as never,
    me: async () => (o.me === undefined ? 'a@b.c' : o.me),
    draft,
    startsItem: () => true,
    startWorkItem,
    recordBaseline,
    records: async () => o.records ?? [],
    moveCost: moved,
    namesRead,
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
    namesRead,
    draft,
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

describe('making an item', () => {
  const asked = {
    title: 'Fix it',
    text: 'What was done',
    type: 'Issue',
    repo: null,
    publicOk: false,
  };

  it('offers the types, work first, and where it goes', async () => {
    const s = await setup();
    expect(await s.api.itemForm('t1')).toEqual({
      types: ['Issue', 'Bug'],
      type: 'Issue',
      places: [{ repo: null, isPublic: false }],
      repo: null,
    });
  });

  it('makes it for the person and gives it to the task', async () => {
    const s = await setup();
    const r = await s.api.makeWorkItem('t1', asked);
    expect(s.items.create).toHaveBeenCalledWith('Shop', {
      title: 'Fix it',
      text: 'What was done',
      type: 'Issue',
      repo: null,
      assignTo: 'a@b.c',
    });
    expect(r.task.workItem).toEqual({
      id: '42',
      type: 'Issue',
      title: 'Fix it',
      url: 'https://t/42',
      project: 'Shop',
    });
    expect(s.t().itemPlace?.workItemId).toBe(42);
    expect(s.event).toHaveBeenCalledWith('task.itemMade', {});
  });

  it('never makes a second one when giving it failed', async () => {
    const s = await setup();
    s.items.forStart.mockRejectedValueOnce(new Error('Timed out'));
    await expect(s.api.makeWorkItem('t1', asked)).rejects.toThrow(
      /42.*was made.*Timed out.*not make it again/s,
    );
    expect(s.t().workItem).toBeNull();
    await s.api.makeWorkItem('t1', asked);
    expect(s.t().workItem?.id).toBe('42');
    expect(s.items.create).toHaveBeenCalledTimes(1);
    // Done: the next one is a new one.
    await s.api.makeWorkItem('t1', { ...asked, title: 'Other' });
    expect(s.items.create).toHaveBeenCalledTimes(2);
  });

  it('forgets one that was made once the task has another', async () => {
    const s = await setup();
    s.items.forStart.mockRejectedValueOnce(new Error('Timed out'));
    await expect(s.api.makeWorkItem('t1', asked)).rejects.toThrow(/42/);
    await s.api.setWorkItem('t1', ref('7'));
    s.items.create.mockResolvedValueOnce({ id: 43, place: 'Shop' });
    await s.api.makeWorkItem('t1', { ...asked, title: 'Brand new' });
    expect(s.t().workItem).toMatchObject({ id: '43', title: 'Brand new' });
  });

  it('says so when the one that was made is not what is asked now', async () => {
    const s = await setup();
    s.items.forStart.mockRejectedValueOnce(new Error('Timed out'));
    await expect(s.api.makeWorkItem('t1', asked)).rejects.toThrow(/42/);
    await expect(
      s.api.makeWorkItem('t1', { ...asked, title: 'Better' }),
    ).rejects.toThrow(/42 was made already, as .Fix it..*Pick one/s);
    expect(s.t().workItem).toBeNull();
    expect(s.items.create).toHaveBeenCalledTimes(1);
  });

  it('reads the repository’s name on GitHub before it is kept', async () => {
    const s = await setup({ workItem: ref('7') }, { provider: 'github' });
    s.namesRead.mockImplementationOnce(async () => {
      expect(s.t().workItem).not.toBeNull();
    });
    await s.api.setWorkItem('t1', null);
    expect(s.namesRead).toHaveBeenCalledWith('c1');
  });

  it('never says work item on GitHub, whatever goes wrong', async () => {
    const s = await setup({}, { provider: 'github', repos: ['web'] });
    const errors: string[] = [];
    const add = (e: Error) => errors.push(e.message);
    await s.api.makeWorkItem('t1', { ...asked, title: '' }).catch(add);
    await s.api
      .makeWorkItem('t1', { ...asked, repo: 'web', type: 'X' })
      .catch(add);
    s.startWorkItem.mockRejectedValueOnce(new Error('No'));
    errors.push((await s.api.setWorkItem('t1', ref('7'))).note!);
    await s.store.update((st) => {
      st.tasks[0].botBuild = 'b1';
    });
    await s.api.setWorkItem('t1', null).catch(add);
    await s.store.update((st) => {
      st.tasks[0].status = 'setting-up';
    });
    await s.api.setWorkItem('t1', null).catch(add);
    expect(errors).toHaveLength(5);
    for (const e of errors) expect(e).not.toMatch(/work item/i);
  });

  it('keeps one item section in a file with Windows line endings', async () => {
    const s = await setup();
    await s.api.setWorkItem('t1', ref('7'));
    await fs.writeFile(s.brief, (await s.text()).replaceAll('\n', '\r\n'));
    await s.api.setWorkItem('t1', ref('9'));
    const text = await s.text();
    expect(text.match(/^## Work item\r?$/gm)).toHaveLength(1);
    expect(text.indexOf('- Number: 9')).toBeLessThan(
      text.indexOf('## Earlier work item'),
    );
    expect(text.indexOf('- Number: 7')).toBeGreaterThan(
      text.indexOf('## Earlier work item'),
    );
  });

  it('makes one when it is pressed twice', async () => {
    const s = await setup();
    const r = await Promise.allSettled([
      s.api.makeWorkItem('t1', asked),
      s.api.makeWorkItem('t1', asked),
    ]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect(s.items.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a secret', { text: `key ghp_${'a1B2c3D4e5F6'.repeat(3)}` }, {}, /secret/],
    ['a type that is not there', { type: 'Nope' }, {}, /no such type/],
    ['a place everyone reads', {}, { isPublic: true }, /internet/],
    ['no repository', {}, { repos: ['app'] }, /repository/],
    ['nobody to give it to', {}, { me: null }, /who you are/],
  ])('refuses %s, and makes nothing', async (_w, more, o, message) => {
    const s = await setup({}, o);
    await expect(
      s.api.makeWorkItem('t1', { ...asked, ...more }),
    ).rejects.toThrow(message);
    expect(s.items.create).not.toHaveBeenCalled();
    expect(s.t().workItem).toBeNull();
  });

  it('makes nothing for a task of the Implementer', async () => {
    const s = await setup({ botBuild: 'b1' });
    await expect(s.api.makeWorkItem('t1', asked)).rejects.toThrow(
      /Implementer/,
    );
    expect(s.items.create).not.toHaveBeenCalled();
  });

  it('drafts one at a time, and stops when it is not wanted any more', async () => {
    const s = await setup();
    const signals: AbortSignal[] = [];
    const ends: (() => void)[] = [];
    s.draft.mockImplementation(async (_id, signal) => {
      signals.push(signal);
      await new Promise<void>((done) => ends.push(done));
      return { title: 'T', text: 'X' };
    });
    const first = s.api.draftItem('t1');
    const second = s.api.draftItem('t1');
    expect(signals.map((x) => x.aborted)).toEqual([true, false]);
    for (const end of ends) end();
    expect(await first).toBeNull();
    expect(await second).toEqual({ title: 'T', text: 'X' });
    const third = s.api.draftItem('t1');
    let hasEnded = false;
    const stopped = s.api.stopDraft('t1').then(() => {
      hasEnded = true;
    });
    expect(signals[2].aborted).toBe(true);
    // Its agent may still have the task's folder open.
    await new Promise((r) => setTimeout(r, 20));
    expect(hasEnded).toBe(false);
    ends[2]();
    await stopped;
    expect(await third).toBeNull();
  });
});
