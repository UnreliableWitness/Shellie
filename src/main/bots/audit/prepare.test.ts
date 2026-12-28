import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../../services/GitClient';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { namedRepos, prepareAudit } from './prepare';

let repo: string;
let brain: string;
let root: string;

const prep = (
  repos: { name: string; path: string }[] = [{ name: 'shop', path: repo }],
  without?: string[],
) =>
  prepareAudit(
    { git: new GitClient(), baseBranch: async () => 'main' },
    { root, brainDir: brain, repos, texts: ['Orders', 'src'], without },
  );
const gone = () => path.join(path.dirname(repo), 'nowhere');

beforeEach(() => {
  repo = makeRepo('shop');
  fs.mkdirSync(path.join(repo, 'src'));
  commitFile(repo, 'src/a.ts', 'one\ntwo\n');
  addOrigin(repo);
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.writeFileSync(path.join(brain, 'index.md'), '# Index\n');
  fs.writeFileSync(path.join(brain, 'wiki', 'orders.md'), '# Orders\n');
  root = path.join(path.dirname(repo), 'userdata', 'bots', 'p1');
});
afterEach(() => cleanupTempRepos());

describe('preparing the folder of an audit', () => {
  it('lays out the brain and the repositories, and no work item', async () => {
    fs.mkdirSync(path.join(root, 'work'), { recursive: true });
    fs.writeFileSync(path.join(root, 'work', 'item.md'), 'old');
    fs.mkdirSync(path.join(root, 'out'), { recursive: true });
    fs.writeFileSync(path.join(root, 'out', 'report.json'), '{}');
    const f = await prep();
    expect(fs.readdirSync(f.work).sort()).toEqual(['brain', 'repos']);
    expect(fs.readdirSync(f.out)).toEqual([]);
    expect(f.repos).toEqual(['shop']);
    expect(f.notes).toEqual([]);
    expect(f.commits).toEqual({ shop: git(repo, 'rev-parse', 'HEAD').trim() });
    expect(f.brain).toMatchObject({ ontology: false });
    expect(f.hasPage('wiki/orders.md')).toBe(true);
    expect(f.hasPage('wiki/none.md')).toBe(false);
    expect(f.hasPage('related.md')).toBe(false);
  });
  it('leaves out a page that is not to count, wherever the brain names it', async () => {
    const page = 'wiki/decision-2026-12-28-orders.md';
    const text =
      '---\ntitle: Orders in src are open on purpose\n---\n\nOrders src.\n';
    fs.writeFileSync(path.join(brain, page), text);
    fs.writeFileSync(
      path.join(brain, 'index.md'),
      `# Index\n- [Orders](wiki/orders.md)\n- [Orders in src are open on purpose](${page})\n`,
    );
    const all = (f: { work: string }) =>
      ['index.md', 'related.md']
        .map((n) => fs.readFileSync(path.join(f.work, 'brain', n), 'utf8'))
        .join('');
    const whole = await prep();
    expect(whole.hasPage(page)).toBe(true);
    expect(all(whole).split('on purpose')).toHaveLength(3);
    const f = await prep(undefined, [page]);
    expect(f.hasPage(page)).toBe(false);
    expect(all(f)).not.toMatch(/on purpose|decision-/);
    expect(all(f)).toContain('wiki/orders.md');
  });
  it('leaves a repository that cannot be read out, with a note', async () => {
    const f = await prep([
      { name: 'gone', path: gone() },
      { name: 'shop', path: repo },
    ]);
    expect(f.repos).toEqual(['shop']);
    expect(f.notes).toEqual(['gone could not be read']);
    expect(Object.keys(f.commits)).toEqual(['shop']);
  });
  it('names a repository the same whether the ones before it can be read or not', async () => {
    const repos = [
      { name: 'API', path: gone() },
      { name: 'api', path: repo },
    ];
    expect(namedRepos(repos)).toEqual([
      { name: 'API', path: gone() },
      { name: 'api-2', path: repo },
    ]);
    expect((await prep(repos)).repos).toEqual(['api-2']);
  });
  it('leaves out a repository whose files cannot be listed, with a note', async () => {
    const real = new GitClient();
    const other = makeRepo('big');
    const listed: (AbortSignal | undefined)[] = [];
    const client: Pick<GitClient, 'run' | 'fetch'> = {
      fetch: (...a) => real.fetch(...a),
      run: async (cwd, args, opts) => {
        if (args[0] === 'ls-tree') {
          listed.push(opts?.signal);
          if (cwd.endsWith('big')) throw new Error('maxBuffer exceeded');
        }
        return real.run(cwd, args, opts);
      },
    };
    const { signal } = new AbortController();
    const f = await prepareAudit(
      { git: client, baseBranch: async () => 'main' },
      {
        root,
        brainDir: brain,
        repos: [
          { name: 'big', path: other },
          { name: 'shop', path: repo },
        ],
        texts: [],
        signal,
      },
    );
    expect(f.repos).toEqual(['shop']);
    expect(Object.keys(f.commits)).toEqual(['shop']);
    expect(f.notes).toContain('big could not be read');
    expect(f.hasFolder('big', '')).toBe(false);
    expect(fs.readdirSync(path.join(f.work, 'repos'))).toEqual(['shop']);
    expect(listed).toEqual([signal, signal]);
  });
  it('is no repository left out when it is stopped while it lists', async () => {
    const real = new GitClient();
    const stop = new AbortController();
    const client: Pick<GitClient, 'run' | 'fetch'> = {
      fetch: (...a) => real.fetch(...a),
      run: async (cwd, args, opts) => {
        if (args[0] === 'ls-tree') stop.abort();
        return real.run(cwd, args, opts);
      },
    };
    await expect(
      prepareAudit(
        { git: client, baseBranch: async () => 'main' },
        {
          root,
          brainDir: brain,
          repos: [{ name: 'shop', path: repo }],
          texts: [],
          signal: stop.signal,
        },
      ),
    ).rejects.toThrow('stopped');
  });
  it('answers for files and folders, never outside the repository', async () => {
    const f = await prep();
    const wt = path.join(f.work, 'repos', 'shop');
    const outside = path.dirname(brain);
    // A junction needs no rights on Windows.
    fs.symlinkSync(outside, path.join(wt, 'away'), 'junction');
    fs.symlinkSync(path.join(brain, 'index.md'), path.join(wt, 'link.md'));
    expect(f.fileLines('shop', 'src/a.ts')).toBe(2);
    expect(f.fileLines('shop', '../../brain/index.md')).toBeNull();
    expect(f.fileLines('shop', 'link.md')).toBeNull();
    expect(f.fileLines('nope', 'src/a.ts')).toBeNull();
    expect(f.hasFolder('shop', '')).toBe(true);
    expect(f.hasFolder('shop', 'src')).toBe(true);
    expect(f.hasFolder('shop', 'src/a.ts')).toBe(false);
    expect(f.hasFolder('shop', 'none')).toBe(false);
    expect(f.hasFolder('shop', '..')).toBe(false);
    expect(f.hasFolder('shop', '../../brain')).toBe(false);
    expect(f.hasFolder('shop', 'away')).toBe(false);
    expect(f.hasFolder('nope', '')).toBe(false);
  });
  it('takes no submodule, nor anything beneath it, for a folder', async () => {
    git(
      repo,
      'update-index',
      '--add',
      '--cacheinfo',
      `160000,${'a'.repeat(40)},vendor/lib`,
    );
    git(repo, 'commit', '-q', '-m', 'a submodule');
    git(repo, 'push', '-q', 'origin', 'main');
    const f = await prep();
    const lib = path.join(f.work, 'repos', 'shop', 'vendor', 'lib');
    expect(fs.statSync(lib).isDirectory()).toBe(true);
    // As if someone had filled it.
    fs.mkdirSync(path.join(lib, 'src'));
    expect(f.hasFolder('shop', 'vendor')).toBe(true);
    expect(f.hasFolder('shop', 'vendor/lib')).toBe(false);
    expect(f.hasFolder('shop', 'vendor/lib/src')).toBe(false);
  });
  it('takes only the spelling git has', async () => {
    const f = await prep();
    expect(f.hasFolder('shop', 'src')).toBe(true);
    expect(f.fileLines('shop', 'src/a.ts')).toBe(2);
    // Every disk: these resolve to `src` and `src/a.ts` here or nowhere, and git knows none of them.
    for (const folder of ['src/', './src', 'src//', 'src/../src', 'SRC'])
      expect(f.hasFolder('shop', folder), folder).toBe(false);
    for (const file of [
      './src/a.ts',
      'src//a.ts',
      'src/../src/a.ts',
      'src\\a.ts',
      'SRC/a.ts',
      'src/A.ts',
      'Src/x.ts',
    ])
      expect(f.fileLines('shop', file), file).toBeNull();
    expect(f.hasFolder('shop', '')).toBe(true);
  });
});
