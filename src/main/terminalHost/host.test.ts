import type { IPty } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PtyModule } from '../ptyHost/host';
import { createTerminalHost } from './host';
import type { FromTermHost, TerminalMeta, ToTermHost } from './protocol';

type FakePty = {
  killed: number;
  data(d: string): void;
  exit(code: number): void;
};

function fake() {
  const ptys: FakePty[] = [];
  const pty: PtyModule = {
    spawn: () => {
      let onData: (d: string) => void = () => {};
      let onExit: (e: { exitCode: number }) => void = () => {};
      const p: FakePty = {
        killed: 0,
        data: (d) => onData(d),
        exit: (exitCode) => onExit({ exitCode }),
      };
      ptys.push(p);
      return {
        pid: 40 + ptys.length,
        write: () => {},
        resize: () => {},
        kill: () => p.killed++,
        onData: (l: (d: string) => void) => {
          onData = l;
        },
        onExit: (l: (e: { exitCode: number }) => void) => {
          onExit = l;
        },
      } as unknown as IPty;
    },
  };
  return { pty, ptys };
}

const meta = (id: string, env?: Record<string, string>): TerminalMeta => ({
  id,
  taskId: 't1',
  command: 'sh',
  args: [],
  cwd: '/tmp',
  ...(env ? { env } : {}),
});
const spawnMsg = (n: number, env?: Record<string, string>): ToTermHost => ({
  t: 'spawn',
  n,
  file: 'sh',
  args: [],
  cols: 100,
  rows: 40,
  cwd: '/tmp',
  env: env ?? {},
  meta: meta(`term${n}`, env),
});

