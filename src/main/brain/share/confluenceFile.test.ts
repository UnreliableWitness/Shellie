import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrainWiki, ConfluenceWiki } from '../../../shared/brain';
import type { SharedFacts } from '../../../shared/brainShare';
import {
  CONFLUENCE_FILE,
  mergeConfluenceFile,
  readConfluenceFile,
  sharedWiki,
  writeConfluenceFile,
  type ConfluenceFile,
} from './confluenceFile';

const space: ConfluenceWiki = {
  kind: 'confluence',
  siteUrl: 'https://acme.atlassian.net',
  spaceId: '1',
  spaceKey: 'HB',
  spaceName: 'Handbook',
  rootPageId: null,
  rootTitle: null,
};
const wiki: BrainWiki = {
  wikiId: 'w',
  wikiName: 'w',
  type: 'projectWiki',
  repositoryId: 'r',
  gitUrl: 'https://dev.azure.com/o/p/_git/p.wiki',
  version: 'wikiMaster',
  mappedPath: '/',
  rootPath: '/',
};
const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const shared = (w: BrainWiki | null, at: string): SharedFacts => ({
  format: 1,
  wiki: w,
  lastRefreshAt: null,
  lastDigestAt: null,
  templatesVersion: 1,
  updatedAt: {
    wiki: at,
    lastRefreshAt: at,
    lastDigestAt: at,
    templatesVersion: at,
  },
});
const file = (
  confluence: ConfluenceWiki | null,
  at: string,
): ConfluenceFile => ({ format: 1, confluence, at });

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-confluence-file-'));
  await fs.mkdir(path.join(dir, 'brain'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('brain/confluence.json', () => {
  it('keeps the choice and when it was made', async () => {
    expect(await readConfluenceFile(dir)).toBeNull();
    await writeConfluenceFile(dir, space, new Date(T1));
    expect(await readConfluenceFile(dir)).toEqual(file(space, T1));
    await writeConfluenceFile(dir, null, new Date(T2));
    expect(await readConfluenceFile(dir)).toEqual(file(null, T2));
  });

  it('reads one it does not understand as none', async () => {
    for (const text of ['{ broken', '{"format":2}'])
      await fs
        .writeFile(path.join(dir, CONFLUENCE_FILE), text)
        .then(async () => expect(await readConfluenceFile(dir)).toBeNull());
  });

  it('the later choice wins a merge, theirs on a tie', () => {
    const other = { ...space, spaceName: 'Operations' };
    expect(mergeConfluenceFile(file(space, T2), file(other, T1))).toEqual(
      file(space, T2),
    );
    expect(mergeConfluenceFile(file(space, T1), file(other, T1))).toEqual(
      file(other, T1),
    );
    expect(mergeConfluenceFile({ format: 2 }, file(other, T1))).toEqual(
      file(other, T1),
    );
    expect(mergeConfluenceFile(file(space, T1), 'broken')).toEqual(
      file(space, T1),
    );
  });
});

describe('sharedWiki', () => {
  const none = { wiki: null, confluence: null };
  it('is the later of the two choices', () => {
    expect(sharedWiki(null, null)).toEqual(none);
    expect(sharedWiki(null, file(space, T1))).toEqual({
      wiki: null,
      confluence: space,
    });
    expect(sharedWiki(shared(wiki, T2), file(space, T1))).toEqual({
      wiki,
      confluence: null,
    });
    for (const at of [T1, T2])
      expect(sharedWiki(shared(wiki, T1), file(space, at))).toEqual({
        wiki: null,
        confluence: space,
      });
  });
  it('is the Azure DevOps wiki when the file names none', () => {
    expect(sharedWiki(shared(wiki, T1), file(null, T2)).wiki).toEqual(wiki);
    expect(sharedWiki(shared(wiki, T1), null).wiki).toEqual(wiki);
  });
});
