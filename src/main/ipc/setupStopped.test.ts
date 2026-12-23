// A bot that waits for a task's setup hears it when the task's tabs are stopped and the task stays.
import { describe, expect, it, vi } from 'vitest';
import type { TaskSetup } from '../tasks/taskSetup';
import { harness, PTY_WAIT } from './handlersHarness';

const made = vi.hoisted(() => [] as unknown[]);
vi.mock('../tasks/taskSetup', async (original) => {
  const real = await original<typeof import('../tasks/taskSetup')>();
  return {
    ...real,
    createTaskSetup: (deps: Parameters<typeof real.createTaskSetup>[0]) => {
      const setup = real.createTaskSetup(deps);
      made.push(setup);
      return setup;
    },
  };
});

describe('waiting for a setup', () => {
  it('ends when a Discard stopped the tabs and then failed', async () => {
    const hx = await harness();
    const setup = made.at(-1) as TaskSetup;
    vi.spyOn(hx.terminals, 'spawn').mockResolvedValue();
    vi.spyOn(hx.terminals, 'has').mockReturnValue(true);
    const ended = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, commands: ['npm ci'] }),
    );
    await ended;
    const stop = new AbortController();
    let outcome: unknown;
    const done = setup.setupDone(t.id, stop.signal).then((o) => (outcome = o));
    vi.spyOn(hx.services.repos, 'get').mockImplementation(() => {
      throw new Error('The repository is gone');
    });
    await expect(hx.h['tasks:discard'](t.id, true)).rejects.toThrow(
      'The repository is gone',
    );
    await vi
      .waitFor(() => expect(outcome).toBeDefined(), PTY_WAIT)
      .finally(() => stop.abort());
    await done;
    expect(outcome).toEqual({
      ok: false,
      reason: 'The Setup tab was stopped before its commands ended.',
    });
    expect(hx.store.state.tasks).toHaveLength(1);
  }, 20_000);
});
