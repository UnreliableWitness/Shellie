import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RemoteCache, REMOTE_KEPT_MS, type RemoteUrl } from './remotes';

/** A remote reader that records every folder it is asked for (one git process each) and answers when told. */
function recorder(answer: (folder: string) => Promise<string | null>) {
  const reads: string[] = [];
  const read: RemoteUrl = (folder) => {
    reads.push(folder);
    return answer(folder);
  };
  return { reads, read };
}

const signal = new AbortController().signal;

describe('RemoteCache', () => {
  it('shares one read between readers at the same moment and keeps it a while', async () => {
    let now = 1000;
    const r = recorder(
      async (f) => `https://github.com/acme/${path.basename(f)}`,
    );
    const cache = new RemoteCache(r.read, { now: () => now });
    const [a, b] = await Promise.all([
      cache.remoteUrl('/work/api', signal),
      cache.remoteUrl('/work/api/', signal),
    ]);
    expect(a).toBe('https://github.com/acme/api');
    expect(b).toBe(a);
    now += REMOTE_KEPT_MS - 1;
    await cache.remoteUrl('/work/api', signal);
    expect(r.reads).toHaveLength(1);
    // Older than the time it is kept: read again.
    now += 1;
    await cache.remoteUrl('/work/api', signal);
    expect(r.reads).toHaveLength(2);
  });

  it('reads again after clear (the registered folders changed)', async () => {
    const r = recorder(async () => null);
    const cache = new RemoteCache(r.read);
    expect(await cache.remoteUrl('/work/api', signal)).toBeNull();
    await cache.remoteUrl('/work/api', signal);
    expect(r.reads).toHaveLength(1);
    cache.clear();
    await cache.remoteUrl('/work/api', signal);
    expect(r.reads).toHaveLength(2);
  });

  it('never keeps a read that failed', async () => {
    let fail = true;
    const r = recorder(async () => {
      if (fail) throw new Error('no such folder');
      return 'https://github.com/acme/api';
    });
    const cache = new RemoteCache(r.read);
    await expect(cache.remoteUrl('/work/api', signal)).rejects.toThrow(
      'no such folder',
    );
    fail = false;
    expect(await cache.remoteUrl('/work/api', signal)).toBe(
      'https://github.com/acme/api',
    );
    expect(r.reads).toHaveLength(2);
  });

  it('keeps each folder apart', async () => {
    const r = recorder(async (f) => f);
    const cache = new RemoteCache(r.read);
    await cache.remoteUrl('/work/api', signal);
    await cache.remoteUrl('/work/web', signal);
    await cache.remoteUrl('/work/api', signal);
    expect(r.reads).toEqual(['/work/api', '/work/web']);
  });
});
