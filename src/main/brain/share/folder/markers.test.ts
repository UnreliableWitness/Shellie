import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARKER_READS, MarkerReads, NotHereYetError } from './markers';
import type { SharedFolderInfo } from './layout';

const marker = { id: 'm' } as SharedFolderInfo;

/** Reads that end only when the test says so. */
function hanging() {
  const open = new Map<string, (m: SharedFolderInfo | null) => void>();
  const started: string[] = [];
  const reads = new MarkerReads((folder) => {
    started.push(folder);
    return new Promise((resolve) => open.set(folder, resolve));
  });
  return { open, started, reads };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('MarkerReads', () => {
  it('gives up waiting after the time, and a later ask joins the read still under way', async () => {
    const { open, started, reads } = hanging();
    const first = reads.read('x', 3000);
    const gaveUp = expect(first).rejects.toBeInstanceOf(NotHereYetError);
    await vi.advanceTimersByTimeAsync(3000);
    await gaveUp;
    const second = reads.read(path.resolve('x'), 3000);
    expect(started).toEqual(['x']);
    open.get('x')!(marker);
    expect(await second).toBe(marker);
    // once it ended, the next ask reads again
    void reads.read('x', 3000).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['x', 'x']);
  });

  it('never has more reads open than Node can spare, also when nobody waits for them any more', async () => {
    const { open, started, reads } = hanging();
    const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((f) =>
      reads.read(f, 3000).catch(() => null),
    );
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all(all);
    expect(MARKER_READS).toBeLessThan(4);
    expect(started).toHaveLength(MARKER_READS);
    open.get('a')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(MARKER_READS + 1);
  });

  it('passes on what a failed read says, and goes on with the next', async () => {
    let n = 0;
    const reads = new MarkerReads(async () => {
      if (n++ === 0) throw new Error('damaged');
      return marker;
    });
    await expect(reads.read('x', 3000)).rejects.toThrow('damaged');
    expect(await reads.read('x', 3000)).toBe(marker);
  });
});
