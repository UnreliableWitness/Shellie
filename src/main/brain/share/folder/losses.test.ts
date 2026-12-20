import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import { MERGE_MESSAGE, REDONE_MESSAGE } from '../../brainCommits';
import {
  commitRedone,
  dueLosses,
  jobKey,
  openLosses,
  type Loss,
} from './losses';
import type { GitRun } from '../gitUtil';
import type { FolderRecord } from './record';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
let dir: string;

const T0 = Date.parse('2026-12-10T10:00:00Z') / 1000;

/** An empty commit by install `who` at `at` seconds; `body` follows the subject. */
async function commit(
  who: string,
  at: number,
  subject: string,
  body = '',
): Promise<string> {
  const when = `@${at} +0000`;
  await git.run(
    dir,
    [
      'commit',
      '-q',
      '--allow-empty',
      '--cleanup=verbatim',
      '-m',
      body ? `${subject}\n\n${body}` : subject,
    ],
    {
      env: {
        GIT_AUTHOR_NAME: who,
        GIT_AUTHOR_EMAIL: `${who}@install.shellie`,
        GIT_COMMITTER_NAME: who,
        GIT_COMMITTER_EMAIL: `${who}@install.shellie`,
        GIT_AUTHOR_DATE: when,
        GIT_COMMITTER_DATE: when,
      },
    },
  );
  return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'folder-losses-'));
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.email', 'me@install.shellie']);
  await git.run(dir, ['config', 'user.name', 'Me']);
  await commit('anna', T0, 'Brain: created');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('openLosses', () => {
  it('joins the paths of one commit and closes it with commitRedone', async () => {
    const job = await commit(
      'anna',
      T0 + 10,
      'Brain: capture sources/notes/a.md',
    );
    await commit(
      'merge',
      T0 + 20,
      MERGE_MESSAGE,
      `Lost: ${job} wiki/a b.md\nLost: ${job} wiki/über.md\nLost: ${job} wiki/a b.md`,
    );
    const open = await openLosses(git, dir, 'HEAD');
    expect(open).toEqual([
      {
        commit: job,
        paths: ['wiki/a b.md', 'wiki/über.md'],
        installId: 'anna',
        job: { kind: 'capture', source: 'sources/notes/a.md', target: null },
      },
    ]);
    await commitRedone(git, dir, [job]);
    expect(await openLosses(git, dir, 'HEAD')).toEqual([]);
  });

  it('ignores Lost lines outside a merge commit, and Redone outside a redone commit', async () => {
    const job = await commit(
      'anna',
      T0 + 10,
      'Brain: capture sources/notes/a.md',
    );
    await commit(
      'bob',
      T0 + 20,
      'Brain: ingest sources/x.md',
      `Lost: ${job} wiki/a.md`,
    );
    expect(await openLosses(git, dir, 'HEAD')).toEqual([]);
    await commit('merge', T0 + 30, MERGE_MESSAGE, `Lost: ${job} wiki/a.md`);
    await commit(
      'bob',
      T0 + 40,
      'Brain: ingest sources/y.md',
      `Redone: ${job}`,
    );
    expect(await openLosses(git, dir, 'HEAD')).toHaveLength(1);
  });

  it('skips commits that are missing, no job, or no install, and orders oldest first', async () => {
    const late = await commit(
      'anna',
      T0 + 100,
      'Brain: capture sources/notes/late.md',
    );
    const early = await commit(
      'bob',
      T0 + 50,
      'Brain: capture sources/notes/early.md',
    );
    const hand = await commit('anna', T0 + 60, 'my own edit');
    const lines = [
      `Lost: ${'a'.repeat(40)} wiki/gone.md`,
      `Lost: ${hand} wiki/hand.md`,
      `Lost: ${late} wiki/l.md`,
      `Lost: ${early} wiki/e.md`,
    ].join('\n');
    await commit('merge', T0 + 200, MERGE_MESSAGE, lines);
    const open = await openLosses(git, dir, 'HEAD');
    expect(open.map((l) => l.commit)).toEqual([early, late]);
  });

  it('skips a job whose author is not an install', async () => {
    await git.run(
      dir,
      [
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'Brain: capture sources/notes/p.md',
      ],
      {
        env: { GIT_AUTHOR_EMAIL: 'person@example.com' },
      },
    );
    const job = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await commit('merge', T0 + 200, MERGE_MESSAGE, `Lost: ${job} wiki/p.md`);
    expect(await openLosses(git, dir, 'HEAD')).toEqual([]);
  });
});

