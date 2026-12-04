import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { FrameDecoder, encodeFrame } from './frames';
import { handshakeProof, isNonce, newNonce, proofMatches } from './handshake';
import type { TerminalHostCore } from './host';
import type { hostFiles } from './endpoint';
import {
  TERMINAL_HOST_VERSION,
  type FromTermHost,
  type ToTermHost,
} from './protocol';

/**
 * Serves the core on a socket (a pipe on Windows). A connection starts with the handshake (`handshake.ts`): `hello`
 * with this version and the client's nonce, answered by `challenge`; then `prove`, answered by `welcome`. Anything
 * else, or a wrong proof, closes the socket. One client at a time: a new authenticated client replaces the old one.
 * Node cannot set a pipe ACL on Windows; the token file in the user's own profile folder is the guard there, and the
 * token itself never goes over the pipe.
 */
export async function serveTerminalHost(
  core: TerminalHostCore,
  files: ReturnType<typeof hostFiles>,
  /** `runtimeDir`: the folder this host runs from, named in the pid file so app cleanup keeps it. */
  o: { helloTimeoutMs?: number; runtimeDir?: string } = {},
): Promise<{ close(): Promise<void> }> {
  mkdirSync(files.dir, { recursive: true });
  // A live host owns the address: touch nothing of it.
  if (await isLive(files.address)) {
    throw Object.assign(new Error('terminal host already running'), {
      code: 'EADDRINUSE',
    });
  }
  // A socket file left by a host that died would make listen fail.
  if (process.platform !== 'win32') rmSync(files.address, { force: true });
  const token = randomBytes(32).toString('hex');
  const helloTimeoutMs = o.helloTimeoutMs ?? 5000;
  const sockets = new Set<net.Socket>();

  let active: net.Socket | null = null;
  const server = net.createServer((socket) => {
    sockets.add(socket);
    // A client that does not finish the handshake must not hold the host (or its close) open.
    const hello = setTimeout(() => socket.destroy(), helloTimeoutMs);
    /** Set once `hello` was answered: the nonce the client must prove. */
    let hostNonce: string | null = null;
    const decoder = new FrameDecoder();
    let conn: ReturnType<TerminalHostCore['connect']> | null = null;
    const send = (m: FromTermHost) => {
      if (!socket.destroyed) socket.write(encodeFrame(m));
    };
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(hello);
      sockets.delete(socket);
      conn?.close();
      if (active === socket) active = null;
    });
    socket.on('data', (chunk) => {
      let frames: unknown[];
      try {
        frames = decoder.push(chunk as Buffer);
      } catch {
        socket.destroy();
        return;
      }
      for (const f of frames) {
        const m = f as ToTermHost;
        if (!conn && hostNonce === null) {
          if (
            m?.t !== 'hello' ||
            m.version !== TERMINAL_HOST_VERSION ||
            !isNonce(m.nonce)
          ) {
            socket.destroy();
            return;
          }
          hostNonce = newNonce();
          send({
            t: 'challenge',
            version: TERMINAL_HOST_VERSION,
            proof: handshakeProof(token, 'host', m.nonce),
            nonce: hostNonce,
          });
          continue;
        }
        if (!conn) {
          if (
            m?.t !== 'prove' ||
            !proofMatches(m.proof, token, 'client', hostNonce!)
          ) {
            socket.destroy();
            return;
          }
          clearTimeout(hello);
          active?.destroy();
          active = socket;
          conn = core.connect(send);
          send({
            t: 'welcome',
            version: TERMINAL_HOST_VERSION,
            pid: process.pid,
          });
          continue;
        }
        conn.receive(m);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(files.address, () => {
      server.off('error', reject);
      resolve();
    });
  });

  // Written only now that this host owns the address; a rename keeps the mode of the temp file.
  const write = (file: string, text: string, mode: number) => {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text, { mode });
    renameSync(tmp, file);
  };
  write(files.token, token, 0o600);
  // Two lines: this host's pid, then the runtime folder it runs from.
  write(files.pid, `${process.pid}\n${o.runtimeDir ?? ''}`, 0o644);

  return {
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
        for (const f of [files.token, files.pid]) rmSync(f, { force: true });
        if (process.platform !== 'win32')
          rmSync(files.address, { force: true });
      }),
  };
}

/** Whether something accepts connections at the address. */
function isLive(address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(address);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
}
