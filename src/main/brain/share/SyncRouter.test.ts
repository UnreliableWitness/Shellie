import { describe, expect, it, vi } from 'vitest';
import type { Brain } from '../../../shared/brain';
import type { BrainStore } from '../BrainStore';
import type { BrainSync } from './BrainSync';
import type { FolderSync } from './folder/FolderSync';
import { createSyncRouter } from './SyncRouter';

const brain = (id: string, home: string | null) =>
  ({ id, sharing: home && { home } }) as unknown as Brain;

function setUp() {
  const all = [brain('g', 'repo'), brain('f', 'folder'), brain('l', null)];
  const way = (stop: () => void) => ({
    pull: vi.fn(async () => undefined),
    push: vi.fn(async () => undefined),
    afterGit: vi.fn(),
    squashUnsent: vi.fn(async () => true),
    fillAgain: vi.fn(async () => undefined),
    relink: vi.fn(async () => undefined),
    dismissLeft: vi.fn(async () => undefined),
    start: vi.fn(() => stop),
  });
  const stopped: string[] = [];
  const git = way(() => stopped.push('git'));
  const folder = way(() => stopped.push('folder'));
  const router = createSyncRouter({
    brains: { get: (id) => all.find((b) => b.id === id) } as BrainStore,
    git: git as unknown as BrainSync,
    folder: folder as unknown as FolderSync,
  });
  return { router, git, folder, stopped };
}

describe('SyncRouter', () => {
  it('sends each call to the way the brain is shared', async () => {
    const { router, git, folder } = setUp();
    await router.pull('g', { byHand: true });
    await router.pull('f', { lockHeld: true });
    await router.push('g');
    await router.push('f', { byHand: true });
    await router.squashUnsent('g');
    await router.squashUnsent('f');
    await router.fillAgain('f');
    expect(git.pull.mock.calls).toEqual([['g', { byHand: true }]]);
    expect(folder.pull.mock.calls).toEqual([['f', { lockHeld: true }]]);
    expect(git.push.mock.calls).toEqual([['g', undefined]]);
    expect(folder.push.mock.calls).toEqual([['f', { byHand: true }]]);
    expect(git.squashUnsent.mock.calls).toEqual([['g']]);
    expect(folder.squashUnsent.mock.calls).toEqual([['f']]);
    expect(folder.fillAgain.mock.calls).toEqual([['f']]);
    await expect(router.fillAgain('g')).rejects.toThrow('Teams folder');
    await router.relink('f', '/new');
    await router.dismissLeft('f');
    expect(folder.relink.mock.calls).toEqual([['f', '/new']]);
    expect(folder.dismissLeft.mock.calls).toEqual([['f']]);
    await expect(router.relink('g', '/new')).rejects.toThrow('Teams folder');
    await expect(router.dismissLeft('g')).rejects.toThrow('Teams folder');
  });

  it('tells both of a git write, as each knows its own brains', () => {
    const { router, git, folder } = setUp();
    router.afterGit('/x');
    expect(git.afterGit).toHaveBeenCalledWith('/x');
    expect(folder.afterGit).toHaveBeenCalledWith('/x');
  });

  it('starts and stops both', () => {
    const { router, git, folder, stopped } = setUp();
    const stop = router.start();
    expect(git.start).toHaveBeenCalledTimes(1);
    expect(folder.start).toHaveBeenCalledTimes(1);
    stop();
    expect(stopped.sort()).toEqual(['folder', 'git']);
  });
});
