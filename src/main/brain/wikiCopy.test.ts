import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathExists } from '../fsRetry';
import { GitClient } from '../services/GitClient';
import { scaffoldCopy } from '../test-helpers/brainTemplate';
import { parseSourceFrontmatter } from './sourceFile';
import { walk, writeWikiCopy, type WikiPage, type WikiRead } from './wikiCopy';

describe('the copy of a wiki in a brain', () => {
  const git = new GitClient();
  const now = () => new Date('2026-12-23T08:00:00Z');
  let tmp: string;
  let dir: string;
  const inWiki = (...rel: string[]) => path.join(dir, 'sources/wiki', ...rel);
  const page = (...segs: string[]): WikiPage => ({
    path: segs,
    label: segs.join('/'),
    sourceUrl: `https://wiki.example/${segs.length}`,
    text: 'Text\n',
  });
  /** Writes what a reader with these pages, and nothing else unless given, found. */
  const write = (
    pages: WikiPage[],
    more: Partial<WikiRead> = {},
    clock = now,
  ) =>
    writeWikiCopy(
      git,
      dir,
      {
        pages,
        wanted: new Set(),
        unviewable: new Set(),
        picture: async () => null,
        warnings: [],
        ...more,
      },
      clock,
    );

  beforeEach(async () => {
    tmp = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-wiki-copy-')),
    );
    dir = path.join(tmp, 'brain');
    await scaffoldCopy(git, dir, 'Acme');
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
    const r = await write([page('Guide.md'), page('Guide', 'What: now?.md')]);
    expect(r).toEqual({
      ok: true,
      added: 2,
      changed: 0,
      removed: 0,
      pages: 2,
      attachments: 0,
    });
    expect(await pathExists(inWiki('Guide.md'))).toBe(true);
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
    await write([page('Guide.md'), page('Guide', 'Old.md')]);
    const r = await write([page('Guide.md')]);
    expect(r).toMatchObject({ added: 0, changed: 0, removed: 1, pages: 1 });
    expect(await pathExists(inWiki('Guide.md'))).toBe(true);
    expect(await pathExists(inWiki('Guide'))).toBe(false);
  });

  it('copies the pictures the reader has and warns about the others', async () => {
    const r = await write([page('Guide.md')], {
      wanted: new Set(['a.png', 'b.png']),
      picture: async (name) => (name === 'a.png' ? Buffer.from('a') : null),
    });
    expect(r).toMatchObject({
      attachments: 1,
      warnings: ['1 linked attachment not found in the wiki'],
    });
    expect(await fs.readFile(inWiki('.attachments/a.png'), 'utf8')).toBe('a');
    expect(await pathExists(inWiki('.attachments/b.png'))).toBe(false);
  });

  it('refuses a picture name that leaves the folder', async () => {
    const r = await write([page('Guide.md')], {
      wanted: new Set(['../x.png']),
      picture: async () => Buffer.from('x'),
    });
    expect(r).toMatchObject({
      attachments: 0,
      warnings: ['1 linked attachment not found in the wiki'],
    });
    expect(await pathExists(inWiki('x.png'))).toBe(false);
  });

  it('names the formats the agent cannot view before the other warnings', async () => {
    const r = await write([page('Guide.md')], {
      unviewable: new Set(['b.svg', 'a.pdf', 'c.svg']),
      warnings: ['from the reader'],
    });
    expect(r.warnings).toEqual([
      'Attachments in formats the agent cannot view are left as links (pdf, svg)',
      'from the reader',
    ]);
  });

  it("puts the reader's warnings before the missing pictures", async () => {
    const r = await write([page('Guide.md')], {
      wanted: new Set(['a.png']),
      warnings: ['from the reader'],
    });
    expect(r.warnings).toEqual([
      'from the reader',
      '1 linked attachment not found in the wiki',
    ]);
  });

  it('uses the title a reader gives and passes on how many pages it left out', async () => {
    const r = await write([{ ...page('API (12).md'), title: 'API' }], {
      leftOut: 5,
    });
    expect(r).toMatchObject({ pages: 1, leftOut: 5 });
    const text = await fs.readFile(inWiki('API (12).md'), 'utf8');
    expect(parseSourceFrontmatter(text)?.title).toBe('API');
  });

  it('follows a rename that changes only capitals', async () => {
    const named = (top: string, kid: string, pic: string) =>
      write([page(`${top}.md`), page(top, `${kid}.md`)], {
        wanted: new Set([pic]),
        picture: async () => Buffer.from('x'),
      });
    await named('API guide', 'Kid', 'a.png');
    const r = await named('Api guide', 'kid', 'A.png');
    expect(r).toMatchObject({ ok: true, pages: 2 });
    expect((await walk(inWiki())).sort()).toEqual([
      'Api guide.md',
      'Api guide/kid.md',
    ]);
    expect(await fs.readdir(inWiki('.attachments'))).toEqual(['A.png']);
    const tracked = await git.run(dir, [
      'ls-tree',
      '-r',
      '--name-only',
      'HEAD',
      'sources/wiki',
    ]);
    expect(tracked.trim().split('\n').sort()).toEqual([
      'sources/wiki/.attachments/A.png',
      'sources/wiki/Api guide.md',
      'sources/wiki/Api guide/kid.md',
    ]);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    expect(await named('Api guide', 'kid', 'A.png')).toMatchObject({
      added: 0,
      changed: 0,
      removed: 0,
      attachments: 0,
    });
  });

  it('names the right page when another takes over a file unchanged', async () => {
    const plan = (title: string, id: number): WikiPage => ({
      ...page('Plan_.md'),
      title,
      sourceUrl: `https://wiki.example/pages/${id}`,
    });
    await write([plan('Plan?', 1)]);
    expect(await write([plan('Plan*', 2)])).toMatchObject({ changed: 1 });
    const text = await fs.readFile(inWiki('Plan_.md'), 'utf8');
    expect(parseSourceFrontmatter(text)).toMatchObject({
      title: 'Plan*',
      source_url: 'https://wiki.example/pages/2',
    });
    expect(await write([plan('Plan*', 2)])).toMatchObject({ changed: 0 });
  });

  describe('a name that an agent takes as its own', () => {
    const files = async () => (await walk(inWiki())).sort();
    const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();

    it('is not given to a page or a folder, at any depth and in any letter case', async () => {
      await write([
        page('CLAUDE.md'),
        page('CLAUDE', 'Child.md'),
        page('Team', 'agents.md'),
        page('Team', 'Context.md'),
        page('.claude', 'rules', 'a.md'),
        page('.Agents', 'b.md'),
        page('.config', 'git', 'c.md'),
        page('Claude code.md'),
        page('.NET', 'd.md'),
      ]);
      expect(await files()).toEqual(
        [
          'CLAUDE.page.md',
          'CLAUDE/Child.md',
          'Team/agents.page.md',
          'Team/Context.page.md',
          '_claude/rules/a.md',
          '_Agents/b.md',
          '_config/git/c.md',
          'Claude code.md',
          '.NET/d.md',
        ].sort(),
      );
      const text = await fs.readFile(inWiki('CLAUDE.page.md'), 'utf8');
      expect(parseSourceFrontmatter(text)).toMatchObject({
        title: 'CLAUDE',
        source_url: 'https://wiki.example/1',
      });
    });

    it('never puts two pages in one file, in whatever order they come', async () => {
      const pages = [
        page('CLAUDE.md'),
        page('claude.PAGE.md'),
        page('.claude', 'x.md'),
        page('_claude', 'x.md'),
      ];
      await write(pages);
      const names = await files();
      expect(names).toEqual(
        [
          'CLAUDE.page-2.md',
          'claude.PAGE.md',
          '_claude/x-2.md',
          '_claude/x.md',
        ].sort(),
      );
      const before = await head();
      expect(await write(pages.reverse())).toMatchObject({
        added: 0,
        changed: 0,
        removed: 0,
      });
      expect(await files()).toEqual(names);
      expect(await head()).toBe(before);
    });

    /** The copy as a Shellie that does not know this writes it. */
    const byAnother = async () => {
      const from = (await files()).find((f) =>
        /^CLAUDE(\.page)?\.md$/.test(f),
      )!;
      await fs.rename(inWiki(from), inWiki('CLAUDE.md'));
      await git.run(dir, ['add', '-A', '--', 'sources/wiki']);
      await git.run(dir, [
        '-c',
        'user.name=Anna',
        '-c',
        'user.email=anna@example.com',
        'commit',
        '-q',
        '-m',
        'Brain: refresh wiki mirror (+1 ~0 -1)',
      ]);
    };

    it('is put right in a copy that has it, and not each time a colleague’s Shellie brings it back', async () => {
      const at = new Date();
      const later = (hours: number) => () =>
        new Date(at.getTime() + hours * 3600_000);
      const refresh = (hours: number, text = 'Text\n') =>
        write([{ ...page('CLAUDE.md'), text }], {}, later(hours));
      // As it was before: the name was never put right.
      await fs.mkdir(inWiki(), { recursive: true });
      await write([page('Other.md')]);
      await fs.rename(inWiki('Other.md'), inWiki('CLAUDE.md'));
      await byAnother();
      expect(await refresh(1)).toMatchObject({ added: 1, removed: 1 });
      expect(await files()).toEqual(['CLAUDE.page.md']);

      await byAnother();
      const before = await head();
      expect(await refresh(2)).toMatchObject({ added: 0, removed: 0 });
      expect(await head()).toBe(before);
      // A page that changed is a commit anyway.
      await refresh(3, 'New\n');
      expect(await files()).toEqual(['CLAUDE.page.md']);

      await byAnother();
      expect(await refresh(4, 'New\n')).toMatchObject({ added: 0 });
      await refresh(26, 'New\n');
      expect(await files()).toEqual(['CLAUDE.page.md']);
    });
  });

  it('lets git handle long paths on Windows', async () => {
    const calls: string[][] = [];
    const run = git.run.bind(git);
    const spy = vi.spyOn(git, 'run').mockImplementation((cwd, args, o) => {
      calls.push(args);
      return run(cwd, args, o);
    });
    await write([page('Guide.md')]);
    spy.mockRestore();
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls)
      expect(args.slice(0, 2)).toEqual(['-c', 'core.longpaths=true']);
  });
});
