import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import {
  LOOK_LIMITS,
  LOOK_QUESTIONS,
  LookAskSchema,
  LookFailed,
  type LookAsk,
} from './azureLook';

/** Its name for the agents: Claude Code calls the tool `mcp__shellie__read_log`, OpenCode `shellie_read_log`. */
export const LOOK_SERVER = 'shellie';
export const LOOK_TOOL = 'read_log';
export const LOOKS_MAX = 10;
const BODY_MAX = 64 * 1024;

export type LookServer = {
  url: string;
  /** What the agent has to send along; it is new for each look. */
  headers: { authorization: string };
  /** How often it asked, also for what was refused. */
  asked: () => number;
  close: () => Promise<void>;
};

const RequestSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

/**
 * The one way out of an agent that looks: a server (MCP over HTTP) on this computer, for one agent, with one tool that
 * reads. Shellie serves it itself, so that no program has to be started for it, on Windows or anywhere.
 */
export async function startLookServer(o: {
  /** The names it may ask for. */
  logs: string[];
  read: (ask: LookAsk) => string | Promise<string>;
  max?: number;
}): Promise<LookServer> {
  const max = o.max ?? LOOKS_MAX;
  const secret = Buffer.from(`Bearer ${randomBytes(32).toString('hex')}`);
  const names = o.logs;
  let asked = 0;

  const tool = {
    name: LOOK_TOOL,
    description: `Reads the log of a running app. It only reads. At most ${max} times. The logs: ${names.join(', ')}.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['log', 'question'],
      properties: {
        log: { type: 'string', enum: names },
        question: {
          type: 'string',
          enum: [...LOOK_QUESTIONS],
          description:
            'errors: what was thrown, with where in the code. failed-requests: which calls to the app failed. slow: which calls take long.',
        },
        hours: {
          type: 'integer',
          minimum: 1,
          maximum: LOOK_LIMITS.hours,
          description: 'How far back to look; 24 when left out.',
        },
        word: {
          type: 'string',
          maxLength: LOOK_LIMITS.word,
          description:
            'Only what has this in it: a word of an error, a method or a route.',
        },
      },
    },
  };

  const call = async (params: Record<string, unknown> = {}) => {
    const say = (text: string, isError = false) => ({
      content: [{ type: 'text', text }],
      isError,
    });
    if (params.name !== LOOK_TOOL) return say('There is no such tool.', true);
    if (asked >= max)
      return say('You have looked as often as you may. Go on with it.', true);
    asked += 1;
    const ask = LookAskSchema.safeParse(params.arguments);
    if (!ask.success || !names.includes(ask.data.log))
      return say(
        'That cannot be asked. Use the names and questions of the tool; a word has only letters, digits, spaces and _ . / -',
        true,
      );
    try {
      return say(await o.read(ask.data));
    } catch (e) {
      return say(
        e instanceof LookFailed ? e.message : 'The log could not be read.',
        true,
      );
    }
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
          serverInfo: { name: LOOK_SERVER, version: '1' },
        });
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: [tool] });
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
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (part: Buffer) => {
      size += part.length;
      if (size > BODY_MAX) req.destroy();
      else parts.push(part);
    });
    req.on('error', () => undefined);
    req.on('end', () => {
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
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    headers: { authorization: secret.toString() },
    asked: () => asked,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
