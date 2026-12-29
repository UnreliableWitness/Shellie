import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pathExists } from '../../fsRetry';
import { GitClient } from '../../services/GitClient';
import { scaffoldCopy } from '../../test-helpers/brainTemplate';
import { walk, writeWikiCopy } from '../wikiCopy';
import { ConfluenceClient, connectSite } from './ConfluenceClient';
import type { ConfluenceWiki } from '../../../shared/brain';
import { readConfluence } from './read';
import { normalizeSiteUrl } from './SiteStore';

/**
 * The reader against a real Confluence site, with the space made by `tools/confluence/seed-test-space.mjs`. Never
 * part of the suite; `tools/confluence/README.md` says how to run it. It only reads, and never prints the token.
 */
const {
  SHELLIE_REAL_CONFLUENCE_SITE: SITE = '',
  SHELLIE_REAL_CONFLUENCE_EMAIL: EMAIL = '',
  SHELLIE_REAL_CONFLUENCE_TOKEN: TOKEN = '',
  /** A folder that gets the copy, to read it. */
  SHELLIE_REAL_CONFLUENCE_OUT: OUT = '',
} = process.env;

describe.skipIf(!SITE || !EMAIL || !TOKEN)('a real Confluence site', () => {
  const git = new GitClient();
  let tmp: string;
  let brain: string;
  let refresh: () => ReturnType<typeof writeWikiCopy>;

  beforeAll(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-confluence-real-'));
    brain = path.join(tmp, 'brain');
    await scaffoldCopy(git, brain, 'Real');
    const signIn = await connectSite({
      siteUrl: normalizeSiteUrl(SITE),
      email: EMAIL,
      token: TOKEN,
    });
    console.log(`connected through ${new URL(signIn.apiBase).host}`);
    const client = new ConfluenceClient(signIn);
    const space = (await client.spaces()).find((s) => s.key === 'SHELLIETEST');
    if (!space) throw new Error('Run tools/confluence/seed-test-space.mjs');
    const choice: ConfluenceWiki = {
      kind: 'confluence',
      siteUrl: signIn.siteUrl,
      spaceId: space.id,
      spaceKey: space.key,
      spaceName: space.name,
      rootPageId: null,
      rootTitle: null,
    };
    refresh = async () =>
      writeWikiCopy(
        git,
        brain,
        await readConfluence({
          client,
          choice,
          copyDir: path.join(brain, 'sources', 'wiki'),
          pictureCache: path.join(brain, '.mirror', 'confluence'),
        }),
        () => new Date(),
      );
  });
  afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

  it('copies the test space, without what is restricted', async () => {
    const first = await refresh();
    expect(first).toMatchObject({ leftOut: 2, attachments: 1, removed: 0 });
    expect(first.warnings).toBeUndefined();

    const wiki = path.join(brain, 'sources', 'wiki');
    if (OUT) await fs.cp(wiki, OUT, { recursive: true });
    const files = await walk(wiki);
    expect(files).toHaveLength(first.pages);
    for (const rel of files) {
      const text = await fs.readFile(path.join(wiki, rel), 'utf8');
      expect(text).not.toMatch(/Only for me|Inherits the restriction/);
      expect(text, rel).not.toMatch(/<\/?(ac|ri):/);
      for (const m of text.matchAll(/\]\((?:<([^>]+)>|([^)\s]+))\)/g)) {
        const to = m[1] ?? m[2];
        if (/^https?:/.test(to)) continue;
        const target = path.join(wiki, path.dirname(rel), to);
        expect(await pathExists(target), `${rel} links ${to}`).toBe(true);
      }
    }
    const [picture] = await fs.readdir(path.join(wiki, '.attachments'));
    expect(
      (await fs.readFile(path.join(wiki, '.attachments', picture))).equals(
        await fs.readFile('tools/confluence/angler.png'),
      ),
    ).toBe(true);

    expect(await refresh()).toMatchObject({
      added: 0,
      changed: 0,
      removed: 0,
      attachments: 0,
    });
  }, 60_000);
});
