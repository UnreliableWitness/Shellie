import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftOutStore } from './leftOutStore';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-left-out-'));
  file = path.join(dir, 'project-left-out.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('LeftOutStore', () => {
  it('leaves a repository out and proposes it again, kept over a restart', async () => {
    const store = new LeftOutStore(file);
    expect(await store.get('b1')).toEqual([]);
    expect(await store.set('b1', 'github.com/acme/b', true)).toEqual([
      'github.com/acme/b',
    ]);
    await store.set('b1', 'github.com/acme/a', true);
    expect(await new LeftOutStore(file).get('b1')).toEqual([
      'github.com/acme/a',
      'github.com/acme/b',
    ]);
    expect(await store.set('b1', 'github.com/acme/b', false)).toEqual([
      'github.com/acme/a',
    ]);
    expect(await store.get('b2')).toEqual([]);
  });

  it("takes in the window's own list once, when it has none for the brain", async () => {
    const store = new LeftOutStore(file);
    expect(await store.get('b1', ['github.com/acme/x'])).toEqual([
      'github.com/acme/x',
    ]);
    await store.set('b1', 'github.com/acme/x', false);
    // The window's old list never comes back over what the store holds.
    expect(await store.get('b1', ['github.com/acme/x'])).toEqual([]);
  });

  it('adds what a join left out, and forgets a brain', async () => {
    const store = new LeftOutStore(file);
    await store.add('b1', ['github.com/acme/b', 'github.com/acme/a']);
    await store.add('b1', ['github.com/acme/a']);
    expect(await store.get('b1')).toEqual([
      'github.com/acme/a',
      'github.com/acme/b',
    ]);
    await store.remove('b1');
    expect(await new LeftOutStore(file).get('b1')).toEqual([]);
  });

  it('starts empty from a file it cannot read', async () => {
    await fs.writeFile(file, '{ not json');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await new LeftOutStore(file).get('b1')).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