describe('openLosses, reading little', () => {
  type Call = string[];
  const recording = (): { run: GitRun; calls: Call[] } => {
    const calls: Call[] = [];
    return {
      calls,
      run: {
        run: (cwd, args, opts) => {
          calls.push(args);
          return git.run(cwd, args, opts);
        },
      },
    };
  };
  const job = (n: number) =>
    commit('anna', T0 + n, `Brain: capture sources/notes/n${n}.md`);

  it('never reads the bodies of all commits, and a large body of an ordinary commit is not read', async () => {
    const j = await job(10);
    await commit(
      'bob',
      T0 + 11,
      'Brain: ingest sources/x.md',
      // a Windows command line holds 32k characters
      'x'.repeat(20_000),
    );
    await commit('merge', T0 + 20, MERGE_MESSAGE, `Lost: ${j} wiki/a.md`);
    const r = recording();
    expect((await openLosses(r.run, dir, 'HEAD')).map((l) => l.commit)).toEqual(
      [j],
    );
    const bodyReads = r.calls.filter((a) => a.some((x) => x.includes('%b')));
    expect(bodyReads.length).toBeGreaterThan(0);
    for (const a of bodyReads) {
      expect(a).toContain('--fixed-strings');
      expect(a).toContain(`--grep=${MERGE_MESSAGE}`);
      expect(a).toContain(`--grep=${REDONE_MESSAGE}`);
      expect(a.some((x) => x.startsWith('--max-count='))).toBe(true);
    }
  });

  it('names the line once, and reads the merges two thousand at a time', async () => {
    const j = await job(10);
    await commit('merge', T0 + 20, MERGE_MESSAGE, `Lost: ${j} wiki/a.md`);
    const r = recording();
    expect(await openLosses(r.run, dir, 'HEAD')).toHaveLength(1);
    expect(r.calls.filter((a) => a.some((x) => x.includes('HEAD')))).toEqual([
      ['rev-parse', '--verify', 'HEAD^{commit}'],
    ]);
    const pages = r.calls.filter((a) => a.some((x) => x.includes('%b')));
    expect(pages.every((a) => a.includes('--max-count=2000'))).toBe(true);
  });

  it('gives the same losses when the merges come in several pages', async () => {
    const jobs: string[] = [];
    for (let i = 0; i < 5; i++) {
      const j = await job(10 + i);
      jobs.push(j);
      await commit(
        'merge',
        T0 + 100 + i,
        MERGE_MESSAGE,
        `Lost: ${j} wiki/p${i}.md`,
      );
    }
    await commitRedone(git, dir, [jobs[2]]);
    const whole = await openLosses(git, dir, 'HEAD');
    const r = recording();
    const paged = await openLosses(r.run, dir, 'HEAD', 2);
    expect(paged).toEqual(whole);
    expect(paged.map((l) => l.commit)).toEqual([
      jobs[0],
      jobs[1],
      jobs[3],
      jobs[4],
    ]);
    expect(
      r.calls.filter((a) => a.some((x) => x.startsWith('--skip='))).length,
    ).toBeGreaterThan(1);
  });

  it('keeps a loss whose named commit is not in the line’s history out', async () => {
    const base = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await git.run(dir, ['checkout', '-q', '-b', 'other']);
    const outside = await commit(
      'anna',
      T0 + 5,
      'Brain: capture sources/notes/o.md',
    );
    await git.run(dir, ['checkout', '-q', 'main']);
    expect(await git.run(dir, ['rev-parse', 'HEAD'])).toContain(base);
    await commit('merge', T0 + 20, MERGE_MESSAGE, `Lost: ${outside} wiki/o.md`);
    expect(await openLosses(git, dir, 'HEAD')).toEqual([]);
  });

  it('orders equal dates by id', async () => {
    const a = await job(10);
    const b = await commit(
      'anna',
      T0 + 10,
      'Brain: capture sources/notes/same.md',
    );
    // the higher id named first, so git's own order cannot pass for the rule
    const [low, high] = [a, b].sort();
    await commit(
      'merge',
      T0 + 20,
      MERGE_MESSAGE,
      `Lost: ${high} wiki/high.md\nLost: ${low} wiki/low.md`,
    );
    const got = (await openLosses(git, dir, 'HEAD')).map((l) => l.commit);
    expect(got).toEqual([low, high]);
  });

  it('ignores Redone in a merge commit and Lost in a redone commit', async () => {
    const j = await job(10);
    await commit(
      'merge',
      T0 + 20,
      MERGE_MESSAGE,
      `Lost: ${j} wiki/a.md\nRedone: ${j}`,
    );
    expect(await openLosses(git, dir, 'HEAD')).toHaveLength(1);
    const k = await job(30);
    await commit('me', T0 + 40, REDONE_MESSAGE, `Lost: ${k} wiki/k.md`);
    expect((await openLosses(git, dir, 'HEAD')).map((l) => l.commit)).toEqual([
      j,
    ]);
  });

  it('keeps a path that ends in a space, and skips a malformed line beside a good one', async () => {
    const j = await job(10);
    await commit(
      'merge',
      T0 + 20,
      MERGE_MESSAGE,
      `Lost: ${j.slice(0, 10)} wiki/short.md\nLost: ${j} wiki/trailing \nLost:  \nLost: ${j}`,
    );
    const open = await openLosses(git, dir, 'HEAD');
    expect(open).toEqual([
      {
        commit: j,
        paths: ['wiki/trailing '],
        installId: 'anna',
        job: expect.anything(),
      },
    ]);
  });
});

