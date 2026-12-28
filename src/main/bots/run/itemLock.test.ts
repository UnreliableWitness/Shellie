import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIAGE_OPS } from '../../../shared/botTags';
import type { BotItem } from '../../../shared/botTracker';
import type { BotStore } from '../BotStore';
import { itemLock, releaseOwnClaims } from './itemLock';

const tokenOf = (who: 'A' | 'B') => (who === 'A' ? 'aaaaaa' : 'bbbbbb');

/**
 * One issue on a tracker that tests the revision and writes in two calls (GitHub): a write passes the test at once
 * and lands after `lag[who]` milliseconds.
 */
function race(
  settle: number | undefined,
  lag: { A: number; B: number },
  // GitHub was seen to merge two label writes of one moment: both marks end up on the issue.
  merge = false,
) {
  const issue = { rev: 1000, tags: [] as string[] };
  const item = (): BotItem => ({
    id: 3,
    rev: issue.rev,
    project: 'web',
    repo: 'web',
    type: 'Issue',
    title: 'Issue 3',
    state: 'Open',
    tags: [...issue.tags],
    createdDate: '2026-12-17T08:00:00Z',
    changedDate: '2026-12-17T08:00:00Z',
    changedBy: null,
    closedDate: null,
  });
  const lock = (who: 'A' | 'B') =>
    itemLock(
      {
        tracker: {
          items: { forBot: async () => item() },
          marks: {
            claimSettleMs: settle,
            async updateItemTags(_id, rev, tags) {
              if (rev !== issue.rev) return 'moved';
              await new Promise((r) => setTimeout(r, lag[who]));
              // A claim write lands beside the other claim; any other write replaces the tags.
              const claiming = tags.includes(`triaging-${tokenOf(who)}`);
              issue.tags =
                merge && claiming
                  ? [...new Set([...issue.tags, ...tags])]
                  : tags;
              issue.rev += 1000;
              return 'ok';
            },
          },
        },
        now: () => Date.now(),
        claimToken: () => tokenOf(who),
      },
      'Shellie',
      TRIAGE_OPS,
    );
  const claim = (who: 'A' | 'B', found: BotItem) =>
    lock(who).claim(found, { takeOver: false, posting: false });
  return { item, claim, issue };
}

describe('itemLock on a tracker that tests and writes apart', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('lets one of two claims through when the second write lands before the first read-back', async () => {
    const r = race(3000, { A: 0, B: 1000 });
    const seen = r.item();
    // Both tested the same revision; B's write lands a second after A's.
    const a = r.claim('A', seen);
    const b = r.claim('B', seen);
    await vi.advanceTimersByTimeAsync(10_000);
    const won = [await a, await b].map((h) => h !== null);
    expect(won).toEqual([false, true]);
    expect(r.issue.tags).toEqual(['triaging', 'triaging-bbbbbb']);
  });

  for (const lag of [
    { A: 0, B: 1000 },
    { A: 1000, B: 0 },
  ])
    it(`lets exactly one through when both marks end up on the issue (A lands after ${lag.A} ms, B after ${lag.B} ms)`, async () => {
      const r = race(3000, lag, true);
      const seen = r.item();
      const a = r.claim('A', seen);
      const b = r.claim('B', seen);
      await vi.advanceTimersByTimeAsync(20_000);
      const [ha, hb] = [await a, await b];
      // The smallest mark wins, whoever wrote last; the loser took off its own mark only.
      expect([ha !== null, hb !== null]).toEqual([true, false]);
      expect(r.issue.tags).toEqual(['triaging', 'triaging-aaaaaa']);
      // The winner's revision is the one after the loser's clean-up, so its release still finds it.
      const done = ha!.release(false);
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(r.issue.tags).toEqual([]);
    });

  it('lets one through on a tracker that accepted both writes (Azure DevOps, 200 and 200)', async () => {
    const r = race(undefined, { A: 0, B: 0 }, true);
    const seen = r.item();
    const a = r.claim('A', seen);
    const b = r.claim('B', seen);
    await vi.advanceTimersByTimeAsync(20_000);
    expect([await a, await b].map((h) => h !== null)).toEqual([true, false]);
    expect(r.issue.tags).toEqual(['triaging', 'triaging-aaaaaa']);
  });

  it('would let both through without the wait', async () => {
    const r = race(undefined, { A: 0, B: 1000 });
    const seen = r.item();
    const a = r.claim('A', seen);
    const b = r.claim('B', seen);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([await a, await b].map((h) => h !== null)).toEqual([true, true]);
  });

  it('turns away a claim that tests the revision after the first write', async () => {
    const r = race(3000, { A: 0, B: 0 });
    const seen = r.item();
    const a = r.claim('A', seen);
    await vi.advanceTimersByTimeAsync(100);
    // A's write has landed; B still holds the item as it read it before.
    const b = r.claim('B', seen);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([await a, await b].map((h) => h !== null)).toEqual([true, false]);
    expect(r.issue.tags).toEqual(['triaging', 'triaging-aaaaaa']);
  });
});

