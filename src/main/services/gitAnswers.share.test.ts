/** The answers the shared-brain code asks most: refs under a prefix, where a git file is, a repository's settings. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
  tempRoots,
} from '../test-helpers/gitRepo';
import { GitClient } from './GitClient';

afterAll(cleanupTempRepos);

let client: GitClient;
let asked: string[];
/** The git commands really run since the last call. */
const ran = () => asked.splice(0);

beforeEach(() => {
  client = new GitClient();
  asked = [];
  const inner = client as unknown as {
    runGit: (cwd: string, args: string[], o: object) => Promise<string>;
  };
  const real = inner.runGit.bind(client);
  inner.runGit = (cwd, args, o) => {
    asked.push(args.join(' '));
    return real(cwd, args, o);
  };
});

/** Asks while git is held back, changes something before git runs and undoes it after; then asks again. */
async function whileAsked<T>(
  ask: () => Promise<T>,
  change: () => void,
  undo: () => void,
): Promise<T> {
  const inner = client as unknown as {
    runGit: (...a: unknown[]) => Promise<string>;
  };
  const run = inner.runGit;
  let start!: () => void;
  let held!: () => void;
  const go = new Promise<void>((r) => (start = r));
  const waiting = new Promise<void>((r) => (held = r));
  inner.runGit = async (...a) => {
    held();
    await go;
    return run(...a);
  };
  const first = ask();
  await waiting;
  change();
  start();
  await first;
  undo();
  inner.runGit = run;
  return ask();
}

/** A repository with two commits; `a` and `b` are their ids. */
function twoCommits() {
  const repo = makeRepo();
  commitFile(repo, 'a.txt', 'a');
  const a = git(repo, 'rev-parse', 'HEAD').trim();
  commitFile(repo, 'b.txt', 'b');
  const b = git(repo, 'rev-parse', 'HEAD').trim();
  return { repo, a, b };
}

describe('refs under a prefix', () => {
  const HEADS = 'refs/shellie/heads/';
  const list = async (repo: string, ...under: string[]) =>
    (
      await client.run(repo, [
        'for-each-ref',
        '--format=%(objectname) %(refname)',
        ...(under.length ? under : [HEADS]),
      ])
    ).trim();
  const plain = (repo: string, ...under: string[]) =>
    git(
      repo,
      'for-each-ref',
      '--format=%(objectname) %(refname)',
      ...(under.length ? under : [HEADS]),
    ).trim();

  it('asks once, and again after any change to the refs or their pack', async () => {
    const { repo, a, b } = twoCommits();
    expect(await list(repo)).toBe('');
    ran();
    expect(await list(repo)).toBe('');
    expect(ran()).toEqual([]);
    const steps: (() => void)[] = [
      () => git(repo, 'update-ref', `${HEADS}${a}`, a),
      () => git(repo, 'update-ref', `${HEADS}${b}`, b),
      () => git(repo, 'update-ref', `${HEADS}${a}`, b),
      () => git(repo, 'update-ref', `${HEADS}deep/er/x`, a),
      () => git(repo, 'pack-refs', '--all'),
      () => git(repo, 'update-ref', `${HEADS}${a}`, a),
      () => git(repo, 'update-ref', '-d', `${HEADS}${b}`),
      () => git(repo, 'update-ref', '-d', `${HEADS}deep/er/x`),
      () => git(repo, 'update-ref', '-d', `${HEADS}${a}`),
    ];
    for (const step of steps) {
      step();
      expect(await list(repo)).toBe(plain(repo));
      ran();
      expect(await list(repo)).toBe(plain(repo));
      expect(ran()).toEqual([]);
    }
  });

  it('follows a ref that is a name and a folder, and two prefixes at once', async () => {
    const { repo, a, b } = twoCommits();
    const both = ['refs/shellie/in', 'refs/shellie/kept/'];
    expect(await list(repo, ...both)).toBe('');
    git(repo, 'update-ref', 'refs/shellie/in', a);
    expect(await list(repo, ...both)).toBe(plain(repo, ...both));
    git(repo, 'update-ref', `refs/shellie/kept/${b}`, b);
    expect(await list(repo, ...both)).toBe(plain(repo, ...both));
    git(repo, 'update-ref', '-d', 'refs/shellie/in');
    git(repo, 'update-ref', 'refs/shellie/in/x', b);
    expect(await list(repo, ...both)).toBe(plain(repo, ...both));
  });

  it('keeps no answer from a moment between, when all is back as it was', async () => {
    const { repo, a, b } = twoCommits();
    git(repo, 'update-ref', `${HEADS}x`, a);
    const now = plain(repo);
    expect(
      await whileAsked(
        () => list(repo),
        () => git(repo, 'update-ref', `${HEADS}x`, b),
        () => git(repo, 'update-ref', `${HEADS}x`, a),
      ),
    ).toBe(now);
    // each case asks in other words, so that its first question goes to git
    expect(
      await whileAsked(
        () => list(repo, 'refs/shellie/heads'),
        () => git(repo, 'update-ref', `${HEADS}y`, b),
        () => git(repo, 'update-ref', '-d', `${HEADS}y`),
      ),
    ).toBe(now);
    git(repo, 'update-ref', '-d', `${HEADS}x`);
    expect(
      await whileAsked(
        () => list(repo, `${HEADS}x`),
        () => git(repo, 'update-ref', `${HEADS}x`, b),
        () => git(repo, 'update-ref', '-d', `${HEADS}x`),
      ),
    ).toBe('');
  });

  it('runs git every time for a glob, a format that reads more, or refs of a worktree', async () => {
    const { repo } = twoCommits();
    for (const args of [
      ['for-each-ref', '--format=%(objectname)', 'refs/shellie/*'],
      ['for-each-ref', '--format=%(HEAD)', HEADS],
      ['for-each-ref', '--format=%(objectname)', 'refs/'],
      ['for-each-ref', '--format=%(objectname)', 'refs/bisect/'],
      ['for-each-ref', '--count=1'],
    ])
      for (let i = 0; i < 2; i++) await client.run(repo, args);
    expect(ran()).toHaveLength(10);
  });
});

