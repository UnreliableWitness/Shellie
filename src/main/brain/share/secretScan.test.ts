import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../services/GitClient';
import { GIT_MISSING } from '../../services/gitBinary';
import { treeSecretFiles, unsentSecretFile } from './secretScan';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
/** More than GitClient's 16 MB output buffer. */
const OVER_BUFFER = `${'filler line\n'.repeat(1_500_000)}token ${TOKEN}\n`;
let dir: string;

const commit = async (files: Record<string, string | null>, msg: string) => {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    if (text === null) await fs.rm(file);
    else {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    }
  }
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '--allow-empty', '-m', msg]);
  return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-scan-'));
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'T']);
  await git.run(dir, ['config', 'user.email', 't@localhost']);
});
afterEach(async () => {
  // git on Windows can still hold the folder for a moment after it exits (EBUSY).
  await fs.rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

describe('unsentSecretFile', () => {
  it('scans each commit on its own and passes clean ones', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    expect(await unsentSecretFile(dir, base)).toBeNull();
    await commit(
      { 'big.md': `${'filler line\n'.repeat(40)}token ${TOKEN}\n` },
      'two',
    );
    // A later commit taking the line out does not clear the earlier one.
    const tip = await commit({ 'big.md': 'short\n' }, 'three');
    expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBe('big.md');
  });

  it('scans the root commit even when log.showRoot is off', async () => {
    await git.run(dir, ['config', 'log.showRoot', 'false']);
    await commit({ 'root.md': `token ${TOKEN}\n` }, 'one');
    const tip = await commit({ 'root.md': 'short\n' }, 'two');
    const seen = new Set<string>();
    expect(await unsentSecretFile(dir, tip, seen)).toBe('root.md');
    expect(seen.size).toBe(0);
  });

  it('finds a secret in a diff larger than a git output buffer', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'huge.md': OVER_BUFFER }, 'two');
    expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBe('huge.md');
  });

  it('skips the commits found clean before and remembers new clean ones', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const clean = await commit({ 'b.md': 'fine\n' }, 'two');
    const empty = await commit({}, 'empty');
    const clean2 = await commit({ 'c.md': 'also fine\n' }, 'three');
    const seen = new Set<string>();
    expect(await unsentSecretFile(dir, `${base}..${clean2}`, seen)).toBeNull();
    expect([...seen].sort()).toEqual([clean, empty, clean2].sort());
    const leak = await commit({ 'd.md': `token ${TOKEN}\n` }, 'four');
    const after = await commit({ 'e.md': 'later\n' }, 'five');
    // A commit in the set is never read again: one marked clean by hand is passed.
    expect(await unsentSecretFile(dir, `${base}..${after}`, seen)).toBe('d.md');
    expect(seen.has(leak)).toBe(false);
    expect(seen.has(after)).toBe(false);
    seen.add(leak);
    expect(await unsentSecretFile(dir, `${base}..${after}`, seen)).toBeNull();
    expect(seen.has(after)).toBe(true);
  });

  it('names a file with a space as it is', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'sources/a b.md': `token ${TOKEN}\n` }, 'two');
    expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBe(
      'sources/a b.md',
    );
  });

  // Windows file names cannot hold a quote.
  it.skipIf(process.platform === 'win32')(
    'names a file git quotes as it is',
    async () => {
      const base = await commit({ 'a.md': 'hello\n' }, 'one');
      const tip = await commit({ 'sources/a"b.md': `token ${TOKEN}\n` }, 'two');
      expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBe(
        'sources/a"b.md',
      );
    },
  );

  it('rejects when git fails or cannot start, so the push is held', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'n.md': 'note\n' }, 'two');
    await expect(
      unsentSecretFile(dir, `${base}..${tip}`, undefined, {
        git: path.join(dir, 'no-such-git'),
      }),
    ).rejects.toThrow(GIT_MISSING);
    await expect(unsentSecretFile(dir, 'no-such-ref')).rejects.toThrow(
      /failed/,
    );
  });

  it('skips deleted files and merges', async () => {
    const base = await commit({ 's.md': `token ${TOKEN}\n` }, 'one');
    const tip = await commit({ 's.md': null }, 'two');
    expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBeNull();
  });
});

