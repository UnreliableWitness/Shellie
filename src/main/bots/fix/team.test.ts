import { describe, expect, it } from 'vitest';
import { memberCache, MEMBERS_FRESH_MS } from './team';

describe('the team members a failed-build bot goes by', () => {
  it('are read once an hour per project, a failed read is not kept, and two asks share one read', async () => {
    let now = 0;
    let reads = 0;
    let fail = false;
    const cache = memberCache(() => now);
    const read = async () => {
      reads += 1;
      if (fail) throw new Error('403');
      return ['a', 'b'];
    };
    const [x, y] = await Promise.all([cache('c1', read), cache('c1', read)]);
    expect(x).toEqual(new Set(['a', 'b']));
    expect(y).toBe(x);
    expect(reads).toBe(1);
    now += MEMBERS_FRESH_MS - 1;
    await cache('c1', read);
    expect(reads).toBe(1);
    // Another project has its own.
    await cache('c2', read);
    expect(reads).toBe(2);
    now += 2;
    fail = true;
    await expect(cache('c1', read)).rejects.toThrow('403');
    fail = false;
    expect(await cache('c1', read)).toEqual(new Set(['a', 'b']));
    expect(reads).toBe(4);
  });
});
