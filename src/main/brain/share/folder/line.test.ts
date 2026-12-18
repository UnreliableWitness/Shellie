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

describe('computeLine records every loss, and only losses', () => {
  /** A merge of `other` into `into` (both commits), made with a fixed identity and date; its id. */
  async function mergeOf(into: string, other: string, at: number) {
    await git.run(dir, ['checkout', '-q', '--detach', into]);
    const when = `@${at} +0000`;
    await git.run(
      dir,
      ['merge', '-q', '--no-ff', '-m', 'Brain: merge from colleagues', other],
      {
        env: {
          GIT_AUTHOR_NAME: 'x',
          GIT_AUTHOR_EMAIL: 'x@install.shellie',
          GIT_COMMITTER_NAME: 'x',
          GIT_COMMITTER_EMAIL: 'x@install.shellie',
          GIT_AUTHOR_DATE: when,
          GIT_COMMITTER_DATE: when,
        },
      },
    );
    const id = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await git.run(dir, ['checkout', '-q', 'main']);
    return id;
  }
  /** A head of `steps` on top of `from` instead of the root. */
  async function headOn(from: string, steps: Step[]) {
    const saved = root;
    root = from;
    try {
      return await makeHead(dir, steps);
    } finally {
      root = saved;
    }
  }
  const lostLines = async (line: string) =>
    (await message(dir, line))
      .split('\n')
      .filter((l) => l.startsWith('Lost: '));
  const notesIn = async (line: string) =>
    (
      await git
        .run(dir, [
          '-c',
          'core.quotepath=off',
          'ls-tree',
          '--name-only',
          `${line}:sources/notes`,
        ])
        .catch(() => '')
    )
      .split('\n')
      .filter(Boolean);

  it('names only commits the other side lacks, also when the heads share two merges crosswise', async () => {
    const page = (l1: string, l2: string, l3: string) => ({
      'wiki/p.md': PAGE('P', [l1, l2, l3]),
    });
    await git.run(dir, ['checkout', '-q', 'main']);
    await fs.writeFile(path.join(dir, 'wiki/p.md'), PAGE('P', ['1', '2', '3']));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
    root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    // A: a job's change to the first line; B: a hand edit of the last
    const a = await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 1,
        subject: 'Brain: capture sources/a.md',
        files: page('A', '2', '3'),
      },
    ]);
    const b = await makeHead(dir, [
      {
        who: 'bert',
        at: T0 + 2,
        subject: 'my words',
        files: page('1', '2', 'B'),
      },
    ]);
    const m1 = await mergeOf(b, a, T0 + 3);
    const m2 = await mergeOf(a, b, T0 + 4);
    const p = await headOn(m1, [
      {
        who: 'carl',
        at: T0 + 5,
        subject: 'Brain: capture sources/p.md',
        files: page('A', 'P', 'B'),
      },
    ]);
    const q = await headOn(m2, [
      {
        who: 'dana',
        at: T0 + 6,
        subject: 'Brain: capture sources/q.md',
        files: page('A', 'Q', 'B'),
      },
    ]);
    for (const h of [a, b])
      await git.run(dir, ['update-ref', '-d', `refs/shellie/heads/${h}`]);

    const line = await computeLine(brainOf(dir));
    const lost = await lostLines(line!);
    expect(lost).toHaveLength(1);
    expect([`Lost: ${p} wiki/p.md`, `Lost: ${q} wiki/p.md`]).toContain(lost[0]);
    expect(await notesIn(line!)).toEqual([]);
  });

  describe('when a scrub keeps our page', () => {
    const SECRET = 'SECRET123';
    beforeEach(async () => {
      await git.run(dir, ['checkout', '-q', 'main']);
      await fs.writeFile(
        path.join(dir, 'wiki/s.md'),
        PAGE('S', ['first', `token ${SECRET} here`, 'last']),
      );
      await git.run(dir, ['add', '-A']);
      await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
      root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    });
    /** The weaker head: a scrub of the value. */
    const scrubHead = () =>
      makeHead(dir, [
        {
          who: 'carl',
          at: T0 + 15,
          subject: 'Brain: scrub',
          files: {
            'wiki/s.md': PAGE('S', ['first', 'token REDACTED here', 'last']),
          },
        },
      ]);

    it("names the line's job commits that lost the page", async () => {
      const job = await commitLater('Brain: capture sources/t.md');
      await scrubHead();
      const line = await computeLine(brainOf(dir));
      expect(await show(dir, line!, 'wiki/s.md')).toContain(
        'token REDACTED here',
      );
      expect(await lostLines(line!)).toEqual([`Lost: ${job} wiki/s.md`]);
    });

    it("keeps the line's hand edit as a note with the value taken out", async () => {
      await commitLater('my words');
      await scrubHead();
      const line = await computeLine(brainOf(dir));
      const notes = await notesIn(line!);
      expect(notes).toEqual(['2026-12-17-s-local.md']);
      const note = await show(dir, line!, `sources/notes/${notes[0]}`);
      expect(note).toContain('token REDACTED here, said anna');
      expect(await lostLines(line!)).toEqual([]);
    });

    it('leaves the value nowhere in the merge', async () => {
      await commitLater('my words');
      await scrubHead();
      const line = await computeLine(brainOf(dir));
      const found = await git
        .run(dir, [
          'grep',
          '-l',
          '-e',
          SECRET,
          '-e',
          Buffer.from(SECRET).toString('base64'),
          line!,
        ])
        .catch(() => '');
      expect(found).toBe('');
      const names = await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'ls-tree',
        '-r',
        '--name-only',
        line!,
      ]);
      expect(names).not.toContain(SECRET);
      expect(await message(dir, line!)).not.toContain(SECRET);
    });

    /** The stronger head: anna changes the line with the value (keeping it), bert something else. */
    async function commitLater(subject: string) {
      const h = await makeHead(dir, [
        {
          who: 'anna',
          at: T0 + 10,
          subject,
          files: {
            'wiki/s.md': PAGE('S', [
              'first',
              `token ${SECRET} here, said anna`,
              'last',
            ]),
          },
        },
        { who: 'bert', at: T0 + 20 },
      ]);
      return (await git.run(dir, ['rev-parse', `${h}~1`])).trim();
    }
  });

  it("keeps a dream's lost change to a page as a note", async () => {
    await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 10,
        files: { 'wiki/x.md': PAGE('X', ['one', 'anna', 'three']) },
      },
      { who: 'bert', at: T0 + 20 },
    ]);
    await makeHead(dir, [
      {
        who: 'carl',
        at: T0 + 15,
        subject: 'Brain: dream: 2026-12-17-1',
        files: { 'wiki/x.md': PAGE('X', ['one', 'dreamt', 'three']) },
      },
    ]);
    const line = await computeLine(brainOf(dir));
    expect(await notesIn(line!)).toEqual(['2026-12-17-x-local.md']);
    expect(
      await show(dir, line!, 'sources/notes/2026-12-17-x-local.md'),
    ).toContain('dreamt');
    expect(await lostLines(line!)).toEqual([]);
  });

  it("is not steered by the app's own GIT_ variables", async () => {
    await makeHead(dir, [
      { who: 'anna', at: T0 + 1, files: { 'wiki/a.md': PAGE('A', ['anna']) } },
    ]);
    await makeHead(dir, [
      { who: 'bert', at: T0 + 2, files: { 'wiki/z.md': PAGE('Z', ['bert']) } },
    ]);
    const clean = await computeLine(brainOf(await cloneBrain(dir, 'clean')));
    const keys = [
      'GIT_DIR',
      'GIT_INDEX_FILE',
      'GIT_ICASE_PATHSPECS',
      'GIT_GLOB_PATHSPECS',
    ];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    process.env.GIT_DIR = path.join(tmp, 'nowhere');
    process.env.GIT_INDEX_FILE = path.join(tmp, 'no-index');
    process.env.GIT_ICASE_PATHSPECS = '1';
    process.env.GIT_GLOB_PATHSPECS = '1';
    // The app's other git calls (reading the heads) are kept clear of them; the line's own must clear them itself.
    const steered: GitRun = {
      run: (cwd, args, o = {}) =>
        git.run(
          cwd,
          args,
          o.env?.GIT_CONFIG_NOSYSTEM ? o : { ...o, withoutGitEnv: true },
        ),
    };
    let line: string | null;
    try {
      line = await computeLine(brainOf(dir, steered));
    } finally {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    expect(line).toBe(clean);
  });
});

