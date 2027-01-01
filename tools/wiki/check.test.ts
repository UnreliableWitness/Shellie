import { describe, expect, it } from 'vitest';
import { checkWiki, readWiki } from './check.mjs';

const pages = (over: Record<string, string> = {}) => ({
  _Sidebar: '- [Home](Home)\n- [Tasks](Tasks)',
  Home: 'See [tasks](Tasks#start-a-task).',
  Tasks: '## Start a task\n\nPress **Start**.',
  ...over,
});
const none = () => false;

describe('the wiki check', () => {
  it('finds nothing wrong with pages that link to each other', () => {
    expect(checkWiki(pages(), none)).toEqual([]);
  });

  it('names a link to a page or heading that is not there', () => {
    expect(
      checkWiki(pages({ Home: '[a](Gone) [b](Tasks#gone) [c](#nope)' }), none),
    ).toEqual([
      'Home: no page Gone',
      'Home: no heading #gone on Tasks',
      'Home: no heading #nope on Home',
    ]);
  });

  it('names a file of this repository that is not there, and leaves other sites alone', () => {
    const at = 'https://github.com/UnreliableWitness/Shellie';
    const raw = 'https://raw.githubusercontent.com/UnreliableWitness/Shellie';
    expect(
      checkWiki(
        pages({
          Home: `[a](${at}/blob/main/docs/a.md) ![b](${raw}/main/docs/b.png) [c](${at}/issues) [d](https://example.com/x)`,
        }),
        (path) => path === 'docs/a.md',
      ),
    ).toEqual(['Home: no file docs/b.png']);
  });

  it('names a page that the sidebar leaves out', () => {
    expect(checkWiki(pages({ Lost: 'x' }), none)).toEqual([
      '_Sidebar: Lost is missing',
    ]);
  });

  it('reads no links in code', () => {
    expect(
      checkWiki(pages({ Home: '```\n[a](Gone)\n```\nand `[b](Gone)`' }), none),
    ).toEqual([]);
  });

  it('finds nothing wrong with the real pages', () => {
    const { pages: real, exists } = readWiki();
    expect(Object.keys(real).length).toBeGreaterThan(40);
    expect(checkWiki(real, exists)).toEqual([]);
  });
});
