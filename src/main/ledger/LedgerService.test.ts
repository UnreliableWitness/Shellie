import { botCostSending } from './serverRecord';
import { priceBook } from '../pricing/priceBook';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BudgetRecord } from '../../shared/budget';
import type { Connection, Repo, Task } from '../../shared/types';
import type { UsageRecord } from '../../shared/usage';
import { attributionContext } from './attribute';
import { LedgerService } from './LedgerService';
import { LedgerStore } from './LedgerStore';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ledger-svc-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const rec = (o: Partial<BudgetRecord> = {}): BudgetRecord => ({
  id: 'cc:m1',
  tool: 'claude-code',
  sessionId: 'S1',
  model: 'claude-sonnet-5-5',
  provider: 'anthropic',
  at: '2026-10-12T10:00:00.000Z',
  cwd: '/home/me/play',
  fast: false,
  inputTokens: 1000,
  outputTokens: 2000,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...o,
});
const usageRec = (o: Partial<UsageRecord>): UsageRecord => ({
  id: 'u',
  taskId: 't1',
  tool: 'copilot-cli',
  sessionId: 'CP',
  model: 'gpt-5-mini',
  at: '2026-10-12T11:00:00.000Z',
  inputTokens: 100,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  fast: false,
  costUsd: null,
  rateId: null,
  rate: null,
  ...o,
});

const repos = [
  { id: 'r1', name: 'web', path: '/src/web', connectionId: 'c1' },
] as Repo[];
const connections = [
  { id: 'c1', organizationUrl: 'https://dev.azure.com/acme', project: 'Shop' },
] as Connection[];
const task1 = {
  id: 't1',
  repoId: 'r1',
  workItem: { id: '42', type: 'Bug', title: 'Fix', url: null },
  worktreePath: '/wt/t1',
  terminals: [{ id: 'a', kind: 'claude', label: 'C', sessionId: 'S1' }],
  closedTerminals: [],
  extraWorkspaces: [],
  connectionId: null,
  openPeriods: [{ start: '2026-10-01T00:00:00.000Z', end: null }],
  createdAt: '2026-10-01T00:00:00.000Z',
  finishedAt: null,
} as unknown as Task;

const codexCursor = {
  offset: 1,
  size: 1,
  mtimeMs: 1,
  ino: 1,
  zst: false,
  said: null,
};

function setup(
  o: {
    claude?: BudgetRecord[][];
    openCode?: BudgetRecord[][];
    codex?: BudgetRecord[][];
    /** When Codex sessions that cannot be counted were used. */
    uncounted?: string[];
    usage?: UsageRecord[];
    now?: () => Date;
    /** Wire `billableVersion` to `state.billableVersion`, as main does. */
    versioned?: boolean;
    /** The dreams folder, as main passes it. */
    dreamsDir?: string;
    /** The bots folder and its runs, as main passes them. */
    bots?: Parameters<typeof attributionContext>[6];
    /** What a pass waits for before it reads the context, as main passes it. */
    contextReady?: () => Promise<unknown>;
  } = {},
) {
  const state = {
    tasks: [] as Task[],
    repos: [...repos],
    notBillable: new Set<string>(),
    /** Claude sessions per task from the usage store (OTLP). */
    usageSessions: {} as Record<string, string[]>,
    developer: null as string | null,
    billableVersion: 0,
    brains: [] as {
      id: string;
      organization: string;
      project: string;
      path: string;
    }[],
  };
  const claudeQueue = [...(o.claude ?? [])];
  const ocQueue = [...(o.openCode ?? [])];
  const claudeRead = vi.fn(async (cursors: Record<string, unknown>) => ({
    records: claudeQueue.shift() ?? [],
    cursors: {
      ...cursors,
      '/t.jsonl': { offset: 1, size: 1, mtimeMs: 1, ino: 1 },
    },
    found: true,
  }));
  const openCodeRead = vi.fn((cursor: number) => ({
    records: ocQueue.shift() ?? [],
    cursor: cursor + 1,
    found: true,
  }));
  const codexQueue = [...(o.codex ?? [])];
  const codexRead = vi.fn(async (cursors: object) => ({
    records: codexQueue.shift() ?? [],
    cursors: { ...cursors, 'a.jsonl': codexCursor },
    found: true,
    uncounted: o.uncounted ?? [],
  }));
  const toUsage = vi.fn();
  const changed = vi.fn();
  const telemetry = vi.fn();
  const store = new LedgerStore(dir);
  const svc = new LedgerService({
    store,
    claude: { read: claudeRead },
    openCode: { read: openCodeRead },
    codex: { read: codexRead },
    usageRecords: () => o.usage ?? [],
    context: () =>
      attributionContext(
        state.tasks,
        state.repos,
        connections,
        (id) => state.usageSessions[id] ?? [],
        state.brains,
        o.dreamsDir,
        o.bots,
      ),
    isBillable: (taskId, sessionId) =>
      !state.notBillable.has(`${taskId}/${sessionId}`),
    developer: () => state.developer,
    ...(o.versioned ? { billableVersion: () => state.billableVersion } : {}),
    version: '9.9.0',
    ...(o.contextReady ? { contextReady: o.contextReady } : {}),
    toUsage,
    changed,
    telemetry,
    now: o.now,
  });
  const upsert = vi.spyOn(store, 'upsert');
  return {
    svc,
    store,
    state,
    claudeRead,
    openCodeRead,
    codexRead,
    toUsage,
    changed,
    telemetry,
    upsert,
  };
}

