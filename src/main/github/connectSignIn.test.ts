import { describe, expect, it, vi } from 'vitest';
import type { Events } from '../../shared/ipc';
import type { FlowEnd } from './deviceFlow';
import { CONNECT_SCOPES, createConnectSignIn } from './connectSignIn';

type State = Events['github:connect:state'];

/** A flow whose end the test decides. */
function setup(login: string | null = 'anna-x') {
  const ends: ((e: FlowEnd) => void)[] = [];
  const flow = {
    start: vi.fn(async (_scope: string) => ({
      userCode: 'AB12-CD34',
      verificationUri: 'https://github.com/login/device',
      finished: new Promise<FlowEnd>((r) => ends.push(r)),
    })),
    cancel: vi.fn(),
  };
  const opened: string[] = [];
  const states: State[] = [];
  const signIn = createConnectSignIn({
    flow,
    login: vi.fn(async () => login),
    openExternal: async (url) => void opened.push(url),
    broadcast: (st) => states.push(st),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { flow, ends, opened, states, signIn, settle };
}

describe('createConnectSignIn', () => {
  it('asks the project scopes and opens nothing by itself', async () => {
    const t = setup();
    expect(await t.signIn.start()).toEqual({
      userCode: 'AB12-CD34',
      verificationUri: 'https://github.com/login/device',
    });
    expect(CONNECT_SCOPES).toBe('repo project workflow read:org');
    expect(t.flow.start).toHaveBeenCalledWith('repo project workflow read:org');
    expect(t.opened).toEqual([]);
    expect(t.states).toEqual([
      { state: 'waiting', login: null, message: null },
    ]);
  });

  it('holds the token once approved and says who signed in, never the token', async () => {
    const t = setup();
    await t.signIn.start();
    expect(t.signIn.token()).toBeNull();
    t.ends[0]({ token: 'gho_secret' });
    await t.settle();
    expect(t.signIn.token()).toBe('gho_secret');
    expect(t.signIn.login()).toBe('anna-x');
    expect(t.states.at(-1)).toEqual({
      state: 'signed-in',
      login: 'anna-x',
      message: null,
    });
    expect(JSON.stringify(t.states)).not.toContain('gho_secret');
  });

  it('cancel drops the token', async () => {
    const t = setup();
    await t.signIn.start();
    t.ends[0]({ token: 'gho_secret' });
    await t.settle();
    t.signIn.cancel();
    expect(t.signIn.token()).toBeNull();
    expect(t.flow.cancel).toHaveBeenCalled();
    expect(t.states.at(-1)).toEqual({
      state: 'idle',
      login: null,
      message: null,
    });
  });

  it('a token that arrives after a cancel is not kept', async () => {
    const t = setup();
    await t.signIn.start();
    t.signIn.cancel();
    t.ends[0]({ token: 'gho_late' });
    await t.settle();
    expect(t.signIn.token()).toBeNull();
    expect(t.states.some((s) => s.state === 'signed-in')).toBe(false);
  });

  it('forget drops the token after a save', async () => {
    const t = setup();
    await t.signIn.start();
    t.ends[0]({ token: 'gho_secret' });
    await t.settle();
    t.signIn.forget();
    expect(t.signIn.token()).toBeNull();
    expect(t.states.at(-1)?.state).toBe('idle');
  });

  it('a new start drops the token of the last one', async () => {
    const t = setup();
    await t.signIn.start();
    t.ends[0]({ token: 'gho_first' });
    await t.settle();
    await t.signIn.start();
    expect(t.signIn.token()).toBeNull();
  });

  it('says in words how a flow ended without a token', async () => {
    const t = setup();
    await t.signIn.start();
    t.ends[0]({ state: 'expired' });
    await t.settle();
    expect(t.states.at(-1)).toEqual({
      state: 'expired',
      login: null,
      message: 'The code ran out. Start the sign-in again.',
    });
    await t.signIn.start();
    t.ends[1]({ state: 'denied' });
    await t.settle();
    expect(t.states.at(-1)).toEqual({
      state: 'denied',
      login: null,
      message:
        'The sign-in was declined on GitHub. Start it again to try once more.',
    });
    await t.signIn.start();
    t.ends[2]({
      state: 'failed',
      message: "Shellie's GitHub sign-in is not set up",
    });
    await t.settle();
    expect(t.states.at(-1)).toEqual({
      state: 'failed',
      login: null,
      message: "Shellie's GitHub sign-in is not set up. Paste a token instead.",
    });
  });

  it('says to paste a token when GitHub gives no code for the app', async () => {
    const t = setup();
    t.flow.start.mockRejectedValueOnce(
      new Error("Shellie's GitHub sign-in is not set up"),
    );
    await expect(t.signIn.start()).rejects.toThrow(
      "Shellie's GitHub sign-in is not set up. Paste a token instead.",
    );
  });

  it('fails when GitHub does not say who signed in, and keeps no token', async () => {
    const t = setup(null);
    await t.signIn.start();
    t.ends[0]({ token: 'gho_secret' });
    await t.settle();
    expect(t.signIn.token()).toBeNull();
    expect(t.states.at(-1)).toEqual({
      state: 'failed',
      login: null,
      message: 'GitHub did not say who signed in. Start the sign-in again.',
    });
  });

  it('opens the device page, with or without a waiting flow', async () => {
    const t = setup();
    await t.signIn.openPage();
    expect(t.opened).toEqual(['https://github.com/login/device']);
    await t.signIn.start();
    await t.signIn.openPage();
    expect(t.opened).toHaveLength(2);
  });
});
