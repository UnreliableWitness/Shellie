import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsageEvent } from '../../shared/usage';
import type { ClaudeActive } from './otlp';
import { UsageReceiver } from './UsageReceiver';

const receivers: UsageReceiver[] = [];
afterEach(async () => {
  await Promise.all(receivers.splice(0).map((r) => r.stop()));
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
async function start() {
  const got: UsageEvent[] = [];
  const r = new UsageReceiver((events) => got.push(...events));
  receivers.push(r);
  const port = await freePort();
  const status = await r.start(port);
  return { r, got, port, status };
}
const fixture = readFileSync(
  path.join(__dirname, '__fixtures__', 'claude', 'api-request-logs.json'),
);

describe('UsageReceiver', () => {
  it('accepts the recorded Claude Code body and hands over events', async () => {
    const { got, port, status } = await start();
    expect(status).toEqual({ listening: true, port, error: null });
    const res = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: fixture,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(got.length).toBeGreaterThan(0);
  });
  it('accepts gzip bodies', async () => {
    const { got, port } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: gzipSync(fixture),
    });
    expect(res.status).toBe(200);
    expect(got.length).toBeGreaterThan(0);
  });
  it('accepts and ignores metrics', async () => {
    const { got, port } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/v1/metrics`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"resourceMetrics":[]}',
    });
    expect(res.status).toBe(200);
    expect(got).toEqual([]);
  });
  it('hands active_time points of a metrics body to onActiveTime', async () => {
    const points: ClaudeActive[] = [];
    const r = new UsageReceiver(
      () => undefined,
      (p) => points.push(...p),
    );
    receivers.push(r);
    const port = await freePort();
    await r.start(port);
    const url = `http://127.0.0.1:${port}/v1/metrics`;
    const headers = { 'content-type': 'application/json' };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: readFileSync(
        path.join(__dirname, '__fixtures__', 'claude', 'metrics.json'),
      ),
    });
    expect(res.status).toBe(200);
    expect(points).toHaveLength(1);
    const bad = await fetch(url, { method: 'POST', headers, body: '{nope' });
    expect(bad.status).toBe(400);
  });
  it('rejects protobuf, bad JSON, oversized bodies and unknown paths', async () => {
    const { port } = await start();
    const post = (
      p: string,
      type: string,
      b: string | Uint8Array<ArrayBuffer>,
    ) =>
      fetch(`http://127.0.0.1:${port}${p}`, {
        method: 'POST',
        headers: { 'content-type': type },
        body: b,
      });
    expect((await post('/v1/logs', 'application/x-protobuf', 'x')).status).toBe(
      415,
    );
    expect((await post('/v1/logs', 'application/json', '{nope')).status).toBe(
      400,
    );
    expect(
      (
        await post(
          '/v1/logs',
          'application/json',
          new Uint8Array(5 * 1024 * 1024 + 1),
        )
      ).status,
    ).toBe(413);
    expect((await post('/v1/traces', 'application/json', '{}')).status).toBe(
      404,
    );
    expect((await fetch(`http://127.0.0.1:${port}/v1/logs`)).status).toBe(405);
  });
  it('reports a port in use instead of throwing, and can move to another port', async () => {
    const a = await start();
    const b = new UsageReceiver(() => {});
    receivers.push(b);
    const status = await b.start(a.port);
    expect(status.listening).toBe(false);
    expect(status.error).toMatch(/in use/i);
    const other = await freePort();
    expect(await b.start(other)).toEqual({
      listening: true,
      port: other,
      error: null,
    });
  });
  it('waits for a port the terminal host is letting go of', async () => {
    const a = await start();
    const b = new UsageReceiver(() => {});
    receivers.push(b);
    setTimeout(() => void a.r.stop(), 300);
    expect(await b.start(a.port, { retryMs: 3000 })).toEqual({
      listening: true,
      port: a.port,
      error: null,
    });
  });
  it('rejects a small gzip body that inflates past the limit', async () => {
    const { got, port } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: gzipSync(Buffer.alloc(6 * 1024 * 1024, 0x20)),
    });
    expect(res.status).toBe(413);
    expect(got).toEqual([]);
  });
  it('answers 500 when the handler throws and keeps serving', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = new UsageReceiver(() => {
      throw new Error('boom');
    });
    receivers.push(r);
    const port = await freePort();
    await r.start(port);
    const send = () =>
      fetch(`http://127.0.0.1:${port}/v1/logs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: fixture,
      });
    expect((await send()).status).toBe(500);
    expect((await send()).status).toBe(500);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
  it('never crashes on an absurd timestamp', async () => {
    const { got, port } = await start();
    const doc = JSON.parse(fixture.toString('utf8'));
    for (const rl of doc.resourceLogs)
      for (const sl of rl.scopeLogs)
        for (const rec of sl.logRecords) {
          rec.timeUnixNano = '1e30';
          rec.attributes = rec.attributes.filter(
            (a: { key: string }) => a.key !== 'event.timestamp',
          );
        }
    const res = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(doc),
    });
    expect([200, 400]).toContain(res.status);
    const again = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: fixture,
    });
    expect(again.status).toBe(200);
    expect(got.length).toBeGreaterThan(0);
  });
});

describe('POST /v1/attention', () => {
  const signals: [string, unknown][] = [];
  let r: UsageReceiver;
  let base: string;
  /** Old tokens the running terminals hold (from before a restart). */
  const held = new Set<string>();
  beforeEach(async () => {
    signals.length = 0;
    held.clear();
    r = new UsageReceiver(() => undefined, undefined, {
      tokens: () => new Set(['secret', ...held]),
      onSignal: (id, s) => {
        if (id === 'unknown') return false;
        signals.push([id, s]);
        return true;
      },
    });
    receivers.push(r);
    const port = await freePort();
    expect((await r.start(port)).listening).toBe(true);
    base = `http://127.0.0.1:${port}`;
  });

  const post = (body: unknown, token = 'secret') =>
    fetch(`${base}/v1/attention`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shellie-token': token },
      body: JSON.stringify(body),
    });

  it('accepts a valid signal', async () => {
    const res = await post({
      terminalId: 't1',
      state: 'blocked',
      kind: 'permission',
      message: 'm',
    });
    expect(res.status).toBe(200);
    expect(signals).toEqual([
      ['t1', { state: 'blocked', kind: 'permission', message: 'm' }],
    ]);
  });

  it('rejects a wrong token, a bad body and an unknown terminal', async () => {
    expect(
      (await post({ terminalId: 't1', state: 'done' }, 'nope')).status,
    ).toBe(403);
    expect((await post({ terminalId: 't1', state: 'dancing' })).status).toBe(
      400,
    );
    expect((await post({ terminalId: 'unknown', state: 'done' })).status).toBe(
      404,
    );
    expect(signals).toEqual([]);
  });

  it('accepts attention from an old token held by a running terminal', async () => {
    expect(
      (await post({ terminalId: 't1', state: 'done' }, 'old')).status,
    ).toBe(403);
    held.add('old');
    expect(
      (await post({ terminalId: 't1', state: 'done' }, 'old')).status,
    ).toBe(200);
    held.clear();
    expect(
      (await post({ terminalId: 't1', state: 'done' }, 'old')).status,
    ).toBe(403);
    expect(signals).toEqual([['t1', { state: 'done' }]]);
  });

  it('clamps the message', async () => {
    await post({ terminalId: 't1', state: 'done', message: 'x'.repeat(3000) });
    expect((signals[0][1] as { message: string }).message).toHaveLength(200);
  });
});

