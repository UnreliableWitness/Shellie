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
      reads.read(f, 3000, { first: true }).catch(() => null),
    );
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all(all);
    expect(MARKER_READS).toBeLessThan(4);
    expect(started).toHaveLength(MARKER_READS);
    open.get('a')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(MARKER_READS + 1);
  });

  it('looks that hang leave a place for the syncer', async () => {
    const { open, started, reads } = hanging();
    const look = (f: string) => void reads.read(f, 3000).catch(() => null);
    const sync = (f: string) =>
      void reads.read(f, 30_000, { first: true }).catch(() => null);
    ['a', 'b', 'c', 'd'].forEach(look);
    await vi.advanceTimersByTimeAsync(3000);
    expect(started).toEqual(['a', 'b']);
    sync('s');
    expect(started).toEqual(['a', 'b', 's']);
    // the syncer's place is not for a look, also when it comes free
    open.get('s')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['a', 'b', 's']);
    open.get('a')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['a', 'b', 's', 'c']);
  });

  it('a first read may use every place, and goes before the looks that wait', async () => {
    const { open, started, reads } = hanging();
    const ask = (f: string, first?: boolean) =>
      void reads.read(f, 30_000, { first }).catch(() => null);
    ['s1', 's2', 's3'].forEach((f) => ask(f, true));
    ask('look');
    ask('s4', true);
    expect(started).toEqual(['s1', 's2', 's3']);
    open.get('s1')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['s1', 's2', 's3', 's4']);
    open.get('s2')!(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['s1', 's2', 's3', 's4', 'look']);
  });

  it('a first read of a file a look waits for moves it forward, into the free place, and reads it once', async () => {
    const { open, started, reads } = hanging();
    const look = (f: string) => reads.read(f, 30_000).catch(() => null);
    void look('a');
    void look('b');
    void look('c');
    const waiting = [look('d'), look('d')];
    const first = reads.read('d', 30_000, { first: true });
    expect(started).toEqual(['a', 'b', 'd']);
    // one that is open already is joined, not opened again
    const joined = reads.read('a', 30_000, { first: true });
    open.get('d')!(marker);
    open.get('a')!(marker);
    expect(await Promise.all([...waiting, first, joined])).toEqual([
      marker,
      marker,
      marker,
      marker,
    ]);
    expect(started).toEqual(['a', 'b', 'd', 'c']);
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
