import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotPr } from '../../shared/botTracker';
import { LIVE } from '../../shared/liveView';
import { RepoSchema, type Repo } from '../../shared/types';
import { MADE_BY } from '../bots/implement/pullBody';
import { GitClient } from '../services/GitClient';
import { aBuild } from '../test-helpers/build';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { testTask } from '../test-helpers/task';
import { changedIn, lastEdit, pageOf, rangesOf } from './branches';
import { createLive, type LiveDeps } from './live';
import { pullIn, readCode } from './readCode';

const client = new GitClient();
const repoAt = (dir: string, over: Partial<Repo> = {}): Repo =>
  RepoSchema.parse({
    id: 'r1',
    name: 'shop',
    path: dir,
    baseBranch: 'main',
    connectionId: 'c1',
    configFound: false,
    ...over,
  });
const aPr = (over: Partial<BotPr> = {}): BotPr => ({
  id: 7,
  repo: 'shop',
  repoId: 'x',
  keyRepo: null,
  title: 'A pull request',
  description: '',
  author: 'Ann',
  source: 'a',
  target: 'main',
  isDraft: false,
  createdAt: new Date().toISOString(),
  head: null,
  url: 'u',
  ...over,
});

let dir = '';
let deps: LiveDeps;
beforeEach(() => {
  dir = makeRepo();
  deps = {
    git: client,
    place: () => ({ id: 'c1', project: 'Shop', repos: [repoAt(dir)] }),
    trackerName: async () => null,
    tracker: () => ({
      pulls: { open: async () => [], closed: async () => [] },
      builds: { failedBuilds: async () => [] },
      repos: { whoAmI: async () => ({ user: 'Ann', uniqueName: null }) },
    }),
    tasks: () => [],
    builds: async () => [],
    now: () => Date.now(),
  };
});
afterAll(cleanupTempRepos);

