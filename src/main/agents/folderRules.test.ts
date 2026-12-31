import { spawnSync } from 'node:child_process';
import { promises as fs, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isWindowsTrick, judge, type FolderRules } from './folderRules';

const OUTSIDE = 'That is outside the folders of this work.';
const root = mkdtempSync(path.join(os.tmpdir(), 'folder-rules-'));
const real = realpathSync.native(root);
const at = (...p: string[]) => path.join(root, ...p);
const work = at('work');
const out = at('out');
/** The run reads both folders and writes in `out`. */
const rules: FolderRules = { base: work, read: [work], write: [out] };
/** The run may change `work` too, but not what git and Claude Code keep there. */
const edits: FolderRules = {
  base: work,
  read: [],
  write: [work],
  neverWrite: ['.git', '.claude'],
};

beforeAll(async () => {
  for (const dir of ['work/sub', 'work/.git', 'out', 'outside', 'work2'])
    await fs.mkdir(at(dir), { recursive: true });
  await fs.writeFile(at('work/a.txt'), 'a');
  await fs.writeFile(at('outside/s.txt'), 'secret');
  await fs.writeFile(at('work2/x'), 'x');
  // A junction needs no rights on Windows; elsewhere the kind is ignored.
  await fs.symlink(at('outside'), at('work/link-out'), 'junction');
  await fs.symlink(at('outside'), at('out/link-out'), 'junction');
  await fs.symlink(at('gone'), at('out/link-gone'), 'junction');
  await fs.symlink(at('work/.git'), at('work/plain'), 'junction');
  await fs.symlink(at('work/sub'), at('work/.claude'), 'junction');
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

describe('judge', () => {
  it.each([
    ['a file', 'a.txt'],
    ['a way round', './sub/../a.txt'],
    ['an absolute path', at('work/a.txt')],
    ['the real absolute path', path.join(real, 'work', 'a.txt')],
  ])('reads %s', async (_, asked) => {
    expect(await judge(rules, 'read', asked)).toEqual({
      ok: true,
      file: path.join(real, 'work', 'a.txt'),
    });
  });

  it.each([
    ['..', '../outside/s.txt'],
    ['an absolute path outside', at('outside/s.txt')],
    ['a folder whose name starts the same', '../work2/x'],
    ['its absolute path', at('work2/x')],
    ['a link that leads out', 'link-out/s.txt'],
    ['what is not there, outside', '../outside/none.txt'],
    ['what is not there, behind a link', 'link-out/none.txt'],
    ['the folder above', '..'],
    ['the root of the disk', path.parse(root).root],
  ])('does not read %s', async (_, asked) => {
    expect(await judge(rules, 'read', asked)).toEqual({
      ok: false,
      why: OUTSIDE,
    });
  });

  it.each([
    ['nothing', ''],
    ['a zero byte', 'a.txt\0.png'],
    ['a very long path', 'a/'.repeat(5000)],
  ])('refuses %s', async (_, asked) => {
    expect((await judge(rules, 'read', asked)).ok).toBe(false);
  });

  it('writes a new file in new folders', async () => {
    expect(await judge(rules, 'write', at('out/new/deep/file.md'))).toEqual({
      ok: true,
      file: path.join(real, 'out', 'new', 'deep', 'file.md'),
    });
  });

  it('reads what may be written', async () => {
    expect((await judge(rules, 'read', at('out/new.md'))).ok).toBe(true);
  });

  it.each([
    ['behind a link that leads out', at('out/link-out/new.txt')],
    ['through a link to what is not there', at('out/link-gone')],
    ['below a link to what is not there', at('out/link-gone/new.txt')],
    ['outside', at('outside/new.txt')],
  ])('does not write %s', async (_, asked) => {
    expect(await judge(rules, 'write', asked)).toEqual({
      ok: false,
      why: OUTSIDE,
    });
  });

  it('does not write where it may only read', async () => {
    expect(await judge(rules, 'write', 'a.txt')).toEqual({
      ok: false,
      why: 'That may be read but not written.',
    });
  });

  it.each([
    ['.git/config'],
    ['.git'],
    ['sub/.GIT/hooks/x'],
    ['.claude/settings.json'],
    ['sub/.claude/new/settings.json'],
    [at('work/.git/config')],
    // Links inside the folder, by either name.
    ['plain/config'],
    ['.claude/x'],
    // Other ways to write the same name: a long s, and a character that is not shown.
    ['sub/.\u017fecret/x'],
    ['sub/.gi\u200ct/x'],
  ])('never writes %s', async (asked) => {
    const r = await judge(
      { ...edits, neverWrite: ['.git', '.claude', '.secret'] },
      'write',
      asked,
    );
    expect(r).toEqual({
      ok: false,
      why: expect.stringMatching(/^Nothing in .+ may be written\.$/),
    });
  });

  it('writes beside a closed name, and reads what is closed for writing', async () => {
    expect((await judge(edits, 'write', '.gitignore')).ok).toBe(true);
    expect((await judge(edits, 'write', '.git/../b.txt')).ok).toBe(true);
    expect((await judge(edits, 'read', '.git/config')).ok).toBe(true);
  });

  it('looks for a closed name below the folder, not above it', async () => {
    const inner = at('work/.git/tree');
    await fs.mkdir(inner);
    const r = { ...edits, base: inner, write: [inner] };
    expect((await judge(r, 'write', 'a.txt')).ok).toBe(true);
    expect((await judge(r, 'write', '.git')).ok).toBe(false);
  });

  it('gives nothing for a folder that is not absolute', async () => {
    const r = { base: process.cwd(), read: [''], write: [] };
    expect((await judge(r, 'read', 'package.json')).ok).toBe(false);
  });

  it('judges by the text of Windows only there', async () => {
    const asked = 'a.txt:hidden';
    expect((await judge(rules, 'read', asked, 'win32')).ok).toBe(false);
    expect((await judge(rules, 'read', asked, 'darwin')).ok).toBe(true);
    expect((await judge(rules, 'read', 'a.txt', 'win32')).ok).toBe(true);
  });

  describe.runIf(process.platform === 'win32')('on Windows', () => {
    it('reads a file by another case', async () => {
      expect(await judge(rules, 'read', 'A.TXT')).toEqual({
        ok: true,
        file: path.join(real, 'work', 'a.txt'),
      });
    });

    it.each([
      ['a hidden stream', 'a.txt:hidden'],
      ['a device path', `\\\\?\\${at('outside', 's.txt')}`],
      ['a share', '\\\\localhost\\c$\\x'],
      ['a device', 'CON'],
    ])('does not read %s', async (_, asked) => {
      expect((await judge(rules, 'read', asked)).ok).toBe(false);
    });

    it('does not read by the short name of the folder outside', async () => {
      // The same as the long name where the disk makes no short names.
      const short = spawnSync(
        'cmd.exe',
        ['/d', '/s', '/c', `"for %I in ("${at('outside')}") do @echo %~sI"`],
        {
          encoding: 'utf8',
          windowsHide: true,
          windowsVerbatimArguments: true,
        },
      ).stdout.trim();
      expect(short).toMatch(/^[a-z]:\\/i);
      expect(await judge(rules, 'read', `${short}\\s.txt`)).toEqual({
        ok: false,
        why: OUTSIDE,
      });
    });
  });
});

describe('isWindowsTrick', () => {
  it.each([
    'a.txt:hidden',
    'a.txt::$DATA',
    'C:a.txt',
    'C:\\work\\a.txt:hidden',
    '\\\\?\\C:\\outside\\s.txt',
    '//?/C:/outside/s.txt',
    '\\\\.\\C:',
    '\\\\.\\pipe\\x',
    '\\??\\C:\\outside',
    '\\\\localhost\\c$\\x',
    '//localhost/c$/x',
    '/\\localhost\\c$\\x',
    'CON',
    'sub/nul',
    'aux.txt',
    'COM1.log',
    'lpt\u00b9',
    'NUL .txt',
    'conin$',
    '.git.',
    '.git ',
    '.git./config',
    'sub /a.txt',
    '...',
    'a\tb',
    'a*',
  ])('refuses %j', (asked) => {
    expect(isWindowsTrick(asked, ['C:\\work'])).toBe(true);
  });

  it.each([
    'a.txt',
    '.\\sub\\..\\a.txt',
    '../a.txt',
    'C:\\work\\a.txt',
    'c:/work/a.txt',
    'console.ts',
    'com10.txt',
    'nullable/auxiliary.md',
    '.gitignore',
    'a b (1) [id] $x.tsx',
    'sub/',
  ])('lets %j through', (asked) => {
    expect(isWindowsTrick(asked, ['C:\\work'])).toBe(false);
  });

  it('knows a run folder that is on a share', () => {
    const folders = ['\\\\nas\\code\\work'];
    expect(isWindowsTrick('\\\\NAS\\code\\work\\a.txt', folders)).toBe(false);
    expect(isWindowsTrick('//nas/code/work/a.txt', folders)).toBe(false);
    expect(isWindowsTrick('\\\\nas\\code\\work2\\a.txt', folders)).toBe(true);
    expect(isWindowsTrick('\\\\nas\\code\\work\\..\\x', folders)).toBe(true);
    expect(isWindowsTrick('\\\\nas\\code\\work\\a:b', folders)).toBe(true);
  });
});