describe('commitRedone', () => {
  it('does nothing for an empty list', async () => {
    const before = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await commitRedone(git, dir, []);
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(before);
  });

  it('refuses an id that is not 40 hex', async () => {
    await expect(commitRedone(git, dir, ['abc'])).rejects.toThrow();
    await expect(
      commitRedone(git, dir, ['c'.repeat(40) + '\nx']),
    ).rejects.toThrow();
  });

  it('leaves staged and changed files of a person alone', async () => {
    await fs.writeFile(path.join(dir, 'staged.md'), 's');
    await git.run(dir, ['add', 'staged.md']);
    await fs.writeFile(path.join(dir, 'loose.md'), 'l');
    const id = 'c'.repeat(40);
    await commitRedone(git, dir, [id]);
    const files = (
      await git.run(dir, ['show', '--format=%s%n%b', '--name-only', 'HEAD'])
    ).trim();
    expect(files).toBe(`${REDONE_MESSAGE}\nRedone: ${id}`);
    expect(
      (await git.run(dir, ['status', '--porcelain'])).split('\n').sort(),
    ).toEqual(['', '?? loose.md', 'A  staged.md'].sort());
    expect(
      (await git.run(dir, ['symbolic-ref', '--short', 'HEAD'])).trim(),
    ).toBe('main');
  });
});

describe('dueLosses', () => {
  const loss = (commit: string, installId: string): Loss => ({
    commit,
    paths: ['wiki/x.md'],
    installId,
    job: { kind: 'capture', source: 'sources/notes/a.md', target: null },
  });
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
  const t = new Date('2026-12-17T10:00:00Z');
  const at = (minutes: number) => new Date(t.getTime() + minutes * 60_000);
  const mine = loss('1'.repeat(40), 'me');
  const theirs = loss('2'.repeat(40), 'anna');

  it('runs my own at once and only once', () => {
    const a = dueLosses([mine], { installId: 'me', keeper: false }, empty, t);
    expect(a.due).toEqual([mine]);
    const b = dueLosses(
      [mine],
      { installId: 'me', keeper: false },
      a.record,
      at(5),
    );
    expect(b.due).toEqual([]);
  });

  it('never runs another install’s for a member', () => {
    const a = dueLosses([theirs], { installId: 'me', keeper: false }, empty, t);
    expect(a.due).toEqual([]);
    const b = dueLosses(
      [theirs],
      { installId: 'me', keeper: false },
      a.record,
      at(600),
    );
    expect(b.due).toEqual([]);
  });

  it('runs another’s for the keeper when its wait from first seeing it is over, whatever the commit’s age', () => {
    const me = { installId: 'me', keeper: true };
    const hour = (seen: Date) => new Date(seen.getTime() + 60 * 60_000);
    const a = dueLosses([theirs], me, empty, t, hour);
    expect(a.due).toEqual([]);
    expect(dueLosses([theirs], me, a.record, at(59), hour).due).toEqual([]);
    const c = dueLosses([theirs], me, a.record, at(60), hour);
    expect(c.due).toEqual([theirs]);
    expect(dueLosses([theirs], me, c.record, at(90), hour).due).toEqual([]);
  });

  it('the keeper waits a working day when not told otherwise', () => {
    const me = { installId: 'me', keeper: true };
    // Thursday noon
    const seen = new Date(2026, 11, 17, 12, 0);
    const after = (ms: number) => new Date(seen.getTime() + ms);
    const a = dueLosses([theirs], me, empty, seen);
    const day = 24 * 3600_000;
    expect(dueLosses([theirs], me, a.record, after(day - 1)).due).toEqual([]);
    expect(dueLosses([theirs], me, a.record, after(day)).due).toEqual([theirs]);
  });

  it('keeps how often a job was redone until no loss of it was open for 7 days', () => {
    const me = { installId: 'me', keeper: false };
    const key = jobKey(mine.job);
    expect(key).toBe('capture:sources/notes/a.md');
    const day = 24 * 60;
    let r: FolderRecord = { ...empty, redone: { [key]: 2 } };
    r = dueLosses([mine], me, r, t).record;
    r = dueLosses([], me, r, at(7 * day)).record;
    expect(r.redone).toEqual({ [key]: 2 });
    // open again: the seven days start over
    r = dueLosses([mine], me, r, at(7 * day)).record;
    r = dueLosses([], me, r, at(14 * day)).record;
    expect(r.redone).toEqual({ [key]: 2 });
    r = dueLosses([], me, r, at(14 * day + 1)).record;
    expect(r.redone).toEqual({});
    expect(r.redoneAt).toEqual({});
  });

  it('runs my own at once when I am the keeper', () => {
    expect(
      dueLosses([mine], { installId: 'me', keeper: true }, empty, t).due,
    ).toEqual([mine]);
  });

  it('drops a loss no longer open from both lists', () => {
    const me = { installId: 'me', keeper: true };
    const a = dueLosses([mine, theirs], me, empty, t);
    expect(Object.keys(a.record.seenLosses)).toHaveLength(2);
    const b = dueLosses([], me, a.record, at(5));
    expect(b.record.started).toEqual([]);
    expect(b.record.seenLosses).toEqual({});
  });
});
