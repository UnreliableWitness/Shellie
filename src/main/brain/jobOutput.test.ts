import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { realGit } from '../test-helpers/useFakeGit';
import { brainHealth } from './health';
import { commitJobOutput, refreshIndex, verifyPage } from './jobOutput';
import { OUTSIDE_EDIT_MESSAGE } from './brainCommits';
import { scaffoldBrain } from './scaffold';

describe('index rebuilds that overlap', () => {
  const git = new GitClient();
  let root: string;
  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-index-race-')),
    );
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('a Health rebuild and a job start at the same moment both succeed', async () => {
    const dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
    for (let i = 0; i < 40; i++)
      await fs.writeFile(
        path.join(dir, 'wiki', `component-${i}.md`),
        `---\ntitle: C${i}\nsummary: s\nsources: [sources/k.md]\n---\n`,
      );
    for (let round = 0; round < 5; round++) {
      await fs.writeFile(
        path.join(dir, 'wiki', `decision-2026-11-0${round + 1}-r.md`),
        `---\ntitle: R${round}\nsummary: s\nsources: [sources/k.md]\n---\n`,
      );
      const results = await Promise.allSettled([
        refreshIndex(git, dir, 'Acme'),
        commitJobOutput(git, dir, OUTSIDE_EDIT_MESSAGE, 'Acme'),
        refreshIndex(git, dir, 'Acme'),
      ]);
      expect(results.map((r) => r.status)).toEqual([
        'fulfilled',
        'fulfilled',
        'fulfilled',
      ]);
    }
    const index = await fs.readFile(path.join(dir, 'index.md'), 'utf8');
    expect(index).toContain('- [R4](wiki/decision-2026-11-05-r.md): s');
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('takes no way of working for a page the index lists', async () => {
    realGit();
    const dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
    const add = async (name: string, more = '') => {
      const rel = `wiki/${name}.md`;
      await fs.writeFile(
        path.join(dir, rel),
        `---\ntitle: ${name}\nsummary: s\n${more}---\n\nx\n`,
      );
      return async () => {
        await git.run(dir, ['add', '--', rel]);
        await git.run(dir, ['commit', '-q', '-m', 'x', '--', rel]);
      };
    };
    await refreshIndex(git, dir, 'Acme');
    // Listed as another version of Shellie would: only a page that moved is a reason to write it again.
    const index = path.join(dir, 'index.md');
    await fs.appendFile(index, '\nother words\n');
    await git.run(dir, ['commit', '-q', '-m', 'x', '--', 'index.md']);
    const refresh = () =>
      refreshIndex(git, dir, 'Acme', { onlyForPages: true });
    const commitWay = await add('way-a', 'type: shellieWay\n');
    expect(await refresh()).toBe(false);
    await commitWay();
    expect(await refresh()).toBe(false);
    // The brain's own page, whatever its name.
    await add('way-of-working');
    expect(await refresh()).toBe(true);
    const text = await fs.readFile(index, 'utf8');
    expect(text).toContain('wiki/way-of-working.md');
    expect(text).not.toContain('way-a');
  });
});

describe('verifyPage', () => {
  const git = new GitClient();
  let root: string;
  let dir: string;
  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-verify-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('writes today as verified, replacing an older one, and commits the page alone', async () => {
    const page = path.join(dir, 'wiki', 'account.md');
    await fs.writeFile(
      page,
      '---\ntitle: Acme\nsummary: Who.\nverified: 2026-10-01\nlast_updated: 2026-11-01\n---\n\n# Acme\n',
    );
    await fs.writeFile(path.join(dir, 'wiki', 'other.md'), '# Other\n');
    const day = await verifyPage(
      git,
      dir,
      'wiki/account.md',
      new Date(2026, 10, 4, 9),
    );
    expect(day).toBe('2026-11-04');
    expect(await fs.readFile(page, 'utf8')).toBe(
      '---\ntitle: Acme\nsummary: Who.\nlast_updated: 2026-11-01\nverified: 2026-11-04\n---\n\n# Acme\n',
    );
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: verified wiki/account.md',
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe(
      '?? wiki/other.md',
    );
    await expect(
      verifyPage(git, dir, 'wiki/other.md', new Date()),
    ).rejects.toThrow(/no frontmatter/);
    await expect(
      verifyPage(git, dir, 'sources/x.md', new Date()),
    ).rejects.toThrow(/under wiki/);
    await expect(
      verifyPage(git, dir, 'wiki/../SCHEMA.md', new Date()),
    ).rejects.toThrow(/under wiki/);
    // A dotted name is a name; a dot segment normalises away.
    await fs.writeFile(
      path.join(dir, 'wiki', 'a..b.md'),
      '---\ntitle: AB\n---\n',
    );
    await verifyPage(git, dir, 'wiki/./a..b.md', new Date(2026, 10, 4));
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: verified wiki/a..b.md',
    );
  });

  it('commits a hand edit of the page as an outside edit first, and skips a repeat on the same day', async () => {
    const page = path.join(dir, 'wiki', 'account.md');
    await fs.writeFile(page, '---\ntitle: Acme\n---\n\nOld.\n');
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: sync']);
    await fs.writeFile(page, '---\ntitle: Acme\n---\n\nEdited by hand.\n');
    await verifyPage(git, dir, 'wiki/account.md', new Date(2026, 10, 4));
    const subjects = (await git.run(dir, ['log', '--format=%s', '-3']))
      .trim()
      .split('\n');
    expect(subjects).toEqual([
      'Brain: verified wiki/account.md',
      OUTSIDE_EDIT_MESSAGE,
      'Brain: sync',
    ]);
    const h = await brainHealth(dir, git, { tokens: 0, costEur: 0 }, false);
    expect(h.outsideEdits).toEqual(['wiki/account.md']);
    const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await verifyPage(git, dir, 'wiki/account.md', new Date(2026, 10, 4));
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(head);
  });
});
