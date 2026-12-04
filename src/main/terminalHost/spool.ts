import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import path from 'node:path';
import { sleep } from '../async';

/** As `UsageReceiver`'s limit: a request main would refuse is not kept either. */
const LIMIT = 5 * 1024 * 1024;
const RETRY_EVERY_MS = 100;
const SPOOLED = new Set(['/v1/logs', '/v1/metrics', '/v1/attention']);
export const RESTARTING = 'Shellie is restarting; try again in a moment.';

/** One spooled request, as `UsageReceiver.replay` reads it back. */
export type SpooledRequest = {
  path: string;
  contentType?: string;
  contentEncoding?: string;
  /** base64 */
  body: string;
  at: number;
};

function knownToken(given: unknown, tokens: Set<string>): boolean {
  if (typeof given !== 'string') return false;
  const g = Buffer.from(given, 'utf8');
  let found = false;
  for (const t of tokens) {
    const mine = Buffer.from(t, 'utf8');
    if (mine.length === g.length && timingSafeEqual(mine, g)) found = true;
  }
  return found;
}

const header = (v: string | string[] | undefined) =>
  typeof v === 'string' && v !== '' ? v : undefined;

/** Written whole under a `.tmp` name, then renamed: the replay reads only `.json`, so never half a request. */
async function keep(dir: string, r: SpooledRequest): Promise<void> {
  await mkdir(dir, { recursive: true });
  // Names sort in arrival order.
  const name = `${String(r.at).padStart(15, '0')}-${randomBytes(6).toString('hex')}.json`;
  const file = path.join(dir, name);
  await writeFile(`${file}.tmp`, JSON.stringify(r));
  await rename(`${file}.tmp`, file);
}

/** Whether the folder holds spooled requests. */
export async function hasSpooled(dir: string): Promise<boolean> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.some((n) => n.endsWith('.json'));
}

/**
 * Serves the usage port while main is away: OTLP logs and metrics, and attention with a known token, are written to
 * `dir` one file per request and answered `200 {}`, so the agents never notice and main replays them at launch.
 * `/v1/run` answers 503 (a run needs main). Binding retries while the port is still main's, for up to `retryMs`;
 * after that the host gives up (logged) and the requests meanwhile are lost, as without a spool.
 */
export async function startSpool(o: {
  port: number;
  dir: string;
  tokens(): Set<string>;
  retryMs: number;
  log?: (line: string) => void;
  /** Stops a bind still retrying. */
  signal?: AbortSignal;
}): Promise<{ close(): Promise<void> }> {
  const server = createServer((req, res) => handle(req, res));
  /** Files being written: a close waits for them, so the release sees every request the spool took. */
  const writing = new Set<Promise<void>>();

  function handle(req: IncomingMessage, res: ServerResponse): void {
    const reply = (status: number, body = '{}', type = 'application/json') => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    const p = (req.url ?? '').split('?')[0]!;
    if (p === '/v1/run') {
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
      !knownToken(req.headers['x-shellie-token'], o.tokens())
    ) {
      req.resume();
      return reply(403);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > LIMIT) {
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
      const w = keep(o.dir, {
        path: p,
        ...(contentType ? { contentType } : {}),
        ...(contentEncoding ? { contentEncoding } : {}),
        body: Buffer.concat(chunks).toString('base64'),
        at: Date.now(),
      }).then(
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

  const listen = () =>
    new Promise<NodeJS.ErrnoException | null>((resolve) => {
      const onError = (e: NodeJS.ErrnoException) => resolve(e);
      server.once('error', onError);
      server.listen(o.port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve(null);
      });
    });
  const closed = { close: async () => undefined };
  const deadline = Date.now() + o.retryMs;
  for (;;) {
    if (o.signal?.aborted) return closed;
    const e = await listen();
    if (!e) break;
    if (e.code !== 'EADDRINUSE' || Date.now() >= deadline) {
      o.log?.(
        e.code === 'EADDRINUSE'
          ? `usage spool: port ${o.port} is in use; agent usage until Shellie starts again is lost`
          : `usage spool: could not serve port ${o.port}: ${e.message}`,
      );
      return closed;
    }
    await sleep(RETRY_EVERY_MS);
  }
  const stop = async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      // Keep-alive connections would hold the close open.
      server.closeAllConnections();
    });
    await Promise.all(writing);
  };
  if (o.signal?.aborted) {
    await stop();
    return closed;
  }
  return { close: stop };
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
  let running: {
    ac: AbortController;
    spool: Promise<{ close(): Promise<void> }>;
  } | null = null;
  let closing: Promise<void> = Promise.resolve();
  return {
    start(port: number, tokens: () => Set<string>): Promise<void> {
      if (!running) {
        const ac = new AbortController();
        running = {
          ac,
          spool: startSpool({
            port,
            dir: o.dir,
            tokens,
            retryMs: o.retryMs,
            log: o.log,
            signal: ac.signal,
          }),
        };
      }
      return running.spool.then(() => undefined);
    },
    /** A second `stop` while the first still closes waits for that close too: the port is free when it answers. */
    async stop(): Promise<string | null> {
      const r = running;
      running = null;
      if (r) {
        r.ac.abort();
        closing = r.spool.then((s) => s.close());
      }
      await closing;
      return (await hasSpooled(o.dir)) ? o.dir : null;
    },
  };
}
