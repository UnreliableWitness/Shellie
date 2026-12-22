import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../services/GitClient';
import { brainActivity } from './activity';
import { keptAtHead } from './atHead';
import { outsideEdits } from './health';
import { pagesAddedSince } from './ontology/hooks';
import { pagesChangedByJobs } from './ontology/pass';
import { scaffoldBrain } from './scaffold';
import { canTakeBackOntology, lastTidy } from './takeBack';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe('what is kept at HEAD', () => {
  const git = new GitClient();
  let root: string;
  let dir: string;
  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-athead-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });
  const commit = async (message: string, rel: string, text: string) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', message]);
  };
  /** Everything a brain that opens, and the scheduler's check, asks of the history. */
  const ask = async (now = new Date()) => {
    const [edits, tidy, activity, takeBack, added, changed] = await Promise.all(
      [
        outsideEdits(dir, git),
        lastTidy(git, dir, now),
        brainActivity(git, dir, { installId: null }),
        canTakeBackOntology(git, dir),
        pagesAddedSince(git, dir, '2026-01-01T00:00:00.000Z'),
        pagesChangedByJobs(git, dir, null),
      ],
    );
    return { edits, tidy, activity, takeBack, added, changed };
  };

  it('starts no git for the history while no commit was made, and reads it again after one', async () => {
    await commit('By hand', 'wiki/a.md', '# A\n');
    const first = await ask();
    expect(first.edits).toEqual(['wiki/a.md']);
    expect(first.tidy).toBeNull();
    const run = vi.spyOn(git, 'run');
    expect(await ask()).toEqual(first);
    // Only what is not committed yet is asked again.
    expect(run.mock.calls.map(([, args]) => args.includes('status'))).toEqual([
      true,
    ]);
    await commit('Brain: sync', 'log.md', '# Log\n\n- synced\n');
    await commit('Brain: tidy', 'wiki/b.md', '# B\n');
    await commit('Brain: ontology accepted', 'wiki/c.md', '# C\n');
    const next = await ask();
    expect(next.edits).toEqual([]);
    expect(next.tidy).not.toBeNull();
    expect(next.takeBack).toBe(true);
    expect([...next.added].sort()).toEqual([
      'wiki/a.md',
      'wiki/b.md',
      'wiki/c.md',
    ]);
    expect(next.changed).toBe(1);
    expect(next.activity.length).toBeGreaterThan(first.activity.length);
  });

  it('sees a page changed and not committed, and a branch packed by git', async () => {
    await ask();
    await git.run(dir, ['pack-refs', '--all']);
    await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
    await fs.writeFile(path.join(dir, 'wiki', 'new.md'), '# New\n');
    const run = vi.spyOn(git, 'run');
    expect((await ask()).edits).toEqual(['wiki/new.md']);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('lets a tidy go a day after it, though no commit was made', async () => {
    await commit('Brain: tidy', 'wiki/b.md', '# B\n');
    const now = Date.now();
    expect(await lastTidy(git, dir, new Date(now))).not.toBeNull();
    const hour = 3600_000;
    expect(await lastTidy(git, dir, new Date(now + 23 * hour))).not.toBeNull();
    expect(await lastTidy(git, dir, new Date(now + 25 * hour))).toBeNull();
    // A clock set back asks for a time that was not read.
    expect(await lastTidy(git, dir, new Date(now))).not.toBeNull();
  });

  it('shares one read between asks that come together, and keeps no failure', async () => {
    const kept = keptAtHead<string>();
    const make = vi.fn(async (rev: string) => rev);
    const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    expect(
      await Promise.all([1, 2, 3].map(() => kept.get(git, dir, '', make))),
    ).toEqual([head, head, head]);
    expect(make).toHaveBeenCalledTimes(1);
    await kept.get(git, dir, 'other', make);
    expect(make).toHaveBeenCalledTimes(2);
    const broken = vi
      .fn()
      .mockRejectedValueOnce(new Error('git'))
      .mockResolvedValue('ok');
    await expect(kept.get(git, dir, 'x', broken)).rejects.toThrow('git');
    expect(await kept.get(git, dir, 'x', broken)).toBe('ok');
  });
});
