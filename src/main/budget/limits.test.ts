import { describe, expect, it, vi } from 'vitest';
import { botGrant, BotsAllSchema, type BotPage } from '../../shared/bots';
import type { CostRecord } from '../../shared/ledger';
import { limitRows } from './limits';
import { dailyLimits } from './unattended';

const now = new Date(2026, 11, 25, 12).getTime();
const p = {
  id: 'c1',
  name: 'Shop',
  organizationUrl: 'https://dev.azure.com/o',
  project: 'shop',
};
const rec = (
  attribution: object,
  tokens: number,
  costEur: number | null,
  daysAgo = 1,
) =>
  ({
    at: new Date(now - daysAgo * 86_400_000).toISOString(),
    costEur,
    inputTokens: tokens,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    attribution,
  }) as CostRecord;
const at = { organization: p.organizationUrl, project: p.project };
const u = (n: number) => ({ tokens: n, eur: n / 1000 });
const page = (id: string, kind: string) =>
  ({
    id,
    name: id,
    kind,
    since: '2026-12-01T00:00:00.000Z',
    job: '',
  }) as BotPage;
const brain = {
  id: 'b1',
  name: 'Shop',
  models: ['claude-code:sonnet'],
  limit: { kind: 'eur', perDay: 2 } as const,
  projects: [p],
};
const used = {
  brain: () => u(5),
  bots: () => u(10),
  bot: (_p: string, bot: string) => u(bot === 'triage' ? 7 : 3),
  builds: () => u(1),
  computer: () => u(11),
};

