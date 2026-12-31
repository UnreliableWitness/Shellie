import { describe, expect, it } from 'vitest';
import type { Vendor } from './budget';
import type { BudgetView } from './budgetView';
import type { Attribution, CostRecord } from './ledger';
import { unattendedView, vendorOfModel, type DailyLimit } from './unattended';

const NOW = new Date(2026, 11, 21, 12, 0);
const BOT: Attribution = {
  level: 'bot',
  organization: 'o',
  project: 'p',
  bot: 'triage',
  workItemId: null,
  workItemTitle: null,
};
const BRAIN: Attribution = {
  level: 'brain',
  brainId: 'b1',
  organization: 'o',
  project: 'p',
};
const PROVIDER: Record<Vendor, string> = {
  claude: 'anthropic',
  copilot: 'github-copilot',
  openai: 'openai',
  other: 'zai',
};
/** A request of `eur` euros on a day of December, 1000 tokens a euro. */
const rec = (
  day: number,
  eur: number | null,
  attribution: Attribution = BOT,
  vendor: Vendor = 'claude',
): CostRecord =>
  ({
    tool: 'opencode',
    provider: PROVIDER[vendor],
    at: new Date(2026, 11, day, 10, 0).toISOString(),
    costEur: eur,
    inputTokens: (eur ?? 1) * 1000,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    // As the ledger keeps it.
    vendor: vendor === 'claude' || vendor === 'copilot' ? vendor : null,
    attribution,
  }) as CostRecord;
const budget = (over: Partial<BudgetView> = {}) => ({
  view: {
    startDay: '2026-12-01',
    endDay: '2026-12-31',
    budgetEur: null,
    spentEur: 0,
    status: 'none',
    ...over,
  } as BudgetView,
  company: false,
  goesOn: false,
});
const bots = (over: Partial<DailyLimit> = {}): DailyLimit => ({
  name: 'the bots of Shop',
  limit: { kind: 'eur', perDay: 2 },
  vendor: 'claude',
  bots: true,
  counts: (r) => r.attribution.level === 'bot',
  ...over,
});
const brain = (over: Partial<DailyLimit> = {}): DailyLimit => ({
  name: 'the Shop brain',
  limit: { kind: 'tokens', perDay: 3000 },
  vendor: 'claude',
  counts: (r) => r.attribution.level === 'brain',
  ...over,
});
const budgets = (over = {}) => ({
  claude: budget(),
  copilot: budget(),
  openai: budget(),
  other: budget(),
  ...over,
});
const view = (o: Partial<Parameters<typeof unattendedView>[0]> = {}) =>
  unattendedView({
    now: NOW,
    records: [],
    budgets: budgets(),
    limits: [],
    botsTogether: { kind: 'tokens', perDay: 1e9 },
    ...o,
  });
/** One euro on each of the four days before today. */
const four = [17, 18, 19, 20].map((d) => rec(d, 1));

describe('a build', () => {
  const TASK = { level: 'task', taskId: 't1' } as Attribution;
  it('is unattended work, though the ledger has it under its task', () => {
    const records = [rec(20, 5, TASK), rec(20, 3, TASK), rec(20, 1)];
    const isBuild = (r: CostRecord) => r === records[0];
    expect(view({ records }).spentEur).toBe(1);
    expect(view({ records, isBuild }).spentEur).toBe(6);
    const v = view({
      records: [rec(21, 5, TASK)],
      isBuild: () => true,
      limits: [
        {
          name: 'the builds',
          limit: { kind: 'eur', perDay: 9 },
          vendor: 'claude',
          counts: (r) => r.attribution.level === 'task',
        },
      ],
    });
    // What is left of today, and ten days after it.
    expect(v.atMostEur).toBe(4 + 10 * 9);
  });
});

describe('vendorOfModel', () => {
  it('knows the budget a model is paid from', () => {
    expect(vendorOfModel('claude-code:sonnet')).toBe('claude');
    expect(vendorOfModel('anthropic/claude-sonnet-5-5')).toBe('claude');
    expect(vendorOfModel('github-copilot/gpt-5')).toBe('copilot');
    expect(vendorOfModel('codex:gpt-6.3-astra')).toBe('openai');
    expect(vendorOfModel('zai/glm-5')).toBe('other');
    expect(vendorOfModel(null)).toBeNull();
  });
});

