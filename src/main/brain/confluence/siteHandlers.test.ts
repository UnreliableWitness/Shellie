import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeCrypto } from '../../test-helpers/fakeCrypto';
import { SITE, fakeConfluence, json, type FakeSite } from './fakeConfluence';
import { SiteStore } from './SiteStore';
import { createSiteHandlers } from './siteHandlers';

let dir: string;
let sites: SiteStore;
let told: string[];
let remembered: string[];
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-sites-'));
  sites = new SiteStore(path.join(dir, 'sites.json'), fakeCrypto());
  told = [];
  remembered = [];
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

function make(over: Partial<FakeSite> = {}) {
  const fake = fakeConfluence(over);
  const h = createSiteHandlers({
    sites,
    fetchImpl: fake.fetch,
    wait: async () => {},
    changed: (siteUrl) => told.push(siteUrl),
    remember: (v) => remembered.push(...v),
  });
  return { ...fake, h };
}
const input = {
  siteUrl: 'acme.atlassian.net/wiki',
  email: ' ann@acme.example ',
  token: ' secret-token ',
};
const here = { siteUrl: SITE, email: 'ann@acme.example' };

describe('connecting a Confluence site', () => {
  it('keeps the sign-in that worked, and answers without the token', async () => {
    const { h } = make();
    expect(await h['confluence:sites']()).toEqual([]);
    expect(await h['confluence:connect'](input)).toEqual(here);
    expect(await sites.get(SITE)).toMatchObject({
      ...here,
      token: 'secret-token',
    });
    expect(await h['confluence:sites']()).toEqual([here]);
    expect(told).toEqual([SITE]);
    expect(remembered).toEqual(['acme', 'ann@acme.example']);
    await h['confluence:signOut'](SITE);
    expect(await h['confluence:sites']()).toEqual([]);
    expect(told).toEqual([SITE, SITE]);
  });

  it('keeps nothing of a sign-in that is refused, nor the one before it', async () => {
    await make().h['confluence:connect'](input);
    const { h } = make({
      before: (url) =>
        url.pathname.startsWith('/_edge') ? undefined : json({}, 401),
    });
    const e = await h['confluence:connect']({ ...input, token: 'wrong' }).catch(
      (x: unknown) => x,
    );
    expect(String(e)).toContain('did not accept the sign-in');
    expect(String(e)).not.toContain('wrong');
    expect((await sites.get(SITE))?.token).toBe('secret-token');
  });

  it('says that a token no longer works when it lists spaces or pages', async () => {
    await make().h['confluence:connect'](input);
    const { h } = make({ token: 'another', open: true });
    await expect(h['confluence:spaces'](SITE)).rejects.toThrow(
      'did not accept the sign-in',
    );
    await expect(h['confluence:pages'](SITE, '1')).rejects.toThrow(
      'did not accept the sign-in',
    );
  });

  it('asks nothing of an address that is not a Confluence site, or without an email and token', async () => {
    const { h, requests } = make();
    for (const bad of [
      { ...input, siteUrl: 'https://evil.example' },
      { ...input, email: ' ' },
      { ...input, token: '' },
    ])
      await expect(h['confluence:connect'](bad)).rejects.toThrow(/Enter/);
    expect(requests).toEqual([]);
  });
});

describe('what a site holds', () => {
  it('lists spaces by name', async () => {
    const { h } = make({
      spaces: [
        { id: '2', key: 'OPS', name: 'Operations' },
        { id: '1', key: 'HB', name: 'Handbook' },
      ],
    });
    await h['confluence:connect'](input);
    expect((await h['confluence:spaces'](SITE)).map((s) => s.name)).toEqual([
      'Handbook',
      'Operations',
    ]);
  });

  it('lists the titles of a space as a tree, without the text of the pages', async () => {
    const { h, requests } = make({
      pages: [
        { id: '12', title: 'API', parentId: '11' },
        { id: '14', title: 'Zebra' },
        { id: '11', title: 'Architecture', parentId: '10' },
        { id: '10', title: 'Handbook' },
        // Under a folder, which is not a page to start at.
        { id: '13', title: 'Guide', parentId: '20', parentType: 'folder' },
        // Parents that go round never end the list, and lose no page.
        { id: '15', title: 'A', parentId: '16' },
        { id: '16', title: 'B', parentId: '15' },
      ],
    });
    await h['confluence:connect'](input);
    requests.length = 0;
    expect(await h['confluence:pages'](SITE, '1')).toEqual([
      { id: '13', title: 'Guide', depth: 0 },
      { id: '10', title: 'Handbook', depth: 0 },
      { id: '11', title: 'Architecture', depth: 1 },
      { id: '12', title: 'API', depth: 2 },
      { id: '14', title: 'Zebra', depth: 0 },
      { id: '15', title: 'A', depth: 0 },
      { id: '16', title: 'B', depth: 1 },
    ]);
    expect(requests.every((r) => !r.url.includes('body-format'))).toBe(true);
  });

  it('says to connect first when nobody is signed in', async () => {
    const { h } = make();
    await expect(h['confluence:spaces'](SITE)).rejects.toThrow(
      'Connect acme.atlassian.net first',
    );
  });
});
