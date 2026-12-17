import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import { MERGE_MESSAGE } from '../../brainCommits';
import { scaffoldBrain } from '../../scaffold';
import type { GitRun } from '../gitUtil';
import type { FolderBrain } from './changeFiles';
import { computeLine, orderHeads } from './line';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
let tmp: string;
let dir: string;
let root: string;

/** Seconds since 1970 of 2026-12-17 10:00 UTC, the day the heads are made. */
const T0 = Date.parse('2026-12-17T10:00:00Z') / 1000;

const PAGE = (title: string, lines: string[]) =>
  `---\ntype: topic\n---\n# ${title}\n\n${lines.join('\n')}\n`;

const read = (d: string, rel: string) => fs.readFile(path.join(d, rel), 'utf8');
const show = async (d: string, rev: string, rel: string) =>
  git.run(d, ['-c', 'core.quotepath=off', 'show', `${rev}:${rel}`]);

/** A commit by install `who` at `at` (seconds) on the detached HEAD, changing `files`. */
async function commitAs(
  d: string,
  who: string,
  at: number,
  subject: string,
  files: Record<string, string>,
): Promise<string> {
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(d, rel)), { recursive: true });
    await fs.writeFile(path.join(d, rel), text);
    await git.run(d, ['add', '--', rel]);
  }
  const when = `@${at} +0000`;
  await git.run(d, ['commit', '-q', '--allow-empty', '-m', subject], {
    env: {
      GIT_AUTHOR_NAME: who,
      GIT_AUTHOR_EMAIL: `${who}@install.shellie`,
      GIT_COMMITTER_NAME: who,
      GIT_COMMITTER_EMAIL: `${who}@install.shellie`,
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when,
    },
  });
  return (await git.run(d, ['rev-parse', 'HEAD'])).trim();
}

type Step = {
  who: string;
  at: number;
  subject?: string;
  files?: Record<string, string>;
};

/** A head made of `steps` on top of the root, left as a ref `refs/shellie/heads/<commit>`; the branch stays. */
async function makeHead(d: string, steps: Step[]): Promise<string> {
  await git.run(d, ['checkout', '-q', '--detach', root]);
  let tip = root;
  let n = 0;
  for (const s of steps)
    tip = await commitAs(
      d,
      s.who,
      s.at,
      s.subject ?? `edit ${n++}`,
      s.files ?? {},
    );
  await git.run(d, ['update-ref', `refs/shellie/heads/${tip}`, tip]);
  await git.run(d, ['checkout', '-q', 'main']);
  return tip;
}

const brainOf = (d: string, g: GitRun = git): FolderBrain => ({
  git: g,
  dir: d,
  folder: path.join(tmp, 'shared'),
  work: `${d}-work`,
  installDir: 'me-000000',
  root,
});

/** A second brain with the same objects and heads, as another laptop has after reading the same files. */
async function cloneBrain(from: string, name: string): Promise<string> {
  const to = path.join(tmp, name);
  await git.run(tmp, ['clone', '-q', '-c', 'core.autocrlf=false', from, to]);
  await git.run(to, [
    'fetch',
    '-q',
    from,
    '+refs/shellie/heads/*:refs/shellie/heads/*',
  ]);
  return to;
}

/** The message exactly as the commit object holds it. */
const message = async (d: string, commit: string) => {
  const raw = await git.run(d, ['cat-file', 'commit', commit]);
  return raw.slice(raw.indexOf('\n\n') + 2);
};
const parentsOf = async (d: string, commit: string) =>
  (await git.run(d, ['log', '-1', '--format=%P', commit])).trim().split(' ');

