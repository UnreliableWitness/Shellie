import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { githubApi, GithubSignInStore } from './githubSignIn';

const crypto = {
  available: async () => true,
  encrypt: async (plain: string) => Buffer.from(`enc:${plain}`),
  decrypt: async (c: Buffer) => c.toString().replace(/^enc:/, ''),
};

describe('GithubSignInStore', () => {
  let root: string;
  let file: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-github-'));
    file = path.join(root, 'github-sign-in.json');
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it("keeps the machine's sign-in encrypted", async () => {
    const store = new GithubSignInStore(file, crypto);
    await store.load();
    expect(store.user()).toBeNull();
    expect(await store.token()).toBeNull();
    await store.set('maxime-x', 'gho_secret');
    expect(await fs.readFile(file, 'utf8')).not.toContain('gho_secret');
    const again = new GithubSignInStore(file, crypto);
    await again.load();
    expect(again.user()).toBe('maxime-x');
    expect(await again.token()).toBe('gho_secret');
  });

  it('forgets it', async () => {
    const store = new GithubSignInStore(file, crypto);
    await store.load();
    await store.set('maxime-x', 'gho_secret');
    await store.clear();
    expect(store.user()).toBeNull();
    expect(await store.token()).toBeNull();
  });

  it('writes nothing when the token cannot be encrypted', async () => {
    const store = new GithubSignInStore(file, {
      ...crypto,
      available: async () => false,
    });
    await store.load();
    await expect(store.set('maxime-x', 'gho_secret')).rejects.toThrow(
      /encryption is not available/,
    );
    expect(store.user()).toBeNull();
    expect(await fs.readFile(file, 'utf8').catch(() => '')).not.toContain(
      'gho_secret',
    );
  });
});

type Reply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

/** A GitHub API answering by "METHOD path" (query dropped). */
function api(routes: Record<string, Reply | Error>) {
  const calls: { key: string; auth: string | null }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const key = `${init?.method ?? 'GET'} ${u.pathname}`;
    calls.push({
      key,
      auth: new Headers(init?.headers).get('authorization'),
    });
    const r = routes[key];
    if (!r) throw new Error(`unexpected call ${key}`);
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: r.headers,
    });
  }) as unknown as typeof fetch;
  return { api: githubApi(fetchFn), calls };
}

const repo = { owner: 'acme', name: 'brain' };
const REPO = 'GET /repos/acme/brain';
const INVITES = 'GET /user/repository_invitations';

describe('githubApi', () => {
  it('names the signed-in account, with the token as a bearer', async () => {
    const g = api({
      'GET /user': { status: 200, body: { login: 'maxime-x' } },
    });
    expect(await g.api.login('gho_1')).toBe('maxime-x');
    expect(g.calls[0].auth).toBe('Bearer gho_1');
  });

  it('gives no account for a token GitHub no longer takes', async () => {
    const g = api({ 'GET /user': { status: 401 } });
    expect(await g.api.login('gho_1')).toBeNull();
  });

  it('ok: the account can push', async () => {
    const g = api({
      [REPO]: { status: 200, body: { permissions: { push: true } } },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'ok' });
  });

  it('readOnly: the account sees the repo but cannot push', async () => {
    const g = api({
      [REPO]: {
        status: 200,
        body: { permissions: { pull: true, push: false } },
      },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'readOnly' });
  });

  it('matches an invitation whatever the letter case', async () => {
    const g = api({
      [REPO]: { status: 404 },
      [INVITES]: {
        status: 200,
        body: [
          {
            id: 7,
            repository: { full_name: 'other/repo' },
            inviter: { login: 'x' },
          },
          {
            id: 42,
            repository: { full_name: 'Acme/Brain' },
            inviter: { login: 'dries' },
          },
        ],
      },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({
      kind: 'invited',
      invitationId: 42,
      inviter: 'dries',
    });
  });

  it('noAccess: not found and no invitation', async () => {
    const g = api({
      [REPO]: { status: 404 },
      [INVITES]: { status: 200, body: [] },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'noAccess' });
  });

  it('noAccess when the invitations cannot be listed', async () => {
    const g = api({ [REPO]: { status: 404 }, [INVITES]: { status: 403 } });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'noAccess' });
  });

  it("sso: the organization's single sign-on is not authorized", async () => {
    const g = api({
      [REPO]: {
        status: 403,
        headers: {
          'x-github-sso':
            'required; url=https://github.com/orgs/acme/sso?authorization_request=abc',
        },
      },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({
      kind: 'sso',
      url: 'https://github.com/orgs/acme/sso?authorization_request=abc',
    });
  });

  it('failed: the rate limit is used up', async () => {
    const g = api({
      [REPO]: {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
        body: { message: 'API rate limit exceeded' },
      },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({
      kind: 'failed',
      message:
        'GitHub is not answering just now (too many requests). Try again in a few minutes.',
    });
  });

  it('appRestricted: the organization lets no third-party app in', async () => {
    const g = api({
      [REPO]: {
        status: 403,
        body: {
          message:
            'Although you appear to have the correct authorization credentials, the `acme` organization has enabled OAuth App access restrictions',
        },
      },
    });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'appRestricted' });
  });

  it('noAccess: any other refusal', async () => {
    const g = api({ [REPO]: { status: 403, body: { message: 'Forbidden' } } });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'noAccess' });
  });

  it('signedOut: GitHub no longer takes the token', async () => {
    const g = api({ [REPO]: { status: 401 } });
    expect(await g.api.diagnose('t', repo)).toEqual({ kind: 'signedOut' });
  });

  it('failed: GitHub cannot be reached', async () => {
    const g = api({
      [REPO]: new Error('getaddrinfo ENOTFOUND api.github.com'),
    });
    expect(await g.api.diagnose('t', repo)).toEqual({
      kind: 'failed',
      message: "Can't reach GitHub: getaddrinfo ENOTFOUND api.github.com",
    });
  });

  it('accepts an invitation', async () => {
    const g = api({ 'PATCH /user/repository_invitations/42': { status: 204 } });
    await g.api.accept('t', 42);
    expect(g.calls[0].key).toBe('PATCH /user/repository_invitations/42');
  });

  it('says so when an invitation cannot be accepted', async () => {
    const g = api({ 'PATCH /user/repository_invitations/42': { status: 404 } });
    await expect(g.api.accept('t', 42)).rejects.toThrow(
      /could not be accepted/,
    );
  });
});
