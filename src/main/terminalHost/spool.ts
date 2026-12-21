import { randomBytes } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import path from 'node:path';
import { writeAtomic } from '../fsRetry';
import { tokenIn } from '../tokens';
// Type only: zod (in UsageReceiver) stays out of the host's bundle.
import type { SpooledRequest } from '../usage/UsageReceiver';
import { header, listenWithRetry, USAGE_BODY_LIMIT } from '../usage/wire';

const SPOOLED = new Set(['/v1/logs', '/v1/metrics', '/v1/attention']);
export const RESTARTING = 'Shellie is restarting; try again in a moment.';

/** Written whole under a `.tmp` name, then renamed: the replay reads only `.json`, so never half a request. */
async function keep(
  dir: string,
  r: SpooledRequest & { at: number },
): Promise<void> {
  // Names sort in arrival order.
  const name = `${String(r.at).padStart(15, '0')}-${randomBytes(6).toString('hex')}.json`;
  await writeAtomic(path.join(dir, name), JSON.stringify(r));
}

/** Whether the folder holds spooled requests. */
export async function hasSpooled(dir: string): Promise<boolean> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.some((n) => n.endsWith('.json'));
}

/**
 * Serves the usage port while main is away: OTLP logs and metrics, and attention with a known token, are written to
 * `dir` one file per request and answered `200 {}`, so the agents never notice and main replays them at launch.
 * `/v1/run` and `/v1/use` answer 503 (they need main). Binding retries while the port is still main's, for up to `retryMs`;
 * after that the host gives up (logged) and the requests meanwhile are lost, as without a spool. `listening` settles
 * once the bind did (true when it listens); `close` also ends a bind still retrying.
 */
export function startSpool(o: {
  port: number;
  dir: string;
  tokens(): Set<string>;
  retryMs: number;
  log?: (line: string) => void;
}): { listening: Promise<boolean>; close(): Promise<void> } {
  const server = createServer((req, res) => handle(req, res));
  /** Files being written: a close waits for them, so the release sees every request the spool took. */
  const writing = new Set<Promise<void>>();
  let stopped = false;
  // Made once; a write into a folder that could not be made fails (500).
  const folder = mkdir(o.dir, { recursive: true }).catch(() => undefined);

  function handle(req: IncomingMessage, res: ServerResponse): void {
    const reply = (status: number, body = '{}', type = 'application/json') => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    const p = (req.url ?? '').split('?')[0]!;
    if (p === '/v1/run' || p === '/v1/use') {
      req.resume();
      return reply(503, RESTARTING, 'text/plain; charset=utf-8');
    }
    if (!SPOOLED.has(p)) {
      req.resume();
      return reply(404);
    }
    if (req.method !== 'POST') {
      req.resume();
      return reply(405);
    }
    if (
      p === '/v1/attention' &&
      !tokenIn(req.headers['x-shellie-token'], o.tokens())
    ) {
      req.resume();
      return reply(403);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > USAGE_BODY_LIMIT) {
        tooBig = true;
        reply(413);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return;
      const contentType = header(req.headers['content-type']);
      const contentEncoding = header(req.headers['content-encoding']);
      const w = folder
        .then(() =>
          keep(o.dir, {
            path: p,
            ...(contentType ? { contentType } : {}),
            ...(contentEncoding ? { contentEncoding } : {}),
            body: Buffer.concat(chunks).toString('base64'),
            at: Date.now(),
          }),
        )
        .then(
          () => reply(200),
          (e: unknown) => {
            o.log?.(`usage spool: could not write a request: ${String(e)}`);
            reply(500);
          },
        );
      writing.add(w);
      void w.finally(() => writing.delete(w));
    });
  }

  const listening = listenWithRetry(
    server,
    o.port,
    o.retryMs,
    () => stopped,
  ).then((e) => {
    if (e === null) return true;
    if (e !== 'stopped')
      o.log?.(
        e.code === 'EADDRINUSE'
          ? `usage spool: port ${o.port} is in use; agent usage until Shellie starts again is lost`
          : `usage spool: could not serve port ${o.port}: ${e.message}`,
      );
    return false;
  });
  return {
    listening,
    async close() {
      stopped = true;
      if (await listening)
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          // Keep-alive connections would hold the close open.
          server.closeAllConnections();
        });
      await Promise.all(writing);
    },
  };
}

/**
 * The host's spool as the core uses it: one at a time, a `stop` while a bind still retries ends it, and `stop`
 * answers `dir` when it holds requests (also ones an earlier host left).
 */
export function spoolPort(o: {
  dir: string;
  retryMs: number;
  log(line: string): void;
}) {
  let running: ReturnType<typeof startSpool> | null = null;
  let closing: Promise<void> = Promise.resolve();
  return {
    start(port: number, tokens: () => Set<string>): Promise<void> {
      running ??= startSpool({
        port,
        dir: o.dir,
        tokens,
        retryMs: o.retryMs,
        log: o.log,
      });
      return running.listening.then(() => undefined);
    },
    /** A second `stop` while the first still closes waits for that close too: the port is free when it answers. */
    async stop(): Promise<string | null> {
      const r = running;
      running = null;
      if (r) closing = r.close();
      await closing;
      return (await hasSpooled(o.dir)) ? o.dir : null;
    },
  };
}