/** Every order of `xs`. */
const orders = <T>(xs: T[]): T[][] =>
  xs.length <= 1
    ? [xs]
    : xs.flatMap((x, i) =>
        orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]),
      );

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-line-'));
  dir = path.join(tmp, 'brain');
  await scaffoldBrain(git, dir, 'Acme');
  await git.run(dir, ['config', 'core.autocrlf', 'false']);
  for (const [rel, text] of Object.entries({
    'wiki/x.md': PAGE('X', ['one', 'two', 'three']),
    'wiki/ö.md': PAGE('Ö', ['ö']),
    'wiki/z.md': PAGE('Z', ['z']),
    'wiki/a.md': PAGE('A', ['a']),
  })) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
  root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('orderHeads', () => {
  const expectOrder = async (first: string, second: string) => {
    expect(await orderHeads(git, dir, [first, second])).toEqual([
      first,
      second,
    ]);
    expect(await orderHeads(git, dir, [second, first])).toEqual([
      first,
      second,
    ]);
  };

  it('puts two installs with one commit each before one install with five commits', async () => {
    const team = await makeHead(dir, [
      { who: 'anna', at: T0 + 1 },
      { who: 'bert', at: T0 + 2 },
    ]);
    const alone = await makeHead(
      dir,
      [1, 2, 3, 4, 5].map((i) => ({ who: 'carl', at: T0 + i })),
    );
    await expectOrder(team, alone);
  });

  it('puts more commits first when the installs are as many', async () => {
    const more = await makeHead(dir, [
      { who: 'anna', at: T0 + 1 },
      { who: 'anna', at: T0 + 2 },
      { who: 'anna', at: T0 + 3 },
    ]);
    const fewer = await makeHead(dir, [
      { who: 'bert', at: T0 + 1 },
      { who: 'bert', at: T0 + 2 },
    ]);
    await expectOrder(more, fewer);
  });

  it('puts the older newest commit first when installs and commits are as many', async () => {
    const older = await makeHead(dir, [
      { who: 'anna', at: T0 + 1 },
      { who: 'anna', at: T0 + 100 },
    ]);
    const newer = await makeHead(dir, [
      { who: 'bert', at: T0 + 1 },
      { who: 'bert', at: T0 + 200 },
    ]);
    await expectOrder(older, newer);
  });

  it('puts the lower id first when all else is equal', async () => {
    const x = await makeHead(dir, [{ who: 'anna', at: T0 + 1, subject: 'x' }]);
    const y = await makeHead(dir, [{ who: 'bert', at: T0 + 1, subject: 'y' }]);
    const [low, high] = [x, y].sort();
    await expectOrder(low, high);
  });
});

