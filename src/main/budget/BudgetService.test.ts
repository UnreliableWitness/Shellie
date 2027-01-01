import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BudgetRecord } from '../../shared/budget';
import { defaultBudgetSettings } from '../../shared/budget';
import type { PlanSaid } from '../../shared/planLimit';
import type { Rate } from '../../shared/usage';
import { BudgetService, inShellieFor } from './BudgetService';
import { OFFICIAL_RATES } from '../pricing/officialRates';
import { BudgetStore } from './BudgetStore';

const opus = {
  id: 'anthropic-opus-5-5',
  label: 'Opus',
  match: ['claude-opus-5-5'],
  minInputTokens: 0,
  fast: false,
  inputPerM: 4,
  cachedInputPerM: 0.2,
  cacheWritePerM: 5,
  cacheWrite1hPerM: 8,
  outputPerM: 20,
} as Rate;
const rec = (id: string, eurMillions = 1): BudgetRecord => ({
  id,
  tool: 'claude-code',
  sessionId: 's',
  model: 'claude-opus-5-5',
  provider: 'anthropic',
  at: new Date(2026, 9, 10, 9).toISOString(),
  cwd: null,
  fast: false,
  inputTokens: eurMillions * 1e6,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
});

async function setup(
  records: BudgetRecord[],
  budget: number | null = 5,
  o: {
    copilot?: number | null;
    codex?: BudgetRecord[];
    extra?: () => BudgetRecord[];
    forecastAlert?: boolean;
    at100?: boolean;
    spread?: boolean;
    now?: () => Date;
    store?: BudgetStore;
    limits?: PlanSaid[];
    codexLimits?: PlanSaid[];
    inShellie?: (r: BudgetRecord) => boolean;
  } = {},
) {
  const store =
    o.store ??
    new BudgetStore(
      path.join(mkdtempSync(path.join(os.tmpdir(), 'bsv-')), 'budget.json'),
      () => [opus],
    );
  if (!o.store) await store.load();
  const notify = vi.fn();
  const changed = vi.fn();
  const telemetry = vi.fn();
  const planChanged = vi.fn();
  const claudeRead = vi.fn(async () => ({
    records,
    cursors: {},
    limits: o.limits,
    found: true,
  }));
  const svc = new BudgetService({
    store,
    codex: {
      read: async (cursors) => ({
        records: o.codex ?? [],
        cursors,
        limits: o.codexLimits,
        found: o.codex !== undefined,
        uncounted: [],
      }),
    },
    claude: { read: claudeRead },
    openCode: { read: () => ({ records: [], cursor: 0, found: false }) },
    settings: (v) => ({
      ...defaultBudgetSettings(),
      monthlyEur: v === 'claude' ? budget : (o.copilot ?? null),
      alerts: {
        at80: true,
        forecastOver: o.forecastAlert ?? true,
        at100: o.at100 ?? true,
      },
      ...(o.spread === undefined ? {} : { spread: o.spread }),
    }),
    extra: o.extra ?? (() => []),
    inShellie: () => o.inShellie ?? (() => false),
    now: o.now ?? (() => new Date(2026, 9, 19, 12)),
    changed,
    planChanged,
    notify,
    telemetry,
  });
  return { planChanged, svc, store, notify, changed, claudeRead, telemetry };
}

