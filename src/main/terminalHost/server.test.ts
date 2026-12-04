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
import { handshakeProof, newNonce } from './handshake';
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

/** Says hello, answers the host's challenge with `token` and waits for the host's answer to that. */
async function handshake(
  c: ReturnType<typeof client>,
  token: string,
  version = 1,
) {
  const nonce = newNonce();
  c.send({ t: 'hello', version, nonce });
  await until(() => c.got.length >= 1 || c.isClosed());
  const challenge = c.got[0];
  if (challenge?.t !== 'challenge') return null;
  c.send({
    t: 'prove',
    proof: handshakeProof(token, 'client', challenge.nonce),
  });
  await until(() => c.got.length >= 2 || c.isClosed());
  return { nonce, challenge };
}

describe('serveTerminalHost', () => {
  it('refuses a client whose first frame is not hello', async () => {
    const { files } = await start();
    const first = client(files.address);
    first.send({ t: 'list', q: 1 });
    await until(first.isClosed);
    expect(first.got).toEqual([]);
    const badVersion = client(files.address);
    badVersion.send({ t: 'hello', version: 99, nonce: newNonce() });
    await until(badVersion.isClosed);
    expect(badVersion.got).toEqual([]);
    // The old hello, carrying a token: no nonce, no answer.
    const token = readFileSync(files.token, 'utf8');
    const old = client(files.address);
    old.send({ t: 'hello', version: 1, token });
    await until(old.isClosed);
    expect(old.got).toEqual([]);
  });

  it('proves it holds the token without sending it', async () => {
    const { files } = await start();
    const token = readFileSync(files.token, 'utf8');
    const c = client(files.address);
    const nonce = newNonce();
    c.send({ t: 'hello', version: 1, nonce });
    await until(() => c.got.length === 1);
    const challenge = c.got[0] as Extract<FromTermHost, { t: 'challenge' }>;
    expect(challenge.t).toBe('challenge');
    expect(challenge.version).toBe(1);
    expect(challenge.proof).toBe(handshakeProof(token, 'host', nonce));
    expect(challenge.nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(c.got)).not.toContain(token);
  });

  it('refuses a client that cannot prove the token, before anything else', async () => {
    const { files } = await start();
    const c = client(files.address);
    expect(await handshake(c, 'f'.repeat(64))).not.toBeNull();
    await until(c.isClosed);
    expect(c.got.map((m) => m.t)).toEqual(['challenge']);
    // A host proof sent back as the client's does not pass either (the sides are named in the proof).
    const token = readFileSync(files.token, 'utf8');
    const r = client(files.address);
    const nonce = newNonce();
    r.send({ t: 'hello', version: 1, nonce });
    await until(() => r.got.length === 1);
    const challenge = r.got[0] as Extract<FromTermHost, { t: 'challenge' }>;
    r.send({
      t: 'prove',
      proof: handshakeProof(token, 'host', challenge.nonce),
    });
    await until(r.isClosed);
    expect(r.got.map((m) => m.t)).toEqual(['challenge']);
  });

  it('welcomes a client with the token and relays spawn', async () => {
    const { files } = await start();
    const token = readFileSync(files.token, 'utf8');
    const c = client(files.address);
    await handshake(c, token);
    expect(c.got[1]).toEqual({ t: 'welcome', version: 1, pid: process.pid });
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
    await handshake(a, token);
    expect(a.got[1]?.t).toBe('welcome');
    const b = client(files.address);
    await handshake(b, token);
    expect(b.got[1]?.t).toBe('welcome');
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
    await handshake(c, token);
    expect(c.got[1]?.t).toBe('welcome');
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

  it('the hello timeout covers the whole handshake', async () => {
    const { files } = await start({ helloTimeoutMs: 100 });
    const c = client(files.address);
    c.send({ t: 'hello', version: 1, nonce: newNonce() });
    // Answers the hello, then never proves.
    await until(() => c.got.length === 1);
    await until(c.isClosed);
    expect(c.got.map((m) => m.t)).toEqual(['challenge']);
  });
});
