import { describe, expect, it } from 'vitest';
import { mapLimit, serialByKey, sleep } from './async';

describe('mapLimit', () => {
  it('gives the results in the order of the items, with at most `limit` calls at once', async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimit([30, 5, 20, 1, 10], 2, async (ms) => {
      most = Math.max(most, ++running);
      await sleep(ms);
      running--;
      return ms * 2;
    });
    expect(out).toEqual([60, 10, 40, 2, 20]);
    expect(most).toBe(2);
  });

  it('throws the first failure only once the running calls have ended, and starts no new one', async () => {
    const started: number[] = [];
    let running = 0;
    const failing = mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      running++;
      try {
        if (n === 1) throw new Error('first');
        await sleep(30);
        if (n === 2) throw new Error('second');
      } finally {
        running--;
      }
    });
    await expect(failing).rejects.toThrow('first');
    expect(running).toBe(0);
    expect(started).toEqual([1, 2]);
  });
});

describe('serialByKey', () => {
  it('runs one key in order, past a failure, while another key goes on', async () => {
    const one = serialByKey();
    const seen: string[] = [];
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((r) => (letGo = r));
    const first = one('a', async () => {
      await held;
      seen.push('a1');
      throw new Error('a1 failed');
    });
    const second = one('a', async () => {
      seen.push('a2');
      return 2;
    });
    await one('b', async () => void seen.push('b1'));
    expect(seen).toEqual(['b1']);
    letGo();
    await expect(first).rejects.toThrow('a1 failed');
    expect(await second).toBe(2);
    expect(seen).toEqual(['b1', 'a1', 'a2']);
    // The key was forgotten: it starts anew.
    expect(await one('a', async () => 3)).toBe(3);
  });
});