describe('live facts', () => {
  it('reads text files under their own names, and leaves out what nobody reads', async () => {
    fs.mkdirSync(path.join(dir, 'src'));
    commitFile(dir, 'src/naïve file.ts', 'const a = 1;\nconst b = 2;\n');
    commitFile(dir, 'package-lock.json', '{}\n');
    commitFile(dir, 'data.txt', 'a\0b\n');
    commitFile(dir, 'big.txt', 'x\n'.repeat(LIVE.fileBytes));
    const f = await createLive(deps).facts('c1');
    expect(f.repos[0]!.files.toSorted()).toEqual([
      ['README.md', 1],
      ['src/naïve file.ts', 2],
    ]);
    expect(f.repos[0]!.marks).toHaveLength(3 * 4);
    expect(f.missing).toEqual(['1 file did not fit: too large, or too many.']);
  });

  it('gives a change its files, and the pull request’s word on whose it is', async () => {
    commitFile(dir, 'a.ts', 'a\n');
    git(dir, 'commit', '-q', '--amend', '-m', 'Add a (#7)');
    git(dir, 'tag', 'v1.0.0');
    deps.tracker = () => ({
      pulls: {
        open: async () => [aPr({ id: 8, author: 'Bob' })],
        closed: async () => [
          aPr({
            description: `Text\n${MADE_BY}`,
            closedAt: new Date().toISOString(),
            merged: { commit: null, onto: null },
          }),
        ],
      },
      builds: { failedBuilds: async () => [] },
      repos: { whoAmI: async () => ({ user: 'Ann', uniqueName: null }) },
    });
    const f = await createLive(deps).facts('c1');
    const last = f.repos[0]!.changes.at(-1)!;
    expect(last).toMatchObject({ title: 'Add a (#7)', who: 'bots', pull: 7 });
    expect(last.files.map((i) => f.repos[0]!.files[i]![0])).toEqual(['a.ts']);
    expect(f.repos[0]!.tags.map((t) => t.name)).toEqual(['v1.0.0']);
    expect(f.pulls.map((p) => [p.id, p.who, p.merged])).toEqual([
      [8, 'colleagues', false],
      [7, 'bots', true],
    ]);
  });

  it('shows the code when the tracker does not answer, and says so', async () => {
    deps.tracker = () => {
      throw new Error('offline');
    };
    const f = await createLive(deps).facts('c1');
    expect(f.repos).toHaveLength(1);
    expect(f.missing).toEqual([
      'Not everything of pull requests and checks could be read.',
    ]);
  });

  it('names a repository that is gone or empty and draws the others', async () => {
    const empty = path.join(path.dirname(dir), 'empty');
    fs.mkdirSync(empty);
    git(empty, 'init', '-q', '-b', 'main');
    deps.place = () => ({
      id: 'c1',
      project: 'Shop',
      repos: [
        repoAt(dir),
        repoAt(empty, { id: 'r2', name: 'empty' }),
        repoAt(path.join(dir, 'nowhere'), { id: 'r3', name: 'gone' }),
      ],
    });
    const f = await createLive(deps).facts('c1');
    expect(f.repos.map((r) => r.name)).toEqual(['shop']);
    expect(f.missing).toEqual([
      'empty could not be read.',
      'gone could not be read.',
    ]);
  });

  it('reads no code again while nothing changed', async () => {
    const run = vi.spyOn(client, 'run');
    const live = createLive(deps);
    const cats = () => run.mock.calls.filter((c) => c[1][0] === 'cat-file');
    const first = await live.facts('c1');
    const before = cats().length;
    expect((await live.facts('c1')).stamp).toBe(first.stamp);
    expect(cats()).toHaveLength(before);
    commitFile(dir, 'b.ts', 'b\n');
    expect((await live.facts('c1')).stamp).not.toBe(first.stamp);
    run.mockRestore();
  });

  it('shows the default branch as last fetched, not a local one nobody pulled', async () => {
    const clone = path.join(path.dirname(dir), 'clone');
    git(path.dirname(dir), 'clone', '-q', dir, clone);
    commitFile(dir, 'later.ts', 'x\n');
    git(clone, 'fetch', '-q');
    deps.place = () => ({ id: 'c1', project: 'Shop', repos: [repoAt(clone)] });
    const f = await createLive(deps).facts('c1');
    expect(f.repos[0]!.files.map(([p]) => p)).toContain('later.ts');
  });

  it('knows the pull requests of a clone in a folder with another name', async () => {
    deps.trackerName = async () => 'Webshop';
    const tracker = deps.tracker('c1');
    deps.tracker = () => ({
      ...tracker,
      pulls: {
        open: async () => [aPr({ repo: 'webshop' })],
        closed: async () => [],
      },
    });
    const f = await createLive(deps).facts('c1');
    expect(f.pulls).toHaveLength(1);
  });

  it('reads nothing of a repository there is no room for', async () => {
    commitFile(dir, 'a.ts', 'a\n');
    const run = vi.spyOn(client, 'run');
    const code = await readCode(client, dir, 'HEAD', { files: 0, lines: 9 });
    expect(code).toMatchObject({ files: [], left: 2 });
    expect(run.mock.calls.some((c) => c[1][0] === 'cat-file')).toBe(false);
    run.mockRestore();
  });

  /** The git commands of one step, by name. */
  const asked = async (step: () => Promise<unknown>) => {
    const run = vi.spyOn(client, 'run');
    await step();
    const all = run.mock.calls.map((c) => c[1].find((a) => a[0] !== '-')!);
    run.mockRestore();
    return all;
  };

  it('is the same reading until something of it changed, however late it is', async () => {
    // Not over midnight, which is another day for the calendar.
    let now = new Date(2026, 11, 30, 12).getTime();
    deps.now = () => now;
    const pulls = [
      aPr({
        createdAt: new Date(
          now - LIVE.days * 86_400_000 + 3_600_000,
        ).toISOString(),
      }),
    ];
    deps.tracker = () => ({
      pulls: { open: async () => pulls, closed: async () => [] },
      builds: { failedBuilds: async () => [] },
      repos: { whoAmI: async () => ({ user: 'Ann', uniqueName: null }) },
    });
    const live = createLive(deps);
    const { stamp } = (await live.newer('c1', false, null))!;
    now += 6 * 60_000;
    expect(await live.newer('c1', false, stamp)).toBeNull();
    // The pull request is of before the days that are shown.
    now += 60 * 60_000;
    const later = (await live.newer('c1', false, stamp))!;
    expect(later.stamp).not.toBe(stamp);
    pulls.push(aPr({ id: 8 }));
    now += 6 * 60_000;
    expect(await live.newer('c1', false, later.stamp)).toMatchObject({
      pulls: [{ id: 7 }, { id: 8 }],
    });
  });

  it('reads only what is new when the default branch moved', async () => {
    commitFile(dir, 'a.ts', 'one\ntwo\n');
    commitFile(dir, 'b.ts', 'b\n');
    const live = createLive(deps);
    await live.facts('c1');
    commitFile(dir, 'b.ts', 'b\nmore\n');
    const run = vi.spyOn(client, 'run');
    const after = await live.facts('c1');
    const read = run.mock.calls.filter((c) => c[1][0] === 'cat-file');
    run.mockRestore();
    expect(read.map((c) => c[2]!.input!.trim().split('\n').length)).toEqual([
      1,
    ]);
    const anew = await createLive(deps).facts('c1');
    expect(after.repos).toEqual(anew.repos);
  });

  it('leaves a repository alone when another one moved', async () => {
    const other = makeRepo();
    deps.place = () => ({
      id: 'c1',
      project: 'Shop',
      repos: [repoAt(dir), repoAt(other, { id: 'r2', name: 'mail' })],
    });
    const live = createLive(deps);
    await live.facts('c1');
    commitFile(other, 'new.ts', 'x\n');
    const all = await asked(() => live.facts('c1'));
    expect(all.filter((c) => c === 'ls-tree')).toHaveLength(1);
    const again = await live.facts('c1');
    expect(new Set(again.repos.map((r) => r.name))).toEqual(
      new Set(['shop', 'mail']),
    );
  });

  it('gives the same for texts it knows, also when not all fits', async () => {
    commitFile(dir, 'a.ts', 'a\n'.repeat(5));
    commitFile(dir, 'b.ts', 'b\n'.repeat(9));
    commitFile(dir, 'c.txt', 'x\0y\n');
    commitFile(dir, 'd.ts', 'd\n'.repeat(2));
    let known = (await readCode(client, dir, 'HEAD')).seen;
    for (const room of [
      { files: 9, lines: 8 },
      { files: 2, lines: 99 },
      { files: 9, lines: 17 },
      { files: 9, lines: 99 },
    ]) {
      const { seen, ...kept } = await readCode(
        client,
        dir,
        'HEAD',
        room,
        known,
      );
      const { seen: _, ...without } = await readCode(client, dir, 'HEAD', room);
      expect(kept).toEqual(without);
      known = seen;
    }
  });

  it('reads the texts that are asked at once with one git', async () => {
    commitFile(dir, 'a.ts', '\uFEFFé\r\ntwo\n');
    commitFile(dir, 'b.ts', 'b\n');
    const live = createLive(deps);
    await live.facts('c1');
    const run = vi.spyOn(client, 'run');
    const texts = await Promise.all(
      ['b.ts', 'a.ts', 'README.md', 'b.ts'].map((p) =>
        live.text('c1', 'r1', p),
      ),
    );
    expect(run).toHaveBeenCalledTimes(1);
    run.mockRestore();
    expect(texts).toEqual([['b'], ['é', 'two'], ['# test'], ['b']]);
  });

  it('tries a repository that could not be read again later', async () => {
    let now = new Date(2026, 11, 30, 12).getTime();
    deps.now = () => now;
    const live = createLive(deps);
    const real = client.run.bind(client);
    const run = vi
      .spyOn(client, 'run')
      .mockImplementation((c, a, o) =>
        a[0] === 'ls-tree' ? Promise.reject(new Error('held')) : real(c, a, o),
      );
    expect(await live.facts('c1')).toMatchObject({
      repos: [],
      missing: ['shop could not be read.'],
    });
    run.mockRestore();
    now += 60_000;
    expect((await live.facts('c1')).repos).toHaveLength(0);
    now += 11 * 60_000;
    expect(await live.facts('c1')).toMatchObject({
      repos: [{ name: 'shop' }],
      missing: [],
    });
  });

  it('gives the text of a file it shows and of no other', async () => {
    const live = createLive(deps);
    expect(await live.text('c1', 'r1', 'README.md')).toBeNull();
    await live.facts('c1');
    expect(await live.text('c1', 'r1', 'README.md')).toEqual(['# test']);
    expect(await live.text('c1', 'r1', '../secret')).toBeNull();
  });
});

