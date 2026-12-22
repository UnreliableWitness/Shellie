import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PAGE_LINKS_FILE } from '../../../shared/pageLinks';
import { readPageLinks, writePageLinks } from './record';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'page-links-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});
const file = () => path.join(dir, PAGE_LINKS_FILE);

describe('brain/page-links.json', () => {
  it('a missing file reads as empty', async () => {
    expect(await readPageLinks(dir)).toEqual({
      reasons: {},
      removed: {},
      answered: [],
      unsure: [],
      passes: [],
    });
  });

  it('an unreadable file reads as empty, never throws', async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(file(), '{nope');
    expect((await readPageLinks(dir)).answered).toEqual([]);
  });

  it('keeps a key it does not know through a write', async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(file(), JSON.stringify({ answered: ['a'], future: 7 }));
    const f = await readPageLinks(dir);
    await writePageLinks(dir, { ...f, answered: ['a', 'b'] });
    const raw = JSON.parse(await fs.readFile(file(), 'utf8'));
    expect(raw.future).toBe(7);
    expect(raw.answered).toEqual(['a', 'b']);
  });

  it('drops a malformed entry and keeps the rest of the file', async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    const ok = { id: 'ok', at: 't', ended: 'done' };
    await fs.writeFile(
      file(),
      JSON.stringify({
        removed: { 'wiki/a.md': ['r'] },
        answered: ['wiki/a.md', 5],
        reasons: {
          'wiki/a.md': {
            good: { reason: 'x', quote: null, at: 't', pass: null },
            bad: { reason: 7 },
          },
        },
        unsure: [{ page: 'p' }, { page: 'p', repository: 'r', reason: '?' }],
        passes: [{ nope: 1 }, ok, { ...ok, id: 'new', ended: 'paused' }],
      }),
    );
    const f = await readPageLinks(dir);
    expect(f.removed).toEqual({ 'wiki/a.md': ['r'] });
    expect(f.answered).toEqual(['wiki/a.md']);
    expect(Object.keys(f.reasons['wiki/a.md'])).toEqual(['good']);
    expect(f.unsure).toHaveLength(1);
    expect(f.passes.map((p) => [p.id, p.ended])).toEqual([
      ['ok', 'done'],
      ['new', 'failed'],
    ]);
  });

  it('writes a stable key order and a trailing newline', async () => {
    const f = await readPageLinks(dir);
    await writePageLinks(dir, {
      ...f,
      removed: { 'wiki/z.md': ['r'], 'wiki/a.md': ['r'] },
    });
    const text = await fs.readFile(file(), 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual([
      'reasons',
      'removed',
      'answered',
      'unsure',
      'passes',
    ]);
    expect(Object.keys(JSON.parse(text).removed)).toEqual([
      'wiki/a.md',
      'wiki/z.md',
    ]);
  });
});
