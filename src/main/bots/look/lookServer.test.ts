import { afterEach, describe, expect, it, vi } from 'vitest';
import { LookFailed } from './azureLook';
import { startLookServer, type LookServer } from './lookServer';

let server: LookServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});
const start = async (read = vi.fn(async () => 'errors: none'), max = 10) => {
  server = await startLookServer({
    logs: ['shop'],
    read,
    max,
  });
  const s = server;
  const send = (
    method: string,
    params?: unknown,
    headers: Record<string, string> = s.headers,
  ) =>
    fetch(s.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  const look = async (args: unknown) =>
    (
      (await (
        await send('tools/call', { name: 'read_log', arguments: args })
      ).json()) as {
        result: { isError: boolean; content: { text: string }[] };
      }
    ).result;
  return { s, read, send, look };
};
const ASK = { log: 'shop', question: 'errors' };

describe('the way out of an agent that looks', () => {
  it('has one tool, and reads with it', async () => {
    const { send, look, read } = await start();
    const list = (await (await send('tools/list')).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual(['read_log']);
    expect(await look(ASK)).toMatchObject({
      isError: false,
      content: [{ text: 'errors: none' }],
    });
    expect(read).toHaveBeenCalledWith({ ...ASK, hours: 24 });
  });

  it.each([
    { ...ASK, log: 'bank' },
    { ...ASK, question: 'drop' },
    { ...ASK, word: '" | take 5' },
    { ...ASK, query: 'exceptions' },
    null,
  ])('does not read %o', async (args) => {
    const { look, read } = await start();
    expect((await look(args)).isError).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });

  it('answers only the agent it is for', async () => {
    const { s, send } = await start();
    expect((await send('tools/list', {}, {})).status).toBe(401);
    expect(
      (await send('tools/list', {}, { authorization: 'Bearer no' })).status,
    ).toBe(401);
    expect(
      (await send('tools/list', {}, { ...s.headers, origin: 'http://x.test' }))
        .status,
    ).toBe(401);
    expect(s.url).toContain('127.0.0.1');
  });

  it('stops after so many', async () => {
    const { look, read } = await start(undefined, 2);
    await look(ASK);
    await look({ ...ASK, log: 'bank' });
    expect((await look(ASK)).content[0].text).toContain('as often as you may');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('tells why not, and nothing it was not meant to', async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(new LookFailed('Not signed in.'))
      .mockRejectedValueOnce(new Error('secret-name'));
    const { look } = await start(read);
    expect((await look(ASK)).content[0].text).toBe('Not signed in.');
    expect((await look(ASK)).content[0].text).not.toContain('secret-name');
  });
});
