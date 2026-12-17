import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubSignInState, RepoProblem } from '../../../shared/githubApp';
import type { FlowEnd } from '../../github/deviceFlow';
import {
  createGithubSignIn,
  githubApi,
  GithubSignInStore,
  joinGithubInfo,
  signInEnded,
} from './githubSignIn';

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
    await store.set('anna-x', 'gho_secret');
    expect(await fs.readFile(file, 'utf8')).not.toContain('gho_secret');
    const again = new GithubSignInStore(file, crypto);
    await again.load();
    expect(again.user()).toBe('anna-x');
    expect(await again.token()).toBe('gho_secret');
  });

  it('forgets it', async () => {
    const store = new GithubSignInStore(file, crypto);
    await store.load();
    await store.set('anna-x', 'gho_secret');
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
    await expect(store.set('anna-x', 'gho_secret')).rejects.toThrow(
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
      'GET /user': { status: 200, body: { login: 'anna-x' } },
    });
    expect(await g.api.login('gho_1')).toBe('anna-x');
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

/** A store in memory, and an API that answers `diagnose` with `problem`. */
function signedIn(user: string | null, problem: RepoProblem = { kind: 'ok' }) {
  let u = user;
  const asked: string[] = [];
  return {
    asked,
    gh: {
      store: {
        user: () => u,
        token: async () => (u ? 'gho_secret' : null),
        set: async (name: string) => void (u = name),
        clear: async () => void (u = null),
      },
      api: {
        login: async () => 'anna-x' as string | null,
        diagnose: async (token: string) => {
          asked.push(token);
          return problem;
        },
        accept: vi.fn(async () => undefined),
      },
    },
  };
}

describe('joinGithubInfo', () => {
  const nothingOpens = () => ({ needsToken: true as const, tried: [] });

  it('offers the sign-in when nobody is signed in', async () => {
    const s = signedIn(null);
    expect(await joinGithubInfo(s.gh, repo, nothingOpens())).toEqual({
      repo: 'acme/brain',
      user: null,
    });
    expect(s.asked).toEqual([]);
  });

  it('a stored account without access is named with noAccess', async () => {
    const s = signedIn('anna-x', { kind: 'noAccess' });
    expect(await joinGithubInfo(s.gh, repo, nothingOpens())).toEqual({
      repo: 'acme/brain',
      user: 'anna-x',
      problem: { kind: 'noAccess' },
    });
  });

  it('a waiting invitation is on the preview', async () => {
    const invited = {
      kind: 'invited',
      invitationId: 42,
      inviter: 'dries',
    } as const;
    const s = signedIn('anna-x', invited);
    expect(await joinGithubInfo(s.gh, repo, nothingOpens())).toEqual({
      repo: 'acme/brain',
      user: 'anna-x',
      problem: invited,
    });
  });

  it('a dead sign-in is cleared and the button comes back', async () => {
    const s = signedIn('anna-x', { kind: 'signedOut' });
    expect(await joinGithubInfo(s.gh, repo, nothingOpens())).toEqual({
      repo: 'acme/brain',
      user: null,
    });
    expect(s.gh.store.user()).toBeNull();
  });

  it('says so when GitHub lets the account in and git still does not', async () => {
    const s = signedIn('anna-x', { kind: 'ok' });
    const got = await joinGithubInfo(s.gh, repo, nothingOpens());
    expect(got?.problem).toMatchObject({ kind: 'failed' });
  });

  it('a read-only account does not reach Join', async () => {
    const s = signedIn('anna-x', { kind: 'readOnly' });
    expect(
      await joinGithubInfo(s.gh, repo, {
        signIn: { kind: 'shellie', user: 'anna-x' },
      }),
    ).toEqual({
      repo: 'acme/brain',
      user: 'anna-x',
      problem: { kind: 'readOnly' },
    });
  });

  it('an account that can push goes on to Join, named', async () => {
    const s = signedIn('anna-x', { kind: 'ok' });
    expect(
      await joinGithubInfo(s.gh, repo, {
        signIn: { kind: 'shellie', user: 'anna-x' },
      }),
    ).toEqual({ repo: 'acme/brain', user: 'anna-x' });
  });

  it('a check that could not run does not stop a join git can do', async () => {
    const s = signedIn('anna-x', { kind: 'failed', message: 'offline' });
    expect(
      await joinGithubInfo(s.gh, repo, {
        signIn: { kind: 'shellie', user: 'anna-x' },
      }),
    ).toEqual({ repo: 'acme/brain', user: 'anna-x' });
  });

  it('says nothing when another sign-in opens the repo', async () => {
    const s = signedIn('anna-x');
    expect(await joinGithubInfo(s.gh, repo, { signIn: null })).toBeNull();
    expect(
      await joinGithubInfo(s.gh, repo, {
        signIn: { kind: 'gh', user: 'work' },
      }),
    ).toBeNull();
    expect(s.asked).toEqual([]);
  });
});

describe('createGithubSignIn', () => {
  /** A flow whose end the test decides. */
  function setup(user: string | null = null) {
    const s = signedIn(user);
    const ends: ((e: FlowEnd) => void)[] = [];
    const flow = {
      start: vi.fn(async () => ({
        userCode: 'AB12-CD34',
        verificationUri: 'https://github.com/login/device',
        finished: new Promise<FlowEnd>((r) => ends.push(r)),
      })),
      cancel: vi.fn(),
    };
    const opened: string[] = [];
    const states: GithubSignInState[] = [];
    const events: [string, unknown][] = [];
    const signIn = createGithubSignIn({
      flow,
      store: s.gh.store,
      api: s.gh.api,
      openExternal: async (url) => void opened.push(url),
      broadcast: (st) => states.push(st),
      event: (n, p) => events.push([n, p]),
    });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { s, flow, ends, opened, states, events, signIn, settle };
  }

  it('start opens the page and done follows a token', async () => {
    const t = setup();
    expect(await t.signIn.start()).toEqual({
      userCode: 'AB12-CD34',
      verificationUri: 'https://github.com/login/device',
    });
    expect(t.opened).toEqual(['https://github.com/login/device']);
    t.ends[0]({ token: 'gho_new' });
    await t.settle();
    expect(t.s.gh.store.user()).toBe('anna-x');
    expect(t.states).toEqual([
      {
        state: 'waiting',
        userCode: 'AB12-CD34',
        verificationUri: 'https://github.com/login/device',
      },
      { state: 'done', user: 'anna-x' },
    ]);
    expect(t.events).toEqual([['brain.githubSignIn', { outcome: 'done' }]]);
    expect(JSON.stringify([t.states, t.events])).not.toContain('gho_new');
  });

  it('a cancelled flow saves nothing', async () => {
    const t = setup();
    await t.signIn.start();
    t.signIn.cancel();
    expect(t.flow.cancel).toHaveBeenCalled();
    // The token arrives after the person walked away.
    t.ends[0]({ token: 'gho_late' });
    await t.settle();
    expect(t.s.gh.store.user()).toBeNull();
    expect(t.states.at(-1)).toEqual({ state: 'cancelled' });
    expect(t.events).toEqual([
      ['brain.githubSignIn', { outcome: 'cancelled' }],
    ]);
  });

  it('a cancel while the code is still being asked stops the sign-in', async () => {
    const t = setup();
    let give!: () => void;
    t.flow.start.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          give = () =>
            resolve({
              userCode: 'AB12-CD34',
              verificationUri: 'https://github.com/login/device',
              finished: new Promise<FlowEnd>((r) => t.ends.push(r)),
            });
        }),
    );
    const started = t.signIn.start();
    // The person left the page before GitHub answered with a code.
    t.signIn.cancel();
    give();
    await expect(started).rejects.toThrow(/cancelled/);
    expect(t.flow.cancel).toHaveBeenCalled();
    expect(t.opened).toEqual([]);
    t.ends[0]({ token: 'gho_late' });
    await t.settle();
    expect(t.s.gh.store.user()).toBeNull();
    expect(t.states.some((s) => s.state === 'waiting')).toBe(false);
  });

  it('tells how a flow ended', async () => {
    const t = setup();
    await t.signIn.start();
    t.ends[0]({ state: 'expired' });
    await t.settle();
    expect(t.states.at(-1)).toEqual({ state: 'expired' });
    expect(t.events).toEqual([['brain.githubSignIn', { outcome: 'expired' }]]);
  });

  it('fails with words when the sign-in cannot be saved', async () => {
    const t = setup();
    t.s.gh.store.set = async () => {
      throw new Error('Token encryption is not available on this machine');
    };
    await t.signIn.start();
    t.ends[0]({ token: 'gho_new' });
    await t.settle();
    expect(t.states.at(-1)).toEqual({
      state: 'failed',
      message: 'Token encryption is not available on this machine',
    });
  });

  it('opens the page again only while a flow waits', async () => {
    const t = setup();
    await t.signIn.openPage();
    expect(t.opened).toEqual([]);
    await t.signIn.start();
    await t.signIn.openPage();
    expect(t.opened).toHaveLength(2);
  });

  it('signs out on this machine', async () => {
    const t = setup('anna-x');
    await t.signIn.signOut();
    expect(t.s.gh.store.user()).toBeNull();
  });

  it('accepts an invitation as the signed-in account, and refuses without one', async () => {
    const t = setup('anna-x');
    await t.signIn.acceptInvitation(42);
    expect(t.s.gh.api.accept).toHaveBeenCalledWith('gho_secret', 42);
    await t.signIn.signOut();
    await expect(t.signIn.acceptInvitation(42)).rejects.toThrow(
      /Sign in to GitHub first/,
    );
  });
});