describe('unsentSecretFile with merges', () => {
  /** Two lines of work meeting on `f.md` line two; `resolution` is the text a person leaves after the conflict. */
  const conflicted = async (resolution: string) => {
    const base = await commit({ 'f.md': 'one\ntwo\nthree\n' }, 'base');
    await git.run(dir, ['checkout', '-q', '-b', 'side']);
    const side = await commit({ 'f.md': 'one\nSIDE\nthree\n' }, 'side');
    await git.run(dir, ['checkout', '-q', 'main']);
    const main = await commit({ 'f.md': 'one\nMAIN\nthree\n' }, 'main');
    await git.run(dir, ['merge', 'side']).catch(() => undefined);
    await fs.writeFile(path.join(dir, 'f.md'), resolution);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '--no-edit']);
    const tip = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    return { base, side, main, tip };
  };

  /** Like `conflicted`, but the side's line holds the secret; the resolution is written by hand. */
  const conflictedKeeping = async (resolution: string, sideLine: string) => {
    const base = await commit({ 'f.md': 'one\ntwo\nthree\n' }, 'base');
    await git.run(dir, ['checkout', '-q', '-b', 'side']);
    const side = await commit({ 'f.md': `one\n${sideLine}\nthree\n` }, 'side');
    await git.run(dir, ['checkout', '-q', 'main']);
    const main = await commit({ 'f.md': 'one\nMAIN\nthree\n' }, 'main');
    await git.run(dir, ['merge', 'side']).catch(() => undefined);
    await fs.writeFile(path.join(dir, 'f.md'), resolution);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '--no-edit']);
    const tip = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    return { base, side, main, tip };
  };

  it('does not report a kept side line secret next to a new clean line', async () => {
    const { base, side, main, tip } = await conflictedKeeping(
      `one\ntoken ${TOKEN}\nclean new\nthree\n`,
      `token ${TOKEN}`,
    );
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, new Set([side, main]), {
        merges: true,
      }),
    ).toBeNull();
  });

  it('finds a new secret line written next to a kept side line', async () => {
    const { base, side, main, tip } = await conflictedKeeping(
      `one\nside text\nnew ${TOKEN}\nthree\n`,
      'side text',
    );
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, new Set([side, main]), {
        merges: true,
      }),
    ).toBe('f.md');
  });

  it('finds what a hand-resolved merge adds itself, only in the merge mode', async () => {
    const { base, tip } = await conflicted(`one\ntoken ${TOKEN}\nthree\n`);
    expect(await unsentSecretFile(dir, `${base}..${tip}`)).toBeNull();
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, undefined, {
        merges: true,
      }),
    ).toBe('f.md');
  });

  it('passes a merge that takes one side as it is', async () => {
    const { base, tip } = await conflicted('one\nSIDE\nthree\n');
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, undefined, {
        merges: true,
      }),
    ).toBeNull();
  });

  it('does not report again a line either side added', async () => {
    const base = await commit({ 'f.md': 'one\ntwo\nthree\n' }, 'base');
    await git.run(dir, ['checkout', '-q', '-b', 'side']);
    const side = await commit(
      { 'f.md': `token ${TOKEN}\ntwo\nthree\n` },
      'side',
    );
    await git.run(dir, ['checkout', '-q', 'main']);
    const main = await commit({ 'f.md': 'one\ntwo\nTHREE\n' }, 'main');
    await git.run(dir, ['merge', '-q', '--no-edit', 'side']);
    const tip = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    // Each side's own commit was scanned (here: by hand) when it was made.
    const seen = new Set([side, main]);
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, seen, { merges: true }),
    ).toBeNull();
    expect(seen.has(tip)).toBe(true);
  });

  it('still finds a secret in a plain commit and names a file with a space', async () => {
    const base = await commit({ 'a.md': 'hello\n' }, 'one');
    const tip = await commit({ 'sources/a b.md': `token ${TOKEN}\n` }, 'two');
    expect(
      await unsentSecretFile(dir, `${base}..${tip}`, undefined, {
        merges: true,
      }),
    ).toBe('sources/a b.md');
  });
});

describe('treeSecretFiles', () => {
  it('lists every file of a tree with a secret, also a quoted and a huge one', async () => {
    // Windows file names cannot hold a quote.
    const quoted = process.platform === 'win32' ? 'sub/q t.md' : 'sub/q"t.md';
    const c = await commit(
      {
        'small.md': `token ${TOKEN}\n`,
        [quoted]: `token ${TOKEN}\n`,
        'huge.md': OVER_BUFFER,
        'clean.md': 'nothing\n',
      },
      'one',
    );
    expect((await treeSecretFiles(dir, c)).sort()).toEqual(
      ['huge.md', 'small.md', quoted].sort(),
    );
  });
});
