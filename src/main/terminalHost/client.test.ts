import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isWindows, testPlatform } from '../test-helpers/shell';
import { inProcessTerminalHost } from '../test-helpers/terminalHost';
import { encodeFrame, FrameDecoder } from './frames';
import { handshakeProof, newNonce } from './handshake';
import type { TerminalMeta, ToTermHost } from './protocol';

let dir: string;
let hosts: ReturnType<typeof inProcessTerminalHost>[];
let fakes: { server: net.Server; sockets: net.Socket[] }[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'thc-'));
  hosts = [];
  fakes = [];
});
afterEach(async () => {
  for (const h of hosts) await h.stop();
  for (const f of fakes) {
    for (const s of f.sockets) s.destroy();
    await new Promise((r) => f.server.close(r));
  }
  rmSync(dir, { recursive: true, force: true });
});

const harness = () => {
  const h = inProcessTerminalHost(dir);
  hosts.push(h);
  return h;
};

const until = async (f: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

const meta = (id: string): TerminalMeta => ({
  id,
  taskId: 'task',
  command: 'sh',
  args: [],
  cwd: dir,
});

/** A shell command line that reads one line and echoes it back as `got:<line>`. */
const readAndEcho = () =>
  testPlatform().shellCommand(
    isWindows
      ? 'Write-Output ready; $x = [Console]::In.ReadLine(); Write-Output "got:$x"'
      : 'echo ready; read x; echo got:$x',
  );

const spawnOptions = (
  command: { command: string; args: string[] },
  id: string,
) => ({
  file: command.command,
  args: command.args,
  cols: 80,
  rows: 24,
  cwd: dir,
  env: Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  ),
  meta: meta(id),
});

/**
 * A hand-driven host on the harness's address: its token file is written, and `onFrame` sees each frame a client
 * sends with that client's socket. It answers the handshake itself with the token it knows (`hostToken`, the file's
 * by default), unless `handshake` is false; `raw` collects every byte clients sent.
 */
async function fakeHost(
  files: ReturnType<typeof inProcessTerminalHost>['files'],
  onFrame: (m: ToTermHost, socket: net.Socket) => void,
  o: {
    handshake?: boolean;
    token?: string;
    hostToken?: string;
    raw?: Buffer[];
  } = {},
) {
  const token = o.token ?? 'tok';
  const hostToken = o.hostToken ?? token;
  mkdirSync(files.dir, { recursive: true });
  const sockets: net.Socket[] = [];
  const server = net.createServer((socket) => {
    sockets.push(socket);
    const dec = new FrameDecoder();
    const hostNonce = newNonce();
    socket.on('error', () => {});
    socket.on('data', (c) => {
      o.raw?.push(c as Buffer);
      for (const f of dec.push(c as Buffer)) {
        const m = f as ToTermHost;
        if (o.handshake !== false && m.t === 'hello') {
          reply(socket, {
            t: 'challenge',
            version: 1,
            proof: handshakeProof(hostToken, 'host', m.nonce),
            nonce: hostNonce,
          });
          continue;
        }
        if (o.handshake !== false && m.t === 'prove') {
          reply(socket, { t: 'welcome', version: 1, pid: 1 });
          continue;
        }
        onFrame(m, socket);
      }
    });
  });
  fakes.push({ server, sockets });
  await new Promise<void>((r) => server.listen(files.address, r));
  writeFileSync(files.token, token);
  return { sockets };
}

const reply = (socket: net.Socket, m: unknown) => socket.write(encodeFrame(m));

