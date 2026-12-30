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
import { lastEdit, pageOf, rangesOf } from './branches';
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

  it('reads each file of a branch once per look', async () => {
    const t = task();
    fs.writeFileSync(path.join(t.worktreePath!, 'other.ts'), 'o1\n');
    deps.tasks = () => [t];
    deps.builds = async () => [aBuild({ taskId: t.id, state: 'running' })];
    const read = vi.spyOn(fsp, 'readFile');
    const [b] = await createLive(deps).branches('c1');
    const files = read.mock.calls
      .map((c) => String(c[0]))
      .filter((f) => f.startsWith(t.worktreePath!));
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
