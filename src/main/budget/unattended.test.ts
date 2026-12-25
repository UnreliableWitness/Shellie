import { describe, expect, it } from 'vitest';
import { botGrant, BotsAllSchema, type BotPage } from '../../shared/bots';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { dailyLimits } from './unattended';

const p = (id: string) => ({
  id,
  name: id.toUpperCase(),
  organizationUrl: 'https://dev.azure.com/o',
  project: id,
});
const rec = (attribution: Partial<Attribution>) =>
  ({ attribution }) as CostRecord;
const at = { organization: 'https://dev.azure.com/o', project: 'shop' };

describe('dailyLimits', () => {
  it('lists the brains with the dreams of their projects, and the bots of projects where they are on', async () => {
    const limits = await dailyLimits({
      brains: [
        {
          id: 'b1',
          name: 'Shop',
          models: ['claude-code:sonnet'],
          limit: { kind: 'tokens', perDay: 5000 },
          projects: [p('shop')],
        },
      ],
      projects: [p('shop'), p('off')],
      bots: BotsAllSchema.parse({
        projects: { shop: { enabled: true, limit: { kind: 'none' } } },
      }),
      pagesOf: () => Promise.reject(new Error('not read')),
    });
    expect(limits.map((l) => [l.name, l.limit, l.vendor])).toEqual([
      ['the Shop brain', { kind: 'tokens', perDay: 5000 }, 'claude'],
      ['the bots of SHOP', { kind: 'none' }, null],
    ]);
    const [brain, bots] = limits;
    expect(brain!.counts(rec({ level: 'brain', brainId: 'b1' }))).toBe(true);
    expect(brain!.counts(rec({ level: 'brain', brainId: 'b2' }))).toBe(false);
    expect(brain!.counts(rec({ level: 'dream', ...at }))).toBe(true);
    expect(bots!.counts(rec({ level: 'bot', bot: 'triage', ...at }))).toBe(
      true,
    );
    expect(
      bots!.counts(rec({ level: 'bot', bot: 'x', ...at, project: 'off' })),
    ).toBe(false);
  });

  it('counts a build against its own limit, and the bot’s questions against the bots’', async () => {
    const page = {
      id: 'implementer',
      name: 'Implementer',
      kind: 'implementer',
      since: '2026-12-01T00:00:00.000Z',
      job: '',
    } as BotPage;
    const build = rec({ level: 'task', taskId: 't1' });
    const limits = await dailyLimits({
      brains: [],
      projects: [p('shop'), p('other')],
      bots: BotsAllSchema.parse({
        projects: Object.fromEntries(
          ['shop', 'other'].map((id) => [
            id,
            {
              enabled: true,
              agents: { implementer: 'claude-code:sonnet' },
              accepted: { implementer: botGrant(page) },
              acceptedSince: { implementer: page.since },
            },
          ]),
        ),
      }),
      pagesOf: async () => [page],
      buildOf: (r) =>
        r === build ? { id: 'b1', bot: 'implementer', project: 'shop' } : null,
    });
    expect(limits.map((l) => l.name)).toEqual([
      'the bots of SHOP',
      'the builds of Implementer in SHOP',
      'the bots of OTHER',
      'the builds of Implementer in OTHER',
    ]);
    const asks = rec({ level: 'bot', bot: 'implementer', ...at });
    expect(limits.map((l) => l.counts(build))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(limits.map((l) => l.counts(asks))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
