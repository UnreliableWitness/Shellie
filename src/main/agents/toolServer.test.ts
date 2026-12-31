import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tool } from './fileTools';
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
});
