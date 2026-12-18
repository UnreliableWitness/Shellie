import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import {
  clearOldPacks,
  MAX_FILE_BYTES,
  mayStillSendOf,
  OldGitError,
  requireGit,
} from './checks';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
let dir: string;

const commit = async (files: Record<string, string>, msg: string) => {
  for (const [rel, text] of Object.entries(files))
    await fs.writeFile(path.join(dir, rel), text);
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', msg]);
  return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-checks-'));
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'T']);
  await git.run(dir, ['config', 'user.email', 't@localhost']);
});
afterEach(async () => {
  await fs.rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

const fake = (out: string) => ({ run: async () => out });

describe('requireGit', () => {
  it('passes on the machine git', async () => {
    await expect(requireGit(git, dir)).resolves.toBeUndefined();
  });

  it('reads Apple and Windows version lines', async () => {
    await requireGit(fake('git version 2.39.5 (Apple Git-154)\n'), dir);
    await requireGit(fake('git version 2.47.1.windows.1\n'), dir);
    await requireGit(fake('git version 2.33.0\n'), dir);
    await requireGit(fake('git version 3.0.0\n'), dir);
  });

  it('throws for an old git, saying which', async () => {
    const run = requireGit(fake('git version 2.30.1\n'), dir);
    await expect(run).rejects.toBeInstanceOf(OldGitError);
    await expect(run).rejects.toThrow(
      'Shellie needs git 2.33 or newer for a Teams folder; this is 2.30.1.',
    );
  });

  it('throws when the version cannot be read', async () => {
    const run = requireGit(fake('nonsense'), dir);
    await expect(run).rejects.toThrow(/could not read the git version/);
    await expect(run).rejects.not.toBeInstanceOf(OldGitError);
  });
});

describe('mayStillSendOf', () => {
  it('is true without calling onHit when the range is clean', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'b.md': 'fine\n' }, 'two');
    const onHit = vi.fn();
    expect(await mayStillSendOf(dir, new Set(), onHit)(`${base}..${tip}`)).toBe(
      true,
    );
    expect(onHit).not.toHaveBeenCalled();
  });

  it('is false with the file when a commit adds a secret', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'b.md': `token ${TOKEN}\n` }, 'two');
    const onHit = vi.fn();
    expect(await mayStillSendOf(dir, new Set(), onHit)(`${base}..${tip}`)).toBe(
      false,
    );
    expect(onHit).toHaveBeenCalledWith('b.md');
  });

  it('is false with null when the scan cannot run', async () => {
    await commit({ 'a.md': 'hello\n' }, 'one');
    const onHit = vi.fn();
    expect(await mayStillSendOf(dir, new Set(), onHit)('no-such-ref')).toBe(
      false,
    );
    expect(onHit).toHaveBeenCalledWith(null);
  });

  it('finds a secret a person left in a merge', async () => {
    const base = await commit({ 'f.md': 'one\ntwo\nthree\n' }, 'base');
    await git.run(dir, ['checkout', '-q', '-b', 'side']);
    await commit({ 'f.md': 'one\nSIDE\nthree\n' }, 'side');
    await git.run(dir, ['checkout', '-q', 'main']);
    await commit({ 'f.md': 'one\nMAIN\nthree\n' }, 'main');
    await git.run(dir, ['merge', 'side']).catch(() => undefined);
    await fs.writeFile(path.join(dir, 'f.md'), `one\ntoken ${TOKEN}\nthree\n`);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '--no-edit']);
    const tip = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    const onHit = vi.fn();
    expect(await mayStillSendOf(dir, new Set(), onHit)(`${base}..${tip}`)).toBe(
      false,
    );
    expect(onHit).toHaveBeenCalledWith('f.md');
  });
});

describe('clearOldPacks', () => {
  it('removes an old tmp_pack_ and keeps a fresh one and every other file', async () => {
    const packs = path.join(dir, '.git', 'objects', 'pack');
    await fs.mkdir(packs, { recursive: true });
    const now = new Date('2026-12-18T12:00:00Z');
    const put = async (name: string, ageHours: number) => {
      const file = path.join(packs, name);
      await fs.writeFile(file, 'x');
      const t = new Date(now.getTime() - ageHours * 3600_000);
      await fs.utimes(file, t, t);
      return file;
    };
    const old = await put('tmp_pack_x', 2);
    const fresh = await put('tmp_pack_y', 0.1);
    const other = await put('pack-abc.pack', 5);
    expect(await clearOldPacks(path.join(dir, '.git'), now)).toBe(1);
    await expect(fs.stat(old)).rejects.toThrow();
    await fs.stat(fresh);
    await fs.stat(other);
  });

  it('is zero when there is no object store', async () => {
    expect(await clearOldPacks(path.join(dir, 'nope'), new Date())).toBe(0);
  });
});

it('limits change files to 200 MB', () => {
  expect(MAX_FILE_BYTES).toBe(200 * 1024 * 1024);
});
