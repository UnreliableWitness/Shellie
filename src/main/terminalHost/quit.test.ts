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
import {
  createQuitFlow,
  questionParent,
  quitAction,
  quitQuestion,
  stopHostForUninstall,
  stopHostWhenIdle,
} from './quit';
import type { HostTerminal } from './protocol';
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

describe('questionParent', () => {
  const win = (o: {
    destroyed?: boolean;
    visible?: boolean;
    min?: boolean;
  }) => ({
    isDestroyed: () => o.destroyed ?? false,
    isVisible: () => o.visible ?? true,
    isMinimized: () => o.min ?? false,
  });

  it('parents the question to a shown window only', () => {
    const shown = win({});
    expect(questionParent(shown)).toBe(shown);
    expect(questionParent(win({ visible: false }))).toBeNull();
    expect(questionParent(win({ min: true }))).toBeNull();
    expect(questionParent(win({ destroyed: true }))).toBeNull();
    expect(questionParent(null)).toBeNull();
  });
});

describe('createQuitFlow', () => {
  function flow(action: 'ask' | 'keep' | 'stop') {
    let answer!: (c: 'keep' | 'stop') => void;
    const ask = vi.fn(() => new Promise<'keep' | 'stop'>((r) => (answer = r)));
    const endTerminals = vi.fn(() => null);
    const quit = vi.fn();
    const f = createQuitFlow({
      decide: () => ({ action, running: 2 }),
      ask,
      endTerminals,
      quit,
    });
    return {
      f,
      ask,
      endTerminals,
      quit,
      answer: (c: 'keep' | 'stop') => answer(c),
    };
  }

  it('asks once, even when a second quit comes during the question', async () => {
    const t = flow('ask');
    expect(t.f.beforeQuit()).toBe(false);
    expect(t.f.beforeQuit()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.ask).toHaveBeenCalledWith(2);
    t.answer('stop');
    await vi.waitFor(() => expect(t.quit).toHaveBeenCalledTimes(1));
    // The second pass goes ahead without asking again.
    expect(t.f.beforeQuit()).toBe(true);
    expect(t.ask).toHaveBeenCalledTimes(1);
    t.f.end();
    expect(t.endTerminals).toHaveBeenCalledWith('stop');
  });

  it('goes ahead at once when the setting decides', () => {
    const t = flow('keep');
    expect(t.f.beforeQuit()).toBe(true);
    expect(t.ask).not.toHaveBeenCalled();
    t.f.end();
    expect(t.endTerminals).toHaveBeenCalledWith('keep');
  });

  it('ends the terminals exactly once', () => {
    const t = flow('stop');
    t.f.beforeQuit();
    t.f.end();
    t.f.beforeQuit();
    t.f.end();
    expect(t.endTerminals).toHaveBeenCalledTimes(1);
  });
});

describe('stopHostWhenIdle', () => {
  const term = (n: number, exited: boolean): HostTerminal => ({
    n,
    meta: { id: `t${n}`, taskId: 'k', command: 'sh', args: [], cwd: '/' },
    pid: 100 + n,
    startedAt: 0,
    exited,
  });
  const fakeClient = (list: HostTerminal[] | null) => ({
    connect: vi.fn(async () => list),
    shutdown: vi.fn(async () => {}),
  });

  it('stop sends shutdown only when nothing unadopted runs', async () => {
    const allExited = fakeClient([term(1, true), term(2, true)]);
    expect(await stopHostWhenIdle(allExited)).toBe(true);
    expect(allExited.shutdown).toHaveBeenCalledTimes(1);

    const empty = fakeClient([]);
    expect(await stopHostWhenIdle(empty)).toBe(true);
    expect(empty.shutdown).toHaveBeenCalledTimes(1);

    // A terminal the reattach did not adopt still runs in the host: it stays.
    const oneRunning = fakeClient([term(1, true), term(2, false)]);
    expect(await stopHostWhenIdle(oneRunning)).toBe(false);
    expect(oneRunning.shutdown).not.toHaveBeenCalled();

    const noHost = fakeClient(null);
    expect(await stopHostWhenIdle(noHost)).toBe(false);
    expect(noHost.shutdown).not.toHaveBeenCalled();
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

  it('waits for the host to exit before it removes the folder', async () => {
    const pty: PtyModule = {
      spawn: () =>
        ({
          pid: 7,
          write: () => {},
          resize: () => {},
          kill: () => {},
          onData: () => {},
          onExit: () => {},
        }) as unknown as IPty,
    };
    const f = files();
    let folderAtExit: boolean | null = null;
    let exited = false;
    let server!: { close(): Promise<void> };
    const core = createTerminalHost(pty, {
      now: () => Date.now(),
      setTimer: setTimeout,
      clearTimer: clearTimeout,
      // As a real host: the process ends a little later, which closes its connections.
      exit: () => {
        setTimeout(() => {
          folderAtExit = existsSync(f.dir);
          exited = true;
          void server.close();
        }, 100);
      },
    });
    server = await serveTerminalHost(core, f);
    servers.push(server);
    await stopHostForUninstall({ files: f, alive: () => !exited });
    expect(folderAtExit).toBe(true);
    expect(existsSync(f.dir)).toBe(false);
  });

  it('removes the folder when no host answers, within the wait', async () => {
    const f = files();
    mkdirSync(f.dir, { recursive: true });
    writeFileSync(f.token, 'stale');
    const start = Date.now();
    await stopHostForUninstall({ files: f, budgetMs: 300 });
    expect(Date.now() - start).toBeLessThan(1000);
    expect(existsSync(f.dir)).toBe(false);
  });
});
