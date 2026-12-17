import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsageEvent } from '../../shared/usage';
import { UsageReceiver } from '../usage/UsageReceiver';
import { takeBackUsagePort, takeBackUsagePortOnConnect } from './usagePort';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
const fixture = readFileSync(
  path.join(
    __dirname,
    '..',
    'usage',
    '__fixtures__',
    'claude',
    'api-request-logs.json',
  ),
);

let dir: string;
const receivers: UsageReceiver[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-usage-port-'));
});
afterEach(async () => {
  await Promise.all(receivers.splice(0).map((r) => r.stop()));
  rmSync(dir, { recursive: true, force: true });
});

describe('takeBackUsagePort', () => {
  it('replays a spool a host left behind when no host answers', async () => {
    writeFileSync(
      path.join(dir, '000000000001000-ab.json'),
      JSON.stringify({
        path: '/v1/logs',
        contentType: 'application/json',
        body: fixture.toString('base64'),
        at: 1000,
      }),
    );
    const got: UsageEvent[] = [];
    const receiver = new UsageReceiver((e) => got.push(...e));
    receivers.push(receiver);
    const releasePort = vi.fn(async () => null);
    const port = await freePort();
    const status = await takeBackUsagePort({
      client: { connected: false, releasePort },
      receiver,
      port,
      spoolDir: dir,
      retryMs: 3000,
      log: () => {},
    });
    expect(status.listening).toBe(true);
    expect(releasePort).toHaveBeenCalled();
    expect(got.length).toBeGreaterThan(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('retries a port in use only with a host connected', async () => {
    const receiver = {
      start: vi.fn(async (port: number) => ({
        listening: false,
        port,
        error: 'in use',
      })),
      replay: vi.fn(),
    };
    const args = (connected: boolean) => ({
      client: { connected, releasePort: async () => null },
      receiver,
      port: 4318,
      spoolDir: dir,
      retryMs: 3000,
      log: () => {},
    });
    await takeBackUsagePort(args(false));
    await takeBackUsagePort(args(true));
    expect(receiver.start.mock.calls).toEqual([
      [4318, {}],
      [4318, { retryMs: 3000 }],
    ]);
    // Not listening: something else may still write the spool, so it waits for the next launch.
    expect(receiver.replay).not.toHaveBeenCalled();
  });

  it('after a failed bind, tries again when the host connects', async () => {
    const port = await freePort();
    // The host's spool, still serving the port: main's reattach timed out.
    const spool = createHttpServer();
    await new Promise<void>((r) => spool.listen(port, '127.0.0.1', r));
    const got: UsageEvent[] = [];
    const receiver = new UsageReceiver((e) => got.push(...e));
    receivers.push(receiver);
    const listeners = new Set<() => void>();
    const client = {
      connected: false,
      // The host stopped its spool on the connect; releasePort answers once the port is free.
      releasePort: vi.fn(
        () => new Promise<string | null>((r) => spool.close(() => r(dir))),
      ),
      onConnected: (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
    const args = {
      client,
      receiver,
      port,
      spoolDir: dir,
      retryMs: 3000,
      log: () => {},
    };
    client.releasePort.mockResolvedValueOnce(null);
    const first = await takeBackUsagePort(args);
    expect(first.listening).toBe(false);
    const listening = vi.fn();
    takeBackUsagePortOnConnect(args, listening);
    expect(listeners.size).toBe(1);
    // What the spool took meanwhile.
    writeFileSync(
      path.join(dir, '000000000001000-ab.json'),
      JSON.stringify({
        path: '/v1/logs',
        contentType: 'application/json',
        body: fixture.toString('base64'),
        at: 1000,
      }),
    );
    client.connected = true;
    for (const l of listeners) l();
    await vi.waitFor(() => expect(listening).toHaveBeenCalled());
    expect(receiver.status.listening).toBe(true);
    expect(got.length).toBeGreaterThan(0);
    expect(readdirSync(dir)).toEqual([]);
    // Done: a later connect does not take the port again.
    expect(listeners.size).toBe(0);
  });

  it('does nothing on a connect once the receiver listens another way', async () => {
    const listeners = new Set<() => void>();
    const receiver = {
      status: { listening: true, port: 5000, error: null },
      start: vi.fn(),
      replay: vi.fn(),
    };
    takeBackUsagePortOnConnect({
      client: {
        connected: true,
        releasePort: vi.fn(),
        onConnected: (cb) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
      receiver,
      port: 4318,
      spoolDir: dir,
      retryMs: 3000,
      log: () => {},
    });
    for (const l of listeners) l();
    expect(receiver.start).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });
});
