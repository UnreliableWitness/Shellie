import { describe, expect, it, vi } from 'vitest';
import type { ShelliePages } from '../brain/project/pages';
import { PagesShare } from './pageSettings';

describe('PagesShare', () => {
  const none: ShelliePages = { project: null, repositories: new Map() };

  it('one read for the asks of one moment, per folder; a new one after clear or a while', async () => {
    let now = 0;
    const read = vi.fn(async (_dir: string) => none);
    const s = new PagesShare(read, () => now);
    await Promise.all([s.read('/a'), s.read('/a'), s.read('/b')]);
    await s.read('/a');
    expect(read.mock.calls).toEqual([['/a'], ['/b']]);
    // The brain changed: the next ask reads it as it is now.
    s.clear();
    await s.read('/a');
    expect(read).toHaveBeenCalledTimes(3);
    now += 1000;
    await s.read('/a');
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('does not keep a read that failed', async () => {
    const read = vi
      .fn<(dir: string) => Promise<ShelliePages>>()
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(none);
    const s = new PagesShare(read, () => 0);
    await expect(s.read('/a')).rejects.toThrow('busy');
    expect(await s.read('/a')).toBe(none);
  });
});
