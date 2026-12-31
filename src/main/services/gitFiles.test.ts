import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { TOUCHES } from '../test-helpers/gitWatch';
import { leadsTo, isOwnWorktree, worktreeOwner } from './gitFiles';

let repo: string;
let wt: string;
beforeEach(() => {
  repo = makeRepo();
  wt = path.join(path.dirname(repo), 'wt');
  git(repo, 'worktree', 'add', '-q', '--detach', wt);
});
afterEach(cleanupTempRepos);

describe('isOwnWorktree', () => {
  it('is a worktree as git made it, also of a repository that is one itself', async () => {
    expect(await isOwnWorktree(repo, wt)).toBe(true);
    const second = path.join(path.dirname(repo), 'second');
    git(wt, 'worktree', 'add', '-q', '--detach', second);
    expect(await isOwnWorktree(wt, second)).toBe(true);
    expect(await isOwnWorktree(repo, second)).toBe(true);
    // Files of its own work are no matter.
    fs.writeFileSync(path.join(wt, '.gitignore'), 'x\n');
    expect(await isOwnWorktree(repo, wt)).toBe(true);
  });

  it.each(Object.entries(TOUCHES))(
    'is none after a change of %s',
    async (_n, touch) => {
      touch(wt);
      expect(await isOwnWorktree(repo, wt)).toBe(false);
    },
  );

  it('is none for a folder, a clone, another repository’s worktree, a copy of one, or nothing', async () => {
    const other = makeRepo('other');
    expect(await isOwnWorktree(other, wt)).toBe(false);
    expect(await isOwnWorktree(repo, repo)).toBe(false);
    expect(await isOwnWorktree(repo, path.join(wt, 'no'))).toBe(false);
    const copy = path.join(path.dirname(repo), 'copy');
    fs.mkdirSync(copy);
    expect(await isOwnWorktree(repo, copy)).toBe(false);
    fs.copyFileSync(path.join(wt, '.git'), path.join(copy, '.git'));
    expect(await isOwnWorktree(repo, copy)).toBe(false);
  });

  describe('the git folder it shares', () => {
    let file: string;
    beforeEach(() => {
      file = path.join(repo, '.git', 'worktrees', 'wt', 'commondir');
    });
    it('may be named by a relative or a whole path', async () => {
      expect(fs.readFileSync(file, 'utf8')).toBe('../..\n');
      for (const said of ['../..', `${path.join(repo, '.git')}\n`]) {
        fs.writeFileSync(file, said);
        expect(await isOwnWorktree(repo, wt), said).toBe(true);
        expect(await worktreeOwner(wt), said).not.toBeNull();
      }
    });
    it('must be the repository’s', async () => {
      const other = path.join(makeRepo('other'), '.git');
      const own = path.dirname(file);
      for (const said of [
        `${other}\n`,
        `${path.relative(fs.realpathSync(own), other)}\n`,
        '..\n',
        '\n',
        '../../objects/..\n',
      ]) {
        fs.writeFileSync(file, said);
        expect(await isOwnWorktree(repo, wt), said).toBe(false);
        expect(await worktreeOwner(wt), said).toBeNull();
      }
      fs.rmSync(file);
      expect(await isOwnWorktree(repo, wt)).toBe(false);
    });
  });

  describe('settings of its own', () => {
    const at = (name: string) =>
      path.join(repo, '.git', 'worktrees', name, 'config.worktree');
    it('are those git copied for a sparse checkout, also after that changed in the repository', async () => {
      git(repo, 'sparse-checkout', 'set', 'a');
      git(repo, 'config', '--worktree', 'user.name', 'Someone');
      const sparse = path.join(path.dirname(repo), 'sparse');
      git(repo, 'worktree', 'add', '-q', '--detach', sparse);
      expect(fs.readFileSync(at('sparse'), 'utf8')).toContain('Someone');
      expect(await isOwnWorktree(repo, sparse)).toBe(true);
      git(repo, 'sparse-checkout', 'disable');
      expect(await isOwnWorktree(repo, sparse)).toBe(true);
      expect(await isOwnWorktree(repo, wt)).toBe(true);
    });
    it('are none otherwise', async () => {
      for (const said of [
        '[user]\n\tname = x\n',
        '[core]\n\tsparseCheckout = true\n\tother = x\n',
        '[core] other = x\n',
        '[core]\n\tsparseCheckout = true \\\n x\n',
      ]) {
        fs.writeFileSync(at('wt'), said);
        expect(await isOwnWorktree(repo, wt), said).toBe(false);
      }
    });
  });

  it('names the repository a worktree is of', async () => {
    expect(await worktreeOwner(wt)).toBe(path.join(repo, '.git'));
    expect(await worktreeOwner(repo)).toBeNull();
  });
});

describe('a path in one of git’s own files', () => {
  it.each([
    ['../..', '/r/.git'],
    ['../../../w/.git', '/r/w/.git'],
    ['/r/.git', '/r/.git'],
    ['name', '/r/.git/worktrees/w/name'],
    ['x/../..', null],
    ['../x/../..', null],
    ['/r/x/../.git', null],
    ['/..', null],
    ['', null],
    ['\n', null],
    // Git ends the line.
    ['../..\n', '/r/.git'],
    // Here a backslash is a letter of a name.
    ['..\\..', '/r/.git/worktrees/w/..\\..'],
  ])('on a Mac: %s', (said, to) => {
    expect(leadsTo('/r/.git/worktrees/w', said, path.posix)).toBe(to);
  });
  it.each([
    ['../..', 'C:\\r\\.git'],
    ['..\\..', 'C:\\r\\.git'],
    ['C:/r/.git', 'C:\\r\\.git'],
    ['..\\..\r\n', 'C:\\r\\.git'],
    ['x/../..', null],
    ['x\\..\\..', null],
    ['C:/r/x/../.git', null],
    ['C:\\r\\x\\..\\.git', null],
    // Where these start depends on who asks.
    ['C:r', null],
    ['\\r\\.git', null],
    // Asking another computer already sends it the sign-in.
    ['//evil/share/.git', null],
    ['\\\\evil\\share\\.git', null],
  ])('on Windows: %s', (said, to) => {
    expect(leadsTo('C:\\r\\.git\\worktrees\\w', said, path.win32)).toBe(to);
  });
  it('on Windows: on the share that the folder is on', () => {
    expect(leadsTo('\\\\nas\\code\\w', '//NAS/code/r/.git', path.win32)).toBe(
      '\\\\NAS\\code\\r\\.git',
    );
  });
  it('on Windows: on the share that the repository is known to be on, and on no other', () => {
    const from = (said: string) =>
      leadsTo('C:\\bot\\w', said, path.win32, '\\\\nas\\code\\r');
    expect(from('//nas/code/r/.git')).toBe('\\\\nas\\code\\r\\.git');
    expect(from('//evil/code/r/.git')).toBeNull();
  });
});
