import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { scaffoldBrain } from './scaffold';
import { takeBackTidy, TIDY_TAKEN_BACK_MESSAGE, lastTidy } from './takeBack';

describe('takeBackTidy', () => {
  const git = new GitClient();
  let dir: string;
  const write = async (rel: string, text: string) => {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text);
  };
  const read = (rel: string) => fs.readFile(path.join(dir, rel), 'utf8');
  const commit = async (message: string) => {
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', message]);
    return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
  };
  const BARE = '# Order model\n\nWhat an order holds.\n';
  const TIDIED = `---\ntitle: Order model\nsummary: What an order holds.\nsources: []\n---\n${BARE}`;
  /** A page without its header, then the tidy that wrote it (and its log line). */
  const tidied = async () => {
    await write('wiki/order.md', BARE);
    await write('wiki/other.md', BARE);
    await commit('Brain: capture sources/a.md');
    await write('wiki/order.md', TIDIED);
    await write('log.md', '# Log\n\n- tidy\n');
    return commit('Brain: tidy');
  };

  beforeEach(async () => {
    dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-takeback-')),
    );
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('puts the pages back as they were, in a new commit, and leaves the log alone', async () => {
    const tidy = await tidied();
    expect(await takeBackTidy(git, dir, tidy)).toEqual({
      ok: true,
      pages: ['wiki/order.md'],
    });
    expect(await read('wiki/order.md')).toBe(BARE);
    expect(await read('log.md')).toBe('# Log\n\n- tidy\n');
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      TIDY_TAKEN_BACK_MESSAGE,
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    // Nothing is rewritten: the tidy is still in the history.
    expect(await git.run(dir, ['log', '--format=%s', '-3'])).toContain(
      'Brain: tidy\n',
    );
  });

  it('changes nothing when a page changed since, committed or not, and says which', async () => {
    const tidy = await tidied();
    await write('wiki/order.md', `${TIDIED}\nA line a colleague added.\n`);
    const head = await commit('Brain: capture sources/b.md');
    expect(await takeBackTidy(git, dir, tidy)).toEqual({
      ok: false,
      reason: 'These pages changed since: order',
    });
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(head);

    const again = await tidied();
    await write('wiki/order.md', `${TIDIED}\nNot committed yet.\n`);
    expect((await takeBackTidy(git, dir, again)).ok).toBe(false);
    expect(await read('wiki/order.md')).toContain('Not committed yet.');
  });

  it('refuses a commit that is not a tidy, or one that is not there', async () => {
    await write('wiki/order.md', BARE);
    const capture = await commit('Brain: capture sources/a.md');
    expect(await takeBackTidy(git, dir, capture)).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
    expect(await takeBackTidy(git, dir, 'f'.repeat(40))).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
    expect(await takeBackTidy(git, dir, '--all')).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
  });

  it('removes a page the tidy made', async () => {
    await write('wiki/order.md', BARE);
    await commit('Brain: capture sources/a.md');
    await write('wiki/new.md', TIDIED);
    const tidy = await commit('Brain: tidy');
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(true);
    await expect(read('wiki/new.md')).rejects.toThrow();
  });

  it('a page the tidy renamed gets its old name back', async () => {
    // Long enough that git reads the change as a rename.
    const long = `${BARE}${'One more line of what an order holds.\n'.repeat(40)}`;
    await write('wiki/old.md', long);
    await commit('Brain: capture sources/a.md');
    await fs.rm(path.join(dir, 'wiki/old.md'));
    await write('wiki/new-name.md', `---\ntitle: Order\n---\n${long}`);
    const tidy = await commit('Brain: tidy');
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(true);
    expect(await read('wiki/old.md')).toBe(long);
    await expect(read('wiki/new-name.md')).rejects.toThrow();
  });

  it('a tidy taken back twice is refused the second time', async () => {
    const tidy = await tidied();
    await takeBackTidy(git, dir, tidy);
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(false);
  });

  it('lastTidy is the newest tidy of the last day, unless the newest of the two is a take back', async () => {
    const now = new Date();
    expect(await lastTidy(git, dir, now)).toBeNull();
    const tidy = await tidied();
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // Other commits after it do not hide it.
    await write('wiki/other.md', `${BARE}more\n`);
    await commit('Brain: capture sources/c.md');
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // A later tidy that changed no page (only its log line) does not hide it either.
    await write('log.md', '# Log\n\n- tidy: 0 repaired\n');
    await commit('Brain: tidy');
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // A day later it is no longer offered.
    expect(
      await lastTidy(git, dir, new Date(now.getTime() + 25 * 3600 * 1000)),
    ).toBeNull();
    await takeBackTidy(git, dir, tidy);
    expect(await lastTidy(git, dir, now)).toBeNull();
  });
});
