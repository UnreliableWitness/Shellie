import { existsSync, promises as fs, mkdtempSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startLookServer } from '../bots/look/lookServer';
import { fileTools, type Tool } from './fileTools';
import { startToolServer, type ToolServer } from './toolServer';

const schema = { type: 'object', properties: { word: { type: 'string' } } };
const say: Tool = {
  name: 'say',
  description: 'Says it back.',
  inputSchema: schema,
  call: async (args) => ({ text: (args as { word: string }).word }),
};
const tool = (name: string, call: Tool['call']): Tool => ({
  name,
  description: name,
  inputSchema: schema,
  call,
});
const TOOLS = [
  say,
  tool('look', async () => ({
    image: { data: 'aGk=', mimeType: 'image/png' },
  })),
  tool('no', async () => ({ text: 'Not that.', isError: true })),
  tool('break', async () => {
    throw new Error('secret-name');
  }),
];

let servers: ToolServer[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
  vi.restoreAllMocks();
});

const start = async (
  o: Partial<Parameters<typeof startToolServer>[0]> = {},
) => {
  const s = await startToolServer({ name: 'files', tools: TOOLS, ...o });
  servers.push(s);
  const auth = { authorization: `Bearer ${s.token}` };
  const post = (body: string, headers: Record<string, string> = auth) =>
    fetch(s.url, { method: 'POST', headers, body });
  const send = (
    method: string,
    params?: unknown,
    headers?: Record<string, string>,
  ) => post(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), headers);
  const result = async (method: string, params?: unknown) =>
    ((await (await send(method, params)).json()) as { result: unknown }).result;
  const call = (name: string, args: unknown = {}) =>
    result('tools/call', { name, arguments: args });
  return { s, auth, post, send, result, call };
};
const text = (t: string, isError = false) => ({
  content: [{ type: 'text', text: t }],
  isError,
});

