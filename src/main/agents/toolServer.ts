import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { Tool } from './fileTools';

/** Room for a whole file that is written, and what JSON adds to it. */
const BODY_MAX = 8 * 1024 * 1024;
/** How long `close` waits for a call that is under way. */
const CLOSE_WAIT_MS = 2000;
/** How long a refused sender has to read why. */
const LINGER_MS = 500;

export type ToolServer = {
  url: string;
  /** What the agent sends along as `authorization: Bearer <token>`; new for each server. */
  token: string;
  /** Whether an agent has asked which tools there are. */
  wasFound: () => boolean;
  close: () => Promise<void>;
};

const RequestSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Tools for one agent: a server (MCP over HTTP) on this computer only. Shellie serves it itself, so that no program
 * has to be started for it, on Windows or anywhere.
 */
export async function startToolServer(o: {
  /** What the server calls itself. */
  name: string;
  tools: Tool[];
  /** Closes the server when it aborts. */
  signal?: AbortSignal;
  /** A request larger than this many bytes is refused. */
  maxBody?: number;
}): Promise<ToolServer> {
  const maxBody = o.maxBody ?? BODY_MAX;
  const token = randomBytes(32).toString('hex');
  const secret = Buffer.from(`Bearer ${token}`);
  const stop = new AbortController();
  const running = new Set<Promise<unknown>>();
  let wasFound = false;

  const run = async (tool: Tool, args: unknown) => {
    const answer = tool.call(args, stop.signal);
    running.add(answer);
    try {
      return await answer;
    } finally {
      running.delete(answer);
    }
  };

  const call = async (params: Record<string, unknown> = {}) => {
    const tool = o.tools.find((t) => t.name === params.name);
    let said;
    try {
      if (stop.signal.aborted)
        said = { text: 'This has stopped.', isError: true };
      else if (!tool) said = { text: 'There is no such tool.', isError: true };
      else said = await run(tool, params.arguments);
    } catch (e) {
      // Its message can quote the arguments, so only its kind is logged.
      console.error(`The tool ${tool?.name} threw ${(e as Error)?.name}.`);
      said = { text: 'That did not work.', isError: true };
    }
    return 'image' in said
      ? { content: [{ type: 'image', ...said.image }], isError: false }
      : {
          content: [{ type: 'text', text: said.text }],
          isError: said.isError ?? false,
        };
  };

  /** The status and, unless there is nothing to say, the body of the answer. */
  const answer = async (body: string): Promise<[number, unknown?]> => {
    const parsed = RequestSchema.safeParse(JSON.parse(body));
    if (!parsed.success)
      return [
        400,
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'That is not a request.' },
        },
      ];
    const { id, method, params } = parsed.data;
    // It tells something and waits for nothing.
    if (id === undefined) return [202];
    const ok = (result: unknown): [number, unknown] => [
      200,
      { jsonrpc: '2.0', id, result },
    ];
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: o.name, version: '1' },
        });
      case 'ping':
        return ok({});
      case 'tools/list':
        wasFound = true;
        return ok({
          tools: o.tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        });
      case 'tools/call':
        return ok(await call(params));
      default:
        return [
          200,
          {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: 'Not here.' },
          },
        ];
    }
  };

  const isAllowed = (req: http.IncomingMessage) => {
    const said = Buffer.from(req.headers.authorization ?? '');
    return (
      said.length === secret.length &&
      timingSafeEqual(said, secret) &&
      // A page in a browser always names itself.
      req.headers.origin === undefined
    );
  };

  const server = http.createServer((req, res) => {
    let isRefused = false;
    const refuse = (status: number, why: string) => {
      isRefused = true;
      // Nothing more is read. The answer is not ended: Node would then take in all that still comes.
      req.pause();
      res.writeHead(status, {
        connection: 'close',
        'content-type': 'text/plain',
        'content-length': Buffer.byteLength(why),
      });
      res.write(why);
      setTimeout(() => req.socket.destroy(), LINGER_MS);
    };
    const end = (status: number, body?: unknown) => {
      res.writeHead(
        status,
        body === undefined ? {} : { 'content-type': 'application/json' },
      );
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!isAllowed(req)) return refuse(401, 'Not allowed.');
    // A whole answer, on a line that stays: OpenCode drops the server's tools when this one is cut off.
    if (req.method === 'GET') return end(405);
    if (req.method !== 'POST') return refuse(405, 'Only POST.');
    let parts: Buffer[] = [];
    let size = 0;
    req.on('data', (part: Buffer) => {
      if (isRefused) return;
      size += part.length;
      if (size <= maxBody) return void parts.push(part);
      parts = [];
      refuse(413, 'That is too large.');
    });
    req.on('error', () => undefined);
    req.on('end', () => {
      if (isRefused) return;
      answer(Buffer.concat(parts).toString('utf8')).then(
        ([status, body]) => end(status, body),
        () => end(400),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

  const close = async () => {
    o.signal?.removeEventListener('abort', close);
    stop.abort();
    const gone = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    // What is under way may finish, so that the files are quiet afterwards.
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(running),
      new Promise((resolve) => (timer = setTimeout(resolve, CLOSE_WAIT_MS))),
    ]);
    clearTimeout(timer);
    await gone;
  };
  if (o.signal?.aborted) await close();
  else o.signal?.addEventListener('abort', close);

  return { url, token, wasFound: () => wasFound, close };
}
