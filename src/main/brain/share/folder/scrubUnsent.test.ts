import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import { MERGE_MESSAGE, SCRUB_MESSAGE } from '../../brainCommits';
import { REDACTED } from '../../scrub';
import { headsOf, unsentOf, type FolderBrain } from './changeFiles';
import { forgetFolder, syncFolder } from './exchange';
import { LINE_MERGER, listChangeFiles } from './layout';
import { openLosses } from './losses';
import { readRecord } from './record';
import { beginScrub, gitDirOf, scrubUnfinished } from './scrubMarker';
import { scrubWithUnsent } from './scrubUnsent';
import {
  commit,
  git,
  head,
  joinerIn,
  now,
  read,
  starterIn,
  T0,
  write,
} from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// Special to git patterns and regular expressions, yet allowed in a Windows file name (a `*` is not).
const VALUE = 'Hunter2[se]cret';

let tmp: string;
let shared: string;
let a: FolderBrain;

const sync = (b: FolderBrain) =>
  syncFolder(b, {
    me: { installId: b.installDir, keeper: false },
    now,
    mayStillSend: async () => true,
  });
const scrub = (b: FolderBrain, o: { folder?: boolean; g?: GitClient } = {}) =>
  scrubWithUnsent(o.g ?? git, b.dir, [VALUE], { folder: o.folder ?? true });
const lines = (s: string) => s.split('\n').filter(Boolean);
const refs = async (b: FolderBrain, under = 'refs/shellie') =>
  lines(
    await git.run(b.dir, [
      'for-each-ref',
      '--format=%(refname) %(objectname)',
      under,
    ]),
  );
const show = (b: FolderBrain, what: string) => git.run(b.dir, ['show', what]);
const subjects = async (b: FolderBrain, range: string) =>
  lines(await git.run(b.dir, ['log', '--format=%s', range]));
const status = async (b: FolderBrain) =>
  (await git.run(b.dir, ['status', '--porcelain'])).trim();
