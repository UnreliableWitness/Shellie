/** The git settings a folder start writes: one read for all, only what differs written, the old ones put back. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderBrain } from './changeFiles';
import { CHANGES_DIR } from './layout';
import { keepStartConfig, startFolderHeld } from './exchange';
import { git, info, starterIn } from './testHelpers';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let tmp: string;
let shared: string;

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-startconfig-')),
  );
  shared = path.join(tmp, 'shared');
  await fs.mkdir(shared);
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

/** `b`, with every git command it runs noted in `seen`. */
const watched = (b: FolderBrain, seen: string[][]): FolderBrain => ({
  ...b,
  git: {
    run: (cwd, args, o) => {
      seen.push(args);
      return git.run(cwd, args, o);
    },
  },
});

const local = async (dir: string, k: string) =>
  git.run(dir, ['config', '--local', '--get-all', k]).then(
    (v) => v.trim().split('\n'),
    () => null,
  );

describe('the settings of a folder start', () => {
  it('writes only the settings that differ, after one read of them all', async () => {
    const a = await starterIn(tmp, shared);
    await git.run(a.dir, ['config', '--local', 'core.symlinks', 'true']);
    await git.run(a.dir, ['config', '--local', '--unset', 'core.longpaths']);
    const second = path.join(tmp, 'second');
    await fs.mkdir(second);
    const seen: string[][] = [];
    await startFolderHeld({ ...watched(a, seen), folder: second }, info);
    const config = seen.filter((s) => s[0] === 'config');
    expect(config).toEqual([
      ['config', '--local', '--null', '--list'],
      ['config', '--local', 'core.longpaths', 'true'],
      ['config', '--local', 'core.symlinks', 'false'],
    ]);
    expect(await local(a.dir, 'core.symlinks')).toEqual(['false']);
    expect(await local(a.dir, 'core.longpaths')).toEqual(['true']);
  });

  it('a start that fails puts each setting back as it was, or takes it away', async () => {
    const a = await starterIn(tmp, shared);
    await git.run(a.dir, ['config', '--local', 'core.symlinks', 'true']);
    await git.run(a.dir, ['config', '--local', '--unset', 'core.longpaths']);
    await git.run(a.dir, ['config', '--local', 'core.protectHFS', 'false']);
    const second = path.join(tmp, 'second');
    // the install's own folder cannot be made: a file has its name
    await fs.mkdir(path.join(second, CHANGES_DIR), { recursive: true });
    await fs.writeFile(path.join(second, CHANGES_DIR, 'a'), 'in the way');
    await expect(
      startFolderHeld({ ...a, folder: second }, info),
    ).rejects.toThrow();
    expect(await local(a.dir, 'core.symlinks')).toEqual(['true']);
    expect(await local(a.dir, 'core.longpaths')).toBeNull();
    expect(await local(a.dir, 'core.protectHFS')).toEqual(['false']);
  });

  it('notes the last of several values, in any case of the name, as git --get does', async () => {
    const a = await starterIn(tmp, shared);
    await git.run(a.dir, ['config', '--local', 'core.protectNTFS', 'false']);
    await git.run(a.dir, [
      'config',
      '--local',
      '--add',
      'Core.ProtectNtfs',
      'true',
    ]);
    const back = await keepStartConfig(git, a.dir);
    await git.run(a.dir, [
      'config',
      '--local',
      '--unset-all',
      'core.protectNTFS',
    ]);
    await back();
    expect(await local(a.dir, 'core.protectNTFS')).toEqual(['true']);
  });
});