afterEach(() => priceBook.set({ own: [], usdToEur: 0.92 }));

describe('LedgerService', () => {
  beforeEach(() => {
    botCostSending.on = true;
  });
  afterEach(() => {
    botCostSending.on = true;
  });
  it('counts Codex for the task whose folder it ran in, and shows it on its Usage tab', async () => {
    const codex = (id: string, o: Partial<BudgetRecord> = {}) =>
      rec({
        id: `cx:${id}`,
        tool: 'codex',
        sessionId: 'CX',
        provider: 'openai',
        model: 'gpt-6.2-sol',
        cwd: '/wt/t1/src',
        ...o,
      });
    const s = setup({
      codex: [
        [
          codex('a'),
          codex('b', { cwd: '/src/web' }),
          codex('c', { cwd: '/else' }),
        ],
      ],
      uncounted: ['2026-10-12T10:00:00.000Z'],
    });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('cx:a')).toMatchObject({
      tool: 'codex',
      attribution: { level: 'task', taskId: 't1', workItemId: 42 },
      billable: true,
      rateId: 'openai-gpt-6-2-sol',
    });
    expect(s.store.get('cx:b')!.attribution.level).toBe('repo');
    expect(s.store.get('cx:c')!.attribution.level).toBe('none');
    expect(s.toUsage.mock.calls.flatMap(([e]) => e)).toMatchObject([
      { id: 'cx:a', taskId: 't1', tool: 'codex', sessionId: 'CX' },
    ]);
    expect(s.svc.codexUncounted()).toEqual(['2026-10-12T10:00:00.000Z']);
    // The next pass goes on from where this one stopped.
    await s.svc.pass();
    expect(s.codexRead.mock.calls[1]![0]).toEqual({ 'a.jsonl': codexCursor });
  });

  it('goes on without Codex when its sessions cannot be read', async () => {
    const s = setup({ claude: [[rec({ id: 'cc:1' })]] });
    s.codexRead.mockRejectedValue(new Error('locked'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await s.svc.pass();
    expect(s.store.get('cc:1')).toBeDefined();
  });

  it('waits for what the context needs read first before it attributes a record', async () => {
    let release!: () => void;
    const read = new Promise<void>((r) => {
      release = r;
    });
    const s = setup({
      claude: [[rec({ id: 'cc:1' })]],
      contextReady: () => read,
    });
    const pass = s.svc.pass();
    await new Promise((r) => setTimeout(r, 20));
    expect(s.claudeRead).not.toHaveBeenCalled();
    expect(s.store.get('cc:1')).toBeUndefined();
    release();
    await pass;
    expect(s.store.get('cc:1')).toBeDefined();
  });

  it('leaves an OpenCode record kept without its reasoning as it was when the message is read again', async () => {
    const oc = (o: Partial<BudgetRecord>) =>
      rec({ id: 'oc:old', tool: 'opencode', outputTokens: 5, ...o });
    const again = oc({ outputTokens: 20, reasoningTokens: 15 });
    const s = setup({
      openCode: [[oc({})], [again, { ...again, id: 'oc:new' }]],
    });
    await s.svc.pass();
    const kept = s.store.get('oc:old');
    await s.svc.pass();
    expect(s.store.get('oc:old')).toEqual(kept);
    expect(s.store.get('oc:new')).toMatchObject({ outputTokens: 20 });
    expect(s.store.get('oc:new')).not.toHaveProperty('reasoningTokens');
  });

  it('never sends a dream record: the setup test call and a dream under a symlinked user data folder', async () => {
    const real = path.join(await fs.realpath(dir), 'real');
    await fs.mkdir(path.join(real, 'dreams'), { recursive: true });
    const link = path.join(dir, 'link');
    await fs.symlink(real, link);
    const s = setup({
      openCode: [
        [
          rec({
            id: 'oc:test',
            tool: 'opencode',
            cwd: path.join(real, 'dreams', '.test-x1', 'wt'),
          }),
          rec({
            id: 'oc:dream',
            tool: 'opencode',
            cwd: path.join(real, 'dreams', 'r1', '2026-11-20-1', 'wt'),
          }),
        ],
      ],
      dreamsDir: path.join(link, 'dreams'),
    });
    await s.svc.pass();
    expect(s.store.get('oc:test')!.attribution.level).toBe('dream');
    expect(s.store.get('oc:dream')!.attribution).toEqual({
      level: 'dream',
      repo: 'web',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      dreamId: '2026-11-20-1',
    });
    // A dream is the project's billable cost; the setup's model test is the team's own.
    expect(s.store.get('oc:dream')!.billable).toBe(true);
    expect(s.store.get('oc:test')!.billable).toBe(false);
    expect(s.store.dirty(10)).toEqual([]);
    expect(s.store.dirtyCount()).toBe(0);
  });
  it('a dream record stored before dreams knew their project gets it, and becomes billable', async () => {
    const dreams = path.join(await fs.realpath(dir), 'dreams');
    await fs.mkdir(dreams, { recursive: true });
    const first = setup({
      openCode: [
        [
          rec({
            id: 'oc:old',
            tool: 'opencode',
            cwd: path.join(dreams, 'r1', '2026-11-20-1', 'wt'),
          }),
          rec({
            id: 'oc:torn',
            tool: 'opencode',
            cwd: path.join(dreams, 'r1', '2026-11-21-1', 'wt'),
          }),
        ],
      ],
      dreamsDir: dreams,
    });
    await first.svc.pass();
    // As an earlier Shellie stored them: the repo only, not billable; one lost its input line.
    const old = { level: 'dream' as const, repo: 'web' };
    await first.store.upsert(
      ['oc:old', 'oc:torn'].map((id) => ({
        ...first.store.get(id)!,
        attribution: old,
        billable: false,
      })),
    );
    const inputs = path.join(dir, 'inputs.jsonl');
    const lines = (await fs.readFile(inputs, 'utf8')).split('\n');
    await fs.writeFile(
      inputs,
      lines.filter((l) => !l.includes('oc:torn')).join('\n'),
    );
    // A repo removed since: the stored name stays, with the dream's id.
    const gone = setup({ dreamsDir: dreams });
    gone.state.repos = [];
    await gone.svc.pass();
    expect(gone.store.get('oc:old')!.attribution).toEqual({
      level: 'dream',
      repo: 'web',
      dreamId: '2026-11-20-1',
    });
    const s = setup({ dreamsDir: dreams });
    await s.svc.pass();
    expect(s.store.get('oc:old')).toMatchObject({
      billable: true,
      attribution: {
        level: 'dream',
        repo: 'web',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        dreamId: '2026-11-20-1',
      },
    });
    expect(s.store.get('oc:torn')).toMatchObject({
      billable: false,
      attribution: old,
    });
    expect(s.store.dirty(10)).toEqual([]);
  });
  it('a bot record is billable and sent, on its work item', async () => {
    const bots = path.join(await fs.realpath(dir), 'bots');
    await fs.mkdir(path.join(bots, 'c1', 'work'), { recursive: true });
    const s = setup({
      openCode: [
        [
          rec({
            id: 'oc:bot',
            tool: 'opencode',
            sessionId: 'ses_bot',
            cwd: path.join(bots, 'c1', 'work'),
          }),
        ],
      ],
      bots: {
        dir: bots,
        runOf: () => ({ bot: 'triage', itemId: 7, itemTitle: 'Export fails' }),
      },
    });
    await s.svc.pass();
    const stored = s.store.get('oc:bot')!;
    expect(stored.attribution).toMatchObject({ level: 'bot', workItemId: 7 });
    expect(stored.billable).toBe(true);
    expect(s.store.dirty(10).map((r) => r.id)).toEqual(['oc:bot']);
    // A later pass, with the run forgotten, leaves the record as it is.
    await s.svc.pass();
    expect(s.store.get('oc:bot')!.attribution).toEqual(stored.attribution);
  });
  it('an ask about a bot or a model test is the team’s own: asked for as the ask folder’s, and not billable', async () => {
    const bots = path.join(await fs.realpath(dir), 'bots');
    await fs.mkdir(path.join(bots, 'c1', 'ask', 'work'), { recursive: true });
    const asked: (boolean | undefined)[] = [];
    const s = setup({
      openCode: [
        [
          rec({
            id: 'oc:ask',
            tool: 'opencode',
            sessionId: 'ses_ask',
            cwd: path.join(bots, 'c1', 'ask', 'work'),
          }),
        ],
      ],
      bots: {
        dir: bots,
        runOf: (_c: string, _s: string, ask?: boolean) => {
          asked.push(ask);
          return null;
        },
      },
    });
    await s.svc.pass();
    expect(asked).toContain(true);
    expect(s.store.get('oc:ask')).toMatchObject({
      billable: false,
      attribution: { level: 'bot', bot: '' },
    });
  });
  it('a bot record kept as not billable before becomes billable at the first pass after an update', async () => {
    const bots = path.join(await fs.realpath(dir), 'bots');
    await fs.mkdir(path.join(bots, 'c1', 'work'), { recursive: true });
    let tried: boolean | null = false;
    const run = {
      dir: bots,
      runOf: () => ({ bot: 'triage', itemId: 7, itemTitle: 'Export fails' }),
      triedOf: () => tried,
    };
    const s = setup({
      openCode: [
        [
          rec({
            id: 'oc:bot',
            tool: 'opencode',
            sessionId: 'ses_bot',
            cwd: path.join(bots, 'c1', 'work'),
          }),
        ],
      ],
      bots: run,
    });
    await s.svc.pass();
    await s.store.upsert([{ ...s.store.get('oc:bot')!, billable: false }]);
    // The app starts again: a new service over the same ledger, readers with nothing new.
    const again = setup({ bots: run });
    await again.svc.pass();
    expect(again.store.get('oc:bot')!.billable).toBe(true);
    // A try is the team's own cost, not the customer's.
    tried = true;
    await again.svc.pass();
    expect(again.store.get('oc:bot')!.billable).toBe(false);
    // A run this computer no longer knows keeps what was stored.
    tried = null;
    await again.svc.pass();
    expect(again.store.get('oc:bot')!.billable).toBe(false);
  });
  it('counts a brain transcript record by cwd: brain level, not billable, not dirty', async () => {
    const s = setup({ claude: [[rec({ cwd: '/brains/shop/notes' })]] });
    s.state.brains.push({
      id: 'b1',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      path: '/brains/shop',
    });
    await s.svc.pass();
    const r = s.store.get('cc:m1')!;
    expect(r.attribution).toMatchObject({ level: 'brain', brainId: 'b1' });
    expect(r.billable).toBe(false);
    expect(s.store.dirty(10)).toEqual([]);
  });
  it('an unknown brain id stays unattributed and never billable', async () => {
    const s = setup({ claude: [[rec({ taskId: 'brain:gone' })]] });
    await s.svc.pass();
    const r = s.store.get('cc:m1')!;
    expect(r.attribution).toEqual({ level: 'none' });
    expect(r.billable).toBe(false);
  });
  it('records brain usage at brain level, never billable, never dirty', async () => {
    const s = setup({ claude: [[rec({ taskId: 'brain:b1' })]] });
    s.state.brains.push({
      id: 'b1',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      path: '/brains/shop',
    });
    await s.svc.pass();
    const r = s.store.get('cc:m1')!;
    expect(r.attribution).toEqual({
      level: 'brain',
      brainId: 'b1',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
    });
    expect(r.billable).toBe(false);
    expect(s.store.dirty(10)).toEqual([]);
    expect(s.store.dirtyCount()).toBe(0);
  });
  it('backfills everything the readers have on the first pass', async () => {
    const s = setup({
      claude: [[rec()]],
      openCode: [
        [
          rec({
            id: 'oc:o1',
            tool: 'opencode',
            provider: 'github-copilot',
            model: 'gpt-5-mini',
            sessionId: 'O1',
          }),
          rec({
            id: 'oc:o2',
            tool: 'opencode',
            provider: 'openai',
            model: 'gpt-5-mini',
            sessionId: 'O2',
          }),
        ],
      ],
    });
    await s.svc.pass();
    expect(s.claudeRead).toHaveBeenCalledWith({});
    expect(s.openCodeRead).toHaveBeenCalledWith(0, { limit: 1000 });
    const cc = s.store.get('cc:m1')!;
    expect(cc).toMatchObject({
      vendor: 'claude',
      modelLabel: 'Claude Sonnet 5.5',
      billable: true,
      shellieVersion: '9.9.0',
      attribution: { level: 'none' },
    });
    expect(cc.costEur).toBeGreaterThan(0);
    expect(cc).not.toHaveProperty('cwd');
    expect(cc).not.toHaveProperty('sessionId');
    expect(s.store.get('oc:o1')).toMatchObject({
      vendor: 'copilot',
      modelLabel: 'GPT-5 mini',
    });
    // The cost server and older versions know no other vendors.
    expect(s.store.get('oc:o2')).toMatchObject({ vendor: null });
    expect(s.changed).toHaveBeenCalledTimes(1);
    // Cursors are kept next to the ledger: a new service carries on from them.
    const again = setup();
    await again.svc.pass();
    expect(again.claudeRead).toHaveBeenCalledWith({
      '/t.jsonl': { offset: 1, size: 1, mtimeMs: 1, ino: 1 },
    });
    expect(again.openCodeRead).toHaveBeenCalledWith(1, { limit: 1000 });
    expect(again.store.get('cc:m1')).toEqual(cc);
  });

  it('re-attributes when a task starts later', async () => {
    const s = setup({ claude: [[rec()]] });
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution.level).toBe('none');
    await s.store.markSent(s.store.all());
    expect(s.store.dirty(10)).toEqual([]);
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution).toMatchObject({
      level: 'task',
      taskId: 't1',
      workItemId: 42,
    });
    expect(s.store.dirty(10).map((r) => r.id)).toEqual(['cc:m1']);
  });

  it('moves a stored record up once the usage store ties its session to a task', async () => {
    const s = setup({
      claude: [[rec({ sessionId: 'TYPED', cwd: '/wt/t1' })]],
    });
    s.state.tasks = [{ ...task1, terminals: [] }];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution.level).toBe('repo');
    s.state.usageSessions = { t1: ['TYPED'] };
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution).toMatchObject({
      level: 'task',
      taskId: 't1',
      workItemId: 42,
    });
  });

  it('re-attributes after a restart from the inputs it kept', async () => {
    const s = setup({ claude: [[rec()]] });
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution.level).toBe('none');
    const later = setup();
    later.state.tasks = [task1];
    await later.svc.pass();
    expect(later.store.get('cc:m1')!.attribution.level).toBe('task');
  });

  it('does not change records when a repo or task is removed', async () => {
    const s = setup({
      claude: [
        [rec(), rec({ id: 'cc:m2', sessionId: 'X', cwd: '/src/web/a' })],
      ],
    });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution.level).toBe('task');
    expect(s.store.get('cc:m2')!.attribution.level).toBe('repo');
    s.state.tasks = [];
    s.state.repos = [];
    await s.svc.pass();
    const last = await s.upsert.mock.results.at(-1)?.value;
    expect(last ?? []).toEqual([]);
    expect(s.store.get('cc:m1')!.attribution.level).toBe('task');
    expect(s.store.get('cc:m2')!.attribution.level).toBe('repo');
  });

  it('counts a bot’s OpenCode sessions once for its task, read before Shellie knew them, and not billed while it practises', async () => {
    const oc = (id: string, o: Partial<BudgetRecord>) =>
      rec({ id, tool: 'opencode', cwd: '/data/builds/b1/work', ...o });
    const s = setup({
      openCode: [
        [
          oc('oc:1', { sessionId: 'B1' }),
          oc('oc:2', { sessionId: 'H1', parentSessionId: 'B1' }),
        ],
      ],
    });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('oc:1')!.attribution.level).not.toBe('task');
    s.state.tasks = [{ ...task1, botSessions: ['B1'] }];
    s.state.notBillable = new Set(['t1/B1', 't1/H1']);
    await s.svc.pass();
    for (const id of ['oc:1', 'oc:2'])
      expect(s.store.get(id)).toMatchObject({
        attribution: { level: 'task', taskId: 't1' },
        billable: false,
      });
    expect(s.store.all()).toHaveLength(2);
    // What it made is used.
    s.state.notBillable.clear();
    await s.svc.pass();
    expect(s.store.get('oc:2')!.billable).toBe(true);
  });

  it('applies billable without touching attribution', async () => {
    const s = setup({ claude: [[rec()]] });
    s.state.tasks = [task1];
    await s.svc.pass();
    const before = s.store.get('cc:m1')!;
    expect(before.billable).toBe(true);
    s.state.notBillable.add('t1/S1');
    await s.svc.pass();
    const after = s.store.get('cc:m1')!;
    expect(after.billable).toBe(false);
    expect(after.attribution).toEqual(before.attribution);
    // Removing the task does not move it, and billable stays as last known.
    s.state.tasks = [];
    await s.svc.pass();
    expect(s.store.get('cc:m1')).toEqual(after);
  });

  it('skips the stored-record sweep while context, developer and billable flags are unchanged', async () => {
    const s = setup({ claude: [[rec()]], versioned: true });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.billable).toBe(true);
    const all = vi.spyOn(s.store, 'all');
    await s.svc.pass();
    expect(all).not.toHaveBeenCalled();
    // A billable change without a version bump is not seen; the bump re-applies it.
    s.state.notBillable.add('t1/S1');
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.billable).toBe(true);
    s.state.billableVersion++;
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.billable).toBe(false);
    // A new developer email sweeps again.
    s.state.developer = 'dev@example.com';
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.developer).toBe('dev@example.com');
  });

  it('does not work out again what the usage store gives at every pass, until something it depends on changed', async () => {
    const usage = [
      usageRec({ id: 'priced', model: 'claude-sonnet-5-5' }),
      usageRec({ id: 'unpriced', model: 'nobody-priced' }),
    ];
    const s = setup({ usage, versioned: true });
    s.state.tasks = [task1];
    const given = () => {
      const ids = s.upsert.mock.calls.flatMap(([rs]) => rs.map((r) => r.id));
      s.upsert.mockClear();
      return ids;
    };
    await s.svc.pass();
    expect(given()).toEqual(['cp:priced', 'cp:unpriced']);
    await s.svc.pass();
    // Without a price it is tried again: a rate may have come.
    expect(given()).toEqual(['cp:unpriced']);
    usage.push(usageRec({ id: 'new', model: 'claude-sonnet-5-5' }));
    await s.svc.pass();
    expect(given()).toEqual(['cp:unpriced', 'cp:new']);
    s.state.notBillable.add('t1/CP');
    s.state.billableVersion++;
    await s.svc.pass();
    expect(given()).toHaveLength(3);
    expect(s.store.get('cp:priced')!.billable).toBe(false);
    // A larger copy of one it has.
    usage[0] = { ...usage[0], outputTokens: 900 };
    await s.svc.pass();
    expect(s.store.get('cp:priced')!.outputTokens).toBe(900);
  });

  it('sends OpenCode task usage to the Usage tab once', async () => {
    const oc = rec({
      id: 'oc:o1',
      tool: 'opencode',
      sessionId: 'O1',
      cwd: '/wt/t1',
      cacheWrite5mTokens: 5,
    });
    const s = setup({ openCode: [[oc], [oc]] });
    s.state.tasks = [task1];
    await s.svc.pass();
    await s.svc.pass();
    expect(s.toUsage).toHaveBeenCalledTimes(1);
    expect(s.toUsage).toHaveBeenCalledWith([
      {
        id: 'oc:o1',
        taskId: 't1',
        tool: 'opencode',
        sessionId: 'O1',
        model: 'claude-sonnet-5-5',
        at: '2026-10-12T10:00:00.000Z',
        inputTokens: 1000,
        outputTokens: 2000,
        cacheReadTokens: 0,
        cacheWriteTokens: 5,
        fast: false,
      },
    ]);
  });

  it("sends an OpenCode child session's parent and agent to the Usage tab", async () => {
    const oc = rec({
      id: 'oc:o2',
      tool: 'opencode',
      sessionId: 'O2',
      cwd: '/wt/t1',
      parentSessionId: 'O1',
      agentLabel: 'explore',
    });
    const s = setup({ openCode: [[oc]] });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.toUsage).toHaveBeenCalledWith([
      expect.objectContaining({
        sessionId: 'O2',
        parentSessionId: 'O1',
        agent: 'explore',
      }),
    ]);
  });

  it('includes Copilot CLI and PR summary records', async () => {
    const s = setup({
      usage: [
        usageRec({ id: 'trace:span' }),
        usageRec({
          id: 'req1',
          tool: 'claude-code',
          source: 'pr-summary',
          model: 'claude-sonnet-5-5',
          sessionId: 'PR',
        }),
        // Claude tab usage from OTLP is not a ledger source (the transcripts are).
        usageRec({ id: 'otlp', tool: 'claude-code', sessionId: 'S1' }),
      ],
    });
    s.state.tasks = [task1];
    await s.svc.pass();
    expect(s.store.get('cp:trace:span')).toMatchObject({
      vendor: 'copilot',
      attribution: { level: 'task', taskId: 't1' },
    });
    expect(s.store.get('sh:req1')).toMatchObject({
      vendor: 'claude',
      attribution: { level: 'task', taskId: 't1' },
    });
    expect(
      s.store
        .all()
        .map((r) => r.id)
        .sort(),
    ).toEqual(['cp:trace:span', 'sh:req1']);
  });

  it('prices what was recorded without a price once the person sets one, on the next pass', async () => {
    const s = setup({
      claude: [[rec({ id: 'cc:f1', model: 'claude-fable-5-9' })]],
    });
    await s.svc.pass();
    expect(s.store.get('cc:f1')!.costEur).toBeNull();
    priceBook.set({
      own: [
        {
          model: 'claude-fable-5-9',
          inputPerM: 2,
          outputPerM: 10,
          cachedInputPerM: 0.2,
          cacheWritePerM: 2.5,
        },
      ],
      usdToEur: 0.92,
    });
    await s.svc.pass();
    expect(s.store.get('cc:f1')).toMatchObject({
      rateId: 'own:claude-fable-5-9',
      costUsd: 0.022,
      costEur: 0.02024,
    });
  });

  it('a corrected price prices those records again, and a removed one leaves them without a price', async () => {
    const s = setup({
      claude: [[rec({ id: 'cc:f1', model: 'claude-fable-5-9' })]],
    });
    priceBook.set({
      own: [
        {
          model: 'claude-fable-5-9',
          inputPerM: 2,
          outputPerM: 10,
          cachedInputPerM: 0.2,
          cacheWritePerM: 2.5,
        },
      ],
      usdToEur: 0.92,
    });
    await s.svc.pass();
    expect(s.store.get('cc:f1')!.costUsd).toBe(0.022);
    priceBook.set({
      own: [
        {
          model: 'claude-fable-5-9',
          inputPerM: 2,
          outputPerM: 20,
          cachedInputPerM: 0.2,
          cacheWritePerM: 2.5,
        },
      ],
      usdToEur: 0.92,
    });
    await s.svc.pass();
    expect(s.store.get('cc:f1')!.costUsd).toBe(0.042);
    priceBook.set({ own: [], usdToEur: 0.92 });
    await s.svc.pass();
    expect(s.store.get('cc:f1')).toMatchObject({
      costUsd: null,
      costEur: null,
      rateId: null,
    });
  });

  it('a new euro rate prices this month again and leaves earlier months as they were', async () => {
    const s = setup({
      now: () => new Date('2026-11-20T10:00:00Z'),
      claude: [
        [
          rec({ id: 'cc:now', at: '2026-11-12T10:00:00.000Z' }),
          rec({ id: 'cc:old', at: '2026-10-12T10:00:00.000Z' }),
        ],
      ],
    });
    await s.svc.pass();
    const old = s.store.get('cc:old')!.costEur;
    priceBook.set({ own: [], usdToEur: 1 });
    await s.svc.pass();
    const now = s.store.get('cc:now')!;
    expect(now.costEur).toBe(now.costUsd);
    expect(s.store.get('cc:old')!.costEur).toBe(old);
  });

  it('prices a stored unpriced Copilot record once its model has a rate', async () => {
    const s = setup({ usage: [usageRec({ id: 'trace:span' })] });
    s.state.tasks = [task1];
    await s.svc.pass();
    const priced = s.store.get('cp:trace:span')!;
    expect(priced.costEur).not.toBeNull();
    // As stored by a Shellie that had no rate for the model yet.
    await s.store.upsert([
      { ...priced, costUsd: null, costEur: null, rateId: null },
    ]);
    await s.svc.pass();
    expect(s.store.get('cp:trace:span')).toMatchObject({
      costEur: priced.costEur,
      rateId: priced.rateId,
    });
  });

  it('keeps a task not billable when it has no connection (stored at repo level)', async () => {
    const s = setup({
      claude: [
        [
          rec({ sessionId: 'S1', cwd: '/wt/t1' }),
          rec({ id: 'cc:m2', sessionId: 'OTHER', cwd: '/src/web' }),
        ],
      ],
    });
    s.state.repos = [{ ...repos[0], connectionId: null }];
    s.state.tasks = [task1];
    s.state.notBillable.add('t1/S1');
    await s.svc.pass();
    expect(s.store.get('cc:m1')).toMatchObject({
      attribution: { level: 'repo', repo: 'web' },
      billable: false,
    });
    // No task involved: billable.
    expect(s.store.get('cc:m2')!.billable).toBe(true);
    // The stored record follows the task's switch on later passes.
    s.state.notBillable.clear();
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.billable).toBe(true);
  });

  it('answers the session and the task of a record for the report', async () => {
    const s = setup({
      claude: [
        [
          rec({ sessionId: 'S1', cwd: '/wt/t1' }),
          rec({ id: 'cc:m2', sessionId: 'OTHER', cwd: '/src/web' }),
        ],
      ],
    });
    // A task without a connection: its record is stored at repo level, and is still the task's.
    s.state.repos = [{ ...repos[0], connectionId: null }];
    s.state.tasks = [task1];
    await s.svc.pass();
    const look = s.svc.lookup();
    expect(look.sessionOf('cc:m1')).toBe('S1');
    expect(look.taskOf('cc:m1')).toBe('t1');
    expect(look.sessionOf('cc:m2')).toBe('OTHER');
    expect(look.taskOf('cc:m2')).toBeNull();
    // No input line (a torn file), or no such record.
    expect(look.sessionOf('cc:none')).toBeNull();
    expect(look.taskOf('cc:none')).toBeNull();
  });

  it('stamps the saved email on every record, also a changed one, and keeps it after a disconnect', async () => {
    const s = setup({ claude: [[rec()]] });
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.developer).toBeNull();
    s.state.developer = 'dev@example.com';
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.developer).toBe('dev@example.com');
    s.state.developer = 'new@example.com';
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.developer).toBe('new@example.com');
    s.state.developer = null;
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.developer).toBe('new@example.com');
  });

  it('freshPass runs a pass that starts after the call', async () => {
    const s = setup({ claude: [[rec()]] });
    const running = s.svc.pass();
    s.state.developer = 'dev@example.com';
    await s.svc.freshPass();
    await running;
    expect(s.store.get('cc:m1')!.developer).toBe('dev@example.com');
  });

  it('keeps a record not billable when its task is gone and it is read again', async () => {
    const s = setup({ usage: [usageRec({ id: 'trace:span' })] });
    s.state.tasks = [task1];
    s.state.notBillable.add('t1/CP');
    await s.svc.pass();
    expect(s.store.get('cp:trace:span')!.billable).toBe(false);
    s.state.tasks = [];
    await s.svc.pass();
    await s.svc.pass();
    expect(s.store.get('cp:trace:span')).toMatchObject({
      billable: false,
      attribution: { level: 'task', taskId: 't1' },
    });
  });

  it('fills in the organization once the repo gets a connection', async () => {
    const s = setup({ claude: [[rec({ cwd: '/src/web/x', sessionId: 'X' })]] });
    s.state.repos = [{ ...repos[0], connectionId: null }];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution).toEqual({
      level: 'repo',
      organization: null,
      project: null,
      repo: 'web',
    });
    s.state.repos = [...repos];
    await s.svc.pass();
    expect(s.store.get('cc:m1')!.attribution).toEqual({
      level: 'repo',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      repo: 'web',
    });
  });

  it('reads a large OpenCode backfill in chunks, yielding between them', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) =>
      rec({
        id: `oc:${String(i).padStart(5, '0')}`,
        tool: 'opencode',
        sessionId: 'O',
        at: new Date(
          Date.parse('2026-10-12T00:00:00Z') + i * 1000,
        ).toISOString(),
      }),
    );
    const log: string[] = [];
    const sizes: number[] = [];
    const s = setup();
    const read = vi.fn(
      (
        cursor: number,
        page?: { limit: number; after?: { t: number; id: string } },
      ) => {
        log.push('read');
        setImmediate(() => log.push('yield'));
        const limit = page?.limit ?? Infinity;
        const from = page?.after
          ? rows.findIndex((r) => r.id === page.after!.id) + 1
          : 0;
        const chunk = rows.slice(from, from + limit);
        sizes.push(chunk.length);
        const last = chunk.at(-1);
        return {
          records: chunk,
          cursor: last ? Date.parse(last.at) : cursor,
          found: true,
          more: from + chunk.length < rows.length,
          last: last ? { t: Date.parse(last.at), id: last.id } : undefined,
        };
      },
    );
    (
      s.svc as unknown as { d: { openCode: { read: typeof read } } }
    ).d.openCode = { read };
    await s.svc.pass();
    expect(read.mock.calls.length).toBeGreaterThan(1);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1000);
    expect(read.mock.calls.every(([, p]) => p?.limit === 1000)).toBe(true);
    // Each chunk after the first starts only after the event loop got a turn.
    const reads = log.flatMap((x, i) => (x === 'read' ? [i] : []));
    for (let k = 1; k < reads.length; k++)
      expect(log.slice(reads[k - 1], reads[k])).toContain('yield');
    expect(s.store.all()).toHaveLength(2500);
  });

  it('waits for an OpenCode read that answers later', async () => {
    const s = setup();
    (s.svc as unknown as { d: { openCode: { read: unknown } } }).d.openCode = {
      read: async (cursor: number) => ({
        records: [rec({ id: 'oc:later', tool: 'opencode' })],
        cursor: cursor + 1,
        found: true,
      }),
    };
    await s.svc.pass();
    expect(s.store.all().map((r) => r.id)).toContain('oc:later');
  });

  it('reports record counts once a day, no amounts', async () => {
    let day = new Date(2026, 9, 12, 10);
    const s = setup({
      claude: [
        [rec(), rec({ id: 'cc:m2' })],
        [rec({ id: 'cc:m3' })],
        [rec({ id: 'cc:m4' })],
      ],
      openCode: [
        [rec({ id: 'oc:o1', tool: 'opencode', provider: 'github-copilot' })],
      ],
      now: () => day,
    });
    await s.svc.pass();
    await s.svc.pass();
    expect(s.telemetry).toHaveBeenCalledTimes(1);
    const [name, props] = s.telemetry.mock.calls[0]!;
    expect(name).toBe('ledger.records');
    expect(Object.keys(props).sort()).toEqual(
      [
        'bot',
        'brain',
        'claudeCode',
        'codex',
        'copilotCli',
        'dream',
        'none',
        'opencode',
        'repo',
        'task',
      ].sort(),
    );
    expect(props).toMatchObject({ claudeCode: 2, opencode: 1, copilotCli: 0 });
    expect(Object.values(props).every((v) => typeof v === 'number')).toBe(true);
    day = new Date(2026, 9, 13, 9);
    await s.svc.pass();
    expect(s.telemetry).toHaveBeenCalledTimes(2);
  });
});
