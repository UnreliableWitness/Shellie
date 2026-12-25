import { describe, expect, it } from 'vitest';
import { BotsAllSchema, type BotPage } from '../../shared/bots';
import type { CostRecord } from '../../shared/ledger';
import { limitRows } from './limits';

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

describe('limitRows', () => {
  it('lists every limit in force with its own use and price', async () => {
    const page = (id: string, kind: string) =>
      ({ id, name: id, kind }) as BotPage;
    const rows = await limitRows({
      brains: [
        {
          id: 'b1',
          name: 'Shop',
          models: ['claude-code:sonnet'],
          limit: { kind: 'eur', perDay: 2 },
          used: u(5),
          projects: [p],
        },
      ],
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
      used: {
        bots: () => u(10),
        bot: (_p, bot) => u(bot === 'triage' ? 7 : 3),
        builds: () => u(0),
        computer: () => u(11),
      },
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
});
