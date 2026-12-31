import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { Tool } from './fileTools';

/** Room for a whole file that is written, and what JSON adds to it. */
const BODY_MAX = 8 * 1024 * 1024;

export type ToolServer = {
  url: string;
  /** What the agent sends along as `authorization: Bearer <token>`; new for each server. */
  token: string;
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

  const call = async (params: Record<string, unknown> = {}) => {
    const tool = o.tools.find((t) => t.name === params.name);
    let said;
    try {
      said = tool
        ? await tool.call(params.arguments)
        : { text: 'There is no such tool.', isError: true };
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

  const answer = async (body: string): Promise<unknown> => {
    const parsed = RequestSchema.safeParse(JSON.parse(body));
    if (!parsed.success) return null;
    const { id, method, params } = parsed.data;
    // It tells something and waits for nothing.
    if (id === undefined) return null;
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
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
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: 'Not here.' },
        };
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
    const end = (status: number, body?: unknown) => {
      res.writeHead(
        status,
        body === undefined ? {} : { 'content-type': 'application/json' },
      );
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!isAllowed(req)) return end(401);
    if (req.method !== 'POST') return end(405);
    let parts: Buffer[] = [];
    let size = 0;
    req.on('data', (part: Buffer) => {
      if (res.writableEnded) return;
      size += part.length;
      if (size <= maxBody) return void parts.push(part);
      // The rest is read and dropped: cutting the line can lose the answer on its way.
      parts = [];
      res.writeHead(413, { 'content-type': 'text/plain' });
      res.end('That is too large.');
    });
    req.on('error', () => undefined);
    req.on('end', () => {
      if (res.writableEnded) return;
      answer(Buffer.concat(parts).toString('utf8')).then(
        (said) => (said === null ? end(202) : end(200, said)),
        () => end(400),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

  const close = () => {
    o.signal?.removeEventListener('abort', close);
    return new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  };
  if (o.signal?.aborted) await close();
  else o.signal?.addEventListener('abort', close);

  return { url, token, close };
}