describe('a claim left by a quit', () => {
  it('comes off under the Implementer’s own tags for its run', async () => {
    const writes: string[][] = [];
    const item = {
      id: 3,
      rev: 7,
      repo: null,
      tags: ['triaged', 'implementer-checking', 'implementer-checking-00c1a1'],
    } as BotItem;
    const store = {
      unfinished: () => [
        {
          project: 'c1',
          run: {
            id: 'r1',
            botId: 'implementer',
            kind: 'implementer',
            itemId: 3,
            claimRev: 7,
          },
        },
      ],
      finish: async () => undefined,
    } as unknown as BotStore;
    await releaseOwnClaims(
      {
        tracker: {
          items: { forBot: async () => item },
          marks: {
            updateItemTags: async (_id, _rev, tags) => {
              writes.push(tags);
              return 'ok';
            },
          },
        },
        store,
        now: () => 0,
      },
      { project: 'c1', place: 'Shellie' },
    );
    expect(writes).toEqual([['triaged']]);
  });

  it('is not looked for after an audit, which holds no item', async () => {
    const ended: unknown[] = [];
    const none = async () => {
      throw new Error('Nothing is asked of the tracker');
    };
    await releaseOwnClaims(
      {
        tracker: { items: { forBot: none }, marks: { updateItemTags: none } },
        store: {
          unfinished: () => [
            {
              project: 'c1',
              run: {
                id: 'r1',
                botId: 'security-auditor',
                kind: 'auditor',
                itemId: -3,
                claimRev: 0,
              },
            },
          ],
          finish: async (...a: unknown[]) => ended.push(a),
        } as unknown as BotStore,
        now: () => 0,
      },
      { project: 'c1', place: 'Shellie' },
    );
    expect(ended).toMatchObject([['c1', 'r1', { outcome: 'stopped' }]]);
  });

  it('stays when only the audits of an earlier session are ended', async () => {
    const ended: unknown[] = [];
    const none = async () => {
      throw new Error('Nothing is asked of the tracker');
    };
    await releaseOwnClaims(
      {
        tracker: { items: { forBot: none }, marks: { updateItemTags: none } },
        store: {
          unfinished: () => [
            {
              project: 'c1',
              run: { id: 'r1', kind: 'triage', itemId: 3, claimRev: 7 },
            },
            { project: 'c1', run: { id: 'r2', kind: 'auditor', itemId: -3 } },
          ],
          finish: async (...a: unknown[]) => ended.push(a),
        } as unknown as BotStore,
        now: () => 0,
      },
      { project: 'c1', place: 'Shellie', only: 'auditor' },
    );
    expect(ended).toMatchObject([['c1', 'r2', { outcome: 'stopped' }]]);
  });

  it('stays, and its run is done, when a build came of it', async () => {
    const ended: unknown[] = [];
    const none = async () => {
      throw new Error('Nothing is asked of the tracker');
    };
    await releaseOwnClaims(
      {
        tracker: { items: { forBot: none }, marks: { updateItemTags: none } },
        store: {
          unfinished: () => [
            { project: 'c1', run: { id: 'r1', itemId: 3, claimRev: 7 } },
          ],
          finish: async (...a: unknown[]) => ended.push(a),
        } as unknown as BotStore,
        now: () => 0,
        built: () => ({ comment: null }),
      },
      { project: 'c1', place: 'Shellie' },
    );
    expect(ended).toMatchObject([['c1', 'r1', { outcome: 'posted' }]]);
  });
});

describe('posting on an item that carries a claim', () => {
  const NOW = Date.parse('2026-12-22T10:00:00Z');
  /** An item another computer claimed `minutes` ago; the tag writes it gets, in order. */
  const claimed = (minutes: number, first: 'ok' | 'moved' = 'ok') => {
    const writes: string[][] = [];
    let item = {
      id: 3,
      rev: 7,
      repo: null,
      tags: ['keep', 'triaging', 'triaging-bbbbbb'],
      changedDate: new Date(NOW - minutes * 60_000).toISOString(),
    } as BotItem;
    const lock = itemLock(
      {
        tracker: {
          items: { forBot: async () => item },
          marks: {
            updateItemTags: async (_id, rev, tags) => {
              if (rev !== item.rev) return 'moved';
              if (writes.length === 0 && first === 'moved') return 'moved';
              writes.push(tags);
              item = { ...item, rev: rev + 1, tags };
              return 'ok';
            },
          },
        },
        now: () => NOW,
        claimToken: () => 'aaaaaa',
      },
      'Shellie',
      TRIAGE_OPS,
    );
    return {
      writes,
      claim: (own?: string[], token?: string) =>
        lock.claim(item, { takeOver: false, posting: true, own, token }),
    };
  };

  it('takes a stale one off first, in a write of its own', async () => {
    const r = claimed(31);
    expect(await r.claim()).not.toBeNull();
    expect(r.writes).toEqual([
      ['keep'],
      ['keep', 'triaging', 'triaging-aaaaaa'],
    ]);
  });

  it.each([
    ['one that is not stale', 29, 'ok'],
    ['a stale one when somebody was first', 31, 'moved'],
  ] as const)('leaves %s', async (_name, minutes, first) => {
    const r = claimed(minutes, first);
    expect(await r.claim()).toBeNull();
    expect(r.writes).toEqual([]);
  });

  it('takes over its own at once, with the mark it was given', async () => {
    const r = claimed(1);
    const held = await r.claim(['cccccc', 'bbbbbb'], 'bbbbbb');
    expect(held?.record).toMatchObject({ claim: 'bbbbbb' });
    expect(r.writes).toEqual([
      ['keep'],
      ['keep', 'triaging', 'triaging-bbbbbb'],
    ]);
  });
});
