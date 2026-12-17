import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIAGE_OPS } from '../../../shared/botTags';
import type { BotItem } from '../../../shared/botTracker';
import { itemLock } from './itemLock';

/**
 * One issue on a tracker that tests the revision and writes in two calls (GitHub): a write passes the test at once
 * and lands after `lag[who]` milliseconds.
 */
function race(settle: number | undefined, lag: { A: number; B: number }) {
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
              issue.tags = tags;
              issue.rev += 1000;
              return 'ok';
            },
          },
        },
        now: () => Date.now(),
        claimToken: () => (who === 'A' ? 'aaaaaa' : 'bbbbbb'),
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
