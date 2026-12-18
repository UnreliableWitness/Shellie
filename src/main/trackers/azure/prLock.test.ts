import { describe, expect, it } from 'vitest';
import type { BotPrStatus } from '../../../shared/botTracker';
import { azurePrLock, prMarksOf, type PrStatusClient } from './prLock';

const NOW = '2026-12-06T12:00:00.000Z';
const status = (o: Partial<BotPrStatus>): BotPrStatus => ({
  id: 1,
  genre: 'shellie-bot',
  name: 'pr-reviewer',
  state: 'succeeded',
  description: 'checked · Ada’s computer',
  version: 2,
  createdAt: NOW,
  ...o,
});

/** A pull request's statuses and every call made on them, as `AdoClient` takes them. */
function fakeClient(start: BotPrStatus[] = [], o: { racer?: number } = {}) {
  let statuses = [...start];
  let next = 10;
  const calls: unknown[][] = [];
  return {
    calls,
    statuses: () => statuses,
    client: {
      botPrStatuses: async (...a: [string, string, number]) => {
        calls.push(['read', ...a]);
        return statuses.map((s) => ({ ...s }));
      },
      addPrStatus: async (
        p: string,
        r: string,
        pr: number,
        s: Parameters<PrStatusClient['addPrStatus']>[3],
      ) => {
        calls.push(['add', p, r, pr, s]);
        // Another computer's claim that came in first, with a lower number.
        if (o.racer !== undefined)
          statuses.push(
            status({
              id: o.racer,
              state: 'pending',
              description: 'checking ffffff · Bo’s computer',
              version: s.version,
            }),
          );
        const id = (next += 1);
        statuses.push(status({ id, ...s, createdAt: NOW }));
        return id;
      },
      deletePrStatus: async (p: string, r: string, pr: number, id: number) => {
        calls.push(['delete', p, r, pr, id]);
        statuses = statuses.filter((s) => s.id !== id);
      },
    },
  };
}

const claim = {
  botId: 'pr-reviewer',
  version: 2,
  head: 'abc',
  token: 'ab12cd',
  person: 'Ada',
  staleBefore: '2026-12-06T11:30:00.000Z',
};

describe('prMarksOf', () => {
  it('reads the bots’ statuses as claims and marks, lowest number first', () => {
    expect(
      prMarksOf(
        [
          status({ id: 5, description: 'failed', state: 'notApplicable' }),
          status({
            id: 3,
            description: 'checking ab12cd · Anna Peeters’s computer',
            state: 'pending',
          }),
          status({ id: 4 }),
          status({ id: 6, genre: 'other' }),
          status({ id: 7, name: 'other-bot' }),
          status({ id: 8, description: 'something else' }),
        ],
        'pr-reviewer',
      ),
    ).toEqual([
      {
        botId: 'pr-reviewer',
        version: 2,
        state: 'checking',
        person: 'Anna Peeters',
        at: NOW,
        claim: '3',
      },
      {
        botId: 'pr-reviewer',
        version: 2,
        state: 'checked',
        person: 'Ada',
        at: NOW,
        claim: null,
      },
      {
        botId: 'pr-reviewer',
        version: 2,
        state: 'failed',
        person: null,
        at: NOW,
        claim: null,
      },
    ]);
  });

  it('gives every bot’s for null', () => {
    expect(
      prMarksOf(
        [status({ id: 1 }), status({ id: 2, name: 'other-bot' })],
        null,
      ).map((m) => m.botId),
    ).toEqual(['pr-reviewer', 'other-bot']);
  });
});

