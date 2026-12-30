import type { IncomingMessage, Server } from 'node:http';
import { sleep } from '../async';

/**
 * What the usage receiver and the terminal host's spool (which stands in for it while Shellie is away) share. No
 * electron and no zod here: the spool runs in the terminal host, on plain Node.
 */

/** The largest body either takes: a request main would refuse is not spooled either. */
export const USAGE_BODY_LIMIT = 5 * 1024 * 1024;

/** A request header's value; undefined when it is missing, repeated or empty. */
export const header = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;

/** Reads a request's body for `done`. One over `limit` bytes gets `tooLarge`'s answer and is cut off, and `done` is not called. */
export function readBody(
  req: IncomingMessage,
  limit: number,
  tooLarge: () => void,
  done: (body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  let size = 0;
  let tooBig = false;
  req.on('data', (c: Buffer) => {
    size += c.length;
    if (size > limit) {
      tooBig = true;
      tooLarge();
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('end', () => {
    if (!tooBig) done(Buffer.concat(chunks));
  });
}

/** How often a bind is tried again while the port is still taken (by the other side letting go of it). */
const RETRY_EVERY_MS = 100;

/**
 * Binds `server` to 127.0.0.1:`port`, trying again while the port is in use, for up to `retryMs`. Null once it
 * listens; otherwise the last error, or 'stopped' when `shouldStop` said so before an attempt.
 */
export async function listenWithRetry(
  server: Server,
  port: number,
  retryMs: number,
  shouldStop: () => boolean = () => false,
): Promise<NodeJS.ErrnoException | 'stopped' | null> {
  const deadline = Date.now() + retryMs;
  for (;;) {
    if (shouldStop()) return 'stopped';
    const e = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      const onError = (err: NodeJS.ErrnoException) => resolve(err);
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve(null);
      });
    });
    if (!e) return null;
    if (e.code !== 'EADDRINUSE' || Date.now() >= deadline) return e;
    await sleep(RETRY_EVERY_MS);
  }
}
