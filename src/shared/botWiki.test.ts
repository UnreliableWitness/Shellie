import { describe, expect, it } from 'vitest';
import { applyWikiChange, mergedMark, mergedMarks, wikiPath } from './botWiki';
import { checkBlocks } from './bots';

const PAGE = '# Uploads\n\nAn upload is tried twice.\n\nSee also: retries.\n';

describe('a change to a wiki page', () => {
  it('replaces a passage that is on the page once, and leaves the rest', () => {
    expect(
      applyWikiChange(PAGE, {
        kind: 'replace',
        find: 'An upload is tried twice.',
        text: 'An upload is tried three times.',
      }),
    ).toEqual({
      ok: true,
      content:
        '# Uploads\n\nAn upload is tried three times.\n\nSee also: retries.\n',
    });
  });

  it('is refused when the passage is gone, there twice, or the same as before', () => {
    const why = (find: string, text = 'x', content: string | null = PAGE) => {
      const r = applyWikiChange(content, { kind: 'replace', find, text });
      return r.ok ? null : r.why;
    };
    expect(why('An upload is tried once.')).toMatch(/not on the page/);
    expect(why('retries', 'x', `${PAGE}retries\n`)).toMatch(/more than once/);
    expect(why('twice', 'twice')).toMatch(/changes nothing/);
    expect(why('twice', '  ')).toMatch(/empty/);
    expect(why('', 'x')).toMatch(/no passage/);
    expect(why('twice', 'x', null)).toMatch(/no such page/);
  });

  it('puts a $ of the new text in as it is, and reads Windows line ends as plain ones', () => {
    expect(
      applyWikiChange('Costs: a\r\nlot.\r\n', {
        kind: 'replace',
        find: 'a\nlot.',
        text: "$1 and $& and $'",
      }),
    ).toEqual({ ok: true, content: "Costs: $1 and $& and $'\n" });
  });

  it('adds a passage at the end, and makes a page only where none is', () => {
    expect(
      applyWikiChange('One.\n\n\n', {
        kind: 'append',
        find: null,
        text: 'Two.',
      }),
    ).toEqual({ ok: true, content: 'One.\n\nTwo.\n' });
    expect(
      applyWikiChange(null, { kind: 'new', find: null, text: '# New\n' }),
    ).toEqual({ ok: true, content: '# New\n' });
    expect(
      applyWikiChange(PAGE, { kind: 'new', find: null, text: '# New' }).ok,
    ).toBe(false);
    expect(
      applyWikiChange(null, { kind: 'append', find: null, text: 'Two.' }).ok,
    ).toBe(false);
  });
});

describe('a wiki page path', () => {
  it('is tidied to how Azure DevOps has it, or refused', () => {
    expect(wikiPath('Setup/Local run/')).toBe('/Setup/Local run');
    expect(wikiPath('/Setup//Local run')).toBe('/Setup/Local run');
    for (const bad of ['', '/', '/a/../b', '/a/./b', '/what?', '/a#b', '/a:b'])
      expect(wikiPath(bad)).toBeNull();
  });
});

describe('the mark on a merged pull request', () => {
  it('is a ref under the bot, found by its prefix', () => {
    expect(mergedMark('wiki-keeper', 8)).toBe(
      'refs/shellie/bots/wiki-keeper/pr-8',
    );
    expect(
      mergedMark('wiki-keeper', 8)
        .replace(/^refs\//, '')
        .startsWith(mergedMarks('wiki-keeper')),
    ).toBe(true);
  });
});

describe('the blocks of a bot that starts on a merged pull request', () => {
  const raw = (over: object = {}) => ({
    starts: 'merged-pull-request',
    reads: ['pull-requests', 'wiki', 'repos'],
    writes: ['wiki'],
    tags: [],
    creature: 'crab',
    ...over,
  });
  it('reads the pull request and the wiki, and writes the wiki and nothing else', () => {
    expect(checkBlocks('wiki-keeper', raw()).ok).toBe(true);
    expect(checkBlocks('wiki-keeper', raw({ reads: ['wiki'] })).ok).toBe(false);
    expect(
      checkBlocks('wiki-keeper', raw({ reads: ['pull-requests'] })).ok,
    ).toBe(false);
    expect(
      checkBlocks('wiki-keeper', raw({ writes: ['wiki', 'pr-comment'] })).ok,
    ).toBe(false);
    expect(
      checkBlocks(
        'wiki-keeper',
        raw({ reads: ['pull-requests', 'wiki', 'build-log'] }),
      ).ok,
    ).toBe(false);
  });
  it('no other bot reads or changes the wiki', () => {
    const item = {
      starts: 'closed-work-item',
      reads: ['work-items'],
      writes: ['comment'],
      tags: [],
      creature: 'crab',
    };
    expect(checkBlocks('x', item).ok).toBe(true);
    expect(
      checkBlocks('x', { ...item, reads: ['work-items', 'wiki'] }).ok,
    ).toBe(false);
    expect(checkBlocks('x', { ...item, writes: ['comment', 'wiki'] }).ok).toBe(
      false,
    );
  });
});
