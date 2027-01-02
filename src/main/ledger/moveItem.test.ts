import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BudgetRecord } from '../../shared/budget';
import type { Attribution, CostRecord } from '../../shared/ledger';
import type { Connection, Repo, Task, WorkItemRef } from '../../shared/types';
import { attributionContext, itemPlaceOf } from './attribute';
import { LedgerService } from './LedgerService';
import { LedgerStore } from './LedgerStore';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ledger-move-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const ORG = 'https://dev.azure.com/acme';
const conn = {
  id: 'c1',
  provider: 'azure-devops',
  organizationUrl: ORG,
  project: 'Shop',
} as Connection;
const repos = [
  { id: 'r1', name: 'web', path: '/src/web', connectionId: 'c1' },
] as Repo[];
const item = (id: string, title: string): WorkItemRef => ({
  id,
  type: 'Bug',
  title,
  url: null,
  project: 'Shop',
});
const task = (id: string, workItem: WorkItemRef | null): Task =>
  ({
    id,
    repoId: 'r1',
    workItem,
    worktreePath: `/wt/${id}`,
    terminals: [],
    closedTerminals: [],
    extraWorkspaces: [],
    connectionId: null,
    openPeriods: [{ start: '2026-11-01T00:00:00.000Z', end: null }],
    createdAt: '2026-11-01T00:00:00.000Z',
    finishedAt: null,
  }) as unknown as Task;
const rec = (id: string, o: Partial<BudgetRecord> = {}): BudgetRecord => ({
  id,
  tool: 'claude-code',
  sessionId: `S-${id}`,
  taskId: 't1',
  model: 'claude-sonnet-5-5',
  provider: 'anthropic',
  at: '2026-12-12T10:00:00.000Z',
  cwd: '/wt/t1',
  fast: false,
  inputTokens: 1000,
  outputTokens: 2000,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...o,
});

/** The app on this data folder; a second one on the same folder is the app started again. */
function app(tasks: Task[], queue: BudgetRecord[][] = []) {
  const state = {
    tasks,
    conn,
    notBillable: new Set<string>(),
    version: 0,
  };
  const store = new LedgerStore(dir);
  const svc = new LedgerService({
    store,
    claude: {
      read: async (cursors) => ({
        records: queue.shift() ?? [],
        cursors,
        found: true,
      }),
    },
    openCode: { read: (cursor) => ({ records: [], cursor, found: false }) },
    codex: {
      read: async (cursors) => ({
        records: [],
        cursors,
        found: false,
        uncounted: [],
      }),
    },
    usageRecords: () => [],
    context: () =>
      attributionContext(
        state.tasks,
        repos,
        [state.conn],
        undefined,
        [{ id: 'b1', organization: ORG, project: 'Shop', path: '/brains/b1' }],
        '/dreams',
        {
          dir: '/bots',
          runOf: () => ({ bot: 'triage', itemId: 7, itemTitle: 'Seven' }),
        },
      ),
    isBillable: (t, s) => !state.notBillable.has(`${t}/${s}`),
    billableVersion: () => state.version,
    developer: () => null,
    version: '9.9.0',
    toUsage: () => {},
    changed: () => {},
    telemetry: () => {},
  } as ConstructorParameters<typeof LedgerService>[0]);
  /** As changing the item in the app does: the item and its place in one write. */
  const give = (id: string, workItem: WorkItemRef | null) => {
    state.tasks = state.tasks.map((t) =>
      t.id === id
        ? {
            ...t,
            workItem,
            itemPlace: itemPlaceOf(state.conn, { workItem }, 'web'),
          }
        : t,
    );
  };
  const at = (id: string) => store.get(id)!.attribution;
  return { state, store, svc, give, at };
}

const rest = ({ attribution: _a, ...r }: CostRecord) => r;
/** Per month: requests, tokens and euros. */
const totals = (store: LedgerStore) => {
  const out: Record<string, number[]> = {};
  for (const r of store.all()) {
    const m = (out[r.at.slice(0, 7)] ??= [0, 0, 0]);
    m[0]++;
    m[1] += r.inputTokens + r.outputTokens;
    m[2] += r.costEur ?? 0;
  }
  return out;
};
const on = (id: number | null, title: string | null): Partial<Attribution> => ({
  level: 'task',
  taskId: 't1',
  organization: ORG,
  project: 'Shop',
  workItemId: id,
  workItemTitle: title,
  repo: 'web',
});