describe('azurePrLock', () => {
  it('claims with a pending status, reads it back and holds the version', async () => {
    const f = fakeClient();
    const lock = azurePrLock(f.client);
    expect(await lock.prClaim('Shellie', 'r1', 9, claim)).toBe('11');
    expect(f.calls).toEqual([
      ['read', 'Shellie', 'r1', 9],
      [
        'add',
        'Shellie',
        'r1',
        9,
        {
          genre: 'shellie-bot',
          name: 'pr-reviewer',
          state: 'pending',
          description: 'checking ab12cd · Ada’s computer',
          version: 2,
        },
      ],
      ['read', 'Shellie', 'r1', 9],
    ]);
  });

  it('lets go when a claim with a lower number came in first', async () => {
    const f = fakeClient([], { racer: 5 });
    const lock = azurePrLock(f.client);
    expect(await lock.prClaim('Shellie', 'r1', 9, claim)).toBeNull();
    expect(f.calls.at(-1)).toEqual(['delete', 'Shellie', 'r1', 9, 11]);
    expect(f.statuses().map((s) => s.id)).toEqual([5]);
  });

  it('asks nothing more of a version that is done, held or failed three times', async () => {
    for (const there of [
      [status({ id: 1 })],
      [
        status({
          id: 1,
          state: 'pending',
          description: 'checking 123456 · Bo’s computer',
        }),
      ],
      [1, 2, 3].map((id) =>
        status({ id, state: 'notApplicable', description: 'failed' }),
      ),
    ]) {
      const f = fakeClient(there);
      expect(
        await azurePrLock(f.client).prClaim('Shellie', 'r1', 9, claim),
      ).toBeNull();
      expect(f.calls).toEqual([['read', 'Shellie', 'r1', 9]]);
    }
  });

  it('takes no notice of a stale claim', async () => {
    const f = fakeClient([
      status({
        id: 1,
        state: 'pending',
        description: 'checking 123456 · Bo’s computer',
        createdAt: '2026-12-06T11:00:00.000Z',
      }),
    ]);
    expect(await azurePrLock(f.client).prClaim('Shellie', 'r1', 9, claim)).toBe(
      '11',
    );
  });

  it('lets go and throws when the claim cannot be read back', async () => {
    const f = fakeClient();
    let reads = 0;
    const lock = azurePrLock({
      ...f.client,
      botPrStatuses: async (...a) => {
        if ((reads += 1) === 2) throw new Error('offline');
        return f.client.botPrStatuses(...a);
      },
    });
    await expect(lock.prClaim('Shellie', 'r1', 9, claim)).rejects.toThrow(
      'offline',
    );
    expect(f.calls.at(-1)).toEqual(['delete', 'Shellie', 'r1', 9, 11]);
  });

  it('marks a version checked or failed, releases a claim and forgives failures', async () => {
    const f = fakeClient([
      status({ id: 1, state: 'notApplicable', description: 'failed' }),
      status({
        id: 2,
        state: 'notApplicable',
        description: 'failed',
        version: 1,
      }),
    ]);
    const lock = azurePrLock(f.client);
    const mark = {
      botId: 'pr-reviewer',
      version: 2,
      head: 'abc',
      person: 'Ada',
    };
    await lock.prMark('Shellie', 'r1', 9, { ...mark, state: 'checked' });
    await lock.prMark('Shellie', 'r1', 9, { ...mark, state: 'failed' });
    await lock.prRelease('Shellie', 'r1', 9, '7');
    await lock.prForgive('Shellie', 'r1', 9, 'pr-reviewer', 2);
    expect(f.calls).toEqual([
      [
        'add',
        'Shellie',
        'r1',
        9,
        {
          genre: 'shellie-bot',
          name: 'pr-reviewer',
          state: 'succeeded',
          description: 'checked · Ada’s computer',
          version: 2,
        },
      ],
      [
        'add',
        'Shellie',
        'r1',
        9,
        {
          genre: 'shellie-bot',
          name: 'pr-reviewer',
          state: 'notApplicable',
          description: 'failed',
          version: 2,
        },
      ],
      ['delete', 'Shellie', 'r1', 9, 7],
      ['read', 'Shellie', 'r1', 9],
      ['delete', 'Shellie', 'r1', 9, 1],
      ['delete', 'Shellie', 'r1', 9, 12],
    ]);
    // Version 1's failure stays.
    expect(f.statuses().map((s) => s.id)).toEqual([2, 11]);
  });
});
