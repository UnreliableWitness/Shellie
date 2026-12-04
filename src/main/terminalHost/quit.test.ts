import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IPty } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PtyModule } from '../ptyHost/host';
import { hostFiles } from './endpoint';
import { createTerminalHost } from './host';
import { TERMINAL_HOST_VERSION } from './protocol';
import { quitAction, quitQuestion, stopHostForUninstall } from './quit';
import { serveTerminalHost } from './server';

describe('quitAction', () => {
  it('keeps on an update restart whatever the setting', () => {
    for (const setting of ['ask', 'keep', 'stop'] as const) {
      expect(quitAction({ setting, running: 2, updateRestart: true })).toBe(
        'keep',
      );
      expect(quitAction({ setting, running: 0, updateRestart: true })).toBe(
        'keep',
      );
    }
  });

  it('stops when nothing runs', () => {
    for (const setting of ['ask', 'keep', 'stop'] as const)
      expect(quitAction({ setting, running: 0, updateRestart: false })).toBe(
        'stop',
      );
  });

  it('follows the setting otherwise', () => {
    for (const setting of ['ask', 'keep', 'stop'] as const)
      expect(quitAction({ setting, running: 1, updateRestart: false })).toBe(
        setting,
      );
  });
});

describe('quitQuestion', () => {
  it('counts the terminals and offers keep first', () => {
    expect(quitQuestion(1)).toEqual({
      message: 'Keep 1 terminal running in the background?',
      detail:
        'They keep running after Shellie quits, and Shellie picks them up when it starts again.',
      buttons: ['Keep running', 'Stop them'],
      checkboxLabel: "Don't ask again",
    });
    expect(quitQuestion(3).message).toBe(
      'Keep 3 terminals running in the background?',
    );
  });
});

describe('stopHostForUninstall', () => {
  let dir: string;
  let servers: { close(): Promise<void> }[];
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'thq-'));
    servers = [];
  });
  afterEach(async () => {
    for (const s of servers) await s.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const files = () =>
    hostFiles(dir, {
      version: TERMINAL_HOST_VERSION,
      dev: false,
      platform: process.platform,
    });

  it('tells a running host to shut down and removes its folder', async () => {
    const kill = vi.fn();
    const pty: PtyModule = {
      spawn: () =>
        ({
          pid: 7,
          write: () => {},
          resize: () => {},
          kill,
          onData: () => {},
          onExit: () => {},
        }) as unknown as IPty,
    };
    const exit = vi.fn();
    const core = createTerminalHost(pty, {
      now: () => Date.now(),
      setTimer: setTimeout,
      clearTimer: clearTimeout,
      exit,
    });
    const f = files();
    servers.push(await serveTerminalHost(core, f));
    expect(existsSync(f.dir)).toBe(true);
    await stopHostForUninstall({ files: f });
    for (let i = 0; i < 100 && !exit.mock.calls.length; i++)
      await new Promise((r) => setTimeout(r, 10));
    expect(exit).toHaveBeenCalled();
    expect(existsSync(f.dir)).toBe(false);
  });

  it('removes the folder when no host answers, within the wait', async () => {
    const f = files();
    mkdirSync(f.dir, { recursive: true });
    writeFileSync(f.token, 'stale');
    const start = Date.now();
    await stopHostForUninstall({ files: f, timeoutMs: 300 });
    expect(Date.now() - start).toBeLessThan(1000);
    expect(existsSync(f.dir)).toBe(false);
  });
});