describe('limitRows', () => {
  it('lists every limit in force with its own use and price', async () => {
    const limits = await dailyLimits(
      {
        installId: 'here',
        brains: [brain],
        projects: [p, { ...p, id: 'c2', project: 'other' }],
        bots: BotsAllSchema.parse({
          projects: {
            c1: {
              enabled: true,
              off: ['asleep'],
              agents: { triage: 'claude-code:haiku', scope: 'zai/free' },
              limits: { triage: 900 },
            },
          },
        }),
        pagesOf: async () => [
          page('triage', 'triage'),
          page('scope', 'custom'),
          page('asleep', 'custom'),
        ],
      },
      { all: true },
    );
    const rows = await limitRows({
      limits,
      used,
      priced: (m) => m.startsWith('claude-code'),
      records: () => [
        rec({ level: 'brain', brainId: 'b1' }, 1000, 0.01),
        // A dream of its project counts with it; what is old, or has no price, does not.
        rec({ level: 'dream', ...at }, 1000, 0.03),
        rec({ level: 'brain', brainId: 'b1' }, 1000, 9, 40),
        rec({ level: 'brain', brainId: 'b1' }, 1000, null),
        rec({ level: 'bot', bot: 'triage', ...at }, 1000, 0.05),
        rec({ level: 'task' }, 1000, 100),
      ],
      now,
    });
    expect(
      rows.map((r) => [r.name, r.limit, r.used.tokens, r.eurPerToken, r.euros]),
    ).toEqual([
      ['Brain Shop', { kind: 'eur', perDay: 2 }, 5, 0.04 / 2000, true],
      ['Bots of Shop', { kind: 'tokens', perDay: 500_000 }, 10, 5e-5, false],
      ['triage', { kind: 'tokens', perDay: 900 }, 7, 5e-5, true],
      ['scope', { kind: 'none' }, 3, null, false],
      [
        'Bots of all projects together',
        { kind: 'tokens', perDay: 1_000_000 },
        11,
        5e-5,
        false,
      ],
    ]);
  });

  it('works out a brain’s price by the tokens its limit counts: not those read from the cache', async () => {
    const limits = await dailyLimits({
      installId: 'here',
      brains: [brain],
      projects: [],
      bots: BotsAllSchema.parse({}),
      pagesOf: async () => [],
    });
    const rows = await limitRows({
      limits,
      used,
      priced: () => true,
      records: () => [
        {
          ...rec({ level: 'brain', brainId: 'b1' }, 1000, 0.05),
          cacheReadTokens: 9000,
        },
      ],
      now,
    });
    expect(rows[0]!.eurPerToken).toBe(0.05 / 1000);
  });

  it('shares one walk with the brake: its limits are rows that count the same records, the pages read once', async () => {
    const builder = page('implementer', 'implementer');
    const pagesOf = vi.fn(async () => [page('triage', 'triage'), builder]);
    const facts = {
      installId: 'here',
      brains: [brain],
      projects: [p],
      bots: BotsAllSchema.parse({
        projects: {
          c1: {
            enabled: true,
            agents: {
              triage: 'claude-code:haiku',
              implementer: 'claude-code:sonnet',
            },
            accepted: { implementer: botGrant(builder) },
            acceptedSince: { implementer: builder.since },
          },
        },
      }),
    };
    const build = rec({ level: 'task', taskId: 't1' }, 1000, 0.02);
    const buildOf = (r: CostRecord) =>
      r === build ? { id: 'x', bot: 'implementer', project: 'c1' } : null;
    const records = [
      rec({ level: 'brain', brainId: 'b1' }, 1000, 0.01),
      rec({ level: 'brain', brainId: 'b2' }, 1000, 0.01),
      rec({ level: 'dream', ...at }, 1000, 0.03),
      rec({ level: 'dream', ...at, project: 'other' }, 1000, 0.03),
      rec({ level: 'bot', bot: 'triage', ...at }, 1000, 0.05),
      rec({ level: 'bot', bot: 'implementer', ...at }, 1000, 0.05),
      rec({ level: 'bot', bot: 'triage', ...at, project: 'other' }, 1000, 1),
      rec({ level: 'task', taskId: 't2' }, 1000, 0.5),
      build,
    ];

    // One Limits refresh, as main's handler does it.
    const all = await dailyLimits(
      { ...facts, pagesOf, buildOf },
      { all: true },
    );
    const rows = await limitRows({
      limits: all,
      used,
      priced: () => true,
      records: () => records,
      buildOf,
      now,
    });
    expect(pagesOf).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => [r.what, r.name, r.limit, r.euros])).toEqual([
      [
        { of: 'brain', brainId: 'b1' },
        'Brain Shop',
        { kind: 'eur', perDay: 2 },
        true,
      ],
      [
        { of: 'bots', project: 'c1' },
        'Bots of Shop',
        { kind: 'tokens', perDay: 500_000 },
        true,
      ],
      [
        { of: 'bot', project: 'c1', bot: 'triage' },
        'triage',
        { kind: 'none' },
        true,
      ],
      [
        { of: 'bot', project: 'c1', bot: 'implementer' },
        'implementer',
        { kind: 'none' },
        true,
      ],
      [
        { of: 'builds', project: 'c1', bot: 'implementer' },
        'implementer, builds',
        expect.anything(),
        true,
      ],
      [
        { of: 'computer' },
        'Bots of all projects together',
        { kind: 'tokens', perDay: 1_000_000 },
        true,
      ],
    ]);
    expect(rows.map((r) => r.eurPerToken)).toEqual([
      0.04 / 2000,
      0.1 / 2000,
      5e-5,
      5e-5,
      2e-5,
      1.1 / 3000,
    ]);

    // The brake gets the limits it always had, each one a row of the same walk.
    const brake = await dailyLimits({ ...facts, pagesOf, buildOf });
    expect(brake.map((l) => l.name)).toEqual([
      'the Shop brain',
      'the bots of Shop',
      'the builds of implementer in Shop',
    ]);
    for (const l of brake) {
      const same = all.find(
        (x) => JSON.stringify(x.what) === JSON.stringify(l.what),
      )!;
      expect(same.name).toBe(l.name);
      expect(records.map(same.counts)).toEqual(records.map(l.counts));
    }
    expect(brake.map((l) => records.filter(l.counts).length)).toEqual([
      2, 2, 1,
    ]);
  });
});