describe('BudgetService', () => {
  it('runs one pass at a time', async () => {
    const { svc, claudeRead } = await setup([]);
    await Promise.all([svc.pass(), svc.pass()]);
    expect(claudeRead).toHaveBeenCalledTimes(1);
  });

  it('keeps a plan’s limit until it resets, says so once, and again when it is over', async () => {
    let now = new Date(2026, 9, 19, 12);
    const limit = {
      agent: 'claude' as const,
      model: null,
      at: now.toISOString(),
      until: new Date(2026, 9, 19, 15).toISOString(),
    };
    const limits = [limit];
    const { svc, store, planChanged, changed } = await setup([], 5, {
      limits,
      now: () => now,
    });
    await svc.pass();
    expect(svc.limits()).toEqual([limit]);
    expect(planChanged).toHaveBeenCalledTimes(1);
    limits.length = 0;
    changed.mockClear();
    await svc.pass();
    expect(changed).not.toHaveBeenCalled();
    expect(store.value.planLimits).toEqual([limit]);
    now = new Date(2026, 9, 19, 15, 1);
    expect(svc.limits()).toEqual([]);
    await svc.pass();
    expect(planChanged).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenCalled();
    expect(store.value.planLimits).toEqual([]);
  });

  it('holds Codex for half an hour when a run is refused and nothing says until when', async () => {
    let now = new Date(2026, 9, 19, 12);
    const at = (minute: number) =>
      new Date(2026, 9, 19, 12, minute).toISOString();
    const codexLimits: PlanSaid[] = [
      // What the session of that run said of the plan before it was refused.
      { agent: 'codex', model: null, at: at(-1), until: null },
    ];
    const { svc, planChanged } = await setup([], 5, {
      codexLimits,
      now: () => now,
    });
    await svc.codexUsedUp();
    const held = { agent: 'codex', model: null, at: at(0), until: at(30) };
    expect(svc.limits()).toEqual([held]);
    expect(planChanged).toHaveBeenCalledTimes(1);
    await svc.pass();
    expect(svc.limits()).toEqual([held]);
    // Another session was answered since.
    codexLimits.push({ agent: 'codex', model: null, at: at(5), until: null });
    now = new Date(2026, 9, 19, 12, 6);
    await svc.pass();
    expect(svc.limits()).toEqual([]);
    expect(planChanged).toHaveBeenCalledTimes(2);
  });

  it('keeps to the reset that Codex named', async () => {
    const now = new Date(2026, 9, 19, 12);
    const limit = {
      agent: 'codex' as const,
      model: null,
      at: now.toISOString(),
      until: new Date(2026, 9, 19, 15).toISOString(),
    };
    const { svc } = await setup([], 5, {
      codexLimits: [limit],
      now: () => now,
    });
    await svc.codexUsedUp();
    expect(svc.limits()).toEqual([limit]);
  });

  it('counts Codex in the OpenAI budget', async () => {
    const { svc } = await setup([rec('cc:a')], 5, {
      codex: [{ ...rec('cx:a'), tool: 'codex', provider: 'openai' }],
    });
    await svc.pass();
    expect(svc.view('openai', 0).spentEur).toBeGreaterThan(0);
    expect(svc.view('claude', 0).spentEur).toBe(svc.view('openai', 0).spentEur);
    expect(svc.view('openai', 0).sources.codex).toBe(true);
  });

  it('broadcasts only when something changed', async () => {
    const { svc, changed } = await setup([rec('cc:a')]);
    await svc.pass();
    await svc.pass();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('fires each alert once per month, also after a restart', async () => {
    const { svc, store, notify } = await setup([rec('cc:a', 2)], 4); // 2M input at $4 = $8 → ~€7.36 > €4
    await svc.pass();
    await svc.pass();
    expect(notify.mock.calls.map((c) => c[0].title)).toEqual([
      'Claude budget: 80% used',
      'Claude budget: on pace to go over',
      'Claude budget: used up',
    ]);
    expect(store.value.alerts['claude:2026-10-01']).toEqual([
      'at80',
      'forecastOver',
      'at100',
    ]);
  });

  it('resolves a failed pass and logs it', async () => {
    const { svc, claudeRead } = await setup([]);
    claudeRead.mockRejectedValueOnce(new Error('disk gone'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(svc.pass()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    await svc.pass();
    expect(claudeRead).toHaveBeenCalledTimes(2);
  });

  it('labels models by their official rate, merging dated ids', async () => {
    const haiku = (id: string, model: string) => ({
      ...rec(id),
      model,
      inputTokens: 1000,
    });
    const store = new BudgetStore(
      path.join(mkdtempSync(path.join(os.tmpdir(), 'bsv-')), 'budget.json'),
      () => OFFICIAL_RATES,
    );
    await store.load();
    const svc = new BudgetService({
      store,
      claude: {
        read: async () => ({
          records: [
            haiku('cc:h1', 'claude-haiku-4-5-20251001'),
            haiku('cc:h2', 'claude-haiku-4-5'),
          ],
          cursors: {},
          found: true,
        }),
      },
      codex: {
        read: async () => ({
          records: [],
          cursors: {},
          found: false,
          uncounted: [],
        }),
      },
      openCode: { read: () => ({ records: [], cursor: 0, found: false }) },
      settings: () => defaultBudgetSettings(),
      extra: () => [],
      inShellie: () => () => false,
      now: () => new Date(2026, 9, 19, 12),
      changed: () => {},
      notify: () => {},
    });
    await svc.pass();
    expect(
      svc.view('claude', 0).models.map((m) => [m.model, m.requests]),
    ).toEqual([['Claude Haiku 4.5', 2]]);
  });

  it('waits for an OpenCode read that answers later', async () => {
    const { svc, store } = await setup([rec('cc:a')], 4.33);
    (svc as unknown as { d: { openCode: { read: unknown } } }).d.openCode = {
      read: async () => ({ records: [], cursor: 42, found: true }),
    };
    await svc.pass();
    expect(store.value.openCodeCursor).toBe(42);
  });

  it('says today is being read until the first pass since the start, also with a kept file', async () => {
    const first = await setup([rec('m1')], 100);
    await first.svc.pass();
    // A new start on the same file, with nothing new to read.
    const again = await setup([], 100, { store: first.store });
    expect(again.svc.today()).toMatchObject([
      { vendor: 'claude', state: 'reading' },
    ]);
    await again.svc.pass();
    expect(again.svc.today()[0]?.state).not.toBe('reading');
    expect(again.changed).toHaveBeenCalledTimes(1);
  });

  it('reports a new day, without new usage: each day has its own share', async () => {
    let now = new Date(2026, 9, 19, 23, 59);
    const { svc, changed } = await setup([rec('m1')], 100, { now: () => now });
    await svc.pass();
    changed.mockClear();
    await svc.pass();
    expect(changed).not.toHaveBeenCalled();
    now = new Date(2026, 9, 20, 0, 0, 30);
    await svc.pass();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('alerts per vendor', async () => {
    // 1M input at $4 = €3.68 → 85% of €4.33; Copilot spends nothing of €10.
    const { svc, notify, telemetry } = await setup([rec('cc:a')], 4.33, {
      copilot: 10,
      forecastAlert: false,
    });
    await svc.pass();
    await svc.pass();
    expect(notify.mock.calls.map((c) => c[0].title)).toEqual([
      'Claude budget: 80% used',
    ]);
    expect(telemetry).toHaveBeenCalledWith('claude', 'at80');
  });

  it('rolls up Copilot CLI records from the usage store', async () => {
    const cp: BudgetRecord = {
      ...rec('cp:trace:span'),
      tool: 'copilot-cli',
      provider: 'github-copilot',
      taskId: 't1',
    };
    const { svc } = await setup([], 5, { extra: () => [cp] });
    await svc.pass();
    const v = svc.view('copilot', 0);
    expect(v.spentEur).toBeGreaterThan(0);
    expect(v.models.map((m) => m.requests)).toEqual([1]);
    expect(svc.view('claude', 0).spentEur).toBe(0);
  });

  it('records sources and builds the view', async () => {
    const { svc } = await setup([rec('cc:a')]);
    await svc.pass();
    const v = svc.view('claude', 0);
    expect(v.sources).toEqual({
      claudeCode: true,
      openCode: false,
      codex: false,
    });
    expect(v.spentEur).toBeGreaterThan(0);
  });
});

describe('inShellieFor', () => {
  const task = {
    id: 't',
    worktreePath: '/w/a',
    extraWorkspaces: [
      { id: 'x', repoId: 'r2', worktreePath: '/w/b', dropped: false },
    ],
    terminals: [{ id: '1', kind: 'claude', label: 'C', sessionId: 'S1' }],
    closedTerminals: [{ id: '2', kind: 'claude', label: 'C', sessionId: 'S2' }],
  } as never;
  const f = inShellieFor(() => [task])();
  const r = (o: Partial<BudgetRecord>) => ({ ...rec('x'), ...o });
  it('matches Claude Code by session id, open or closed tab', () => {
    expect(f(r({ sessionId: 'S1' }))).toBe(true);
    expect(f(r({ sessionId: 'S2' }))).toBe(true);
    expect(f(r({ sessionId: 'other' }))).toBe(false);
  });
  it('also matches sessions the usage store saw for a task, built once per pass', () => {
    const extra = vi.fn(() => new Set(['U1']));
    const g = inShellieFor(() => [task], extra)();
    expect(g(r({ sessionId: 'U1' }))).toBe(true);
    expect(g(r({ sessionId: 'S1' }))).toBe(true);
    expect(g(r({ sessionId: 'nope' }))).toBe(false);
    expect(g(r({ sessionId: 'nope2' }))).toBe(false);
    expect(extra).toHaveBeenCalledTimes(1);
  });
  it('counts records tagged with a task as in Shellie', () => {
    expect(
      f(r({ tool: 'copilot-cli', sessionId: 'x', cwd: null, taskId: 't' })),
    ).toBe(true);
    expect(f(r({ sessionId: 'sh-run', cwd: null, taskId: 't' }))).toBe(true);
  });
  it('matches OpenCode by working directory inside any task worktree', () => {
    expect(f(r({ tool: 'opencode', cwd: '/w/b/src' }))).toBe(true);
    expect(f(r({ tool: 'opencode', cwd: '/elsewhere' }))).toBe(false);
  });
});

describe('the notice that today’s share is used', () => {
  const at = (day: number) => () => new Date(2026, 9, day, 12);
  /** €3.68 on the 10th, of €50. */
  const titles = (n: { mock: { calls: unknown[][] } }) =>
    n.mock.calls.map((c) => (c[0] as { title: string }).title);
  const USED = 'Claude budget: today’s share is used';

  it('comes once a day, also after a restart, and says what waits', async () => {
    const a = await setup([rec('cc:a')], 50, { now: at(10) });
    await a.svc.pass();
    await a.svc.pass();
    expect(titles(a.notify)).toEqual([USED]);
    expect(a.notify.mock.calls[0]![0].body).toContain(
      'wait until tomorrow. Tasks you start yourself still run.',
    );
    expect(a.telemetry).toHaveBeenCalledWith('claude', 'today');
    const b = await setup([rec('cc:a')], 50, { now: at(10), store: a.store });
    await b.svc.pass();
    expect(titles(b.notify)).toEqual([]);
    const next = { ...rec('cc:b'), at: new Date(2026, 9, 11, 9).toISOString() };
    const c = await setup([next], 50, { now: at(11), store: a.store });
    await c.svc.pass();
    expect(titles(c.notify)).toEqual([USED]);
  });

  it('does not come when nothing waits, when it is not wanted, or beside "used up"', async () => {
    for (const o of [{ spread: false }, { at100: false }]) {
      const x = await setup([rec('cc:a')], 50, { now: at(10), ...o });
      await x.svc.pass();
      expect(titles(x.notify)).toEqual([]);
    }
    // Nothing was spent today: a share of nothing is no news.
    const rest = await setup([rec('cc:a')], 3.69, { now: at(11) });
    await rest.svc.pass();
    expect(titles(rest.notify)).not.toContain(USED);
    const over = await setup([rec('cc:a', 2)], 4, { now: at(10) });
    await over.svc.pass();
    expect(titles(over.notify)).not.toContain(USED);
  });
});

it('knows which agents were used in the last 30 days, and what their tasks of the last week were paid from', async () => {
  // Today is 19 October.
  const on = (id: string, day: number, o: Partial<BudgetRecord>) => ({
    ...rec(id),
    at: new Date(2026, 9, day, 9).toISOString(),
    ...o,
  });
  const { svc } = await setup(
    [
      on('a', 19, {}),
      on('b', 13, { tool: 'opencode', provider: 'anthropic' }),
      on('c', 12, { tool: 'opencode', provider: 'openai' }),
      on('d', 1, { tool: 'codex', provider: 'openai' }),
      // A bot's, or outside Shellie: no task here.
      on('e', 18, { tool: 'opencode', provider: 'github-copilot', cwd: '/x' }),
    ],
    5,
    { inShellie: (r) => r.cwd !== '/x' },
  );
  await svc.pass();
  const paid = svc.paidLately();
  expect([...paid.get('claude-code')!]).toEqual(['claude']);
  expect([...paid.get('opencode')!]).toEqual(['claude']);
  expect([...paid.get('codex')!]).toEqual([]);
  expect(paid.has('copilot-cli' as never)).toBe(false);
});