describe('live branches', () => {
  const task = () => {
    commitFile(dir, 'a.ts', 'one\ntwo\nthree\n');
    commitFile(dir, 'gone.ts', 'x\n');
    const wt = path.join(path.dirname(dir), 'wt');
    git(dir, 'worktree', 'add', '-q', '-b', 'feature/1-x', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.ts'), 'one\nTWO\nthree\n');
    fs.writeFileSync(path.join(wt, 'new file.ts'), 'n1\nn2\n');
    fs.rmSync(path.join(wt, 'gone.ts'));
    return testTask({ worktreePath: wt, baseRef: 'main' });
  };

  it('tells what a bot changed, committed or not, and shows its pages', async () => {
    const t = task();
    deps.tasks = () => [t];
    deps.builds = async () => [aBuild({ taskId: t.id, state: 'running' })];
    const live = createLive(deps);
    const [b] = await live.branches('c1');
    expect(b).toMatchObject({ who: 'bot', building: true, waiting: false });
    expect(
      b!.files.map(({ marks, ...f }) => ({
        ...f,
        n: marks && marks.length / 4,
      })),
    ).toEqual([
      { path: 'a.ts', changed: [[1, 1]], n: 3 },
      { path: 'gone.ts', changed: [], n: null },
      { path: 'new file.ts', changed: [[0, 2]], n: 2 },
    ]);
    await expect(live.text('c1', 'r1', 'a.ts', b!.key)).resolves.toEqual([
      'one',
      'TWO',
      'three',
    ]);
    expect(await live.text('c1', 'r1', '../x', b!.key)).toBeNull();
    expect(b!.pages.map((p) => [p.path, p.isNew, p.lines.length])).toEqual([
      ['a.ts', false, 3],
      ['new file.ts', true, 2],
    ]);
  });

  it('leaves out finished tasks, however many there are', async () => {
    const t = task();
    deps.tasks = () => [
      ...Array.from({ length: 30 }, (_, i) =>
        testTask({
          id: `d${i}`,
          status: 'done',
          worktreePath: path.join(dir, 'gone'),
        }),
      ),
      t,
    ];
    const all = await createLive(deps).branches('c1');
    expect(all.map((b) => b.taskId)).toEqual([t.id]);
  });

  it('shows no pages of a person, and skips a worktree that is gone', async () => {
    const t = task();
    deps.tasks = () => [
      t,
      testTask({ id: 't2', worktreePath: path.join(dir, 'nowhere') }),
    ];
    const all = await createLive(deps).branches('c1');
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ who: 'you', pages: [] });
  });

  it('asks git once about a worktree in which nothing changed, and sees every change', async () => {
    const t = task();
    const wt = t.worktreePath!;
    deps.tasks = () => [t];
    deps.builds = async () => [aBuild({ taskId: t.id, state: 'running' })];
    const live = createLive(deps);
    /** What this look asked of git, and that it saw what a first look sees. */
    const look = async () => {
      const run = vi.spyOn(client, 'run');
      const seen = await live.branches('c1');
      const gits = run.mock.calls.map((c) => c[1][0]);
      run.mockRestore();
      const [anew] = await createLive(deps).branches('c1');
      expect(seen[0]?.files).toEqual(anew?.files);
      expect(seen[0]?.pages.map((p) => p.path)).toEqual(
        anew?.pages.map((p) => p.path),
      );
      return gits;
    };
    await look();
    expect(await look()).toEqual(['status']);
    // As long as before: only when it was written says that it changed.
    fs.writeFileSync(path.join(wt, 'a.ts'), 'one\nTWO\nTHREE\n');
    expect(await look()).toEqual(['status', 'diff', 'diff']);
    fs.writeFileSync(path.join(wt, 'new file.ts'), 'n1\nn2\nn3\n');
    expect(await look()).toHaveLength(3);
    fs.rmSync(path.join(wt, 'new file.ts'));
    expect(await look()).toHaveLength(3);
    git(wt, 'add', '-A');
    expect(await look()).toHaveLength(3);
    git(wt, 'commit', '-qm', 'done');
    expect(await look()).toContain('merge-base');
    expect(await look()).toEqual(['status']);
    commitFile(dir, 'late.ts', 'x\n');
    git(wt, 'merge', '-q', 'main', '-m', 'in');
    expect(await look()).toContain('merge-base');
    commitFile(dir, 'late.ts', 'y\n');
    expect(await look()).toContain('merge-base');
  });

  it('does not keep where a branch left its base when git could not say', async () => {
    const t = { ...task(), baseSha: git(dir, 'rev-parse', 'HEAD').trim() };
    deps.tasks = () => [t];
    let now = Date.now();
    deps.now = () => now;
    const live = createLive(deps);
    const real = client.run.bind(client);
    const run = vi
      .spyOn(client, 'run')
      .mockImplementation((c, a, o) =>
        a[0] === 'merge-base'
          ? Promise.reject(new Error('held'))
          : real(c, a, o),
      );
    expect(await live.branches('c1')).toHaveLength(1);
    now += 20_000;
    run.mockClear();
    await live.branches('c1');
    expect(run.mock.calls.map((c) => c[1][0])).toContain('merge-base');
    run.mockRestore();
  });

  it('is one look when it is asked again meanwhile', async () => {
    const t = task();
    deps.tasks = () => [t];
    const live = createLive(deps);
    const run = vi.spyOn(client, 'run');
    const [a, b] = await Promise.all([
      live.branches('c1'),
      live.branches('c1'),
    ]);
    expect(run.mock.calls.filter((c) => c[1][0] === 'status')).toHaveLength(1);
    run.mockRestore();
    expect(a).toBe(b);
  });

  it('reads each file of a branch once per look', async () => {
    const t = task();
    fs.writeFileSync(path.join(t.worktreePath!, 'other.ts'), 'o1\n');
    deps.tasks = () => [t];
    deps.builds = async () => [aBuild({ taskId: t.id, state: 'running' })];
    const read = vi.spyOn(fsp, 'readFile');
    const [b] = await createLive(deps).branches('c1');
    const files = read.mock.calls
      .map((c) => String(c[0]))
      .filter(
        (f) => f.startsWith(t.worktreePath!) && path.basename(f) !== '.git',
      );
    read.mockRestore();
    expect(b!.pages.map((p) => p.path)).toEqual([
      'a.ts',
      'new file.ts',
      'other.ts',
    ]);
    expect(b!.files.every((f) => f.changed.length === 0 || f.marks)).toBe(true);
    expect(files.toSorted()).toEqual(
      ['a.ts', 'new file.ts', 'other.ts'].map((f) =>
        path.join(t.worktreePath!, f),
      ),
    );
  });
});

