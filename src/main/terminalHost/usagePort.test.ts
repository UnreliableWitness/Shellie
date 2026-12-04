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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsageEvent } from '../../shared/usage';
import { UsageReceiver } from '../usage/UsageReceiver';
import { takeBackUsagePort } from './usagePort';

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
});