describe('a note kept after a scrub', () => {
  const SECRET = 'SECRET123';
  /** The page at the root, a scrub of it on the weaker head, and the line's hand edit of it on the stronger. */
  async function scrubCase(
    rootText: string[],
    scrubbed: string[],
    edited: string[],
  ) {
    await git.run(dir, ['checkout', '-q', 'main']);
    await fs.writeFile(path.join(dir, 'wiki/s.md'), PAGE('S', rootText));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
    root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await makeHead(dir, [
      {
        who: 'anna',
        at: T0 + 10,
        subject: 'my words',
        files: { 'wiki/s.md': PAGE('S', edited) },
      },
      { who: 'bert', at: T0 + 20 },
    ]);
    await makeHead(dir, [
      {
        who: 'carl',
        at: T0 + 15,
        subject: 'Brain: scrub',
        files: { 'wiki/s.md': PAGE('S', scrubbed) },
      },
    ]);
    const line = (await computeLine(brainOf(dir)))!;
    expect(await show(dir, line, 'wiki/s.md')).toBe(PAGE('S', scrubbed));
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
    expect(notes).toHaveLength(1);
    return {
      line,
      note: await show(dir, line, `sources/notes/${notes[0]}`),
      name: notes[0],
    };
  }
  async function expectNowhere(line: string, name: string) {
    const found = await git
      .run(dir, ['grep', '-l', '-e', SECRET, line])
      .catch(() => '');
    expect(found).toBe('');
    const names = await git.run(dir, [
      '-c',
      'core.quotepath=off',
      'ls-tree',
      '-r',
      '--name-only',
      line,
    ]);
    expect(names).not.toContain(SECRET);
    expect(name).not.toContain(SECRET);
    expect(await message(dir, line)).not.toContain(SECRET);
  }

  it('masks a value a line held twice, also where the line so far has it alone', async () => {
    const { line, note, name } = await scrubCase(
      ['first', `a ${SECRET} b ${SECRET} c`, 'last'],
      ['first', 'a REDACTED b REDACTED c', 'last'],
      ['first', `a ${SECRET} b ${SECRET} c, said anna`, 'last', SECRET],
    );
    expect(note).toContain('a REDACTED b REDACTED c, said anna');
    await expectNowhere(line, name);
  });

  it('masks a value at the start and at the end of a line', async () => {
    const { line, note, name } = await scrubCase(
      [`${SECRET} starts`, 'middle', `ends ${SECRET}`],
      ['REDACTED starts', 'middle', 'ends REDACTED'],
      [
        `${SECRET} starts, said anna`,
        'middle',
        `ends ${SECRET}`,
        `once more ${SECRET}`,
      ],
    );
    expect(note).toContain('REDACTED starts, said anna');
    await expectNowhere(line, name);
  });

  it('keeps the scrub where the line so far holds once a value the scrub took out of a line twice', async () => {
    const { line, note, name } = await scrubCase(
      ['first', `a ${SECRET} b ${SECRET} c`, 'last'],
      ['first', 'a REDACTED b REDACTED c', 'last'],
      ['first', `a ${SECRET} b c, said anna`, 'last'],
    );
    expect(note).toContain('a REDACTED b c, said anna');
    await expectNowhere(line, name);
  });

  it('never takes a gap under six characters for a value', async () => {
    // the piece between the markers also stands inside the value, so the first gap found is only "pw"
    const value = `pw and ${SECRET}`;
    const { note } = await scrubCase(
      ['first', `${value} and ${value}`, 'last'],
      ['first', 'REDACTED and REDACTED', 'last'],
      ['first', `${value} and ${value}, said anna`, 'upwards'],
    );
    expect(note).toContain('upwards');
    expect(note).not.toContain(SECRET);
  });

  it("says that a colleague's change was dropped and its value masked", async () => {
    const { note } = await scrubCase(
      ['first', `token ${SECRET} here`, 'last'],
      ['first', 'token REDACTED here', 'last'],
      ['first', `token ${SECRET} here, said anna`, 'last'],
    );
    expect(note).not.toContain('My edit');
    expect(note).toMatch(/colleague's change to wiki\/s\.md was dropped/);
    expect(note).toMatch(/masked/);
  });
});

describe('a brain file one side cannot read', () => {
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  const STATE = 'brain/state.json';
  const GOOD = json({
    schemaVersion: 1,
    lastSyncCommit: null,
    lastLintAt: null,
    captured: {
      'sources/a.md': { at: '2026-12-17T10:00:00Z', sessionId: null },
    },
    findings: [],
  });
  const BAD: Record<string, string> = {
    'not JSON': '{ "schemaVersion": 1,\n',
    'of a newer schema': json({ schemaVersion: 2 }),
    'of a wrong shape': json({ schemaVersion: 1, captured: 5 }),
  };

  /** A root with `files`, then the stronger head (the line so far) and the weaker one each writing theirs. */
  async function lineOf(
    strong: Record<string, string>,
    weak: Record<string, string>,
    rootFiles: Record<string, string> = {
      [STATE]: json({ schemaVersion: 1, captured: {} }),
    },
  ): Promise<string> {
    await git.run(dir, ['checkout', '-q', 'main']);
    for (const [rel, text] of Object.entries(rootFiles)) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), text);
    }
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
    root = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await makeHead(dir, [
      { who: 'anna', at: T0 + 10, subject: 'Brain: lint', files: strong },
      { who: 'bert', at: T0 + 20 },
    ]);
    await makeHead(dir, [
      { who: 'carl', at: T0 + 15, subject: 'Brain: lint', files: weak },
    ]);
    const here = await computeLine(brainOf(dir));
    const there = await computeLine(brainOf(await cloneBrain(dir, 'other')));
    expect(here).not.toBeNull();
    expect(there).toBe(here);
    return here!;
  }

  for (const [what, bad] of Object.entries(BAD)) {
    it(`the line so far's state.json ${what} loses, the same on two laptops`, async () => {
      const line = await lineOf({ [STATE]: bad }, { [STATE]: GOOD });
      expect(await show(dir, line, STATE)).toBe(GOOD);
    });

    it(`a head's state.json ${what} loses, the same on two laptops`, async () => {
      const line = await lineOf({ [STATE]: GOOD }, { [STATE]: bad });
      expect(await show(dir, line, STATE)).toBe(GOOD);
    });
  }

  it("neither side readable: the line so far's", async () => {
    const line = await lineOf(
      { [STATE]: BAD['not JSON'] },
      { [STATE]: BAD['of a wrong shape'] },
    );
    expect(await show(dir, line, STATE)).toBe(BAD['not JSON']);
  });

  it('a shared.json that cannot be read counts as version 0 for the skills', async () => {
    const shared = (v: number) =>
      json({
        format: 1,
        wiki: null,
        lastRefreshAt: null,
        lastDigestAt: null,
        templatesVersion: v,
        updatedAt: {
          wiki: '2026-12-17T10:00:00Z',
          lastRefreshAt: '2026-12-17T10:00:00Z',
          lastDigestAt: '2026-12-17T10:00:00Z',
          templatesVersion: '2026-12-17T10:00:00Z',
        },
      });
    const line = await lineOf(
      { 'brain/shared.json': 'not json\n', 'SCHEMA.md': 'theirs\n' },
      { 'brain/shared.json': shared(9), 'SCHEMA.md': 'ours\n' },
      { 'brain/shared.json': shared(1), 'SCHEMA.md': 'root\n' },
    );
    expect(await show(dir, line, 'SCHEMA.md')).toBe('ours\n');
    expect(await show(dir, line, 'brain/shared.json')).toBe(shared(9));
  });
});