function setup() {
  const { pty, ptys } = fake();
  const exit = vi.fn();
  vi.setSystemTime(1000);
  const host = createTerminalHost(pty, {
    now: () => Date.now(),
    setTimer: setTimeout,
    clearTimer: clearTimeout,
    exit,
  });
  const client = () => {
    const got: FromTermHost[] = [];
    const c = host.connect((m) => got.push(m));
    return { got, ...c };
  };
  return { host, ptys, exit, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('terminal host', () => {
  it('spawns, streams to the client and keeps scrollback', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].data('abc');
    expect(c.got).toEqual([
      { t: 'spawned', n: 1, pid: 41 },
      { t: 'data', n: 1, data: 'abc' },
    ]);
    c.receive({ t: 'attach', n: 1 });
    expect(c.got.at(-1)).toEqual({ t: 'scrollback', n: 1, data: 'abc' });
  });

  it('a new client gets nothing until attach, then scrollback then live data', () => {
    const { ptys, client } = setup();
    const a = client();
    a.receive(spawnMsg(1));
    ptys[0].data('one');
    const b = client();
    ptys[0].data('two');
    expect(b.got).toEqual([]);
    b.receive({ t: 'attach', n: 1 });
    ptys[0].data('three');
    ptys[0].exit(3);
    expect(b.got).toEqual([
      { t: 'scrollback', n: 1, data: 'onetwo' },
      { t: 'data', n: 1, data: 'three' },
      { t: 'exit', n: 1, exitCode: 3 },
    ]);
  });

  it('trims scrollback to the last 200000 characters', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].data('a'.repeat(150_000));
    ptys[0].data('b'.repeat(100_000));
    c.receive({ t: 'attach', n: 1 });
    const sb = c.got.at(-1) as Extract<FromTermHost, { t: 'scrollback' }>;
    expect(sb.data).toBe('a'.repeat(100_000) + 'b'.repeat(100_000));
  });

  it('list returns meta, pid, exited and exitCode', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    c.receive(spawnMsg(2));
    ptys[1].exit(7);
    c.receive({ t: 'list', q: 5 });
    expect(c.got.at(-1)).toEqual({
      t: 'listed',
      q: 5,
      terminals: [
        { n: 1, meta: meta('term1'), pid: 41, startedAt: 1000, exited: false },
        {
          n: 2,
          meta: meta('term2'),
          pid: 42,
          startedAt: 1000,
          exited: true,
          exitCode: 7,
        },
      ],
    });
    c.receive({ t: 'forget', n: 1 });
    c.receive({ t: 'forget', n: 2 });
    c.receive({ t: 'list', q: 6 });
    expect((c.got.at(-1) as { terminals: unknown[] }).terminals).toHaveLength(
      1,
    );
  });

  it('a second connect replaces the first; the first messages are ignored', () => {
    const { ptys, client } = setup();
    const a = client();
    a.receive(spawnMsg(1));
    const b = client();
    a.receive({ t: 'list', q: 1 });
    ptys[0].data('x');
    expect(a.got).toEqual([{ t: 'spawned', n: 1, pid: 41 }]);
    b.receive({ t: 'list', q: 2 });
    expect(b.got).toHaveLength(1);
  });

  it('exits after 10 minutes with nothing running, not before; a spawn cancels it', () => {
    const { client, exit, ptys } = setup();
    const c = client();
    vi.advanceTimersByTime(9 * 60_000);
    expect(exit).not.toHaveBeenCalled();
    c.receive(spawnMsg(1));
    vi.advanceTimersByTime(20 * 60_000);
    expect(exit).not.toHaveBeenCalled();
    ptys[0].exit(0);
    vi.advanceTimersByTime(10 * 60_000 - 1);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('kills every terminal and exits after 24 hours without a client; a connect cancels it', () => {
    const { client, exit, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    c.close();
    vi.advanceTimersByTime(23 * 3600_000);
    const d = client();
    vi.advanceTimersByTime(48 * 3600_000);
    expect(exit).not.toHaveBeenCalled();
    d.close();
    vi.advanceTimersByTime(24 * 3600_000);
    expect(ptys[0].killed).toBe(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('envTokens lists the attention tokens of running terminals only', () => {
    const { client, host, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1, { SHELLIE_ATTENTION_TOKEN: 'aaa' }));
    c.receive(spawnMsg(2, { SHELLIE_ATTENTION_TOKEN: 'bbb' }));
    c.receive(spawnMsg(3));
    ptys[1].exit(0);
    expect(host.envTokens()).toEqual(['aaa']);
    expect(host.running()).toBe(2);
  });

  it('refuses a live n twice and keeps the first', () => {
    const { client, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    c.receive(spawnMsg(1));
    expect(ptys).toHaveLength(1);
    expect(c.got.at(-1)).toEqual({
      t: 'spawnError',
      n: 1,
      message: 'Terminal 1 already exists',
    });
    ptys[0].data('x');
    expect(c.got.at(-1)).toEqual({ t: 'data', n: 1, data: 'x' });
  });

  it('calls exit once: shutdown, then the idle timer', () => {
    const { client, exit } = setup();
    const c = client();
    c.receive({ t: 'shutdown' });
    vi.advanceTimersByTime(10 * 60_000);
    vi.advanceTimersByTime(25 * 3600_000);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('shutdown kills running terminals and exits', () => {
    const { client, exit, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    c.receive(spawnMsg(2));
    ptys[1].exit(0);
    c.receive({ t: 'shutdown' });
    expect(ptys.map((p) => p.killed)).toEqual([1, 0]);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('attach of an unknown n answers an empty scrollback and an exit', () => {
    const { client } = setup();
    const c = client();
    c.receive({ t: 'attach', n: 9 });
    expect(c.got).toEqual([
      { t: 'scrollback', n: 9, data: '' },
      { t: 'exit', n: 9, exitCode: undefined },
    ]);
  });

  it('kill on an exited terminal forgets it', () => {
    const { client, host, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].exit(0);
    c.receive({ t: 'kill', n: 1 });
    expect(host.terminals()).toEqual([]);
    expect(ptys[0].killed).toBe(0);
  });
});
