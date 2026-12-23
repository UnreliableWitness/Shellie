import type { IPty } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTerminalHost,
  ptySpawnOptions,
  trimScrollback,
  type PtyModule,
} from './host';
import type { SessionFromHost, TerminalMeta, SessionToHost } from './protocol';

type FakePty = {
  killed: number;
  data(d: string): void;
  exit(code: number | undefined): void;
  /** What node-pty knows on Windows, also after it said that the terminal ended. */
  agent: { exitCode: number | undefined };
};

function fake() {
  const ptys: FakePty[] = [];
  const pty: PtyModule = {
    spawn: () => {
      let onData: (d: string) => void = () => {};
      let onExit: (e: { exitCode?: number }) => void = () => {};
      const p: FakePty = {
        killed: 0,
        agent: { exitCode: undefined },
        data: (d) => onData(d),
        exit: (exitCode) => onExit({ exitCode }),
      };
      ptys.push(p);
      return {
        pid: 40 + ptys.length,
        _agent: p.agent,
        write: () => {},
        resize: () => {},
        kill: () => p.killed++,
        onData: (l: (d: string) => void) => {
          onData = l;
        },
        onExit: (l: (e: { exitCode?: number }) => void) => {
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
const spawnMsg = (n: number, env?: Record<string, string>): SessionToHost => ({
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
  // The usage spool, without a port: what the host asked of it.
  const spool = {
    ports: [] as number[],
    tokens: null as (() => Set<string>) | null,
    stops: 0,
    dir: null as string | null,
    start: vi.fn(async (port: number, tokens: () => Set<string>) => {
      spool.ports.push(port);
      spool.tokens = tokens;
    }),
    stop: vi.fn(async () => {
      spool.stops++;
      return spool.dir;
    }),
  };
  const host = createTerminalHost(pty, {
    now: () => Date.now(),
    setTimer: setTimeout,
    clearTimer: clearTimeout,
    exit,
    spool,
  });
  const client = () => {
    const got: SessionFromHost[] = [];
    const c = host.connect((m) => got.push(m));
    return { got, ...c };
  };
  return { host, ptys, exit, client, spool };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('terminal host', () => {
  it('starts a pty as xterm-256color, with the bundled conpty.dll on Windows', () => {
    const o = ptySpawnOptions({ cols: 100, rows: 40, cwd: '/tmp', env: {} });
    expect(o).toMatchObject({
      name: 'xterm-256color',
      cols: 100,
      rows: 40,
      cwd: '/tmp',
      env: {},
    });
    expect((o as { useConptyDll?: boolean }).useConptyDll).toBe(
      process.platform === 'win32' ? true : undefined,
    );
  });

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

  it('waits a moment for an exit code that Windows tells after the terminal closed', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].exit(undefined);
    const exits = () => c.got.filter((m) => m.t === 'exit');
    vi.advanceTimersByTime(200);
    expect(exits()).toEqual([]);
    ptys[0].agent.exitCode = 0;
    vi.advanceTimersByTime(200);
    expect(exits()).toEqual([{ t: 'exit', n: 1, exitCode: 0 }]);
    vi.advanceTimersByTime(10_000);
    expect(exits()).toHaveLength(1);
  });

  it('does not wait for the exit code of a terminal it was asked to end', () => {
    const { ptys, client } = setup();
    const c = client();
    const exits = () => c.got.filter((m) => m.t === 'exit');
    c.receive(spawnMsg(1));
    c.receive({ t: 'kill', n: 1 });
    ptys[0].exit(undefined);
    expect(exits()).toEqual([{ t: 'exit', n: 1, exitCode: undefined }]);
    // Asked while the code was waited for: who ends it waits no longer than that either.
    c.receive(spawnMsg(2));
    ptys[1].exit(undefined);
    vi.advanceTimersByTime(200);
    c.receive({ t: 'kill', n: 2 });
    vi.advanceTimersByTime(60);
    expect(exits()).toHaveLength(2);
    vi.advanceTimersByTime(10_000);
    expect(exits()).toHaveLength(2);
  });

  it('says that a terminal ended also when its exit code never comes', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].exit(undefined);
    vi.advanceTimersByTime(3_100);
    expect(c.got.at(-1)).toEqual({ t: 'exit', n: 1, exitCode: undefined });
  });

  it('trims scrollback to the last 200000 characters', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    ptys[0].data('a'.repeat(150_000));
    ptys[0].data('b'.repeat(100_000));
    c.receive({ t: 'attach', n: 1 });
    const sb = c.got.at(-1) as Extract<SessionFromHost, { t: 'scrollback' }>;
    expect(sb.data).toBe('a'.repeat(100_000) + 'b'.repeat(100_000));
  });

  it('starts trimmed scrollback after the first line break in its first 4 KB', () => {
    const { ptys, client } = setup();
    const c = client();
    c.receive(spawnMsg(1));
    // 500 000 characters: over twice the limit, so trimmed as it arrives.
    ptys[0].data('x'.repeat(300_100) + 'cut\n' + 'y'.repeat(199_896));
    c.receive({ t: 'attach', n: 1 });
    const sb = c.got.at(-1) as Extract<SessionFromHost, { t: 'scrollback' }>;
    expect(sb.data).toBe('y'.repeat(199_896));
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

  it('takePort spools with the given tokens and those of running terminals', () => {
    const { client, spool, ptys } = setup();
    const c = client();
    c.receive(spawnMsg(1, { SHELLIE_ATTENTION_TOKEN: 'held' }));
    c.receive({ t: 'takePort', port: 4318, attentionTokens: ['main'] });
    expect(spool.ports).toEqual([4318]);
    expect([...spool.tokens!()].sort()).toEqual(['held', 'main']);
    // Evaluated per request: an exited terminal's token no longer counts.
    ptys[0].exit(0);
    expect([...spool.tokens!()]).toEqual(['main']);
  });

  it('a second takePort replaces the tokens only', () => {
    const { client, spool } = setup();
    const c = client();
    c.receive({ t: 'takePort', port: 4318, attentionTokens: ['a'] });
    c.receive({ t: 'takePort', port: 4318, attentionTokens: ['b'] });
    expect(spool.start).toHaveBeenCalledTimes(1);
    expect([...spool.tokens!()]).toEqual(['b']);
  });

  it('releasePort stops the spool, then answers with its folder', async () => {
    const { client, spool } = setup();
    spool.dir = '/u/terminal-host/otlp-spool';
    const c = client();
    c.receive({ t: 'takePort', port: 4318, attentionTokens: [] });
    c.receive({ t: 'releasePort', q: 3 });
    await vi.waitFor(() =>
      expect(c.got.at(-1)).toEqual({
        t: 'portReleased',
        q: 3,
        spool: '/u/terminal-host/otlp-spool',
      }),
    );
    expect(spool.stops).toBe(1);
    // Serving again after a release starts a new spool.
    c.receive({ t: 'takePort', port: 4318, attentionTokens: [] });
    expect(spool.start).toHaveBeenCalledTimes(2);
  });

  it('releasePort answers null when nothing was spooled', async () => {
    const { client } = setup();
    const c = client();
    c.receive({ t: 'releasePort', q: 1 });
    await vi.waitFor(() =>
      expect(c.got.at(-1)).toEqual({ t: 'portReleased', q: 1, spool: null }),
    );
  });

  it('exit stops the spool, then exits', async () => {
    const { client, spool, exit } = setup();
    const c = client();
    c.receive({ t: 'takePort', port: 4318, attentionTokens: [] });
    c.receive({ t: 'shutdown' });
    expect(spool.stops).toBe(1);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
  });

  it('exits after a second when the spool does not stop', async () => {
    const { client, spool, exit } = setup();
    spool.stop.mockImplementation(() => new Promise(() => {}));
    const c = client();
    c.receive({ t: 'takePort', port: 4318, attentionTokens: [] });
    c.receive({ t: 'shutdown' });
    await vi.advanceTimersByTimeAsync(999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('a new client stops the spool: main is back', () => {
    const { client, spool } = setup();
    const a = client();
    a.receive({ t: 'takePort', port: 4318, attentionTokens: ['a'] });
    a.close();
    expect(spool.stops).toBe(0);
    client();
    expect(spool.stops).toBe(1);
    // Nothing left to stop on the next connect.
    client();
    expect(spool.stops).toBe(1);
  });
});

describe('trimScrollback', () => {
  it('keeps the last `limit` characters when they hold no early line break', () => {
    expect(trimScrollback('abcdef', 4)).toBe('cdef');
    expect(trimScrollback('abc', 4)).toBe('abc');
  });

  it('never starts inside a surrogate pair', () => {
    // '😀' is two UTF-16 units: keeping 3 would start on its second half.
    expect(trimScrollback('ab😀cd', 3)).toBe('cd');
    expect(trimScrollback('ab😀cd', 4)).toBe('😀cd');
  });

  it('starts after the first line break within the first 4 KB of what is kept', () => {
    const kept = 'abc\n' + 'z'.repeat(10);
    expect(trimScrollback('0123456789' + kept, kept.length)).toBe(
      'z'.repeat(10),
    );
    // A break further in than 4 KB: cut where the limit says.
    const far = 'q'.repeat(5000) + '\nend';
    expect(trimScrollback('0123' + far, far.length)).toBe(far);
  });
});