describe('signInEnded', () => {
  const shellie = {
    sharing: { signIn: { kind: 'shellie' as const, user: 'anna-x' } },
  };

  it('cannot tell for a brain signed in another way, and asks nothing', async () => {
    const s = signedIn('anna-x');
    s.gh.api.login = vi.fn(async () => null);
    expect(await signInEnded(s.gh, { sharing: { signIn: null } })).toBeNull();
    expect(
      await signInEnded(s.gh, {
        sharing: { signIn: { kind: 'gh', user: 'work' } },
      }),
    ).toBeNull();
    expect(s.gh.api.login).not.toHaveBeenCalled();
    expect(s.gh.store.user()).toBe('anna-x');
  });

  it('has ended when nobody is signed in, without asking GitHub', async () => {
    const s = signedIn(null);
    s.gh.api.login = vi.fn(async () => 'anna-x');
    expect(await signInEnded(s.gh, shellie)).toBe(true);
    expect(s.gh.api.login).not.toHaveBeenCalled();
  });

  it('has not ended while GitHub still names the account', async () => {
    const s = signedIn('anna-x');
    expect(await signInEnded(s.gh, shellie)).toBe(false);
    expect(s.gh.store.user()).toBe('anna-x');
  });

  it('has ended, and is forgotten, when GitHub no longer takes the token', async () => {
    const s = signedIn('anna-x');
    s.gh.api.login = async () => null;
    expect(await signInEnded(s.gh, shellie)).toBe(true);
    expect(s.gh.store.user()).toBeNull();
  });

  it('keeps the sign-in when GitHub cannot be asked', async () => {
    const s = signedIn('anna-x');
    s.gh.api.login = async () => {
      throw new Error('offline');
    };
    await expect(signInEnded(s.gh, shellie)).rejects.toThrow('offline');
    expect(s.gh.store.user()).toBe('anna-x');
  });
});
