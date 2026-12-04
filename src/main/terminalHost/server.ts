import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { FrameDecoder, encodeFrame } from './frames';
import type { TerminalHostCore } from './host';
import type { hostFiles } from './endpoint';
import {
  TERMINAL_HOST_VERSION,
  type FromTermHost,
  type ToTermHost,
} from './protocol';

function sameToken(given: unknown, token: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Serves the core on a socket (a pipe on Windows). The first frame of a connection must be `hello` with the token and
 * this version, else the socket is closed. One client at a time: a new authenticated client replaces the old one.
 * Node cannot set a pipe ACL on Windows; the token file in the user's own profile folder is the guard there.
 */
export async function serveTerminalHost(
  core: TerminalHostCore,
  files: ReturnType<typeof hostFiles>,
): Promise<{ close(): Promise<void> }> {
  mkdirSync(files.dir, { recursive: true });
  const token = randomBytes(32).toString('hex');
  writeFileSync(files.token, token, { mode: 0o600 });
  writeFileSync(files.pid, String(process.pid));
  // A socket file left by a host that died would make listen fail.
  if (process.platform !== 'win32') rmSync(files.address, { force: true });

  let active: net.Socket | null = null;
  const server = net.createServer((socket) => {
    const decoder = new FrameDecoder();
    let conn: ReturnType<TerminalHostCore['connect']> | null = null;
    const send = (m: FromTermHost) => {
      if (!socket.destroyed) socket.write(encodeFrame(m));
    };
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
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
        if (!conn) {
          if (
            m?.t !== 'hello' ||
            m.version !== TERMINAL_HOST_VERSION ||
            !sameToken(m.token, token)
          ) {
            socket.destroy();
            return;
          }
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

  return {
    close: () =>
      new Promise<void>((resolve) => {
        active?.destroy();
        server.close(() => resolve());
        for (const f of [files.token, files.pid]) rmSync(f, { force: true });
        if (process.platform !== 'win32')
          rmSync(files.address, { force: true });
      }),
  };
}
