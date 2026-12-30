import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchBrain } from './browse';
import { checkBrain } from './check';
import { brainHealth } from './health';
import { readLinkPages } from './links/candidates';
import { readPages } from './pages';
import { sourceFiles } from './sourceList';
import { listSources } from './sources';
import { GitClient } from '../services/GitClient';

/** What is read of a brain is read once for all who look at it: opening a file is the slow part on Windows. */
describe('one read of a brain’s files', () => {
  let dir: string;
  const PAGES = 60;
  const put = async (rel: string, text: string) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  };
  const page = (n: number, more = '') =>
    `---\ntitle: Page ${n}\nsummary: S\nsources: []\n---\n# Page ${n}\n\nSee [next](page-${(n + 1) % PAGES}.md).\n${more}`;
  const nameOf = (n: number) => `wiki/page-${n}.md`;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-oneread-'));
    for (let n = 0; n < PAGES; n++) await put(nameOf(n), page(n));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const opened = () => vi.spyOn(fs, 'readFile');

  it('gives the links the pages that were read for the page list, and a changed one anew', async () => {
    await readPages(dir);
    await put(nameOf(3), page(3, 'More.\n'));
    const read = opened();
    const { pages } = await readLinkPages(dir);
    expect(read.mock.calls.map(([f]) => f)).toEqual([
      path.join(dir, nameOf(3)),
    ]);
    expect(pages.size).toBe(PAGES);
    expect(pages.get(nameOf(3))?.text).toContain('More.');
    expect(pages.get(nameOf(3))?.body).not.toContain('title:');
  });

  it('reads a source’s head once for the sources and the index', async () => {
    await put(
      'sources/a.md',
      '---\ntitle: A\ncontent_type: document\ningested_at: 2026-11-01T10:00:00.000Z\nsha256: x\n---\nText\n',
    );
    await listSources(dir, null);
    const read = opened();
    expect(await sourceFiles(dir)).toEqual([
      { rel: 'a.md', source: 'documents' },
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it('searches the pages it has, in order and no further than the hits go', async () => {
    for (let n = 0; n < PAGES; n += 2)
      await put(nameOf(n), page(n, '## Part\n\nA Zebra here.\n'));
    for (let n = 0; n < 60; n++)
      await put(
        `sources/s${String(n).padStart(2, '0')}.md`,
        'zebra\nzebra\nzebra\nzebra\n',
      );
    await readPages(dir);
    const read = opened();
    const hits = await searchBrain(dir, 'zebra');
    const names = Array.from({ length: PAGES }, (_, n) => nameOf(n))
      .filter((_, n) => n % 2 === 0)
      .sort((a, b) => a.localeCompare(b));
    expect(hits).toHaveLength(50);
    expect(hits.slice(0, 30).map((h) => h.path)).toEqual(names);
    expect(hits[0]).toMatchObject({ text: 'A Zebra here.', anchor: 'part' });
    expect(hits.slice(30, 34).map((h) => h.path)).toEqual([
      'sources/s00.md',
      'sources/s00.md',
      'sources/s00.md',
      'sources/s01.md',
    ]);
    // No page, and not every source.
    const files = read.mock.calls.map(([f]) => String(f));
    expect(files.some((f) => f.includes('page-'))).toBe(false);
    expect(files.length).toBeLessThan(60);
  });

  it('looks on disk only for links that lead to no page or source it was given', async () => {
    await put(nameOf(0), page(0, '[gone](gone.md) [pic](../reads/x.md)\n'));
    await put('reads/x.md', 'x');
    const pages = await readPages(dir);
    const look = vi.spyOn(fs, 'access');
    const found = await checkBrain({
      brainDir: dir,
      pages,
      sources: [],
      indexMd: null,
    });
    expect(found.map((f) => [f.kind, f.detail])).toEqual([
      ['broken-link', 'gone.md does not exist'],
    ]);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('takes the pages the caller has just read for Health', async () => {
    const pages = await readPages(dir);
    const stat = vi.spyOn(fs, 'stat');
    const health = await brainHealth(
      dir,
      new GitClient(),
      { tokens: 0, costEur: 0 },
      false,
      new Date(),
      [],
      false,
      { connection: null },
      pages,
    );
    expect(health.pages).toBe(PAGES);
    expect(stat.mock.calls.some(([f]) => String(f).includes('page-'))).toBe(
      false,
    );
  });
});
