import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeCrypto } from '../../test-helpers/fakeCrypto';
import { SiteStore, normalizeSiteUrl } from './SiteStore';

describe('normalizeSiteUrl', () => {
  it.each([
    ['acme.atlassian.net', 'https://acme.atlassian.net'],
    [
      ' https://ACME.atlassian.net/wiki/spaces/X ',
      'https://acme.atlassian.net',
    ],
  ])('reads %s', (input, site) => {
    expect(normalizeSiteUrl(input)).toBe(site);
  });

  it.each([
    '',
    'http://acme.atlassian.net',
    'https://acme.atlassian.net.evil.com',
    'https://atlassian.net',
    'https://a.b.atlassian.net',
    'https://me@acme.atlassian.net',
    'https://acme.atlassian.net:8443',
    'https://evil.com/acme.atlassian.net',
  ])('refuses "%s"', (input) => {
    expect(() => normalizeSiteUrl(input)).toThrow(/atlassian\.net/);
  });
});

const acme = {
  siteUrl: 'https://acme.atlassian.net',
  email: 'anna@acme.example',
  token: 'ATATT-secret-1234',
  apiBase: 'https://acme.atlassian.net',
};

async function make(crypto = fakeCrypto()) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-confluence-'));
  const file = path.join(dir, 'confluence.json');
  const store = new SiteStore(file, crypto);
  await store.load();
  return { file, store };
}

describe('SiteStore', () => {
  it('keeps a sign-in across a restart with its token encrypted', async () => {
    const { file, store } = await make();
    expect(await store.get(acme.siteUrl)).toBeNull();
    await store.set(acme);
    expect(readFileSync(file, 'utf8')).not.toContain(acme.token);
    const again = new SiteStore(file, fakeCrypto());
    await again.load();
    expect(await again.get(acme.siteUrl)).toEqual(acme);
  });

  it('lists sites without their tokens', async () => {
    const { store } = await make();
    await store.set(acme);
    expect(store.signedInAt(acme.siteUrl)).toEqual(expect.any(String));
    expect(store.signedInAt('https://none.atlassian.net')).toBeNull();
    expect(store.list()).toEqual([
      { siteUrl: acme.siteUrl, email: acme.email },
    ]);
  });

  it('keeps one sign-in per site', async () => {
    const { store } = await make();
    await store.set(acme);
    await store.set({ ...acme, email: 'bob@acme.example', token: 'other' });
    expect(store.list()).toHaveLength(1);
    expect((await store.get(acme.siteUrl))?.token).toBe('other');
  });

  it('forgets a removed site and leaves the others', async () => {
    const { store } = await make();
    const beta = { ...acme, siteUrl: 'https://beta.atlassian.net' };
    await store.set(acme);
    await store.set(beta);
    await store.remove(acme.siteUrl);
    expect(await store.get(acme.siteUrl)).toBeNull();
    expect(await store.get(beta.siteUrl)).toEqual(beta);
  });

  it('gives no sign-in when the token cannot be read', async () => {
    const { store } = await make({
      ...fakeCrypto(),
      decrypt: async () => {
        throw new Error('locked');
      },
    });
    await store.set(acme);
    expect(await store.get(acme.siteUrl)).toBeNull();
  });

  it('refuses to store a token when encryption is unavailable', async () => {
    const { file, store } = await make(fakeCrypto(false));
    await expect(store.set(acme)).rejects.toThrow(/encryption/i);
    expect(existsSync(file)).toBe(false);
  });
});
