import { describe, expect, it } from 'vitest';
import { GithubDeviceFlow } from './deviceFlow';

type Answer = Record<string, unknown> | Error | string;

/** A GitHub that gives a code, then answers each poll with the next of `polls` (the last one again after that). */
function github(polls: Answer[], code: Answer = CODE) {
  let t = 0;
  const sleeps: number[] = [];
  const calls: { url: string; body: string }[] = [];
  let poll = 0;
  const reply = (a: Answer) => {
    if (a instanceof Error) throw a;
    return new Response(typeof a === 'string' ? a : JSON.stringify(a), {
      status: 200,
    });
  };
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: String(init?.body ?? '') });
    if (url.endsWith('/login/device/code')) return reply(code);
    const a = polls[Math.min(poll, polls.length - 1)];
    poll += 1;
    return reply(a);
  }) as unknown as typeof fetch;
  const flow = new GithubDeviceFlow({
    clientId: 'Ov23test',
    fetch: fetchFn,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  });
  return { flow, sleeps, calls, polls: () => poll };
}

const CODE = {
  device_code: 'dev-1',
  user_code: 'AB12-CD34',
  verification_uri: 'https://github.com/login/device',
  expires_in: 900,
  interval: 5,
};
const PENDING = { error: 'authorization_pending' };
const TOKEN = { access_token: 'gho_secret', token_type: 'bearer' };

describe('GithubDeviceFlow', () => {
  it('gives the code and the page', async () => {
    const g = github([TOKEN]);
    const s = await g.flow.start('repo');
    expect(s.userCode).toBe('AB12-CD34');
    expect(s.verificationUri).toBe('https://github.com/login/device');
    expect(g.calls[0].url).toBe('https://github.com/login/device/code');
    expect(g.calls[0].body).toContain('client_id=Ov23test');
    expect(g.calls[0].body).toContain('scope=repo');
    await s.finished;
  });

  it('polls until GitHub gives a token', async () => {
    const g = github([PENDING, PENDING, TOKEN]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({ token: 'gho_secret' });
    expect(g.polls()).toBe(3);
    expect(g.sleeps).toEqual([5000, 5000, 5000]);
    expect(g.calls[1].url).toBe('https://github.com/login/oauth/access_token');
    expect(g.calls[1].body).toContain('device_code=dev-1');
    expect(g.calls[1].body).toContain(
      'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code',
    );
  });

  it('slow_down waits five seconds longer', async () => {
    const g = github([{ error: 'slow_down' }, TOKEN]);
    const s = await g.flow.start('repo');
    await s.finished;
    expect(g.sleeps).toEqual([5000, 10000]);
  });

  it('ends as expired at expiresAt', async () => {
    const g = github([PENDING]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({ state: 'expired' });
    // 900 s at one poll per 5 s: it stops, it does not poll forever.
    expect(g.polls()).toBeLessThanOrEqual(180);
  });

  it('ends as expired when GitHub says the code expired', async () => {
    const g = github([{ error: 'expired_token' }]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({ state: 'expired' });
  });

  it('ends as denied', async () => {
    const g = github([PENDING, { error: 'access_denied' }]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({ state: 'denied' });
  });

  it('a failed poll does not end it', async () => {
    const g = github([new Error('socket hang up'), '<html>502</html>', TOKEN]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({ token: 'gho_secret' });
  });

  it('cancel ends it as cancelled and a later token is dropped', async () => {
    const g = github([PENDING, TOKEN]);
    const s = await g.flow.start('repo');
    g.flow.cancel();
    expect(await s.finished).toEqual({ state: 'cancelled' });
  });

  it('a second start cancels the first', async () => {
    const g = github([PENDING, PENDING, TOKEN]);
    const first = await g.flow.start('repo');
    const second = await g.flow.start('repo');
    expect(await first.finished).toEqual({ state: 'cancelled' });
    expect(await second.finished).toEqual({ token: 'gho_secret' });
  });

  it('a refused client id fails with words', async () => {
    const g = github([{ error: 'incorrect_client_credentials' }]);
    const s = await g.flow.start('repo');
    expect(await s.finished).toEqual({
      state: 'failed',
      message: "Shellie's GitHub sign-in is not set up",
    });
  });

  it('fails to start with words when GitHub gives no code', async () => {
    const g = github([TOKEN], { error: 'device_flow_disabled' });
    await expect(g.flow.start('repo')).rejects.toThrow(
      "Shellie's GitHub sign-in is not set up",
    );
  });

  it('fails to start with words when GitHub cannot be reached', async () => {
    const g = github([TOKEN], new Error('getaddrinfo ENOTFOUND github.com'));
    await expect(g.flow.start('repo')).rejects.toThrow(/Can't reach GitHub/);
  });
});
