import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { spoolPort, startSpool } from './spool';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function spool(tokens = new Set<string>(['secret'])) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-spool-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const port = await freePort();
  const s = startSpool({
    port,
    dir,
    tokens: () => tokens,
    retryMs: 3000,
  });
  await s.listening;
  cleanup.push(() => s.close());
  return { dir, base: `http://127.0.0.1:${port}`, port };
}
const files = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
const read = (dir: string, f: string) =>
  JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as {
    path: string;
    contentType?: string;
    contentEncoding?: string;
    body: string;
    at: number;
  };

describe('usage spool', () => {
  it('spools logs and metrics and answers 200', async () => {
    const { dir, base } = await spool();
    const logs = await fetch(`${base}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    });
    expect(logs.status).toBe(200);
    expect(await logs.json()).toEqual({});
    const metrics = await fetch(`${base}/v1/metrics`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: 'zz',
    });
    expect(metrics.status).toBe(200);
    const names = files(dir);
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^\d{15}-[0-9a-f]+\.json$/);
    const [a, b] = names.map((f) => read(dir, f));
    expect(a).toMatchObject({
      path: '/v1/logs',
      contentType: 'application/json',
    });
    expect(Buffer.from(a.body, 'base64').toString()).toBe('{"a":1}');
    expect(b).toMatchObject({ path: '/v1/metrics', contentEncoding: 'gzip' });
    expect(typeof a.at).toBe('number');
    // Nothing half-written is left for the replay.
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses attention with an unknown token', async () => {
    const { dir, base } = await spool();
    const post = (token: string) =>
      fetch(`${base}/v1/attention`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shellie-token': token,
        },
        body: '{"terminalId":"t1","state":"done"}',
      });
    expect((await post('nope')).status).toBe(403);
    expect(files(dir)).toHaveLength(0);
    expect((await post('secret')).status).toBe(200);
    expect(files(dir).map((f) => read(dir, f).path)).toEqual(['/v1/attention']);
  });

  it('answers use with 503 too, and spools nothing', async () => {
    const { dir, base } = await spool();
    const use = await fetch(`${base}/v1/use`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'repo=api',
    });
    expect(use.status).toBe(503);
    expect(await use.text()).toBe(
      'Shellie is restarting; try again in a moment.',
    );
    expect(files(dir)).toHaveLength(0);
  });

  it('answers run with 503', async () => {
    const { dir, base } = await spool();
    const run = await fetch(`${base}/v1/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":"x"}',
    });
    expect(run.status).toBe(503);
    expect(await run.text()).toBe(
      'Shellie is restarting; try again in a moment.',
    );
    expect(
      (await fetch(`${base}/v1/traces`, { method: 'POST', body: '{}' })).status,
    ).toBe(404);
    expect((await fetch(`${base}/v1/logs`)).status).toBe(405);
    const big = await fetch(`${base}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new Uint8Array(5 * 1024 * 1024 + 1),
    });
    expect(big.status).toBe(413);
    expect(files(dir)).toHaveLength(0);
  });

  it('waits for the port to free up', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-spool-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const port = await freePort();
    const holder = createHttpServer();
    await new Promise<void>((r) => holder.listen(port, '127.0.0.1', r));
    setTimeout(() => holder.close(), 300);
    const s = startSpool({
      port,
      dir,
      tokens: () => new Set(),
      retryMs: 3000,
    });
    await s.listening;
    cleanup.push(() => s.close());
    const res = await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(files(dir)).toHaveLength(1);
  });

  it('gives up after retryMs and logs it', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-spool-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const port = await freePort();
    const holder = createHttpServer();
    await new Promise<void>((r) => holder.listen(port, '127.0.0.1', r));
    cleanup.push(() => new Promise<void>((r) => holder.close(() => r())));
    const lines: string[] = [];
    const s = startSpool({
      port,
      dir,
      tokens: () => new Set(),
      retryMs: 300,
      log: (l) => lines.push(l),
    });
    expect(await s.listening).toBe(false);
    await s.close();
    expect(lines.join('\n')).toMatch(/in use/);
  });

  it('spoolPort: a second stop waits for the close; the folder only when it holds requests', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-spool-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const port = await freePort();
    const sp = spoolPort({ dir, retryMs: 3000, log: () => {} });
    await sp.start(port, () => new Set());
    const first = sp.stop();
    // The second caller (releasePort after a connect stopped it) answers once the port is free.
    expect(await sp.stop()).toBeNull();
    const probe = createHttpServer();
    await new Promise<void>((r) => probe.listen(port, '127.0.0.1', r));
    await new Promise<void>((r) => probe.close(() => r()));
    expect(await first).toBeNull();
    await sp.start(port, () => new Set());
    await fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(await sp.stop()).toBe(dir);
  });
});
