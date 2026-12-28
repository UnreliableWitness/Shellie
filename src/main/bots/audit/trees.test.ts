import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuditPart } from '../../../shared/botAudit';
import { GitClient, GitTimeoutError } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { pageMarks, treesOf, uncovered } from './trees';

const client = new GitClient();
let repo: string;

const put = (file: string, content = 'x\n') => {
  fs.mkdirSync(path.join(repo, path.dirname(file)), { recursive: true });
  commitFile(repo, file, content);
};
const head = () => git(repo, 'rev-parse', 'HEAD').trim();
const part = (name: string, folders: string[], more: Partial<AuditPart> = {}) =>
  ({
    n: 1,
    name,
    repo: 'shop',
    folders,
    weight: 'normal',
    why: '',
    ...more,
  }) as AuditPart;

beforeEach(() => {
  repo = makeRepo('shop');
});
afterEach(() => cleanupTempRepos());

describe('the tree of a folder', () => {
  it('changes when a file in it does, not when a neighbour does', async () => {
    put('src/orders/a.ts');
    put('src/users/b.ts');
    const folders = ['', 'src/orders', 'src/users'];
    const before = await treesOf(client, repo, head(), folders);
    expect(before['']).toBe(git(repo, 'rev-parse', 'HEAD^{tree}').trim());
    put('src/users/b.ts', 'changed\n');
    const after = await treesOf(client, repo, head(), folders);
    expect(after['src/orders']).toBe(before['src/orders']);
    expect(after['src/users']).not.toBe(before['src/users']);
    expect(after['']).not.toBe(before['']);
  });
  it('is empty for a folder that is gone, a file, and a name that is no folder', async () => {
    put('src/a.ts');
    const names = ['nowhere', 'src/a.ts', '--all', 'src^{tree}', '../src'];
    expect(await treesOf(client, repo, head(), names)).toEqual(
      Object.fromEntries(names.map((n) => [n, ''])),
    );
  });
});

const gitlink = (at: string) => {
  git(
    repo,
    'update-index',
    '--add',
    '--cacheinfo',
    `160000,${'a'.repeat(40)},${at}`,
  );
  git(repo, 'commit', '-q', '-m', 'a submodule');
};

describe('asking git for trees', () => {
  it('throws for a commit or a repository that is not there, never calling its folders gone', async () => {
    put('src/a.ts');
    for (const folders of [['src'], ['']]) {
      await expect(
        treesOf(client, repo, 'f'.repeat(40), folders),
      ).rejects.toThrow();
      await expect(
        treesOf(client, path.join(repo, 'nowhere'), head(), folders),
      ).rejects.toThrow();
    }
  });
  it('throws when a call for a folder is timed out', async () => {
    put('src/a.ts');
    const slow = {
      run: (cwd: string, args: string[]) =>
        args.some((a) => a.endsWith(':src'))
          ? Promise.reject(new GitTimeoutError('git rev-parse timed out'))
          : client.run(cwd, args),
    };
    await expect(treesOf(slow, repo, head(), ['src'])).rejects.toThrow(
      'timed out',
    );
  });
  it('limits every call, and lets the listing say much', async () => {
    put('src/a.ts');
    const seen: { args: string[]; timeoutMs?: number; ownGroup?: boolean }[] =
      [];
    const watched = {
      run: (...[cwd, args, opts]: Parameters<GitClient['run']>) => {
        seen.push({ args, ...opts });
        return client.run(cwd, args, opts);
      },
    };
    await treesOf(watched, repo, head(), ['', 'src']);
    await uncovered(
      watched,
      [{ name: 'shop', path: repo, commit: head() }],
      [],
    );
    for (const c of seen)
      expect(c.timeoutMs, c.args.join(' ')).toBeGreaterThan(0);
    expect(seen.find((c) => c.args[0] === 'ls-tree')?.ownGroup).toBe(true);
  });
  it('gives a submodule no tree', async () => {
    put('src/a.ts');
    gitlink('vendor/lib');
    expect(
      await treesOf(client, repo, head(), ['vendor/lib', 'vendor/lib/src']),
    ).toEqual({ 'vendor/lib': '', 'vendor/lib/src': '' });
  });
});

describe('the code no part covers', () => {
  const look = (parts: AuditPart[]) =>
    uncovered(client, [{ name: 'shop', path: repo, commit: head() }], parts);

  it('counts files by top folder, most first, without covered ones, pictures and texts', async () => {
    put('src/orders/a.ts');
    put('src/orders-old/b.ts');
    put('tools/one.ts');
    put('tools/two.ts');
    put('tools/logo.PNG');
    put('tools/notes.md');
    put('pnpm.lock');
    put('main.ts');
    put('web/é x.ts');
    expect(await look([part('Orders', ['src/orders'])])).toEqual([
      { repo: 'shop', folder: 'tools', files: 2 },
      { repo: 'shop', folder: '', files: 1 },
      { repo: 'shop', folder: 'src', files: 1 },
      { repo: 'shop', folder: 'web', files: 1 },
    ]);
  });
  it('takes a left out part as cover, and a part of another repository as none', async () => {
    put('src/a.ts');
    expect(await look([part('All', [''], { leftOut: true })])).toEqual([]);
    expect(await look([part('All', [''], { repo: 'other' })])).toEqual([
      { repo: 'shop', folder: 'src', files: 1 },
    ]);
  });
  it('does not count a submodule as a file', async () => {
    gitlink('vendor/lib');
    expect(await look([])).toEqual([]);
  });
  it('gives at most 20 rows', async () => {
    for (let n = 0; n < 22; n += 1) put(`f${n}/a.ts`);
    expect(await look([])).toHaveLength(20);
  });
});

describe('the marks of pages', () => {
  it('hash the text, whatever its line ends, and are empty when the page is gone or outside', async () => {
    fs.mkdirSync(path.join(repo, 'wiki'));
    fs.writeFileSync(path.join(repo, 'wiki', 'a.md'), 'one\r\ntwo\r\n');
    fs.writeFileSync(path.join(path.dirname(repo), 'out.md'), 'secret');
    const text = createHash('sha256').update('one\ntwo\n').digest('hex');
    expect(
      await pageMarks(repo, ['wiki/a.md', 'wiki/b.md', 'wiki', '../out.md']),
    ).toEqual({
      'wiki/a.md': text,
      'wiki/b.md': '',
      wiki: '',
      '../out.md': '',
    });
  });
});