describe('computeLine', () => {
  it('is null without heads and the head itself with one', async () => {
    const b = brainOf(dir);
    expect(await computeLine(b)).toBeNull();
    const h = await makeHead(dir, [{ who: 'anna', at: T0 + 1 }]);
    expect(await computeLine(b)).toBe(h);
  });

  it('the same merge is the same commit everywhere', async () => {
    await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 10,
        files: { 'wiki/ö.md': PAGE('Ö', ['ö', 'anna']) },
      },
      {
        who: 'bert',
        at: T0 + 20,
        files: { 'wiki/x.md': PAGE('X', ['one', 'team', 'three']) },
      },
    ]);
    await makeHead(dir, [
      {
        who: 'carl',
        at: T0 + 15,
        subject: 'my own words',
        files: {
          'wiki/x.md': PAGE('X', ['one', 'carl', 'three']),
          'wiki/z.md': PAGE('Z', ['z', 'carl']),
          'wiki/a.md': PAGE('A', ['a', 'carl']),
        },
      },
    ]);
    const other = await cloneBrain(dir, 'other');
    // The other laptop: a person's name, its own git habits, a hook that writes into every message.
    for (const [k, v] of [
      ['user.name', 'Somebody Else'],
      ['user.email', 'else@example.com'],
      ['merge.conflictStyle', 'diff3'],
      ['diff.algorithm', 'patience'],
      ['core.autocrlf', 'true'],
      ['commit.gpgsign', 'true'],
      ['commit.cleanup', 'strip'],
      ['i18n.commitEncoding', 'ISO-8859-1'],
      ['log.showSignature', 'true'],
      ['core.quotePath', 'true'],
      ['rerere.enabled', 'true'],
    ])
      await git.run(other, ['config', k, v]);
    const hook = path.join(other, '.git', 'hooks', 'prepare-commit-msg');
    await fs.writeFile(hook, '#!/bin/sh\necho "from a hook" >> "$1"\n');
    await fs.chmod(hook, 0o755);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'));
    const here = await computeLine(brainOf(dir));

    vi.setSystemTime(new Date('2026-12-17T12:01:00Z'));
    const saved = { TZ: process.env.TZ, LANG: process.env.LANG };
    process.env.TZ = 'Asia/Tokyo';
    process.env.LANG = 'sv_SE.UTF-8';
    let there: string | null;
    try {
      there = await computeLine(brainOf(other));
    } finally {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    expect(here).not.toBeNull();
    expect(there).toBe(here);
    const text = await message(dir, here!);
    expect(text.split('\n')[0]).toBe(MERGE_MESSAGE);
    expect(text).not.toContain('hook');
    const author = await git.run(dir, [
      'log',
      '-1',
      '--format=%an <%ae> %at %cn <%ce> %ct',
      here!,
    ]);
    expect(author.trim()).toBe(
      `Shellie <merge@install.shellie> ${T0 + 20} Shellie <merge@install.shellie> ${T0 + 20}`,
    );
  });

  it('the line so far wins a page', async () => {
    const strong = await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 10,
        subject: 'Brain: capture sources/notes/a.md',
        files: { 'wiki/x.md': PAGE('X', ['one', 'anna', 'three']) },
      },
      { who: 'bert', at: T0 + 20 },
    ]);
    const capture = await makeHead(dir, [
      {
        who: 'carl',
        at: T0 + 15,
        subject: 'Brain: capture sources/notes/c d.md',
        files: { 'wiki/x.md': PAGE('X', ['one', 'carl', 'three']) },
      },
    ]);
    const line = await computeLine(brainOf(dir));
    expect(line).not.toBeNull();
    expect(await show(dir, line!, 'wiki/x.md')).toBe(
      PAGE('X', ['one', 'anna', 'three']),
    );
    // the head merged is HEAD, the line so far the second parent
    expect(await parentsOf(dir, line!)).toEqual([capture, strong]);
    expect(await message(dir, line!)).toBe(
      `${MERGE_MESSAGE}\n\nLost: ${capture} wiki/x.md\n`,
    );
  });

  it('writes a path with spaces and letters beyond ASCII raw in its Lost line', async () => {
    const page = 'wiki/über alles.md';
    await git.run(dir, ['checkout', '-q', 'main']);
    await fs.writeFile(path.join(dir, page), PAGE('Ü', ['ü']));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
    root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await makeHead(dir, [
      { who: 'anna', at: T0 + 10, files: { [page]: PAGE('Ü', ['anna']) } },
      { who: 'bert', at: T0 + 20 },
    ]);
    const weak = await makeHead(dir, [
      {
        who: 'carl',
        at: T0 + 15,
        subject: 'Brain: capture sources/c.md',
        files: { [page]: PAGE('Ü', ['carl']) },
      },
    ]);
    const line = await computeLine(brainOf(dir));
    expect(await message(dir, line!)).toBe(
      `${MERGE_MESSAGE}\n\nLost: ${weak} ${page}\n`,
    );
  });

  it('a lost hand edit is a note', async () => {
    await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 10,
        files: { 'wiki/x.md': PAGE('X', ['one', 'anna', 'three']) },
      },
      { who: 'bert', at: T0 + 20 },
    ]);
    // a day later than the root's day, so the note's name shows it came from this head's date
    const day = Date.parse('2026-12-20T08:00:00Z') / 1000;
    await makeHead(dir, [
      {
        who: 'carl',
        at: day,
        subject: 'my own words',
        files: { 'wiki/x.md': PAGE('X', ['one', 'carl', 'three']) },
      },
    ]);
    const line = await computeLine(brainOf(dir));
    const notes = (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'ls-tree',
        '--name-only',
        `${line}:sources/notes`,
      ])
    )
      .split('\n')
      .filter(Boolean);
    expect(notes).toEqual(['2026-12-20-x-local.md']);
    const note = await show(dir, line!, 'sources/notes/2026-12-20-x-local.md');
    expect(note).toContain('carl');
    expect(note).toContain('ingested_at: 2026-12-20T08:00:00.000Z');
    expect(await message(dir, line!)).toBe(`${MERGE_MESSAGE}\n`);
  });

  it('three heads: every change is in the line, and the order of making them does not matter', async () => {
    const steps: Step[][] = [
      [
        {
          who: 'anna',
          at: T0 + 1,
          files: { 'wiki/a.md': PAGE('A', ['anna']) },
        },
      ],
      [
        {
          who: 'bert',
          at: T0 + 2,
          files: { 'wiki/z.md': PAGE('Z', ['bert']) },
        },
      ],
      [
        {
          who: 'carl',
          at: T0 + 3,
          files: { 'wiki/ö.md': PAGE('Ö', ['carl']) },
        },
      ],
    ];
    const heads: string[] = [];
    for (const s of steps) heads.push(await makeHead(dir, s));
    const line = await computeLine(brainOf(dir));
    expect(await show(dir, line!, 'wiki/a.md')).toContain('anna');
    expect(await show(dir, line!, 'wiki/z.md')).toContain('bert');
    expect(await show(dir, line!, 'wiki/ö.md')).toContain('carl');
    const index = await show(dir, line!, 'index.md');
    // 'en' order everywhere: ö sorts with o, before z
    expect(index.indexOf('wiki/a.md')).toBeLessThan(index.indexOf('wiki/ö.md'));
    expect(index.indexOf('wiki/ö.md')).toBeLessThan(index.indexOf('wiki/z.md'));

    const firstOrder = await orderHeads(git, dir, heads);
    for (const o of orders(heads))
      expect(await orderHeads(git, dir, o)).toEqual(firstOrder);

    // Six laptops that got the heads in each order compute one line.
    let n = 0;
    for (const o of orders(heads)) {
      const other = path.join(tmp, `laptop-${n++}`);
      await git.run(tmp, ['clone', '-q', '--no-checkout', dir, other]);
      for (const h of o)
        await git.run(other, [
          'fetch',
          '-q',
          dir,
          `+refs/shellie/heads/${h}:refs/shellie/heads/${h}`,
        ]);
      expect(await computeLine(brainOf(other))).toBe(line);
    }
  });

  it('the brain folder is not touched', async () => {
    await makeHead(dir, [
      { who: 'anna', at: T0 + 1, files: { 'wiki/a.md': PAGE('A', ['anna']) } },
    ]);
    await makeHead(dir, [
      { who: 'bert', at: T0 + 2, files: { 'wiki/z.md': PAGE('Z', ['bert']) } },
    ]);
    await fs.writeFile(path.join(dir, 'wiki/x.md'), 'typed, not saved\n');
    await fs.writeFile(path.join(dir, 'wiki/new.md'), 'new\n');
    await fs.writeFile(path.join(dir, 'wiki/staged.md'), 'staged\n');
    await git.run(dir, ['add', '--', 'wiki/staged.md']);
    const state = async () => ({
      status: await git.run(dir, ['status', '--porcelain']),
      head: await git.run(dir, ['rev-parse', 'HEAD']),
      symbolic: await git.run(dir, ['symbolic-ref', 'HEAD']),
      branches: await git.run(dir, ['for-each-ref', 'refs/heads']),
      worktrees: await git.run(dir, ['worktree', 'list', '--porcelain']),
      x: await read(dir, 'wiki/x.md'),
    });
    const before = await state();
    const b = brainOf(dir);
    expect(await computeLine(b)).not.toBeNull();
    expect(await state()).toEqual(before);
    expect(await fs.readdir(path.join(b.work, 'line')).catch(() => [])).toEqual(
      [],
    );
  });

  it('a merge that fails throws and leaves no worktree, also not one an earlier crash left', async () => {
    await makeHead(dir, [
      { who: 'anna', at: T0 + 1, files: { 'wiki/a.md': PAGE('A', ['anna']) } },
    ]);
    await makeHead(dir, [
      { who: 'bert', at: T0 + 2, files: { 'wiki/z.md': PAGE('Z', ['bert']) } },
    ]);
    const failing: GitRun = {
      run: (cwd, args, o) =>
        args.includes('commit')
          ? Promise.reject(new Error('disk full'))
          : git.run(cwd, args, o),
    };
    const b = brainOf(dir, failing);
    const crashed = path.join(b.work, 'line', 'left-over');
    await git.run(dir, ['worktree', 'add', '-q', '--detach', crashed, root]);
    const head = await git.run(dir, ['rev-parse', 'HEAD']);

    await expect(computeLine(b)).rejects.toThrow('disk full');
    const worktrees = await git.run(dir, ['worktree', 'list', '--porcelain']);
    expect(worktrees.match(/^worktree /gm)).toHaveLength(1);
    expect(await fs.readdir(path.join(b.work, 'line')).catch(() => [])).toEqual(
      [],
    );
    expect(await git.run(dir, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await git.run(dir, ['status', '--porcelain'])).toBe('');
  });

  it('keeps the last result for the same heads', async () => {
    await makeHead(dir, [
      { who: 'anna', at: T0 + 1, files: { 'wiki/a.md': PAGE('A', ['anna']) } },
    ]);
    await makeHead(dir, [
      { who: 'bert', at: T0 + 2, files: { 'wiki/z.md': PAGE('Z', ['bert']) } },
    ]);
    const calls: string[][] = [];
    const counting: GitRun = {
      run: (cwd, args, o) => {
        calls.push(args);
        return git.run(cwd, args, o);
      },
    };
    const b = brainOf(dir, counting);
    const first = await computeLine(b);
    const merges = () => calls.filter((a) => a.includes('merge')).length;
    const before = merges();
    expect(before).toBeGreaterThan(0);
    expect(await computeLine(b)).toBe(first);
    expect(merges()).toBe(before);

    // a new head is new work
    await makeHead(dir, [
      { who: 'carl', at: T0 + 3, files: { 'wiki/ö.md': PAGE('Ö', ['carl']) } },
    ]);
    const next = await computeLine(b);
    expect(next).not.toBe(first);
    expect(merges()).toBeGreaterThan(before);
  });
});
