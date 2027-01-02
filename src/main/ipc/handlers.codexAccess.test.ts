import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { sleepCmd, testPlatform } from '../test-helpers/shell';
import {
  PTY_WAIT,
  harness,
  realGitFor,
  telemetryEvents,
} from './handlersHarness';

realGitFor('handlers: Codex access');

describe('handlers: what Codex may do in a task', () => {
  const ends: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const end of ends.splice(0)) await end();
  });

  /** A task with a shell, and a running Codex tab; `starts` holds what Codex was started with. */
  async function scenario(own?: string) {
    const base = testPlatform();
    const starts: string[][] = [];
    const asked = vi.fn();
    let held: Promise<void> | undefined;
    /** Holds the next start before it happens, until the returned function is called. */
    const hold = () => {
      let go = () => {};
      held = new Promise((r) => (go = r));
      asked.mockClear();
      return async () => {
        held = undefined;
        go();
      };
    };
    const isHeld = () =>
      vi.waitFor(() => expect(asked).toHaveBeenCalled(), PTY_WAIT);
    const tel = telemetryEvents();
    const hx = await harness(fakeCrypto(), {
      telemetry: tel.telemetry,
      platform: {
        ...base,
        codexCommand: (_own?: string, args: string[] = []) => {
          starts.push(args);
          return base.runCommand(sleepCmd(30));
        },
      },
      // Each start asks for the conversation first: a test can hold it there.
      codexSession: async () => {
        asked();
        await held;
        return 's1';
      },
      codexProfile: (id) => `shellie-${id}`,
    });
    if (own) await hx.h['repos:setAgentCommands'](hx.added.id, { codex: own });
    const done = hx.setupDone();
    const task = await hx.h['tasks:create'](hx.input({ openShell: true }));
    await done;
    ends.push(async () => hx.terminals.killAllForTask(task.id));
    const codex = await hx.h['terminals:open'](task.id, {
      kind: 'codex',
      label: 'Codex',
    });
    await vi.waitFor(
      () => expect(hx.terminals.isRunning(codex.id)).toBe(true),
      PTY_WAIT,
    );
    const kill = vi.spyOn(hx.terminals, 'kill');
    starts.length = 0;
    const stored = () => hx.store.state.tasks.find((t) => t.id === task.id)!;
    return { hx, task, codex, kill, starts, stored, tel, hold, isHeld };
  }

  it('keeps the choice and starts the Codex tab again on its conversation, and no other tab', async () => {
    const e = await scenario();
    const left = await e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    expect(left.codexAccess).toBe('full');
    expect(e.kill.mock.calls).toEqual([[e.codex.id]]);
    expect(e.starts).toEqual([
      [
        'resume',
        's1',
        '--profile',
        `shellie-${e.task.id}`,
        '-c',
        'default_permissions=:danger-full-access',
      ],
    ]);
    expect(e.hx.terminals.isRunning(e.codex.id)).toBe(true);
    expect(e.hx.broadcasts).toContainEqual({
      event: 'terminal:reset',
      payload: { id: e.codex.id },
    });
    // The same again changes nothing.
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    expect(e.starts).toHaveLength(1);
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'normal');
    expect(e.stored().codexAccess).toBeUndefined();
    expect(e.starts[1]!.at(-1)).toBe(
      `default_permissions=shellie-${e.task.id}`,
    );
    expect(e.tel.named('codex.accessChanged').map((x) => x[1])).toEqual([
      { from: 'normal', to: 'full' },
      { from: 'full', to: 'normal' },
    ]);
  });

  it('leaves a stopped tab stopped, and one whose own command says it running', async () => {
    const stopped = await scenario();
    await stopped.hx.h['terminals:stop'](stopped.codex.id);
    await stopped.hx.h['tasks:setCodexAccess'](stopped.task.id, 'network');
    expect(stopped.starts).toEqual([]);

    const own = await scenario('codex --sandbox read-only');
    await own.hx.h['tasks:setCodexAccess'](own.task.id, 'network');
    expect(own.kill).not.toHaveBeenCalled();
  });

  it('refuses a choice it does not know', async () => {
    const e = await scenario();
    await expect(
      e.hx.h['tasks:setCodexAccess'](e.task.id, 'everything' as never),
    ).rejects.toThrow('Unknown access');
    expect(e.stored().codexAccess).toBeUndefined();
  });

  it('ends with the task', async () => {
    const e = await scenario();
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    await e.hx.h['tasks:finish'](e.task.id, {
      closeTerminals: true,
      removeWorktree: false,
      deleteBranch: false,
    });
    expect(e.stored().status).toBe('done');
    expect(e.stored().codexAccess).toBeUndefined();
  });

  it('remembers what a running Codex has when its repository’s command changes, until it starts again', async () => {
    const e = await scenario('codex --sandbox danger-full-access');
    const runs = () =>
      e.stored().terminals.find((t) => t.id === e.codex.id)!.codexRuns;
    const command = (codex: string) =>
      e.hx.h['repos:setAgentCommands'](e.hx.added.id, { codex });
    await command('');
    expect(runs()).toBe('full');
    // Changed once more: it still runs with the first.
    await command('codex --sandbox read-only');
    await command('');
    expect(runs()).toBe('full');
    // The task is on Normal already, yet Codex is not.
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'normal');
    expect(e.starts.at(-1)!.at(-1)).toBe(
      `default_permissions=shellie-${e.task.id}`,
    );
    expect(runs()).toBe('normal');
    await command('codex --yolo');
    expect(runs()).toBe('normal');
    await e.hx.h['terminals:restart'](e.codex.id);
    expect(runs()).toBe('full');
  });

  it('stops a Codex with more than normal at Finish when the tabs are kept, and no other', async () => {
    const finish = async (access: 'normal' | 'full') => {
      const e = await scenario();
      await e.hx.h['tasks:setCodexAccess'](e.task.id, access);
      await e.hx.h['tasks:finish'](e.task.id, {
        closeTerminals: false,
        removeWorktree: false,
        deleteBranch: false,
      });
      expect(e.stored().status).toBe('done');
      return e.hx.terminals.isRunning(e.codex.id);
    };
    expect(await finish('full')).toBe(false);
    expect(await finish('normal')).toBe(true);
  });

  it('goes by the newest choice when Restart and a switch cross', async () => {
    const e = await scenario();
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    const go = e.hold();
    const restart = e.hx.h['terminals:restart'](e.codex.id);
    await e.isHeld();
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'normal');
    await go();
    await restart;
    expect(e.hx.terminals.isRunning(e.codex.id)).toBe(true);
    expect(e.starts.at(-1)!.at(-1)).toBe(
      `default_permissions=shellie-${e.task.id}`,
    );
    expect(e.stored().terminals.at(-1)!.codexRuns).toBe('normal');
  });

  it('does not start a tab again that was closed during the switch', async () => {
    const e = await scenario();
    const go = e.hold();
    const change = e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    await e.isHeld();
    await e.hx.h['terminals:kill'](e.codex.id);
    await go();
    await change;
    expect(e.hx.terminals.isRunning(e.codex.id)).toBe(false);
    expect(e.stored().terminals.some((t) => t.id === e.codex.id)).toBe(false);
  });

  it('has nothing to remember of a stopped Codex', async () => {
    const e = await scenario();
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'full');
    await e.hx.h['terminals:stop'](e.codex.id);
    await e.hx.h['tasks:setCodexAccess'](e.task.id, 'normal');
    expect(e.stored().terminals.at(-1)!.codexRuns).toBeUndefined();
  });
});