describe('the cost of a task whose item was changed', () => {
  it.each([
    ['none to an item', null, item('42', 'Fix'), on(42, 'Fix')],
    ['item to item', item('41', 'Old'), item('42', 'Fix'), on(42, 'Fix')],
    ['item to none', item('41', 'Old'), null, on(null, null)],
  ])('%s: moves, and no total changes', async (_w, from, to, expected) => {
    const a = app(
      [task('t1', from)],
      [
        [
          rec('a', { at: '2026-11-20T10:00:00.000Z' }),
          rec('b'),
          rec('c', { inputTokens: 5 }),
        ],
      ],
    );
    a.state.notBillable.add('t1/S-b');
    await a.svc.pass();
    const before = [...a.store.all()].map(rest);
    const sums = totals(a.store);
    a.give('t1', to);
    await a.svc.pass();
    for (const id of ['a', 'b', 'c']) expect(a.at(id)).toMatchObject(expected);
    expect([...a.store.all()].map(rest)).toEqual(before);
    expect(a.store.get('b')!.billable).toBe(false);
    expect(totals(a.store)).toEqual(sums);
    expect(Object.keys(sums)).toEqual(['2026-11', '2026-12']);
  });

  it('leaves every other record where it is', async () => {
    const a = app(
      [task('t1', item('41', 'Old')), task('t2', item('41', 'Old'))],
      [
        [
          rec('mine'),
          rec('other', { taskId: 't2', cwd: '/wt/t2' }),
          rec('brain', { taskId: 'brain:b1', cwd: '/brains/b1' }),
          rec('dream', { taskId: undefined, cwd: '/dreams/r1/d1/wt' }),
          rec('bot', { taskId: undefined, cwd: '/bots/c1/work' }),
          rec('repo', { taskId: undefined, cwd: '/src/web' }),
          rec('none', { taskId: undefined, cwd: '/elsewhere' }),
        ],
      ],
    );
    await a.svc.pass();
    const others = ['other', 'brain', 'dream', 'bot', 'repo', 'none'];
    const before = others.map(a.at);
    expect(before.map((x) => x.level)).toEqual([
      'task',
      'brain',
      'dream',
      'bot',
      'repo',
      'none',
    ]);
    a.give('t1', item('42', 'Fix'));
    await a.svc.pass();
    expect(a.at('mine')).toMatchObject(on(42, 'Fix'));
    expect(others.map(a.at)).toEqual(before);
  });

  it('is sent again once, under the same id', async () => {
    const a = app([task('t1', null)], [[rec('a'), rec('b')]]);
    await a.svc.pass();
    await a.store.markSent(a.store.dirty(10));
    expect(a.store.dirtyCount()).toBe(0);
    a.give('t1', item('42', 'Fix'));
    await a.svc.pass();
    const again = a.store.dirty(10);
    expect(again.map((r) => r.id)).toEqual(['a', 'b']);
    await a.store.markSent(again);
    await a.svc.pass();
    await a.svc.pass();
    expect(a.store.dirtyCount()).toBe(0);
    await a.store.flushSent();
  });

  it('is put right at the next start when the app stopped before it moved', async () => {
    const a = app([task('t1', null)], [[rec('a'), rec('b')]]);
    await a.svc.pass();
    a.give('t1', item('42', 'Fix'));
    const sums = totals(a.store);
    // One of the two was moved already.
    await a.store.upsert([
      {
        ...a.store.get('a')!,
        attribution: { ...a.at('a'), ...a.state.tasks[0].itemPlace } as never,
      },
    ]);
    const b = app(a.state.tasks);
    await b.svc.pass();
    for (const id of ['a', 'b']) expect(b.at(id)).toMatchObject(on(42, 'Fix'));
    expect(totals(b.store)).toEqual(sums);
  });

  it('moves a record whose input line was lost', async () => {
    const a = app([task('t1', null)], [[rec('a')]]);
    await a.svc.pass();
    for (const f of await fs.readdir(dir))
      if (f.startsWith('inputs')) await fs.writeFile(path.join(dir, f), '');
    a.give('t1', item('42', 'Fix'));
    const b = app(a.state.tasks);
    await b.svc.pass();
    expect(b.at('a')).toMatchObject(on(42, 'Fix'));
  });

  it('counts a request that comes in again or later on the new item, once', async () => {
    const a = app([task('t1', null)], [[rec('a')], [rec('a'), rec('b')]]);
    await a.svc.pass();
    a.give('t1', item('42', 'Fix'));
    await a.svc.pass();
    expect([...a.store.all()].map((r) => r.id)).toEqual(['a', 'b']);
    for (const id of ['a', 'b']) expect(a.at(id)).toMatchObject(on(42, 'Fix'));
  });

  it('stays when the connection is renamed later, and so does a task that was never changed', async () => {
    const a = app(
      [task('t1', null), task('t2', item('41', 'Old'))],
      [[rec('a'), rec('o', { taskId: 't2', cwd: '/wt/t2' })]],
    );
    await a.svc.pass();
    a.give('t1', item('42', 'Fix'));
    await a.svc.pass();
    const before = ['a', 'o'].map(a.at);
    a.state.conn = { ...conn, project: 'Renamed' };
    await a.svc.pass();
    expect(['a', 'o'].map(a.at)).toEqual(before);
  });
});
