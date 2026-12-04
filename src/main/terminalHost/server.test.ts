import {
  mkdtempSync,
  existsSync,
  statSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IPty } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PtyModule } from '../ptyHost/host';
import { hostFiles } from './endpoint';
import { encodeFrame, FrameDecoder } from './frames';
import { createTerminalHost } from './host';
import type { FromTermHost } from './protocol';
import { serveTerminalHost } from './server';

const pty: PtyModule = {
  spawn: () =>
    ({
      pid: 7,
      write: () => {},
      resize: () => {},
      kill: () => {},
      onData: () => {},
      onExit: () => {},
    }) as unknown as IPty,
};

let dir: string;
let servers: { close(): Promise<void> }[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'th-'));
  servers = [];
});
afterEach(async () => {
  for (const s of servers) await s.close();
  rmSync(dir, { recursive: true, force: true });
});

async function start(o?: { helloTimeoutMs?: number; runtimeDir?: string }) {
  const files = hostFiles(dir, {
    version: 1,
    dev: false,
    platform: process.platform,
  });
  const core = createTerminalHost(pty, {
    now: () => Date.now(),
    setTimer: setTimeout,
    clearTimer: clearTimeout,
    exit: () => {},
  });
  const server = await serveTerminalHost(core, files, o);
  servers.push(server);
  return { files, server };
}

function client(address: string) {
  const socket = net.connect(address);
  const dec = new FrameDecoder();
  const got: FromTermHost[] = [];
  let closed = false;
  socket.on('data', (c) =>
    got.push(...(dec.push(c as Buffer) as FromTermHost[])),
  );
  socket.on('close', () => (closed = true));
  socket.on('error', () => {});
  return {
    socket,
    got,
    send: (m: unknown) => socket.write(encodeFrame(m)),
    isClosed: () => closed,
  };
}

const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++)
    await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

describe('serveTerminalHost', () => {
  it('refuses a client whose first frame is not hello with the token', async () => {
    const { files } = await start();
    const wrong = client(files.address);
    wrong.send({ t: 'hello', version: 1, token: 'nope' });
    await until(wrong.isClosed);
    const first = client(files.address);
    first.send({ t: 'list', q: 1 });
    await until(first.isClosed);
    expect(first.got).toEqual([]);
    const token = readFileSync(files.token, 'utf8');
    const badVersion = client(files.address);
    badVersion.send({ t: 'hello', version: 99, token });
    await until(badVersion.isClosed);
    expect(badVersion.got).toEqual([]);
  });

  it('welcomes a client with the token and relays spawn', async () => {
    const { files } = await start();
    const token = readFileSync(files.token, 'utf8');
    const c = client(files.address);
    c.send({ t: 'hello', version: 1, token });
    await until(() => c.got.length === 1);
    expect(c.got[0]).toEqual({ t: 'welcome', version: 1, pid: process.pid });
    c.send({
      t: 'spawn',
      n: 1,
      file: 'sh',
      args: [],
      cols: 80,
      rows: 24,
      cwd: dir,
      env: {},
      meta: {},
    });
    await until(() => c.got.some((m) => m.t === 'spawned'));
  });

  it('replaces the previous client when a new one authenticates', async () => {
    const { files } = await start();
    const token = readFileSync(files.token, 'utf8');
    const a = client(files.address);
    a.send({ t: 'hello', version: 1, token });
    await until(() => a.got.length === 1);
    const b = client(files.address);
    b.send({ t: 'hello', version: 1, token });
    await until(() => b.got.length === 1);
    await until(a.isClosed);
  });

  it('closes a client that sends a bad frame', async () => {
    const { files } = await start();
    const c = client(files.address);
    c.socket.write(Buffer.from([0, 0, 0, 3, 120, 120, 120]));
    await until(c.isClosed);
  });

  it.skipIf(process.platform === 'win32')(
    'writes the token file with mode 0600',
    async () => {
      const { files } = await start();
      expect(statSync(files.token).mode & 0o777).toBe(0o600);
      expect(readFileSync(files.token, 'utf8')).toMatch(/^[0-9a-f]{64}$/);
    },
  );

  it('names its pid and runtime folder in the pid file', async () => {
    const { files } = await start({ runtimeDir: '/rt/runtime-x' });
    expect(readFileSync(files.pid, 'utf8')).toBe(
      `${process.pid}\n/rt/runtime-x`,
    );
  });

  it('close removes the socket, token and pid files', async () => {
    const { files, server } = await start();
    await server.close();
    expect(existsSync(files.token)).toBe(false);
    expect(existsSync(files.pid)).toBe(false);
    if (process.platform !== 'win32')
      expect(existsSync(files.address)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'starts over a stale socket file',
    async () => {
      const files = hostFiles(dir, {
        version: 1,
        dev: false,
        platform: process.platform,
      });
      mkdirSync(files.dir, { recursive: true });
      writeFileSync(files.address, 'stale');
      await start();
      expect(existsSync(files.address)).toBe(true);
    },
  );

  it('never takes over a live host', async () => {
    const { files } = await start();
    const token = readFileSync(files.token, 'utf8');
    const core = createTerminalHost(pty, {
      now: () => Date.now(),
      setTimer: setTimeout,
      clearTimer: clearTimeout,
      exit: () => {},
    });
    await expect(serveTerminalHost(core, files)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(readFileSync(files.token, 'utf8')).toBe(token);
    const c = client(files.address);
    c.send({ t: 'hello', version: 1, token });
    await until(() => c.got.length === 1);
  });

  it('close drops a client that sent nothing', async () => {
    const { files, server } = await start();
    const c = client(files.address);
    await until(() => c.socket.connecting === false);
    await server.close();
    await until(c.isClosed);
  });

  it('drops a client that stays silent past the hello timeout', async () => {
    const { files } = await start({ helloTimeoutMs: 50 });
    const c = client(files.address);
    await until(c.isClosed);
  });
});
