import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { git } from '../test-helpers/gitRepo';
import { rulePaths } from './claudeOutput';
import {
  CLAUDE_TOO_OLD,
  closedInClaude,
  denyRulesIn,
  needsClaude,
  PERSON_SETTINGS,
} from './claudeUnattended';
import { runReason } from './endRun';
import { judge, type Use } from './folderRules';

let root: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-rules-')),
  );
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (folder: string, name: string, permissions: object) => {
  const file = path.join(folder, '.claude', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ permissions }));
};

describe('the rules of a folder', () => {
  it('are its deny rules and, with nobody to ask, its ask rules', async () => {
    put(root, 'settings.json', {
      allow: ['Read(a)'],
      deny: ['Read(b)'],
      ask: ['Read(/c)', 1],
    });
    put(root, 'settings.local.json', { ask: ['Write'] });
    expect(await denyRulesIn(root)).toEqual(['Read(b)', 'Read(./c)', 'Write']);
  });

  it('are also the files that the person wants to be asked about', async () => {
    const own = path.join(root, 'own');
    fs.mkdirSync(own);
    fs.writeFileSync(
      path.join(own, 'settings.json'),
      '{"permissions":{"ask":["Read(hr/**)","Edit(/x)","Edit","Bash(ls)"],"deny":["Read(d)"]}}',
    );
    expect(await denyRulesIn(root, { CLAUDE_CONFIG_DIR: own })).toEqual([
      'Read(hr/**)',
      ...rulePaths(own).map((r) => `Edit(${r}/x)`),
    ]);
  });

  it('are also the local ones at the top of its repository', async () => {
    const at = path.join(root, 'notes', 'brain');
    fs.mkdirSync(at, { recursive: true });
    put(root, 'settings.local.json', { deny: ['Read(/x)', 'Read(y)'] });
    put(root, 'settings.json', { deny: ['Read(z)'] });
    git(root, 'init', '-q', '-b', 'main');
    expect(await denyRulesIn(at)).toEqual([
      ...rulePaths(root).map((r) => `Read(${r}/x)`),
      'Read(y)',
    ]);
  });

  it('are in a worktree also the local ones of the main checkout', async () => {
    const main = path.join(root, 'shop');
    const tree = path.join(root, 'tree');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 'tests@shellie.local');
    git(main, 'config', 'user.name', 'Shellie tests');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'a');
    git(main, 'worktree', 'add', '-q', tree);
    put(main, 'settings.local.json', { deny: ['Read(/x)'], ask: ['Read(y)'] });
    put(main, 'settings.json', { deny: ['Read(z)'] });
    expect(await denyRulesIn(tree)).toEqual([
      // The file in the worktree itself, and the one in the main checkout.
      'Read(./x)',
      ...rulePaths(main).map((r) => `Read(${r}/x)`),
      'Read(y)',
    ]);
  });
});

describe('the places that Claude Code’s rules close, for Shellie’s own tools', () => {
  const decides = async (use: Use, file: string) => {
    const env = { CLAUDE_CONFIG_DIR: path.join(root, 'own') };
    const at = path.join(root, 'brain');
    fs.mkdirSync(at, { recursive: true });
    const rules = {
      base: at,
      read: [at],
      write: [at],
      canRemove: true as const,
      closed: await closedInClaude(at, env),
    };
    return (await judge(rules, use, file)).ok;
  };
  const settings = (permissions: object) => {
    fs.mkdirSync(path.join(root, 'own'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'own', 'settings.json'),
      JSON.stringify({ permissions }),
    );
  };
  const absolute = () => rulePaths(path.join(root, 'brain'))[0];

  it.each<[string, () => string, string[], string[]]>([
    ['a name', () => 'Read(.env)', ['.env', 'a/.env', '.ENV'], ['a.env']],
    ['a pattern', () => 'Read(*.key)', ['x.key', 'a/b.key'], ['key']],
    ['a folder', () => 'Read(./hr/**)', ['hr/a', 'hr/b/c'], ['a/hr/x', 'h']],
    ['any depth', () => 'Read(**/hr/**)', ['hr/a', 'a/hr/x'], ['a']],
    ['a whole path', () => `Read(${absolute()}/hr/**)`, ['hr/a'], ['a']],
    ['a path from above', () => 'Read(../brain/hr)', ['hr/a'], ['a']],
    ['a choice', () => 'Read(hr/*.{md,txt})', ['hr/a.md'], ['hr/a.js']],
    [
      'one of some letters',
      () => 'Read(hr/[ab].md)',
      ['hr/a.md'],
      ['hr/aa.md'],
    ],
    ['a mark that is not closed', () => 'Read(hr/{a)', ['hr/{a'], ['b']],
    ['all', () => 'Read', ['a', 'b/c'], []],
    ['another tool', () => 'Bash(git log:*)', [], ['a']],
  ])('%s', async (_, rule, closed, open) => {
    for (const list of ['deny', 'ask']) {
      settings({ [list]: [rule()] });
      for (const f of closed)
        for (const use of ['read', 'remove'] as const)
          expect(await decides(use, f), f).toBe(false);
      for (const f of open) expect(await decides('read', f), f).toBe(true);
    }
  });

  it('holds a rule for writing to what is changed only', async () => {
    settings({ deny: ['Edit(kept/**)'] });
    put(path.join(root, 'brain'), 'settings.json', { ask: ['Write(/b/**)'] });
    for (const f of ['kept/a', 'b/a']) {
      expect(await decides('read', f)).toBe(true);
      expect(await decides('remove', f)).toBe(false);
    }
    expect(await decides('remove', 'c/a')).toBe(true);
  });
});

describe('a Claude Code that is too old', () => {
  const cmd = { command: 'claude', args: ['-p', ...PERSON_SETTINGS] };
  const o = { cwd: '/', input: '', timeoutMs: 1 };

  it('is not started for a run without a person, which says to update it', async () => {
    const run = vi.fn(async () => 'ok');
    let version: string | null = '2.0.71';
    const look = vi.fn(async () => version);
    const start = needsClaude(run, look);
    const e = await start(cmd, o).catch((x: unknown) => x);
    expect((e as Error).message).toBe(CLAUDE_TOO_OLD);
    expect(runReason(e, 1, 'Claude Code')).toBe(CLAUDE_TOO_OLD);
    // In a shell's one line too.
    await expect(
      start({ command: 'zsh', args: ['-c', "claude '--setting-sources='"] }, o),
    ).rejects.toThrow(CLAUDE_TOO_OLD);
    expect(run).not.toHaveBeenCalled();
    // Other programs are not looked at.
    expect(await start({ command: 'opencode', args: ['run'] }, o)).toBe('ok');
    expect(look).toHaveBeenCalledTimes(2);
    // Updated meanwhile; then it is not asked again.
    version = '2.0.72';
    expect(await start(cmd, o)).toBe('ok');
    expect(await start(cmd, o)).toBe('ok');
    expect(look).toHaveBeenCalledTimes(3);
  });

  it('is started when its version is not known', async () => {
    const run = async () => 'ok';
    expect(await needsClaude(run, async () => null)(cmd, o)).toBe('ok');
    expect(
      await needsClaude(run, async () => {
        throw new Error('no');
      })(cmd, o),
    ).toBe('ok');
  });
});