describe('the words of git', () => {
  it('names the changed files of a status, with spaces and in a conflict', () => {
    const o = '0'.repeat(40);
    expect(
      changedIn(
        [
          `1 .M N... 100644 100644 100644 ${o} ${o} a b.ts`,
          `u UU N... 100644 100644 100644 100644 ${o} ${o} ${o} c d.ts`,
          '? new\nline.ts',
          '',
        ].join('\0'),
      ),
    ).toEqual([
      { path: 'a b.ts', isUntracked: false },
      { path: 'c d.ts', isUntracked: false },
      { path: 'new\nline.ts', isUntracked: true },
    ]);
    // A repository inside it, and words it does not know.
    expect(
      changedIn(`1 .M SC.. 160000 160000 160000 ${o} ${o} sub\0`),
    ).toBeNull();
    expect(changedIn('2 R. what\0')).toBeNull();
  });

  it('finds the number of a pull request in a title', () => {
    expect(pullIn('A change (#12)')).toBe(12);
    expect(pullIn('Merged PR 345: A change')).toBe(345);
    expect(pullIn('Merge pull request #6 from a/b')).toBe(6);
    expect(pullIn('Fixes #9 at last')).toBeNull();
  });

  it('takes no added line for a header', () => {
    expect(
      rangesOf(
        'diff --git a/x b/x\n@@ -1 +1,2 @@\n+diff --git a/q b/q\n+@@ -1 +9 @@\ndiff --git a/y b/y\nBinary files differ',
      ),
    ).toEqual([[[0, 2]], []]);
  });

  it('cuts a long file to what changed', () => {
    const text = Array.from({ length: 500 }, (_, i) => `l${i}`);
    const p = pageOf('a', false, text, [
      [10, 1],
      [300, 1],
    ]);
    expect(p.lines.filter((l) => l.changed).map((l) => l.n)).toEqual([11, 301]);
    expect(p.lines.filter((l) => l.n === 0)).toHaveLength(1);
    expect(p.lines).toHaveLength(15);
  });
});

describe('where a bot writes in a long file', () => {
  const file = (over: Record<number, string> = {}) =>
    Array.from({ length: 1000 }, (_, i) => over[i] ?? `line ${i}`);

  it('is the last line that is not as it was', () => {
    expect(lastEdit(file(), file())).toBeNull();
    expect(lastEdit(file(), file({ 700: 'x', 20: 'y' }))).toBe(700);
    expect(lastEdit(['a'], ['a', 'b', 'c'])).toBe(2);
    expect(lastEdit(['a', 'b', 'c'], ['a'])).toBe(0);
    expect(lastEdit([], ['a'])).toBe(0);
  });

  it('is on the page, however much changed above it', () => {
    const page = pageOf('a.ts', false, file(), [[0, 1000]], 700);
    expect(page.lines).toHaveLength(LIVE.pageLines);
    expect(page.lines.map((l) => l.n)).toContain(701);
    const end = pageOf('a.ts', false, file(), [[0, 1000]], 999);
    expect(end.lines.at(-1)!.n).toBe(1000);
  });
});
