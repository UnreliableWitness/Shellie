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
      installId: 'here',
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
      installId: 'here',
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

  const auditor = (over: Partial<BotPage> = {}): BotPage => ({
    id: 'security-auditor',
    name: 'Security auditor',
    kind: 'auditor',
    since: '2026-12-01T00:00:00.000Z',
    job: '',
    runner: { installId: 'here', name: 'Ben' },
    ...over,
  });
  const triage = {
    id: 'triage',
    name: 'Triage',
    kind: 'triage',
    since: '2026-12-01T00:00:00.000Z',
    job: '',
  } as BotPage;
  const withAudits = (
    page: BotPage,
    settings: object = {},
    o: { all?: boolean } = {},
  ) =>
    dailyLimits(
      {
        installId: 'here',
        brains: [],
        projects: [p('shop')],
        bots: BotsAllSchema.parse({
          projects: {
            shop: {
              enabled: true,
              agents: {
                triage: 'claude-code:sonnet',
                [page.id]: 'zai/glm',
              },
              accepted: { [page.id]: botGrant(page) },
              acceptedSince: { [page.id]: page.since },
              ...settings,
            },
          },
        }),
        pagesOf: async () => [triage, page],
      },
      o,
    );
  const audit = rec({ level: 'bot', bot: 'security-auditor', ...at });
  const own = rec({ level: 'bot', bot: 'triage', ...at });

  it('counts an audit against its own limit only, with the amount it has until one is set', async () => {
    const limits = await withAudits(auditor());
    expect(limits.map((l) => [l.name, l.limit, l.vendor, l.usual])).toEqual([
      [
        'the bots of SHOP',
        { kind: 'tokens', perDay: 500_000 },
        'claude',
        undefined,
      ],
      [
        'Security auditor in SHOP',
        { kind: 'tokens', perDay: 5_000_000 },
        expect.not.stringMatching(/claude/),
        { limit: { kind: 'tokens', perDay: 5_000_000 }, isSet: false },
      ],
    ]);
    expect(limits.map((l) => l.bots)).toEqual([true, undefined]);
    expect(limits.map((l) => l.counts(audit))).toEqual([false, true]);
    expect(limits.map((l) => l.counts(own))).toEqual([true, false]);
  });

  it('nor against the computer’s, on the Limits page, where it has one row', async () => {
    const limits = await withAudits(
      auditor(),
      { limits: { 'security-auditor': 900 } },
      { all: true },
    );
    expect(limits.map((l) => l.short)).toEqual([
      'Bots of SHOP',
      'Triage',
      'Security auditor',
      'Bots of all projects together',
    ]);
    expect(limits[2]).toMatchObject({
      limit: { kind: 'tokens', perDay: 900 },
      usual: { isSet: true },
    });
    expect(limits.map((l) => l.counts(audit))).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(limits[3]!.models).toEqual(['claude-code:sonnet']);
  });

  it('has no limit here for one that another computer runs, but what it used here before stays out of the bots’', async () => {
    for (const all of [false, true]) {
      const limits = await withAudits(
        auditor({ runner: { installId: 'there', name: 'Anna' } }),
        {},
        { all },
      );
      expect(limits.map((l) => l.what.of === 'bot' && l.short)).not.toContain(
        'Security auditor',
      );
      expect(limits.some((l) => l.counts(audit))).toBe(false);
    }
  });

  it('goes by the kind of the page: another bot with its name counts with the bots, and one that is off here does not', async () => {
    const triageNow = { ...auditor(), kind: 'triage' } as BotPage;
    const counted = async (page: BotPage, settings: object = {}) => {
      const limits = await withAudits(page, settings, { all: true });
      return [limits[0]!, limits.at(-1)!].map((l) =>
        l.counts(rec({ level: 'bot', bot: page.id, ...at })),
      );
    };
    expect(await counted(triageNow)).toEqual([true, true]);
    const renamed = auditor({ id: 'watch' });
    expect(await counted(renamed)).toEqual([false, false]);
    expect(await counted(renamed, { off: ['watch'] })).toEqual([false, false]);
  });

  it('one that waits for the OK spends nothing, so only the Limits page has it', async () => {
    const no = { accepted: {} };
    const names = async (all: boolean) =>
      (await withAudits(auditor(), no, { all })).map((l) => l.short);
    expect(await names(false)).not.toContain('Security auditor');
    expect(await names(true)).toContain('Security auditor');
  });
});