describe('TerminalHostClient', () => {
  it('connect returns null when no host runs', async () => {
    const h = harness();
    expect(await h.client.connect()).toBeNull();
    expect(h.launches()).toBe(0);
  });

  it('onConnected fires once per connect, until unsubscribed', async () => {
    const h = harness();
    let calls = 0;
    const off = h.client.onConnected(() => calls++);
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('echo hi'), 't1'),
      { data: () => {}, exit: () => {} },
    );
    await started;
    expect(calls).toBe(1);
    expect(h.client.connected).toBe(true);
    off();
    h.client.detach();
    await h.client.connect();
    expect(calls).toBe(1);
  });

  it('spawn launches the host when none runs, then streams output', async () => {
    const h = harness();
    let out = '';
    let exitCode: unknown = 'none';
    const { proc, started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('echo hello-host'), 't1'),
      { data: (d) => (out += d), exit: (c) => (exitCode = c) },
    );
    await started;
    expect(h.launches()).toBe(1);
    // ConPTY (conpty.dll) learns the pid only after its connect: the spawn reports 0 on Windows.
    if (!isWindows) expect(proc.pid).toBeGreaterThan(0);
    await until(() => exitCode !== 'none');
    expect(out).toContain('hello-host');
    expect(exitCode).toBe(0);
  });

  it('a second client attaches to a running terminal, gets its scrollback and types into it', async () => {
    const h = harness();
    let first = '';
    const { started } = h.client.spawn(spawnOptions(readAndEcho(), 'r1'), {
      data: (d) => (first += d),
      exit: () => {},
    });
    await started;
    // The shell is reading once it said ready; that output is in the scrollback.
    await until(() => first.includes('ready'), 30_000);
    h.client.detach();

    const second = h.newClient();
    const listed = await second.connect();
    expect(listed).toHaveLength(1);
    const [term] = listed ?? [];
    expect(term).toMatchObject({ meta: meta('r1'), exited: false });
    let out = '';
    let exitCode: unknown = 'none';
    const { proc, scrollback } = second.attach(term.n, {
      data: (d) => (out += d),
      exit: (c) => (exitCode = c),
    });
    const back = await scrollback;
    expect(back).toContain('ready');
    expect(back).toBe(first);
    proc.write('hi\r');
    await until(() => exitCode !== 'none');
    expect(out).toContain('got:hi');
    expect(exitCode).toBe(0);
    expect(h.launches()).toBe(1);

    // New spawns continue numbering after the host's terminals.
    const next = second.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'r2'),
      {
        data: () => {},
        exit: () => {},
      },
    );
    await next.started;
    const all = await second.connect();
    expect(all?.map((t) => t.n)).toEqual([term.n, term.n + 1]);
  });

  it('ptys exit with hostLost when the host goes away', async () => {
    const h = harness();
    const exits: [unknown, boolean | undefined][] = [];
    const { started } = h.client.spawn(spawnOptions(readAndEcho(), 'l1'), {
      data: () => {},
      exit: (c, lost) => exits.push([c, lost]),
    });
    await started;
    await h.stop();
    await until(() => exits.length === 1);
    expect(exits).toEqual([[undefined, true]]);
  });

  it('fails a spawn when the host does not start', async () => {
    let timeouts = 0;
    const h = inProcessTerminalHost(dir, {
      launch: async () => {},
      connectTimeoutMs: 300,
      onStartTimeout: () => timeouts++,
    });
    hosts.push(h);
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'n1'),
      { data: () => {}, exit: () => {} },
    );
    await expect(started).rejects.toThrow('The terminal host did not start');
    expect(timeouts).toBe(1);
  });

  it('a launch that takes longer than connectTimeoutMs still connects afterwards', async () => {
    let timeouts = 0;
    const h: ReturnType<typeof inProcessTerminalHost> = inProcessTerminalHost(
      dir,
      {
        // A slow runtime copy, then a host that listens a moment after the launch returned. The copy takes longer
        // than the wait, and the wait leaves the host seconds to listen: 250 ms was too little on a loaded runner.
        launch: async () => {
          await new Promise((r) => setTimeout(r, 1200));
          setTimeout(() => void h.start(), 50);
        },
        connectTimeoutMs: 1000,
        onStartTimeout: () => timeouts++,
      },
    );
    hosts.push(h);
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 's1'),
      { data: () => {}, exit: () => {} },
    );
    await started;
    expect(timeouts).toBe(0);
  });

  it('launchSettled waits for a launch in progress', async () => {
    let finish: (() => void) | null = null;
    const h = inProcessTerminalHost(dir, {
      launch: () => new Promise<void>((r) => (finish = r)),
      connectTimeoutMs: 300,
    });
    hosts.push(h);
    await h.client.launchSettled();
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'w1'),
      { data: () => {}, exit: () => {} },
    );
    started.catch(() => {});
    await until(() => finish !== null);
    let settled = false;
    const wait = h.client.launchSettled().then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(settled).toBe(false);
    finish!();
    await wait;
    expect(settled).toBe(true);
  });

  it('does not report a start timeout when the launch itself failed', async () => {
    let timeouts = 0;
    const h = inProcessTerminalHost(dir, {
      launch: () => Promise.reject(new Error('no runtime')),
      connectTimeoutMs: 300,
      onStartTimeout: () => timeouts++,
    });
    hosts.push(h);
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'n1'),
      { data: () => {}, exit: () => {} },
    );
    await expect(started).rejects.toThrow('The terminal host did not start');
    expect(timeouts).toBe(0);
  });

  it('discard kills a running terminal and forgets an exited one, without attaching', async () => {
    const h = harness();
    const frames: ToTermHost[] = [];
    await fakeHost(h.files, (m, socket) => {
      frames.push(m);
      if (m.t === 'list') reply(socket, { t: 'listed', q: m.q, terminals: [] });
    });
    expect(await h.client.connect()).toEqual([]);
    h.client.discard({ n: 4, exited: false });
    h.client.discard({ n: 5, exited: true });
    // The handshake is the fake's own; it sees the list, then these.
    await until(() => frames.length === 3);
    expect(frames.slice(1)).toEqual([
      { t: 'kill', n: 4 },
      { t: 'forget', n: 5 },
    ]);
  });

  it('releasePort resolves null without a host', async () => {
    const h = harness();
    expect(h.client.connected).toBe(false);
    expect(await h.client.releasePort()).toBeNull();
  });

  it('numbers a spawn made before connect after the host terminals, keeping them', async () => {
    const h = harness();
    let exited = false;
    const first = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('echo first'), 'a'),
      { data: () => {}, exit: () => (exited = true) },
    );
    await first.started;
    await until(() => exited);
    h.client.detach();

    const second = h.newClient();
    const { started } = second.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'b'),
      { data: () => {}, exit: () => {} },
    );
    await started;
    const listed = await second.connect();
    expect(listed?.map((t) => [t.n, t.meta.id, t.exited])).toEqual([
      [1, 'a', true],
      [2, 'b', expect.any(Boolean)],
    ]);
    const back = second.attach(1, { data: () => {}, exit: () => {} });
    expect(await back.scrollback).toContain('first');
  });

  it('launches the host once for concurrent spawns', async () => {
    const h = harness();
    const a = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'a'),
      { data: () => {}, exit: () => {} },
    );
    const b = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'b'),
      { data: () => {}, exit: () => {} },
    );
    await Promise.all([a.started, b.started]);
    expect(h.launches()).toBe(1);
    if (!isWindows) expect(new Set([a.proc.pid, b.proc.pid]).size).toBe(2);
  });

  it('treats a garbled frame from the host as the host going away', async () => {
    const h = inProcessTerminalHost(dir, { launch: async () => {} });
    await fakeHost(h.files, (m, socket) => {
      if (m.t === 'list') reply(socket, { t: 'listed', q: m.q, terminals: [] });
      if (m.t === 'spawn') {
        reply(socket, { t: 'spawned', n: m.n, pid: 42 });
        // A length past the frame limit, after the spawn's answer was read.
        setTimeout(
          () => socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff])),
          50,
        );
      }
    });
    const exits: [unknown, boolean | undefined][] = [];
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'g'),
      { data: () => {}, exit: (c, lost) => exits.push([c, lost]) },
    );
    await started;
    await until(() => exits.length === 1);
    expect(exits).toEqual([[undefined, true]]);
  });

  it('drops a host answer that arrives after detach', async () => {
    const h = inProcessTerminalHost(dir, { launch: async () => {} });
    let hello: { socket: net.Socket; nonce: string } | null = null;
    const fake = await fakeHost(
      h.files,
      (m, socket) => {
        if (m.t === 'hello') hello = { socket, nonce: m.nonce };
      },
      { handshake: false },
    );
    const listed = h.client.connect();
    await until(() => hello !== null);
    h.client.detach();
    reply(hello!.socket, {
      t: 'challenge',
      version: 1,
      proof: handshakeProof('tok', 'host', hello!.nonce),
      nonce: newNonce(),
    });
    expect(await listed).toBeNull();
    await until(() =>
      fake.sockets.every((s) => s.destroyed || s.readableEnded),
    );
  });

  it('a squatter without the token never gets the token or a spawn', async () => {
    const h = inProcessTerminalHost(dir, {
      launch: async () => {},
      connectTimeoutMs: 300,
    });
    hosts.push(h);
    const token = 'c'.repeat(64);
    const raw: Buffer[] = [];
    const seen: ToTermHost['t'][] = [];
    // Listens where the host would and answers the hello, but cannot prove the token it does not have.
    await fakeHost(h.files, (m) => seen.push(m.t), {
      token,
      hostToken: 'guess',
      raw,
    });
    expect(await h.client.connect()).toBeNull();
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'sq'),
      { data: () => {}, exit: () => {} },
    );
    await expect(started).rejects.toThrow('The terminal host did not start');
    expect(seen).toEqual([]);
    const sent = Buffer.concat(raw).toString('utf8');
    expect(sent).toContain('"hello"');
    expect(sent).not.toContain(token);
    expect(sent).not.toContain('"prove"');
    expect(sent).not.toContain('"spawn"');
  });

  it('stops trying to reach a launched host after detach', async () => {
    const h = inProcessTerminalHost(dir, {
      launch: () => new Promise((r) => setTimeout(r, 100)),
      connectTimeoutMs: 5000,
    });
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'd'),
      { data: () => {}, exit: () => {} },
    );
    h.client.detach();
    await expect(started).rejects.toThrow('Detached from the terminal host');
    // The host comes up only after the detach: nobody may connect to it.
    await new Promise((r) => setTimeout(r, 150));
    const fake = await fakeHost(h.files, () => {});
    await new Promise((r) => setTimeout(r, 400));
    expect(fake.sockets).toHaveLength(0);
  });

  it('fails a spawn without meta', async () => {
    const h = harness();
    const { started } = h.client.spawn(
      {
        ...spawnOptions(testPlatform().shellCommand('exit 0'), 'm'),
        meta: undefined as unknown as TerminalMeta,
      },
      { data: () => {}, exit: () => {} },
    );
    await expect(started).rejects.toThrow('Terminal meta missing');
    expect(h.launches()).toBe(0);
  });

  it('passes on output that arrived together as one chunk, in order and per terminal', async () => {
    const h = harness();
    const { sockets } = await fakeHost(h.files, (m, socket) => {
      if (m.t === 'list') reply(socket, { t: 'listed', q: m.q, terminals: [] });
      if (m.t === 'spawn') reply(socket, { t: 'spawned', n: m.n, pid: 1 });
    });
    await h.client.connect();
    const seen: string[] = [];
    const listen = (id: string) => ({
      data: (d: string) => seen.push(`${id}:${d}`),
      exit: (c: unknown) => seen.push(`${id} exit ${String(c)}`),
    });
    const command = { command: 'sh', args: [] };
    await h.client.spawn(spawnOptions(command, 'a'), listen('a')).started;
    await h.client.spawn(spawnOptions(command, 'b'), listen('b')).started;
    const data = (n: number, d: string) =>
      encodeFrame({ t: 'data', n, data: d });
    sockets[0].write(
      Buffer.concat([
        data(1, 'one '),
        data(1, 'two '),
        data(1, 'three'),
        data(2, 'x'),
        data(1, 'four'),
        encodeFrame({ t: 'exit', n: 1, exitCode: 0 }),
        data(1, 'late'),
      ]),
    );
    await until(() => seen.includes('a:late'));
    expect(seen).toEqual([
      'a:one two three',
      'b:x',
      'a:four',
      'a exit 0',
      'a:late',
    ]);
  });
});
