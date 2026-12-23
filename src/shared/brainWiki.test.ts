import { describe, expect, it } from 'vitest';
import { BrainSchema, type BrainWiki, type ConfluenceWiki } from './brain';
import { followsWiki, isConfluence, wikiLabel } from './brainWiki';

const azure = (rootPath: string): BrainWiki => ({
  wikiId: 'w',
  wikiName: 'Webshop.wiki',
  type: 'projectWiki',
  repositoryId: 'r',
  gitUrl: 'https://dev.azure.com/o/p/_git/p.wiki',
  version: 'wikiMaster',
  mappedPath: '/',
  rootPath,
});
const space: ConfluenceWiki = {
  kind: 'confluence',
  siteUrl: 'https://acme.atlassian.net',
  spaceId: '1',
  spaceKey: 'HB',
  spaceName: 'Handbook',
  rootPageId: null,
  rootTitle: null,
};
const page = { ...space, rootPageId: '7', rootTitle: 'Architecture' };
const record = {
  id: 'b',
  name: 'B',
  connectionId: 'c',
  project: 'p',
  path: '/x',
  createdAt: 't',
};

describe('wikiLabel', () => {
  it('names the wiki and where it starts, whichever kind it is', () => {
    expect(wikiLabel({ wiki: azure('/'), confluence: null })).toEqual({
      source: 'Azure DevOps wiki',
      name: 'Webshop.wiki',
      start: null,
    });
    expect(wikiLabel({ wiki: azure('/A/B'), confluence: null })?.start).toBe(
      '/A/B',
    );
    expect(wikiLabel({ wiki: null, confluence: space })).toEqual({
      source: 'Confluence',
      name: 'Handbook',
      start: null,
    });
    expect(wikiLabel({ wiki: null, confluence: page })?.start).toBe(
      'Architecture',
    );
    expect(wikiLabel({ wiki: null, confluence: null })).toBeNull();
  });
});

describe('a brain that follows Confluence', () => {
  it('follows a wiki, as one with an Azure DevOps wiki does', () => {
    expect(followsWiki({ wiki: null, confluence: space })).toBe(true);
    expect(followsWiki({ wiki: azure('/'), confluence: null })).toBe(true);
    expect(followsWiki({ wiki: null, confluence: null })).toBe(false);
    expect(isConfluence(space)).toBe(true);
    expect(isConfluence(azure('/'))).toBe(false);
  });

  it('reads a record without the field, and one it cannot understand, as none', () => {
    expect(BrainSchema.parse(record).confluence).toBeNull();
    const odd = BrainSchema.parse({
      ...record,
      confluence: { ...space, siteUrl: 'https://evil.example' },
    });
    expect(odd.confluence).toBeNull();
    expect(odd.name).toBe('B');
  });

  it('does not stop the last release from reading the record', () => {
    const before = BrainSchema.omit({ confluence: true });
    const r = before.safeParse({ ...record, wiki: null, confluence: space });
    expect(r.success).toBe(true);
    expect(r.data?.wiki).toBeNull();
  });
});
