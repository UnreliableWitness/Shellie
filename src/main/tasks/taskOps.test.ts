import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskStore } from '../services/TaskStore';
import { testTask } from '../test-helpers/task';
import { createTaskOps } from './taskOps';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-ops-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function make() {
  const store = new TaskStore(path.join(dir, 'state.json'));
  await store.load();
  await store.update((s) => {
    s.tasks.push(testTask({ id: 't1', worktreePath: dir }));
  });
  const broadcast = vi.fn();
  return { store, broadcast, ops: createTaskOps({ store, broadcast }) };
}

const ADDING =
  'A repository is being added to this task. Try again when it is done.';

describe('createTaskOps', () => {
  it('refuses a second claim of a task until the first is released', async () => {
    const { ops } = await make();
    ops.claim('t1', ['ready'], 'finish');
    expect(() => ops.claim('t1', ['ready'], 'discard')).toThrow('Task is busy');
    expect(ops.tryClaim('t1')).toBe(false);
    ops.release('t1');
    ops.claim('t1', ['ready'], 'discard');
  });

  it('refuses a claim in another status, and of an unknown task', async () => {
    const { ops } = await make();
    expect(() => ops.claim('t1', ['done'], 'reopen')).toThrow(
      'Cannot reopen a task that is ready',
    );
    expect(() => ops.claim('gone', ['ready'], 'finish')).toThrow(
      'Unknown task gone',
    );
    expect(ops.tryClaim('t1')).toBe(true);
  });

  it('releases the claim when the work under it fails', async () => {
    const { ops } = await make();
    await expect(
      ops.withClaim('t1', ['ready'], 'finish', async () => {
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(ops.tryClaim('t1')).toBe(true);
  });

  it('holds off what changes worktrees while a repository is added, and nothing else', async () => {
    const { ops } = await make();
    expect(ops.startUsing('t1')).toBe(true);
    expect(() => ops.claim('t1', ['ready'], 'finish')).toThrow(ADDING);
    expect(() => ops.refuseWhileUsing('t1')).toThrow(ADDING);
    ops.claim('t1', ['ready'], 'run a command in');
    ops.release('t1');
    ops.endUsing('t1');
    ops.claim('t1', ['ready'], 'finish');
    expect(ops.startUsing('t1')).toBe(false);
  });

  it('tells the windows once per change', async () => {
    const { ops, store, broadcast } = await make();
    await ops.mutateTask('t1', (t) => {
      t.name = 'Renamed';
    });
    expect(store.state.tasks[0].name).toBe('Renamed');
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith('tasks:changed', [
      expect.objectContaining({
        id: 't1',
        name: 'Renamed',
        worktreeMissing: false,
      }),
    ]);
    await ops.patchTask('t1', { name: 'Again' });
    expect(broadcast).toHaveBeenCalledTimes(2);
  });

  it('changes nothing for a removed task, and still tells the windows', async () => {
    const { ops, broadcast } = await make();
    const change = vi.fn();
    await ops.mutateTask('gone', change);
    expect(change).not.toHaveBeenCalled();
    expect(broadcast).toHaveBeenCalledTimes(1);
  });
});