describe('the tool server', () => {
  it('answers only who has its token', async () => {
    const { s, auth, send } = await start();
    const other = await start();
    expect((await send('ping', {}, {})).status).toBe(401);
    expect((await send('ping', {}, other.auth)).status).toBe(401);
    expect(
      (await send('ping', {}, { ...auth, origin: 'http://x.test' })).status,
    ).toBe(401);
    expect((await fetch(s.url, { headers: auth })).status).toBe(405);
    expect(s.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  });

  it('says no to a GET without hanging up', async () => {
    // OpenCode asks with one whether the server also sends by itself, and drops all tools when the line is cut.
    const { s, auth } = await start();
    const res = await fetch(s.url, { headers: auth });
    expect(res.status).toBe(405);
    expect(res.headers.get('connection')).not.toBe('close');
    expect(await res.text()).toBe('');
  });

  it('knows whether an agent asked for the tools', async () => {
    const { s, send } = await start();
    await send('ping');
    expect(s.wasFound()).toBe(false);
    await send('tools/list');
    expect(s.wasFound()).toBe(true);
  });

  it('speaks MCP', async () => {
    const { send, result, post } = await start();
    expect(
      await result('initialize', { protocolVersion: '2025-03-26' }),
    ).toEqual({
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'files', version: '1' },
    });
    const told = await post(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    );
    expect(told.status).toBe(202);
    expect(await result('ping')).toEqual({});
    expect(await result('tools/list')).toEqual({
      tools: TOOLS.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    });
    expect(await (await send('resources/list')).json()).toMatchObject({
      error: { code: -32601 },
    });
    expect((await post('not json')).status).toBe(400);
  });

  it('calls a tool', async () => {
    const { call } = await start();
    expect(await call('say', { word: 'hello' })).toEqual(text('hello'));
    expect(await call('no')).toEqual(text('Not that.', true));
    expect(await call('look')).toEqual({
      content: [{ type: 'image', data: 'aGk=', mimeType: 'image/png' }],
      isError: false,
    });
    expect(await call('gone')).toEqual(text('There is no such tool.', true));
  });

  it('keeps what a thrown error says, and the arguments, to itself', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { s, call } = await start();
    expect(await call('break', { word: 'argument' })).toEqual(
      text('That did not work.', true),
    );
    const logged = log.mock.calls.join(' ');
    for (const secret of ['secret-name', 'argument', s.token])
      expect(logged).not.toContain(secret);
  });

  it('takes a written file, and no body over its limit', async () => {
    const { call, post } = await start();
    const word = 'a'.repeat(6 * 1024 * 1024);
    expect(await call('say', { word })).toEqual(text(word));
    const over = await post('a'.repeat(8 * 1024 * 1024 + 1));
    expect(over.status).toBe(413);
    expect(await over.text()).toBe('That is too large.');
  });

  it('takes the limit it is given, also without a length up front', async () => {
    const { s, auth, post } = await start({ maxBody: 100 });
    expect((await post('a'.repeat(101))).status).toBe(413);
    const parts = new ReadableStream({
      start(c) {
        for (let i = 0; i < 3; i++) c.enqueue(new Uint8Array(60));
        c.close();
      },
    });
    const streamed = await fetch(s.url, {
      method: 'POST',
      headers: auth,
      body: parts,
      duplex: 'half',
    } as RequestInit);
    expect(streamed.status).toBe(413);
  });

  it('is gone after close, also while a client hangs', async () => {
    let running = () => {};
    const isRunning = new Promise<void>((r) => (running = r));
    let finish = () => {};
    const hang = tool('hang', () => {
      running();
      return new Promise((r) => (finish = () => r({ text: 'late' })));
    });
    const { s, send } = await start({ tools: [hang] });
    const hanging = expect(
      send('tools/call', { name: 'hang' }),
    ).rejects.toThrow();
    await isRunning;
    await s.close();
    await hanging;
    finish();
    await expect(send('ping')).rejects.toThrow();
  });

  it('is gone when its signal aborts', async () => {
    const abort = new AbortController();
    const { send } = await start({ signal: abort.signal });
    expect((await send('ping')).status).toBe(200);
    abort.abort();
    await expect(send('ping')).rejects.toThrow();
  });

  it('is gone at once when its signal had aborted already', async () => {
    const { send } = await start({ signal: AbortSignal.abort() });
    await expect(send('ping')).rejects.toThrow();
  });

  it('starts no write after close, and lets the one under way finish', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'tool-server-'));
    const tools = fileTools({
      base: root,
      read: [root],
      write: [root],
      neverWrite: [],
    });
    const write = tools.find((t) => t.name === 'write_file')!;
    let asked = 0;
    const counted: Tool = {
      ...write,
      call: (args, signal) => {
        asked++;
        return write.call(args, signal);
      },
    };
    const { s, call } = await start({ tools: [counted] });
    let closed: Promise<void> | undefined;
    let isClosing = () => {};
    const closing = new Promise<void>((r) => (isClosing = r));
    const writeFile = fs.writeFile;
    vi.spyOn(fs, 'writeFile').mockImplementation(async (...a) => {
      if (!closed) {
        while (asked < 2) await sleep(5);
        closed = s.close();
        isClosing();
        await sleep(100);
      }
      return writeFile(...a);
    });
    const onDisk = () =>
      ['a.txt', 'b.txt'].filter((f) => existsSync(path.join(root, f)));
    try {
      const sent = ['a.txt', 'b.txt'].map((file) =>
        call('write_file', { path: file, content: 'x' }).catch(() => null),
      );
      await closing;
      await closed;
      expect(onDisk()).toHaveLength(1);
      await sleep(100);
      expect(onDisk()).toHaveLength(1);
      await Promise.all(sent);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it.each([
    ['without a token', 401, false],
    ['with a body over the limit', 413, true],
  ])('cuts off a sender %s', async (_, status, hasToken) => {
    const { s, auth } = await start({ maxBody: 100 });
    const socket = net.connect(Number(new URL(s.url).port), '127.0.0.1');
    let said = '';
    let sent = 0;
    socket.on('data', (d) => (said += d));
    socket.on('error', () => undefined);
    const gone = new Promise<void>((r) => socket.on('close', () => r()));
    socket.write(
      `POST /mcp HTTP/1.1\r\nhost: x\r\ncontent-length: 1000000000\r\n${
        hasToken ? `authorization: ${auth.authorization}\r\n` : ''
      }\r\n`,
    );
    const part = Buffer.alloc(64 * 1024);
    const push = () => {
      if (socket.destroyed) return;
      sent += part.length;
      socket.write(part, () => setImmediate(push));
    };
    push();
    await gone;
    expect(said).toMatch(new RegExp(`^HTTP/1.1 ${status} `));
    expect(said.toLowerCase()).toContain('connection: close');
    expect(sent).toBeLessThan(64 * 1024 * 1024);
  });

  it.each([
    '[{"jsonrpc":"2.0","id":1,"method":"ping"}]',
    '{"jsonrpc":"2.0","id":1}',
    '{"jsonrpc":"2.0","id":1,"method":"ping","params":[]}',
    '{"jsonrpc":"2.0","id":null,"method":"ping"}',
    'null',
  ])('says that %s is not a request', async (body) => {
    const { post } = await start();
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    });
  });
});

describe('the look server', () => {
  it('takes no more than 64 KiB', async () => {
    const look = await startLookServer({ logs: ['shop'], read: () => '' });
    servers.push({ ...look, token: '', wasFound: () => false });
    const res = await fetch(look.url, {
      method: 'POST',
      headers: look.headers,
      body: 'a'.repeat(64 * 1024 + 1),
    });
    expect(res.status).toBe(413);
  });
});
