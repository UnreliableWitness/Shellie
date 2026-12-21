import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  AttentionPostSchema,
  clampMessage,
  type AttentionSignal,
} from '../../shared/attention';
import type { UsageEvent } from '../../shared/usage';
import { mapLimit } from '../async';
import { RUN_EXIT, type RunHub } from '../secrets/RunHub';
import { perf } from '../telemetry/perf';
import { tokenIn } from '../tokens';
import {
  type ClaudeActive,
  parseClaudeActiveTime,
  parseClaudeLogs,
} from './otlp';
import { header, listenWithRetry, USAGE_BODY_LIMIT } from './wire';

/** A request the terminal host spooled while Shellie was away (see `terminalHost/spool.ts`). */
export const SpooledSchema = z.object({
  path: z.string(),
  contentType: z.string().optional(),
  contentEncoding: z.string().optional(),
  /** base64 */
  body: z.string(),
  /** When the spool took it (ms); the file names sort by it. */
  at: z.number().optional(),
});
export type SpooledRequest = z.infer<typeof SpooledSchema>;

/** The terminal a spooled attention signal is for; null for anything else (or a body that does not say). */
function signalTerminal(r: SpooledRequest): string | null {
  if (r.path !== '/v1/attention') return null;
  try {
    const id = (
      JSON.parse(Buffer.from(r.body, 'base64').toString('utf8')) as {
        terminalId?: unknown;
      }
    ).terminalId;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

const isJson = (contentType: string | undefined) =>
  (contentType ?? '').toLowerCase().startsWith('application/json');

/** A `shellie run` request is a name and its arguments. */
const RUN_LIMIT = 1024 * 1024;
/** A `shellie use` request is one repository name. */
const USE_LIMIT = 16 * 1024;

const RunPostSchema = z.object({
  name: z.string().max(200),
  args: z.array(z.string()).max(200).default([]),
  workspace: z.string().max(4096).optional(),
  terminal: z.string().max(200).optional(),
});

/** The run route's side of RunHub. */
const ROUTES = new Set([
  '/v1/logs',
  '/v1/metrics',
  '/v1/attention',
  '/v1/run',
  '/v1/use',
]);

export type RunRoute = Pick<RunHub, 'taskFor' | 'names' | 'start' | 'use'>;
type Status = { listening: boolean; port: number; error: string | null };

/**
 * OTLP/HTTP JSON endpoint on 127.0.0.1 for Claude Code log events, the attention route for the OpenCode plugin,
 * and `/v1/run` for the `shellie run` shim (a per-task bearer token).
 */
export class UsageReceiver {
  private server: Server | null = null;
  private current: Status = { listening: false, port: 0, error: null };

  constructor(
    private readonly onEvents: (events: UsageEvent[]) => void,
    private readonly onActiveTime?: (points: ClaudeActive[]) => void,
    /** `tokens`: this launch's attention token and the old ones running terminals still hold. */
    private readonly attention?: {
      tokens(): Set<string>;
      onSignal: (terminalId: string, s: AttentionSignal) => boolean;
    },
    private readonly runs?: RunRoute,
  ) {}

  get status(): Status {
    return this.current;
  }

  /** `retryMs`: keep trying a port in use this long (the terminal host is letting go of it). */
  async start(port: number, o: { retryMs?: number } = {}): Promise<Status> {
    await this.stop();
    const server = createServer((req, res) => this.handle(req, res));
    const e = await listenWithRetry(server, port, o.retryMs ?? 0);
    if (e === null) {
      this.server = server;
      this.current = { listening: true, port, error: null };
    } else {
      const inUse = e !== 'stopped' && e.code === 'EADDRINUSE';
      this.current = {
        listening: false,
        port,
        error: inUse
          ? `Port ${port} is in use by another program`
          : e === 'stopped'
            ? null
            : e.message,
      };
    }
    return this.current;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    this.current = { ...this.current, listening: false };
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  /** Refuses what it can before the body is read, then reads the body and processes it. */
  private handle(req: IncomingMessage, res: ServerResponse): void {
    const reply = (status: number) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end('{}');
    };
    const path = (req.url ?? '').split('?')[0]!;
    // Metric `usage.receive.ms`: a refused post (400, 413, 415, 500) is AI usage that was not priced.
    const t0 = performance.now();
    res.once('finish', () => {
      const route = ROUTES.has(path) ? path : 'other';
      const ok = res.statusCode < 400;
      perf.record(
        'usage.receive.ms',
        ok ? route : `${route} ${res.statusCode}`,
        performance.now() - t0,
        ok ? 'ok' : 'failed',
      );
    });
    if (path === '/v1/run' && this.runs !== undefined)
      return this.handleRun(req, res, this.runs);
    if (path === '/v1/use' && this.runs !== undefined)
      return this.handleUse(req, res, this.runs);
    const headers = {
      contentType: header(req.headers['content-type']),
      contentEncoding: header(req.headers['content-encoding']),
      token: header(req.headers['x-shellie-token']),
    };
    const refused = this.refuse(path, req.method, headers);
    if (refused !== null) {
      req.resume();
      return reply(refused);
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
      reply(this.process(path, headers, Buffer.concat(chunks)));
    });
  }

  /** Whether this receiver takes posts on `path` (attention only when it has an attention route). */
  private serves(path: string): boolean {
    return (
      path === '/v1/logs' ||
      path === '/v1/metrics' ||
      (path === '/v1/attention' && this.attention !== undefined)
    );
  }

  /**
   * The status for a request refused before its body is read; null when the body decides. In this order: an
   * unknown route is 404 whatever the method, then anything but POST is 405, then a wrong attention token 403, then
   * a body that is not JSON 415.
   */
  private refuse(
    path: string,
    method: string | undefined,
    headers: { contentType?: string; token?: string },
  ): number | null {
    if (!this.serves(path)) return 404;
    if (method !== 'POST') return 405;
    if (
      path === '/v1/attention' &&
      !tokenIn(headers.token, this.attention!.tokens())
    )
      return 403;
    return isJson(headers.contentType) ? null : 415;
  }

  /**
   * Handles one posted body (logs, metrics or attention) and answers the status for it. The route and the type are
   * checked here too: a spooled request (`replay`) passed only the spool's checks, which have no type check, and an
   * attention route may be gone. The token is not: the terminal host checked it when it spooled the request.
   */
  process(
    path: string,
    headers: { contentType?: string; contentEncoding?: string },
    body: Buffer,
  ): number {
    if (!this.serves(path)) return 404;
    if (!isJson(headers.contentType)) return 415;
    if (body.length > USAGE_BODY_LIMIT) return 413;
    if (path === '/v1/attention') {
      let post: ReturnType<typeof AttentionPostSchema.parse>;
      try {
        post = AttentionPostSchema.parse(JSON.parse(body.toString('utf8')));
      } catch {
        return 400;
      }
      const { terminalId, state, kind } = post;
      const message = post.message ? clampMessage(post.message) : '';
      const known = this.attention!.onSignal(terminalId, {
        state,
        ...(kind ? { kind } : {}),
        ...(message ? { message } : {}),
      });
      return known ? 200 : 404;
    }
    let events: UsageEvent[] = [];
    let skipped = 0;
    let active: ClaudeActive[] = [];
    try {
      let buf = body;
      if ((headers.contentEncoding ?? '').toLowerCase() === 'gzip')
        buf = gunzipSync(buf, { maxOutputLength: USAGE_BODY_LIMIT });
      const doc: unknown = JSON.parse(buf.toString('utf8'));
      if (path === '/v1/metrics') active = parseClaudeActiveTime(doc);
      else ({ events, skipped } = parseClaudeLogs(doc));
    } catch (e) {
      const tooLarge =
        (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ||
        (e instanceof RangeError && /larger|size/i.test(e.message));
      return tooLarge ? 413 : 400;
    }
    if (skipped > 0)
      console.warn(
        `[usage] skipped ${skipped} api_request record(s) without a model or request id`,
      );
    try {
      if (events.length > 0) this.onEvents(events);
      if (active.length > 0) this.onActiveTime?.(active);
    } catch (e) {
      console.error('[usage] failed to handle usage data', e);
      return 500;
    }
    return 200;
  }

  /**
   * Hands what the terminal host spooled while Shellie was away to `process`, in arrival order (the file names).
   * All files are read first (32 at a time) and then applied in one synchronous loop, so nothing live comes between
   * the spooled requests. Live attention that arrives during the read can still be overwritten by an older spooled
   * signal for the same terminal, applied after it. Of the spooled attention only the last per terminal is applied
   * (older ones would raise notifications that are over). A handled file is deleted, and so is one refused with a
   * 4xx (it never succeeds); one that got a 500 stays for the next launch. `replayed` counts the handled ones,
   * `failed` the kept.
   */
  async replay(dir: string): Promise<{ replayed: number; failed: number }> {
    const names = (await readdir(dir).catch(() => [] as string[]))
      .filter((n) => n.endsWith('.json'))
      .sort();
    const read = await mapLimit(names, 32, async (name) => {
      const file = join(dir, name);
      try {
        const r = SpooledSchema.parse(JSON.parse(await readFile(file, 'utf8')));
        return { file, r, terminal: signalTerminal(r) };
      } catch {
        return { file, r: null, terminal: null };
      }
    });
    // The last spooled attention per terminal; the others are superseded.
    const lastSignal = new Map<string, number>();
    read.forEach(({ terminal }, i) => {
      if (terminal !== null) lastSignal.set(terminal, i);
    });
    let replayed = 0;
    let failed = 0;
    const done: string[] = [];
    // No awaits in this loop: nothing live comes between the spooled requests.
    read.forEach(({ file, r, terminal }, i) => {
      const status = !r
        ? 400 // Unreadable: it never succeeds either.
        : terminal !== null && lastSignal.get(terminal) !== i
          ? 200 // Superseded by a later signal for its terminal.
          : this.process(r.path, r, Buffer.from(r.body, 'base64'));
      if (status >= 500) {
        failed++;
        return;
      }
      if (status < 400) replayed++;
      done.push(file);
    });
    await Promise.all(
      done.map((f) => rm(f, { force: true }).catch(() => undefined)),
    );
    const refused = done.length - replayed;
    if (refused > 0)
      console.warn(
        `[usage] dropped ${refused} spooled request(s) refused on replay`,
      );
    return { replayed, failed };
  }

  /**
   * `shellie run`: GET lists the task's names, POST runs one. The bearer token says which task; a wrong one is
   * 401. The body is JSON `{ name, args, workspace?, terminal? }` or a form (`name`, `arg` repeated, ...: the sh
   * shim cannot build JSON safely). The answer streams as text and ends with the line `\0exit:<code>`.
   */
  private handleRun(
    req: IncomingMessage,
    res: ServerResponse,
    runs: RunRoute,
  ): void {
    const fail = (status: number, text: string) => {
      req.resume();
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(text ? `${text}\n` : '');
    };
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const taskId = auth ? runs.taskFor(auth[1]!) : null;
    // No body: the shim prints its own message.
    if (taskId === null) return fail(401, '');
    let ended = false;
    let last = '\n';
    const stream = () =>
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
    const out = (chunk: string) => {
      if (ended || chunk === '' || res.destroyed) return;
      last = chunk;
      res.write(chunk);
    };
    const end = (code: number) => {
      if (ended || res.destroyed) return;
      ended = true;
      res.end(`${last.endsWith('\n') ? '' : '\n'}${RUN_EXIT}${code}\n`);
    };
    if (req.method === 'GET') {
      const folder =
        new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get(
          'workspace',
        ) ?? undefined;
      req.resume();
      void runs.names(taskId, folder).then(
        (names) => {
          stream();
          out(
            names.length > 0
              ? `Commands for shellie run: ${names.join(', ')}\n`
              : 'This task has no commands for shellie run; add them under run: in .shellie.yml\n',
          );
          end(0);
        },
        () => fail(500, 'Shellie could not read the commands'),
      );
      return;
    }
    if (req.method !== 'POST') return fail(405, 'Use GET or POST');
    const type = (req.headers['content-type'] ?? '').toLowerCase();
    const form = type.startsWith('application/x-www-form-urlencoded');
    if (!form && !type.startsWith('application/json'))
      return fail(415, 'Send JSON or a form');
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > RUN_LIMIT) {
        tooBig = true;
        fail(413, 'Too large');
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return;
      let body: z.infer<typeof RunPostSchema>;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        if (form) {
          const p = new URLSearchParams(text);
          body = RunPostSchema.parse({
            name: p.get('name'),
            args: p.getAll('arg'),
            workspace: p.get('workspace') ?? undefined,
            terminal: p.get('terminal') || undefined,
          });
        } else body = RunPostSchema.parse(JSON.parse(text));
      } catch {
        return fail(400, 'Expected a name and string arguments');
      }
      const ac = new AbortController();
      // The agent cancelled (or the shim died): the run stops.
      res.on('close', () => {
        if (!ended) ac.abort();
      });
      stream();
      runs
        .start(taskId, body.name, body.args, out, {
          ...(body.workspace ? { workspace: body.workspace } : {}),
          ...(body.terminal ? { terminal: body.terminal } : {}),
          signal: ac.signal,
        })
        .then(end, () => {
          out('Shellie could not run the command\n');
          end(1);
        });
    });
  }

  /**
   * `shellie use <repo>`: a form with `repo`, the bearer token says which task (a wrong one is 403). The answer
   * streams the progress lines, then the path, and ends with the line `\0exit:<code>`.
   */
  private handleUse(
    req: IncomingMessage,
    res: ServerResponse,
    runs: RunRoute,
  ): void {
    const fail = (status: number, text: string) => {
      req.resume();
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(text ? `${text}\n` : '');
    };
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const taskId = auth ? runs.taskFor(auth[1]!) : null;
    if (taskId === null) return fail(403, '');
    if (req.method !== 'POST') return fail(405, 'Use POST');
    const type = (req.headers['content-type'] ?? '').toLowerCase();
    if (!type.startsWith('application/x-www-form-urlencoded'))
      return fail(415, 'Send a form');
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > USE_LIMIT) {
        tooBig = true;
        fail(413, 'Too large');
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return;
      const repo = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
        .get('repo')
        ?.trim();
      if (!repo || repo.length > 200)
        return fail(400, 'Usage: shellie use <repo>');
      let ended = false;
      let last = '\n';
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      const out = (chunk: string) => {
        if (ended || chunk === '' || res.destroyed) return;
        last = chunk;
        res.write(chunk);
      };
      const end = (code: number) => {
        if (ended || res.destroyed) return;
        ended = true;
        res.end(`${last.endsWith('\n') ? '' : '\n'}${RUN_EXIT}${code}\n`);
      };
      const ac = new AbortController();
      res.on('close', () => {
        if (!ended) ac.abort();
      });
      runs.use(taskId, repo, out, ac.signal).then(end, () => {
        out('Shellie could not use that repository\n');
        end(1);
      });
    });
  }
}
