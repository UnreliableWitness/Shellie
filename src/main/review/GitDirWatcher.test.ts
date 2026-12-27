// src/main/review/GitDirWatcher.test.ts
import { EventEmitter } from 'node:events';
import { type FSWatcher, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as sh,
  makeRepo,
} from '../test-helpers/gitRepo';
import { GitDirWatcher } from './GitDirWatcher';

afterAll(cleanupTempRepos);
const client = new GitClient();

/** Writes ORIG_HEAD until the watcher reports it, then waits for the burst to end and forgets the reports. */
async function live(repo: string, emit: ReturnType<typeof vi.fn>) {
  const end = Date.now() + 10_000;
  for (let n = 0; !emit.mock.calls.length && Date.now() < end; n++) {
    writeFileSync(path.join(repo, '.git', 'ORIG_HEAD'), `${n}\n`);
    await new Promise((r) => setTimeout(r, 250));
  }
  expect(emit).toHaveBeenCalled();
  await new Promise((r) => setTimeout(r, 500));
  emit.mockClear();
}

describe('GitDirWatcher', () => {
  it('reports a commit once, debounced, and stops when the last holder leaves', async () => {
    const repo = makeRepo();
    // staged first: `git add` and `git commit` are two processes, which a slow runner can space out past the debounce
    writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    sh(repo, 'add', 'a.txt');
    const emit = vi.fn();
    const w = new GitDirWatcher((wt) => client.gitDir(wt), emit, 200);
    expect(await w.start('t1', repo)).toBe(true);
    expect(await w.start('t1', repo)).toBe(true);
    // a watcher can miss what happens before it is really listening (FSEvents): touch ORIG_HEAD until it reports
    await live(repo, emit);
    sh(repo, 'commit', '-q', '-m', 'add a.txt');
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith('t1'), {
      timeout: 10_000,
    });
    await new Promise((r) => setTimeout(r, 400));
    expect(emit).toHaveBeenCalledTimes(1);
    w.stop('t1');
    w.stop('t1');
    emit.mockClear();
    commitFile(repo, 'b.txt', 'b\n');
    await new Promise((r) => setTimeout(r, 300));
    expect(emit).not.toHaveBeenCalled();
  });

  it('says where the watcher of a worktree stands, moved by a commit', async () => {
    const repo = makeRepo();
    const w = new GitDirWatcher(
      (wt) => client.gitDir(wt),
      () => undefined,
    );
    expect(w.seen(repo)).toBeNull();
    await w.start('t1', repo);
    const was = w.seen(repo)!;
    commitFile(repo, 'a.txt', 'a\n');
    await vi.waitFor(() => expect(w.seen(repo)).toBeGreaterThan(was), {
      timeout: 3000,
    });
    w.stopAll();
    expect(w.seen(repo)).toBeNull();
  });

  it('is false for a folder that is not a git worktree', async () => {
    const w = new GitDirWatcher(
      (wt) => client.gitDir(wt),
      () => undefined,
    );
    expect(await w.start('t1', '/definitely/not/here')).toBe(false);
  });

  it('asks git again about a failed target only after the retry window (issue #712)', async () => {
    let now = 1000;
    const gitDir = vi.fn(() => Promise.reject(new Error('not a git repo')));
    const w = new GitDirWatcher(
      gitDir,
      () => undefined,
      20,
      undefined,
      undefined,
      () => now,
    );
    expect(await w.start('t1', '/gone')).toBe(false);
    now += 29_000;
    expect(await w.start('t1', '/gone')).toBe(false);
    expect(gitDir).toHaveBeenCalledTimes(1);
    // another target is its own question
    expect(await w.start('t2', '/gone')).toBe(false);
    expect(gitDir).toHaveBeenCalledTimes(2);
    now += 2000;
    expect(await w.start('t1', '/gone')).toBe(false);
    expect(gitDir).toHaveBeenCalledTimes(3);
    // releasing a hold keeps the failure (the renderer holds again on every show), closing the target forgets it
    w.stop('t1');
    expect(await w.start('t1', '/gone')).toBe(false);
    expect(gitDir).toHaveBeenCalledTimes(3);
    w.stopTarget('t1');
    expect(await w.start('t1', '/gone')).toBe(false);
    expect(gitDir).toHaveBeenCalledTimes(4);
  });

  it('stopTask closes the task and its workspaces, stopTarget one target', async () => {
    const a = makeRepo('a');
    const emit = vi.fn();
    const w = new GitDirWatcher((wt) => client.gitDir(wt), emit, 20);
    await w.start('t1', a);
    await w.start('t1#ws2', a);
    await w.start('t2', a);
    w.stopTarget('t2');
    w.stopTask('t1');
    commitFile(a, 'x.txt', 'x\n');
    await new Promise((r) => setTimeout(r, 300));
    expect(emit).not.toHaveBeenCalled();
  });

  it('reports a watcher error through onStopped, once, and not a normal stop', async () => {
    const repo = makeRepo();
    const made: EventEmitter[] = [];
    const seam = ((folder: string) => {
      const real = watch(folder);
      made.push(real);
      return real as FSWatcher;
    }) as typeof watch;
    const onStopped = vi.fn();
    const w = new GitDirWatcher(
      (wt) => client.gitDir(wt),
      () => undefined,
      20,
      onStopped,
      seam,
    );
    await w.start('t1', repo);
    await w.start('t2', repo);
    w.stop('t2');
    expect(onStopped).not.toHaveBeenCalled();
    made[0].emit('error', new Error('boom'));
    made[0].emit('error', new Error('boom'));
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledWith('t1');
    w.stopAll();
  });
});
