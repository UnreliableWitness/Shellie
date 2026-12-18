import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GitRun } from '../gitUtil';
import { readRecord, writeRecord, type FolderRecord } from './record';

let dir: string;
const git: GitRun = {
  run: async (cwd, args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }),
};
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'folder-record-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const empty: FolderRecord = {
  version: 1,
  read: [],
  lastSeq: 0,
  filesAtLastWhole: 0,
  waiting: {},
  started: [],
  seenLosses: {},
  redone: {},
  redoneAt: {},
  timedOut: {},
};

describe('folder record', () => {
  it('is empty when missing', async () => {
    expect(await readRecord(git, dir)).toEqual(empty);
  });

  it('round-trips', async () => {
    const r: FolderRecord = {
      ...empty,
      read: ['a/000001-aaaaaaaaaaaa.bundle'],
      lastSeq: 4,
      waiting: { 'a/000002-bbbbbbbbbbbb.bundle': '2026-12-17T10:00:00Z' },
    };
    await writeRecord(git, dir, r);
    expect(await readRecord(git, dir)).toEqual(r);
  });

  it('reads a record written before redone and timedOut', async () => {
    const { redone: _r, redoneAt: _a, timedOut: _t, ...old } = empty;
    await writeRecord(git, dir, { ...old, lastSeq: 7 } as FolderRecord);
    expect(await readRecord(git, dir)).toEqual({ ...empty, lastSeq: 7 });
  });

  it('gives the empty record for broken JSON', async () => {
    await writeRecord(git, dir, empty);
    const gitDir = execFileSync(
      'git',
      ['rev-parse', '--git-path', 'shellie-folder.json'],
      { cwd: dir, encoding: 'utf8' },
    ).trim();
    await writeFile(path.resolve(dir, gitDir), '{ broken');
    expect(await readRecord(git, dir)).toEqual(empty);
  });

  it('rejects when the file is there but cannot be read, so nobody writes an empty one over it', async () => {
    // a folder in its place: there, and no text
    await mkdir(path.join(dir, '.git', 'shellie-folder.json'));
    await expect(readRecord(git, dir)).rejects.toThrow();
    const noGit: GitRun = { run: () => Promise.reject(new Error('no git')) };
    await expect(readRecord(noGit, dir)).rejects.toThrow('no git');
  });
});