/** Everything git holds of a commit: its message, names and the text of every file. */
const allOf = async (b: FolderBrain, c: string) => {
  const names = await git.run(b.dir, ['ls-tree', '-r', '--name-only', c]);
  const texts = await Promise.all(
    lines(names).map((n) => show(b, `${c}:${n}`)),
  );
  return [
    await git.run(b.dir, ['log', '-1', '--format=%B', c]),
    names,
    ...texts,
  ].join('\n');
};
/** A commit HEAD stepped back from, kept by a ref. */
const stray = async (b: FolderBrain, text: string, kind = 'kept') => {
  const at = await head(b.dir);
  const c = await commit(b, 'wiki/stray.md', text);
  await git.run(b.dir, ['reset', '-q', '--hard', at]);
  await git.run(b.dir, ['update-ref', `refs/shellie/${kind}/${c}`, c]);
  return c;
};

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-scrub-unsent-')),
  );
  shared = path.join(tmp, 'Shellie brain - Webshop');
  await fs.mkdir(shared);
  a = await starterIn(tmp, shared, {
    files: {
      'brain/state.json': '{\n  "version": 1,\n  "lastSyncCommit": null\n}\n',
      'index.md': '# Webshop brain\n',
    },
  });
});
afterEach(() =>
  fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

describe('a scrub of a brain in a Teams folder', () => {
  it('takes the value out of every commit that was not sent, keeping each commit and all other text', async () => {
    const root = await head(a.dir);
    await commit(a, 'wiki/p.md', `one\n${VALUE}\n`, { subject: 'one', at: T0 });
    await commit(a, `sources/notes/${VALUE}.md`, 'named\n', {
      subject: `Brain: capture sources/notes/${VALUE}.md`,
      at: T0 + 10,
    });
    await commit(a, 'wiki/q.md', 'nothing here\n', { subject: 'three' });
    // gone from the last commit, still in the first
    await commit(a, 'wiki/p.md', 'one\nno more\n', { subject: 'four' });
    const r = await scrub(a);
    expect(r).toEqual({ files: 1, skipped: 0 });
    const unsent = await unsentOf(a);
    expect(unsent).toHaveLength(5);
    for (const c of unsent) expect(await allOf(a, c)).not.toContain(VALUE);
    expect(await subjects(a, `${root}..HEAD`)).toEqual([
      SCRUB_MESSAGE,
      'four',
      'three',
      `Brain: capture sources/notes/${REDACTED}.md`,
      'one',
    ]);
    expect(await show(a, 'HEAD~4:wiki/p.md')).toBe(`one\n${REDACTED}\n`);
    expect(await read(a, 'wiki/q.md')).toBe('nothing here\n');
    expect(await read(a, `sources/notes/${REDACTED}.md`)).toBe('named\n');
    // who and when, as they were
    expect(
      (
        await git.run(a.dir, ['log', '-1', '--format=%ae %at %ct', 'HEAD~4'])
      ).trim(),
    ).toBe(`a@install.shellie ${T0} ${T0}`);
    expect(await status(a)).toBe('');
  });

  it('what goes out holds the value nowhere, and a colleague reads it all', async () => {
    const b = await joinerIn(tmp, 'b', shared);
    await commit(a, 'wiki/p.md', `one\n${VALUE}\n`);
    await commit(a, 'wiki/p.md', 'one\ntwo\n');
    await scrub(a);
    await sync(a);
    await sync(b);
    expect(await read(b, 'wiki/p.md')).toBe('one\ntwo\n');
    const all = lines(await git.run(b.dir, ['rev-list', 'HEAD']));
    for (const c of all) expect(await allOf(b, c)).not.toContain(VALUE);
    expect(await head(b.dir)).toBe(await head(a.dir));
  });

  it('cleans kept and set-aside commits, and their refs follow', async () => {
    const at = await head(a.dir);
    const kept = await stray(a, `kept ${VALUE}\nmine\n`);
    const aside = await stray(a, `aside ${VALUE}\nmine too\n`, 'aside');
    const clean = await stray(a, 'clean\n', 'aside');
    await scrub(a);
    expect(await head(a.dir)).toBe(at);
    const now = await refs(a);
    const of = (kind: string) =>
      now
        .filter((r) => r.startsWith(`refs/shellie/${kind}/`))
        .map((r) => r.split(' ')[1]);
    // each ref is still named after its commit
    for (const r of now) expect(r).toMatch(/\/([0-9a-f]{40}) \1$/);
    expect(of('kept')).toHaveLength(1);
    expect(of('kept')).not.toContain(kept);
    expect(of('aside')).toHaveLength(2);
    expect(of('aside')).not.toContain(aside);
    expect(of('aside')).toContain(clean);
    expect(await show(a, `${of('kept')[0]}:wiki/stray.md`)).toBe(
      `kept ${REDACTED}\nmine\n`,
    );
    const was = of('aside').find((c) => c !== clean);
    expect(await show(a, `${was}:wiki/stray.md`)).toBe(
      `aside ${REDACTED}\nmine too\n`,
    );
  });

  it('cleans a set-aside commit of a brain that is no longer shared, and nothing of its history', async () => {
    await commit(a, 'wiki/p.md', `sent ${VALUE}\n`);
    await sync(a);
    const aside = await stray(a, `${VALUE}\nmine\n`);
    await forgetFolder(git, a.dir);
    const was = await head(a.dir);
    expect(await scrub(a, { folder: false })).toEqual({ files: 1, skipped: 0 });
    // the history stays: one scrub on top
    expect((await git.run(a.dir, ['rev-parse', 'HEAD~1'])).trim()).toBe(was);
    const [ref, ...more] = await refs(a, 'refs/shellie/aside');
    expect(more).toEqual([]);
    expect(ref).not.toContain(aside);
    expect(await allOf(a, ref.split(' ')[1])).not.toContain(VALUE);
    expect(await show(a, `${ref.split(' ')[1]}:wiki/stray.md`)).toBe(
      `${REDACTED}\nmine\n`,
    );
  });

  it('a set-aside commit of a brain shared anew is left with its old history unless that holds the value', async () => {
    for (let i = 0; i < 3; i++) await commit(a, 'wiki/old.md', `old ${i}\n`);
    await git.run(a.dir, ['rm', '-q', 'wiki/old.md']);
    await git.run(a.dir, ['commit', '-q', '-m', 'old gone']);
    const aside = await stray(a, 'mine\n', 'aside');
    const anew = async () => {
      const tree = (await git.run(a.dir, ['write-tree'])).trim();
      const c = (
        await git.run(a.dir, ['commit-tree', tree, '-m', 'Brain: shared'])
      ).trim();
      await git.run(a.dir, ['reset', '-q', '--hard', c]);
      for (const r of await refs(a, 'refs/shellie/heads'))
        await git.run(a.dir, ['update-ref', '-d', r.split(' ')[0]]);
      await git.run(a.dir, ['update-ref', `refs/shellie/heads/${c}`, c]);
    };
    await anew();
    const g = new GitClient();
    const run = vi.spyOn(g, 'run');
    await scrub(a, { g });
    expect(await refs(a, 'refs/shellie/aside')).toEqual([
      `refs/shellie/aside/${aside} ${aside}`,
    ]);
    // the old commits are not looked into one by one
    expect(run.mock.calls.filter((c) => c[1].includes('ls-tree'))).toEqual([]);
    expect(
      await scrubWithUnsent(git, a.dir, ['old 1'.padEnd(6)], {
        folder: true,
      }).catch((e: Error) => e.message),
    ).toContain('Give at least');
    // in an old commit only, gone since
    await scrubWithUnsent(git, a.dir, ['old gone'], { folder: true });
    const [ref] = await refs(a, 'refs/shellie/aside');
    expect(ref).not.toContain(aside);
    expect(await subjects(a, ref.split(' ')[1])).toContain(REDACTED);
  });

  it.each([
    ['a text', 'wiki/h.md', `${VALUE}\n`],
    ['a name', `wiki/${VALUE}.md`, 'x\n'],
  ])(
    'finds the value in %s of a set-aside commit’s past',
    async (_, rel, text) => {
      const at = await head(a.dir);
      await commit(a, rel, text);
      await git.run(a.dir, ['rm', '-q', '--', `:(literal)${rel}`]);
      await git.run(a.dir, ['commit', '-q', '-m', 'gone']);
      const aside = await stray(a, 'mine\n', 'aside');
      await git.run(a.dir, ['reset', '-q', '--hard', at]);
      await scrub(a);
      const [ref] = await refs(a, 'refs/shellie/aside');
      const id = ref.split(' ')[1];
      expect(id).not.toBe(aside);
      for (const c of lines(await git.run(a.dir, ['rev-list', id])))
        expect(await allOf(a, c)).not.toContain(VALUE);
    },
  );

  it('never rewrites a sent commit: it says so, and scrubs on top of it first', async () => {
    await commit(a, 'wiki/p.md', `sent ${VALUE}\n`);
    await sync(a);
    const sent = await head(a.dir);
    const heads = await headsOf(a);
    await commit(a, 'wiki/p.md', `sent ${VALUE}\nmore\n`, { subject: 'more' });
    expect(await scrub(a)).toEqual({ files: 1, skipped: 0, sentBefore: true });
    expect(await headsOf(a)).toEqual(heads);
    for (const c of await unsentOf(a))
      expect(await allOf(a, c)).not.toContain(VALUE);
    // a merge reads what was taken out from a scrub's own commit, so it goes before the rewritten ones
    expect(await subjects(a, `${sent}..HEAD`)).toEqual([
      SCRUB_MESSAGE,
      'more',
      SCRUB_MESSAGE,
    ]);
    expect(await show(a, `HEAD~2:wiki/p.md`)).toBe(`sent ${REDACTED}\n`);
    expect(await read(a, 'wiki/p.md')).toBe(`sent ${REDACTED}\nmore\n`);
  });

  it('says it was sent before also when only a name held it, or a later commit took it out', async () => {
    await commit(a, `wiki/${VALUE}.md`, 'x\n');
    await commit(a, `wiki/${VALUE}.md`, 'y\n');
    await git.run(a.dir, ['rm', '-q', '--', `:(literal)wiki/${VALUE}.md`]);
    await git.run(a.dir, ['commit', '-q', '-m', 'gone']);
    await sync(a);
    expect(await scrub(a)).toMatchObject({ files: 0, sentBefore: true });
  });

  it('leaves the line’s merge of sent commits, which every laptop makes the same', async () => {
    const b = await joinerIn(tmp, 'b', shared);
    await commit(a, 'wiki/a.md', `${VALUE}\n`, { at: T0 });
    await commit(b, 'wiki/b.md', 'b\n', { at: T0 + 5 });
    await sync(a);
    await sync(b);
    await sync(a);
    const line = await head(a.dir);
    expect(await subjects(a, '-1')).toEqual([MERGE_MESSAGE]);
    await commit(a, 'wiki/c.md', `c ${VALUE}\n`, { subject: 'c' });
    await scrub(a);
    expect(
      (
        await git.run(a.dir, [
          'log',
          '-1',
          '--merges',
          '--format=%H %ae',
          'HEAD',
        ])
      ).trim(),
    ).toBe(`${line} ${LINE_MERGER.email}`);
    for (const c of await unsentOf(a))
      expect(await allOf(a, c)).not.toContain(VALUE);
    await sync(a);
    await sync(b);
    expect(await head(b.dir)).toBe(await head(a.dir));
    expect(await read(b, 'wiki/a.md')).toBe(`${REDACTED}\n`);
  });

  it('recorded commits point at the new ones, in the files as in git', async () => {
    const first = await commit(a, 'wiki/p.md', `${VALUE}\n`);
    const record = (c: string) =>
      `{\n  "version": 1,\n  "lastSyncCommit": "${c}"\n}\n`;
    await commit(a, 'brain/state.json', record(first.slice(0, 9)));
    await commit(
      a,
      'brain/reads.json',
      JSON.stringify({
        reads: {
          'reads/r.md': {
            at: now.toISOString(),
            commit: first,
            pages: {},
          },
        },
      }),
    );
    await scrub(a);
    const ids = lines(await git.run(a.dir, ['rev-list', 'HEAD']));
    expect(ids).not.toContain(first);
    const state = JSON.parse((await read(a, 'brain/state.json')) ?? '');
    const reads = JSON.parse((await read(a, 'brain/reads.json')) ?? '');
    const moved = (
      await git.run(a.dir, ['log', '--format=%H', '--', 'wiki/p.md'])
    )
      .trim()
      .split('\n')
      .pop();
    expect(state.lastSyncCommit).toBe(moved);
    expect(ids).toContain(reads.reads['reads/r.md'].commit);
    expect(await status(a)).toBe('');
  });

  it('a lost commit the folder record and the history name is still there', async () => {
    const b = await joinerIn(tmp, 'b', shared);
    const job = { subject: 'Brain: capture sources/notes/a.md' };
    await commit(a, 'wiki/x.md', 'a wins\n', { ...job, at: T0 });
    const lost = await commit(b, 'wiki/x.md', 'b loses\n', {
      ...job,
      at: T0 + 60,
    });
    await sync(a);
    await sync(b);
    const before = await readRecord(git, b.dir);
    expect(before.started).toEqual([lost]);
    await commit(b, 'wiki/p.md', `${VALUE}\n`);
    await scrub(b);
    expect(await readRecord(git, b.dir)).toEqual(before);
    expect((await openLosses(git, b.dir, 'HEAD')).map((l) => l.commit)).toEqual(
      [lost],
    );
  });

  it('keeps bytes that are not UTF-8, and a person’s staged file', async () => {
    const latin = Buffer.from(`caf\xe9 ${VALUE}\n`, 'latin1');
    await fs.writeFile(path.join(a.dir, 'wiki/old.txt'), latin);
    await git.run(a.dir, ['add', '-A']);
    await git.run(a.dir, ['commit', '-q', '-m', 'old']);
    await git.run(a.dir, ['rm', '-q', 'wiki/old.txt']);
    await git.run(a.dir, ['commit', '-q', '-m', 'gone']);
    await write(a, 'mine.txt', 'staged\n');
    await git.run(a.dir, ['add', 'mine.txt']);
    await scrub(a);
    const raw = await git.run(a.dir, ['show', 'HEAD~1:wiki/old.txt'], {
      encoding: 'latin1',
    });
    expect(raw.replace('\r', '')).toBe(`caf\xe9 ${REDACTED}\n`);
    expect(await status(a)).toBe('A  mine.txt');
  });

  it('a rewrite that fails leaves the brain as it was before it, and can be done again', async () => {
    const first = await commit(a, 'wiki/p.md', `${VALUE}\n`);
    await commit(a, 'wiki/p.md', 'clean\n');
    await commit(
      a,
      'brain/state.json',
      `{\n  "version": 1,\n  "lastSyncCommit": "${first}"\n}\n`,
    );
    await stray(a, `${VALUE}\n`);
    const was = [await head(a.dir), ...(await refs(a))];
    const state = await read(a, 'brain/state.json');
    for (const bad of ['commit-tree', 'update-ref', 'reset']) {
      const g = new GitClient();
      const real = g.run.bind(g);
      let seen = 0;
      vi.spyOn(g, 'run').mockImplementation((cwd, args, o) =>
        args.includes(bad) && ++seen === (bad === 'commit-tree' ? 2 : 1)
          ? Promise.reject(new Error('git is in trouble'))
          : real(cwd, args, o),
      );
      await expect(scrub(a, { g })).rejects.toThrow('git is in trouble');
      expect([await head(a.dir), ...(await refs(a))], bad).toEqual(was);
      expect(await read(a, 'brain/state.json')).toBe(state);
      expect(await status(a)).toBe('');
    }
    await scrub(a);
    for (const c of await unsentOf(a))
      expect(await allOf(a, c)).not.toContain(VALUE);
  });

  it('no sync gets in between the scrub and the rewrite, and git is never given the value', async () => {
    await commit(a, 'wiki/p.md', `${VALUE}\n`);
    const g = new GitClient();
    const run = vi.spyOn(g, 'run');
    const before = (await listChangeFiles(shared)).length;
    const scrubbing = scrub(a, { g });
    await sync(a);
    await scrubbing;
    expect(await listChangeFiles(shared)).toHaveLength(before + 1);
    const b = await joinerIn(tmp, 'b', shared);
    for (const c of lines(await git.run(b.dir, ['rev-list', 'HEAD'])))
      expect(await allOf(b, c)).not.toContain(VALUE);
    expect(JSON.stringify(run.mock.calls.map((c) => c[1]))).not.toContain(
      VALUE,
    );
  });
});

describe('a text file too large to scan', () => {
  const BIG = `${VALUE}\n${'0123456789abcde\n'.repeat(1_400_000)}`;
  const open = async () => scrubUnfinished(await gitDirOf(git, a.dir));

  it('in what waits to be sent keeps the hold, or begins one', async () => {
    await commit(a, 'sources/big.txt', BIG);
    // not in the last commit any more, still in one that goes out
    await git.run(a.dir, ['rm', '-q', 'sources/big.txt']);
    await git.run(a.dir, ['commit', '-q', '-m', 'gone']);
    expect(await scrub(a)).toMatchObject({ skipped: 0, unscanned: 1 });
    expect(await open()).toBe(true);
    expect(await scrub(a)).toMatchObject({ unscanned: 1 });
    expect(await open()).toBe(true);
  });
  it('that the next sync would commit counts too', async () => {
    await write(a, 'sources/big.txt', BIG);
    expect(await scrub(a)).toMatchObject({ skipped: 1, unscanned: 1 });
    expect(await open()).toBe(true);
  });
  it('that was sent already, or another kind of file, holds nothing', async () => {
    await commit(a, 'sources/big.txt', BIG);
    await sync(a);
    await commit(a, 'sources/big.bin', BIG);
    await commit(a, 'wiki/p.md', `${VALUE}\n`);
    await beginScrub(git, a.dir, [VALUE], true);
    const r = await scrub(a);
    expect(r).toMatchObject({ files: 1, skipped: 1, sentBefore: true });
    expect(r.unscanned).toBeUndefined();
    expect(await open()).toBe(false);
  });
});
