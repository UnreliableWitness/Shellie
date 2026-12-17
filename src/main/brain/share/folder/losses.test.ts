import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import { MERGE_MESSAGE, REDONE_MESSAGE } from '../../brainCommits';
import { commitRedone, dueLosses, openLosses, type Loss } from './losses';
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

describe('commitRedone', () => {
  it('does nothing for an empty list', async () => {
    const before = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await commitRedone(git, dir, []);
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(before);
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
    const b = dueLosses(
      [theirs],
      { installId: 'me', keeper: false },
      a.record,
      at(600),
    );
    expect(b.due).toEqual([]);
  });

  it('runs another’s for the keeper an hour after first seen, whatever the commit’s age', () => {
    const me = { installId: 'me', keeper: true };
    const a = dueLosses([theirs], me, empty, t);
    expect(a.due).toEqual([]);
    expect(dueLosses([theirs], me, a.record, at(59)).due).toEqual([]);
    const c = dueLosses([theirs], me, a.record, at(60));
    expect(c.due).toEqual([theirs]);
    expect(dueLosses([theirs], me, c.record, at(90)).due).toEqual([]);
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