describe('where a file of the git folder is', () => {
  const where = async (dir: string, name: string) =>
    (await client.run(dir, ['rev-parse', '--git-path', name])).trim();

  it('asks once per folder, also in a worktree', async () => {
    const { repo } = twoCommits();
    const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-wt-'));
    tempRoots.push(root);
    const wt = path.join(root, 'w');
    git(repo, 'worktree', 'add', '-q', '-b', 'side', wt);
    for (const dir of [repo, wt])
      for (const name of ['shellie-folder.json', 'logs/HEAD']) {
        expect(await where(dir, name)).toBe(
          git(dir, 'rev-parse', '--git-path', name).trim(),
        );
        ran();
        expect(await where(dir, name)).toBe(
          git(dir, 'rev-parse', '--git-path', name).trim(),
        );
        expect(ran()).toEqual([]);
      }
  });

  it('asks again when the settings move a folder (hooks)', async () => {
    const { repo } = twoCommits();
    const before = await where(repo, 'hooks');
    git(repo, 'config', 'core.hooksPath', 'elsewhere');
    const after = await where(repo, 'hooks');
    expect(after).not.toBe(before);
    expect(after).toBe(git(repo, 'rev-parse', '--git-path', 'hooks').trim());
  });

  describe('with an index of its own in the environment', () => {
    const was = process.env.GIT_INDEX_FILE;
    afterEach(() => {
      if (was === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = was;
    });

    it('asks git every time', async () => {
      const { repo } = twoCommits();
      process.env.GIT_INDEX_FILE = path.join(repo, 'other-index');
      await where(repo, 'index');
      await where(repo, 'index');
      expect(ran()).toHaveLength(2);
    });
  });
});

describe('a repository setting', () => {
  it('asks once in each form, and again after the setting changed or came', async () => {
    const { repo } = twoCommits();
    const forms = [
      ['config', '--local', '--get', 'shellie.x'],
      ['config', '--get', 'shellie.x'],
      ['config', 'shellie.x'],
      ['config', '--bool', '--get', 'shellie.x'],
    ];
    const get = (args: string[]) =>
      client.run(repo, args).then(
        (v) => v.trim(),
        () => null,
      );
    for (const f of forms) expect(await get(f)).toBeNull();
    ran();
    for (const f of forms) expect(await get(f)).toBeNull();
    expect(ran()).toEqual([]);
    git(repo, 'config', 'shellie.x', 'false');
    for (const f of forms) expect(await get(f)).toBe('false');
    git(repo, 'config', 'shellie.x', 'true');
    for (const f of forms) expect(await get(f)).toBe('true');
    ran();
    for (const f of forms) expect(await get(f)).toBe('true');
    expect(ran()).toEqual([]);
  });

  it('sees a change in the person’s own settings', async () => {
    const { repo } = twoCommits();
    const home = mkdtempSync(path.join(os.tmpdir(), 'shellie-home-'));
    tempRoots.push(home);
    const global = path.join(home, 'gitconfig');
    writeFileSync(global, '[user]\n\tname = First\n');
    const was = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = global;
    try {
      git(repo, 'config', '--unset-all', 'user.name');
      expect((await client.run(repo, ['config', 'user.name'])).trim()).toBe(
        'First',
      );
      writeFileSync(global, '[user]\n\tname = Second\n');
      expect((await client.run(repo, ['config', 'user.name'])).trim()).toBe(
        'Second',
      );
    } finally {
      if (was === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = was;
    }
  });

  it('runs git every time for a write or a list', async () => {
    const { repo } = twoCommits();
    for (let i = 0; i < 2; i++) {
      await client.run(repo, ['config', 'core.x', 'y']);
      await client.run(repo, ['config', '--local', '--list']);
    }
    expect(ran()).toHaveLength(4);
  });
});
