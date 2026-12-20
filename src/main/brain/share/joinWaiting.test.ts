import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WaitingClones } from './joinWaiting';

let root: string;
let waiting: WaitingClones;
let made: number;

const make = async (dir: string) => {
  made++;
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'file'), 'x');
};
const left = () => fs.readdir(root).catch(() => [] as string[]);

beforeEach(async () => {
  root = path.join(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-waiting-')),
    'brains-joining',
  );
  waiting = new WaitingClones(root);
  made = 0;
});

afterEach(async () => {
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

describe('WaitingClones', () => {
  it('clones a link once per preview, and the join takes the clone away', async () => {
    const a = await waiting.get(undefined, 'link-a', make);
    expect(await waiting.get(a.key, 'link-a', make)).toEqual(a);
    expect(made).toBe(1);
    expect(await waiting.take(a.key, 'link-b')).toBeNull();
    // A take of another link's clone under that key removes it: the key named it, and it is not this link's.
    const b = await waiting.get(undefined, 'link-a', make);
    expect(await waiting.take(b.key, 'link-a')).toBe(b.dir);
    expect(await waiting.take(b.key, 'link-a')).toBeNull();
  });

  it("keeps two join screens' clones apart", async () => {
    const a = await waiting.get(undefined, 'link-a', make);
    const b = await waiting.get(undefined, 'link-b', make);
    expect(a.key).not.toBe(b.key);
    await waiting.abandon(b.key);
    expect(await left()).toEqual([a.key]);
    expect(await waiting.take(a.key, 'link-a')).toBe(a.dir);
  });

  it("removes a screen's own clone when it previews another link", async () => {
    const a = await waiting.get(undefined, 'link-a', make);
    const b = await waiting.get(a.key, 'link-b', make);
    expect(b.key).not.toBe(a.key);
    expect(await left()).toEqual([b.key]);
  });

  it('removes only the clone the key names when the screen closes', async () => {
    const a = await waiting.get(undefined, 'link-a', make);
    await waiting.abandon('00000000-0000-0000-0000-000000000000');
    await waiting.abandon('../escape');
    expect(await left()).toEqual([a.key]);
    await waiting.abandon(a.key);
    expect(await left()).toEqual([]);
  });

  it('leaves no folder when the clone fails, and clones again next time', async () => {
    await expect(
      waiting.get(undefined, 'link-a', async (dir) => {
        await fs.mkdir(dir);
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(await left()).toEqual([]);
    await waiting.get(undefined, 'link-a', make);
    expect(await left()).toHaveLength(1);
  });

  it('clones again when the waiting folder is gone', async () => {
    const a = await waiting.get(undefined, 'link-a', make);
    await fs.rm(a.dir, { recursive: true });
    const b = await waiting.get(a.key, 'link-a', make);
    expect(made).toBe(2);
    expect(await waiting.take(a.key, 'link-a')).toBeNull();
    expect(await waiting.take(b.key, 'link-a')).toBe(b.dir);
  });

  it("removes every clone an earlier run left at start, keeping this run's", async () => {
    await fs.mkdir(path.join(root, 'old'), { recursive: true });
    const a = await waiting.get(undefined, 'link-a', make);
    await waiting.sweep();
    expect(await left()).toEqual([a.key]);
  });
});