describe('unattendedView', () => {
  it('counts bots, dreams and brains since the period began, and never a task', () => {
    const task = { level: 'task' } as Attribution;
    const v = view({
      records: [
        rec(2, 1),
        rec(3, 2, BRAIN),
        rec(4, 4, { level: 'dream', repo: 'r' }),
        rec(5, 100, task),
        { ...rec(1, 50), at: new Date(2026, 10, 20).toISOString() },
      ],
    });
    expect(v).toMatchObject({
      spentEur: 7,
      from: '2026-12-01',
      until: '2026-12-31',
    });
  });

  // Without any limit the "at most" would cut it.
  const open = { limits: [bots({ limit: { kind: 'none' } })] };
  it('about: the average of the days before today, for the days left', () => {
    // Today's own use says nothing about a whole day.
    expect(
      view({ ...open, records: [...four, rec(21, 50)] }).aboutEur,
    ).toBeCloseTo(10);
    expect(view({ ...open, records: four.slice(1) }).aboutEur).toBeNull();
  });
  it('about: over 28 days when there is older use', () => {
    const old = { ...rec(1, 5), at: new Date(2026, 9, 1).toISOString() };
    expect(view({ ...open, records: [...four, old] }).aboutEur).toBeCloseTo(
      (4 / 28) * 10,
    );
  });

  it('at most: what is left today and every day after it', () => {
    expect(
      view({ limits: [bots()], records: [rec(21, 0.5)] }).atMostEur,
    ).toBeCloseTo(1.5 + 20);
  });
  it('at most: a limit in tokens at the average price of its own use', () => {
    expect(
      view({ limits: [brain()], records: [rec(20, 2, BRAIN), ...four] })
        .atMostEur,
    ).toBeCloseTo(33);
  });
  it.each([
    ['no use yet', []],
    ['use without a price', [rec(20, 1, BRAIN), rec(20, null, BRAIN)]],
  ])('no at most for a limit in tokens with %s', (_w, records) => {
    expect(view({ limits: [bots(), brain()], records })).toMatchObject({
      atMostEur: null,
      noLimit: [{ name: 'the Shop brain', why: 'no-price' }],
    });
  });
  it('names what has no limit', () => {
    expect(view({ limits: [bots({ limit: { kind: 'none' } })] })).toMatchObject(
      { atMostEur: null, noLimit: [{ name: 'the bots of Shop', why: 'none' }] },
    );
  });
  it('the limit over all projects holds the bots when it is lower, or when one has none', () => {
    const o = {
      records: four,
      botsTogether: { kind: 'tokens' as const, perDay: 1000 },
    };
    expect(view({ ...o, limits: [bots()] }).atMostEur).toBeCloseTo(11);
    expect(
      view({ ...o, limits: [bots({ limit: { kind: 'none' } })] }).atMostEur,
    ).toBeCloseTo(11);
  });

  it('never passes what is left of the budget, unless a person let it', () => {
    const claude = budget({
      budgetEur: 100,
      spentEur: 97,
      status: 'onTrack',
    });
    const o = { limits: [bots()], records: four };
    const with_ = (c: typeof claude) =>
      view({ ...o, budgets: budgets({ claude: c }) });
    expect(with_(claude)).toMatchObject({ atMostEur: 3, aboutEur: 3 });
    expect(with_({ ...claude, goesOn: true }).atMostEur).toBeCloseTo(22);
    // Another provider's work is not paid from it.
    expect(
      view({
        limits: [bots({ vendor: null })],
        budgets: budgets({ claude }),
      }).atMostEur,
    ).toBeCloseTo(22);
  });
  it('on the last day only what is left of today counts', () => {
    expect(
      view({
        now: new Date(2026, 11, 31, 12, 0),
        limits: [bots()],
        records: [rec(31, 0.5)],
      }).atMostEur,
    ).toBeCloseTo(1.5);
  });

  it('nothing that may run spends nothing', () => {
    expect(view({ records: four })).toMatchObject({
      aboutEur: 0,
      atMostEur: 0,
    });
  });

  it('counts work through OpenAI against the OpenAI budget', () => {
    const v = view({
      records: [rec(20, 3, BOT, 'openai'), rec(20, 1)],
      budgets: budgets({
        openai: budget({ budgetEur: 10, spentEur: 11, status: 'over' }),
      }),
    });
    expect(v.usedUp).toMatchObject([{ vendor: 'openai', unattendedEur: 3 }]);
  });

  it('says which budget is used up, by whom, and when it goes on', () => {
    const claude = budget({ budgetEur: 100, spentEur: 104, status: 'over' });
    const v = view({
      records: four,
      budgets: budgets({ claude }),
    });
    expect(v.usedUp).toEqual([
      {
        vendor: 'claude',
        budgetEur: 100,
        spentEur: 104,
        unattendedEur: 4,
        nextDay: '2027-01-01',
        company: false,
        goesOn: false,
      },
    ]);
  });
});
