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
  it('clones a link once, and the join takes the clone away', async () => {
    const a = await waiting.get('link-a', make);
    expect(await waiting.get('link-a', make)).toBe(a);
    expect(made).toBe(1);
    expect(await waiting.take('link-b')).toBeNull();
    expect(await waiting.take('link-a')).toBe(a);
    expect(await waiting.take('link-a')).toBeNull();
  });

  it('makes one clone for two previews at once', async () => {
    const [a, b] = await Promise.all([
      waiting.get('link-a', make),
      waiting.get('link-a', make),
    ]);
    expect(a).toBe(b);
    expect(made).toBe(1);
  });

  it("removes one link's clone when another link is previewed", async () => {
    const a = await waiting.get('link-a', make);
    const b = await waiting.get('link-b', make);
    expect(await left()).toEqual([path.basename(b)]);
    expect(a).not.toBe(b);
  });

  it('removes the clone when the person stops, and only that link when a key is given', async () => {
    await waiting.get('link-a', make);
    await waiting.abandon('link-b');
    expect(await left()).toHaveLength(1);
    await waiting.abandon('link-a');
    expect(await left()).toEqual([]);
    await waiting.get('link-a', make);
    await waiting.abandon();
    expect(await left()).toEqual([]);
  });

  it('leaves no folder when the clone fails, and clones again next time', async () => {
    await expect(
      waiting.get('link-a', async (dir) => {
        await fs.mkdir(dir);
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(await left()).toEqual([]);
    await waiting.get('link-a', make);
    expect(await left()).toHaveLength(1);
  });

  it('clones again when the waiting folder is gone', async () => {
    const a = await waiting.get('link-a', make);
    await fs.rm(a, { recursive: true });
    await waiting.get('link-a', make);
    expect(made).toBe(2);
  });

  it('removes clones older than a day at start, keeping newer ones', async () => {
    await fs.mkdir(path.join(root, 'old'), { recursive: true });
    await fs.mkdir(path.join(root, 'new'));
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000);
    await fs.utimes(path.join(root, 'old'), twoDaysAgo, twoDaysAgo);
    await waiting.sweep();
    expect(await left()).toEqual(['new']);
  });
});
