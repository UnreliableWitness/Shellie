import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { scaffoldBrain } from './scaffold';
import { parseSourceFrontmatter } from './sourceFile';
import { writeWikiCopy, type WikiPage, type WikiRead } from './wikiCopy';

describe('the copy of a wiki in a brain', () => {
  const git = new GitClient();
  const now = () => new Date('2026-12-23T08:00:00Z');
  let tmp: string;
  let dir: string;
  const inWiki = (...rel: string[]) => path.join(dir, 'sources/wiki', ...rel);
  const exists = (file: string) =>
    fs.stat(file).then(
      () => true,
      () => false,
    );
  const page = (...segs: string[]): WikiPage => ({
    path: segs,
    label: segs.join('/'),
    sourceUrl: `https://wiki.example/${segs.length}`,
    text: 'Text\n',
  });
  const read = (pages: WikiPage[], more: Partial<WikiRead> = {}): WikiRead => ({
    pages,
    wanted: new Set(),
    unviewable: new Set(),
    picture: async () => null,
    warnings: [],
    ...more,
  });

  beforeEach(async () => {
    tmp = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-wiki-copy-')),
    );
    dir = path.join(tmp, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(() =>
    fs.rm(tmp, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    }),
  );

  it('writes pages from any reader', async () => {
    const r = await writeWikiCopy(
      git,
      dir,
      read([page('Guide.md'), page('Guide', 'What: now?.md')]),
      now,
    );
    expect(r).toEqual({
      ok: true,
      added: 2,
      changed: 0,
      removed: 0,
      pages: 2,
      attachments: 0,
    });
    expect(await exists(inWiki('Guide.md'))).toBe(true);
    const nested = await fs.readFile(inWiki('Guide', 'What_ now_.md'), 'utf8');
    expect(parseSourceFrontmatter(nested)).toMatchObject({
      title: 'What: now?',
      source_url: 'https://wiki.example/2',
      ingested_at: '2026-12-23T08:00:00.000Z',
      content_type: 'wiki-page',
    });
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: refresh wiki mirror (+2 ~0 -0)',
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('removes pages the reader no longer gives', async () => {
    await writeWikiCopy(
      git,
      dir,
      read([page('Guide.md'), page('Guide', 'Old.md')]),
      now,
    );
    const r = await writeWikiCopy(git, dir, read([page('Guide.md')]), now);
    expect(r).toMatchObject({ added: 0, changed: 0, removed: 1, pages: 1 });
    expect(await exists(inWiki('Guide.md'))).toBe(true);
    expect(await exists(inWiki('Guide'))).toBe(false);
  });

  it('copies the pictures the reader has and warns about the others', async () => {
    const r = await writeWikiCopy(
      git,
      dir,
      read([page('Guide.md')], {
        wanted: new Set(['a.png', 'b.png']),
        picture: async (name) => (name === 'a.png' ? Buffer.from('a') : null),
      }),
      now,
    );
    expect(r).toMatchObject({
      attachments: 1,
      warnings: ['1 linked attachment not found in the wiki'],
    });
    expect(await fs.readFile(inWiki('.attachments/a.png'), 'utf8')).toBe('a');
    expect(await exists(inWiki('.attachments/b.png'))).toBe(false);
  });

  it('refuses a picture name that leaves the folder', async () => {
    const r = await writeWikiCopy(
      git,
      dir,
      read([page('Guide.md')], {
        wanted: new Set(['../x.png']),
        picture: async () => Buffer.from('x'),
      }),
      now,
    );
    expect(r).toMatchObject({
      attachments: 0,
      warnings: ['1 linked attachment not found in the wiki'],
    });
    expect(await exists(inWiki('x.png'))).toBe(false);
  });

  it("puts the reader's warnings first", async () => {
    const r = await writeWikiCopy(
      git,
      dir,
      read([page('Guide.md')], {
        wanted: new Set(['a.png']),
        warnings: ['from the reader'],
      }),
      now,
    );
    expect(r.warnings).toEqual([
      'from the reader',
      '1 linked attachment not found in the wiki',
    ]);
  });
});
