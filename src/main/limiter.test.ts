import { describe, expect, it } from 'vitest';
import { limiter } from './async';

describe('limiter', () => {
  it('runs at most so many at a time, in order, and goes on after a failure', async () => {
    const limited = limiter(2);
    let now = 0;
    let most = 0;
    const order: number[] = [];
    const all = await Promise.allSettled(
      [0, 1, 2, 3, 4].map((i) =>
        limited(async () => {
          order.push(i);
          most = Math.max(most, ++now);
          await new Promise((r) => setTimeout(r, 1));
          now--;
          if (i === 1) throw new Error('no');
          return i;
        }),
      ),
    );
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
    expect(all.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
  });
});
