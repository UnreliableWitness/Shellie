import { describe, expect, it } from 'vitest';
import { BotsAllSchema } from '../../shared/bots';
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
});
