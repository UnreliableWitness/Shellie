import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { testTask } from '../review/testTask';
import { watchableWorkspace } from './existing';

const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-existing-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function folder(name: string): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('watchableWorkspace', () => {
  it('is null when the worktree folder is gone', () => {
    const t = testTask({ worktreePath: path.join(root, 'gone') });
    expect(watchableWorkspace(t, undefined)).toBeNull();
    expect(watchableWorkspace(t, undefined, { git: true })).toBeNull();
  });

  it('with git, is null for a leftover folder without .git (issue #712)', () => {
    const t = testTask({ worktreePath: folder('leftover') });
    expect(watchableWorkspace(t, undefined, { git: true })).toBeNull();
    // a home without a repository still has its files followed
    expect(watchableWorkspace(t, undefined)?.worktreePath).toBe(t.worktreePath);
  });

  it('with git, is the workspace when its .git is there (a file in a linked worktree)', () => {
    const dir = folder('linked');
    writeFileSync(path.join(dir, '.git'), 'gitdir: /somewhere\n');
    const t = testTask({ worktreePath: dir });
    expect(watchableWorkspace(t, undefined, { git: true })?.worktreePath).toBe(
      dir,
    );
  });

  it('is null when the task is not ready', () => {
    const dir = folder('busy');
    mkdirSync(path.join(dir, '.git'), { recursive: true });
    const t = testTask({ worktreePath: dir, status: 'setting-up' });
    expect(watchableWorkspace(t, undefined, { git: true })).toBeNull();
  });
});