describe('/v1/run', () => {
  type Call = {
    taskId: string;
    name: string;
    args: string[];
    workspace?: string;
    terminal?: string;
    signal?: AbortSignal;
  };
  const calls: Call[] = [];
  let base: string;
  let release: () => void = () => undefined;
  beforeEach(async () => {
    calls.length = 0;
    const r = new UsageReceiver(() => undefined, undefined, undefined, {
      taskFor: (token) =>
        token === 'tok-a' ? 'task-a' : token === 'tok-b' ? 'task-b' : null,
      names: async (taskId, folder) =>
        folder === '/waits'
          ? { names: [], refusal: 'A person must accept them.', fromPage: true }
          : folder === '/none'
            ? { names: [], refusal: null, fromPage: true }
            : {
                names:
                  taskId === 'task-a'
                    ? ['dev', 'test', folder ?? '-']
                    : ['other'],
                refusal: null,
                fromPage: false,
              },
      use: async () => 0,
      start: async (taskId, name, args, out, o) => {
        calls.push({ taskId, name, args, ...o });
        if (name === 'hang') {
          await new Promise<void>((resolve) => {
            release = resolve;
            o?.signal?.addEventListener('abort', () => resolve());
          });
          return 1;
        }
        out('line one\n');
        out('no newline');
        return 3;
      },
    });
    receivers.push(r);
    const port = await freePort();
    expect((await r.start(port)).listening).toBe(true);
    base = `http://127.0.0.1:${port}`;
  });

  const post = (body: string, token = 'tok-a', type = 'application/json') =>
    fetch(`${base}/v1/run`, {
      method: 'POST',
      headers: { 'content-type': type, authorization: `Bearer ${token}` },
      body,
    });

  it('streams the output and ends with the exit line', async () => {
    const res = await post(
      JSON.stringify({
        name: 'dev',
        args: ['--port', '5000'],
        workspace: '/w/app',
        terminal: 't1',
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await res.text()).toBe('line one\nno newline\n\u0000exit:3\n');
    expect(calls).toEqual([
      {
        taskId: 'task-a',
        name: 'dev',
        args: ['--port', '5000'],
        workspace: '/w/app',
        terminal: 't1',
        signal: expect.any(AbortSignal),
      },
    ]);
  });

  it('takes a form body (the sh shim) with repeated arg fields', async () => {
    const form = new URLSearchParams([
      ['name', 'dev'],
      ['arg', 'a b'],
      ['arg', '$(x)&y'],
      ['workspace', '/w/app'],
    ]);
    const res = await post(
      form.toString(),
      'tok-a',
      'application/x-www-form-urlencoded',
    );
    expect(res.status).toBe(200);
    await res.text();
    expect(calls[0]).toMatchObject({
      name: 'dev',
      args: ['a b', '$(x)&y'],
      workspace: '/w/app',
    });
  });

  it("runs a token's own task only", async () => {
    await (await post(JSON.stringify({ name: 'dev' }), 'tok-b')).text();
    expect(calls.map((c) => c.taskId)).toEqual(['task-b']);
  });

  it('refuses a wrong or missing token with 401 and runs nothing', async () => {
    expect((await post(JSON.stringify({ name: 'dev' }), 'nope')).status).toBe(
      401,
    );
    const bare = await fetch(`${base}/v1/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'dev' }),
    });
    expect(bare.status).toBe(401);
    const list = await fetch(`${base}/v1/run`, {
      headers: { authorization: 'Bearer nope' },
    });
    expect(list.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuses a bad body with 400', async () => {
    expect((await post('{"name": 3}')).status).toBe(400);
    expect(
      (await post(JSON.stringify({ name: 'dev', args: [1] }))).status,
    ).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect((await post('x', 'tok-a', 'text/plain')).status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('GET answers a waiting repository with the refusal and exit 1', async () => {
    const res = await fetch(`${base}/v1/run?workspace=%2Fwaits`, {
      headers: { authorization: 'Bearer tok-a' },
    });
    expect(await res.text()).toBe('A person must accept them.\n\u0000exit:1\n');
  });

  it('GET without commands from the project does not point at .shellie.yml', async () => {
    const res = await fetch(`${base}/v1/run?workspace=%2Fnone`, {
      headers: { authorization: 'Bearer tok-a' },
    });
    const text = await res.text();
    expect(text).toContain("the repository's settings in the project");
    expect(text).not.toContain('.shellie.yml');
    expect(text).toContain('exit:0');
  });

  it('lists the names on GET', async () => {
    const res = await fetch(`${base}/v1/run?workspace=%2Fw%2Fapi`, {
      headers: { authorization: 'Bearer tok-a' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      'Commands for shellie run: dev, test, /w/api\n\u0000exit:0\n',
    );
  });

  it.each([
    ['/v1/run', 'application/json', 1024 * 1024 + 1],
    ['/v1/use', 'application/x-www-form-urlencoded', 16 * 1024 + 1],
  ])('refuses a body over the limit of %s', async (route, type, size) => {
    const res = await fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'content-type': type, authorization: 'Bearer tok-a' },
      body: 'x'.repeat(size),
    });
    expect(res.status).toBe(413);
    expect(await res.text()).toBe('Too large\n');
    expect(calls).toEqual([]);
  });

  it('tells the run when the caller goes away', async () => {
    const ac = new AbortController();
    const res = fetch(`${base}/v1/run`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok-a',
      },
      body: JSON.stringify({ name: 'hang' }),
      signal: ac.signal,
    }).catch(() => null);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    ac.abort();
    await res;
    await vi.waitFor(() => expect(calls[0]!.signal!.aborted).toBe(true));
    release();
  });
});

describe('replay and process', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-replay-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** The fixture with its one api_request under another request id. */
  const logsWith = (requestId: string) =>
    Buffer.from(
      fixture
        .toString('utf8')
        .replaceAll('req_011Cg2FQGU3L2pFc9zCDVLGu', requestId),
    );
  /** A file as the host's spool writes it. */
  const spooled = (
    at: number,
    p: string,
    body: Buffer,
    o: { contentType?: string; contentEncoding?: string } = {
      contentType: 'application/json',
    },
  ) => {
    const name = `${String(at).padStart(15, '0')}-${at.toString(16)}.json`;
    writeFileSync(
      path.join(dir, name),
      JSON.stringify({ path: p, ...o, body: body.toString('base64'), at }),
    );
    return name;
  };

  it('replay hands spooled logs to onEvents in arrival order', async () => {
    const got: string[] = [];
    const signals: string[] = [];
    const r = new UsageReceiver(
      (events) => got.push(...events.map((e) => e.id)),
      undefined,
      {
        tokens: () => new Set(['secret']),
        onSignal: (id) => {
          signals.push(id);
          return true;
        },
      },
    );
    // Written out of order; the names (arrival time) give the order.
    spooled(2000, '/v1/logs', logsWith('req_B'));
    spooled(1000, '/v1/logs', logsWith('req_A'));
    // Attention was checked by the host when it spooled it: no token here.
    spooled(
      3000,
      '/v1/attention',
      Buffer.from('{"terminalId":"t1","state":"done"}'),
    );
    // A file still being written is not the replay's.
    writeFileSync(path.join(dir, '000000000000500-x.json.tmp'), '{');
    expect(await r.replay(dir)).toEqual({ replayed: 3, failed: 0 });
    expect(
      got.map((id) =>
        id.includes('req_A') ? 'A' : id.includes('req_B') ? 'B' : id,
      ),
    ).toEqual(['A', 'B']);
    expect(signals).toEqual(['t1']);
  });

  it('replay applies only the last spooled attention per terminal', async () => {
    const signals: [string, string][] = [];
    const r = new UsageReceiver(() => undefined, undefined, {
      tokens: () => new Set(),
      onSignal: (id, s) => {
        signals.push([id, s.state]);
        return true;
      },
    });
    const signal = (terminalId: string, state: string) =>
      Buffer.from(JSON.stringify({ terminalId, state }));
    spooled(1000, '/v1/attention', signal('t1', 'blocked'));
    spooled(2000, '/v1/attention', signal('t2', 'working'));
    spooled(3000, '/v1/attention', signal('t1', 'done'));
    expect(await r.replay(dir)).toEqual({ replayed: 3, failed: 0 });
    expect(signals).toEqual([
      ['t2', 'working'],
      ['t1', 'done'],
    ]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('replay deletes what it replayed and keeps a file that fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail = true;
    const r = new UsageReceiver(() => {
      if (fail) throw new Error('disk full');
    });
    spooled(1000, '/v1/logs', logsWith('req_A'));
    const bad = spooled(2000, '/v1/logs', Buffer.from('{nope'));
    const ok = spooled(3000, '/v1/metrics', Buffer.from('{}'));
    // 500 (the store failed) stays for the next launch; 400 never succeeds, so it goes.
    expect(await r.replay(dir)).toEqual({ replayed: 1, failed: 1 });
    const left = readdirSync(dir);
    expect(left).toHaveLength(1);
    expect(left).not.toContain(bad);
    expect(left).not.toContain(ok);
    fail = false;
    expect(await r.replay(dir)).toEqual({ replayed: 1, failed: 0 });
    expect(readdirSync(dir)).toEqual([]);
    errors.mockRestore();
    warns.mockRestore();
  });

  it('process gives the same statuses as handle', async () => {
    const { r, port } = await start();
    const json = { contentType: 'application/json' };
    const cases: [
      string,
      { contentType?: string; contentEncoding?: string },
      Buffer,
    ][] = [
      ['/v1/logs', { contentType: 'application/x-protobuf' }, Buffer.from('x')],
      ['/v1/logs', json, Buffer.from('{nope')],
      ['/v1/logs', json, Buffer.alloc(5 * 1024 * 1024 + 1)],
      [
        '/v1/logs',
        { ...json, contentEncoding: 'gzip' },
        gzipSync(Buffer.alloc(6 * 1024 * 1024, 0x20)),
      ],
      ['/v1/logs', json, fixture],
    ];
    const statuses: number[] = [];
    for (const [p, h, body] of cases) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, {
        method: 'POST',
        headers: {
          ...(h.contentType ? { 'content-type': h.contentType } : {}),
          ...(h.contentEncoding
            ? { 'content-encoding': h.contentEncoding }
            : {}),
        },
        body: new Uint8Array(body),
      });
      expect(r.process(p, h, body)).toBe(res.status);
      statuses.push(res.status);
    }
    expect(statuses).toEqual([415, 400, 413, 413, 200]);
  });
});

describe('/v1/use', () => {
  const calls: { taskId: string; asked: string; signal?: AbortSignal }[] = [];
  let base: string;
  beforeEach(async () => {
    calls.length = 0;
    const r = new UsageReceiver(() => undefined, undefined, undefined, {
      taskFor: (token) => (token === 'held' ? 'task-a' : null),
      names: async () => ({ names: [], refusal: null, fromPage: false }),
      start: async () => 0,
      use: async (taskId, asked, out, signal) => {
        calls.push({ taskId, asked, signal });
        if (asked === 'nope') {
          out('Fetch it in the Project view\n');
          return 1;
        }
        out('Made the worktree\n');
        out('/t/task/api\n');
        return 0;
      },
    });
    receivers.push(r);
    const port = await freePort();
    expect((await r.start(port)).listening).toBe(true);
    base = `http://127.0.0.1:${port}`;
  });
  const post = (body: string, token = 'held') =>
    fetch(`${base}/v1/use`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Bearer ${token}`,
      },
      body,
    });

  it('accepts a held token, streams the lines and ends with the exit line', async () => {
    const res = await post('repo=api');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      'Made the worktree\n/t/task/api\n\u0000exit:0\n',
    );
    expect(calls).toEqual([
      { taskId: 'task-a', asked: 'api', signal: expect.any(AbortSignal) },
    ]);
  });

  it('gives a refusal with exit 1', async () => {
    const res = await post('repo=nope');
    expect(await res.text()).toBe(
      'Fetch it in the Project view\n\u0000exit:1\n',
    );
  });

  it('answers 403 to a wrong or missing token and uses nothing', async () => {
    expect((await post('repo=api', 'wrong')).status).toBe(403);
    const bare = await fetch(`${base}/v1/use`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'repo=api',
    });
    expect(bare.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('answers 400 with the usage line when repo is missing or empty', async () => {
    for (const body of ['', 'repo=', 'repo=%20%20', 'other=1']) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.text()).toBe('Usage: shellie use <repo>\n');
    }
    expect(calls).toEqual([]);
  });

  it('takes only POST and a form', async () => {
    expect(
      (
        await fetch(`${base}/v1/use`, {
          headers: { authorization: 'Bearer held' },
        })
      ).status,
    ).toBe(405);
    expect((await post('repo=api')).status).toBe(200);
    const json = await fetch(`${base}/v1/use`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer held',
      },
      body: '{"repo":"api"}',
    });
    expect(json.status).toBe(415);
  });
});
