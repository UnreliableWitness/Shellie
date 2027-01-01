import { spawnSync } from 'node:child_process';
import { promises as fs, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRET_PATHS } from '../brain/project/secretPaths';
import {
  isWindowsTrick,
  judge,
  realDisk,
  type Disk,
  type FolderRules,
} from './folderRules';

const OUTSIDE = 'That is outside the folders of this work.';
/** This disk, with the Windows rules on or off. */
const onWindows: Disk = { ...realDisk, isWindows: true };
const onMac: Disk = { ...realDisk, isWindows: false };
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
      why: expect.stringMatching(
        /^This file may not be changed: .+ is protected\.$/,
      ),
    });
  });

  it('writes beside a closed name, and reads what is closed for writing, but for git’s own', async () => {
    expect((await judge(edits, 'write', '.gitignore')).ok).toBe(true);
    expect((await judge(edits, 'write', '.git/../b.txt')).ok).toBe(true);
    const npm = { ...edits, neverWrite: ['.npmrc'] };
    expect((await judge(npm, 'write', '.npmrc')).ok).toBe(false);
    expect((await judge(npm, 'read', '.npmrc')).ok).toBe(true);
    expect((await judge(edits, 'read', '.git/config')).ok).toBe(false);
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
    expect((await judge(rules, 'read', asked, onWindows)).ok).toBe(false);
    expect((await judge(rules, 'read', asked, onMac)).ok).toBe(true);
    expect((await judge(rules, 'read', 'a.txt', onWindows)).ok).toBe(true);
  });

  // Elsewhere such a target is an ordinary name, so the link works and only the rule can refuse it.
  it.runIf(process.platform !== 'win32')(
    'reads the target of a link before following it, on Windows only',
    async () => {
      const share = '\\\\server\\share';
      await fs.mkdir(at('work', share));
      await fs.writeFile(at('work', share, 's.txt'), 's');
      await fs.symlink(share, at('work/to-share'));
      await fs.symlink('to-share', at('work/chain'));
      for (const asked of ['to-share/s.txt', 'chain/s.txt', 'chain']) {
        expect(await judge(rules, 'read', asked, onWindows)).toEqual({
          ok: false,
          why: OUTSIDE,
        });
        expect((await judge(rules, 'read', asked, onMac)).ok).toBe(true);
      }
    },
  );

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

describe('closed places', () => {
  const ONLY_SHELLIE = { ok: false, why: 'Only Shellie changes this file.' };
  const brain = at('brain');
  const CLOSED = ['sources/**', 'wiki/way-*.md', 'brain/conflicts.json'];
  const r: FolderRules = {
    base: brain,
    read: [brain],
    write: [brain],
    neverWrite: ['.git'],
    closed: [{ folder: brain, write: CLOSED }],
  };
  beforeAll(async () => {
    for (const dir of ['sources', 'wiki/sources', 'brain', 'plain'])
      await fs.mkdir(path.join(brain, dir), { recursive: true });
    await fs.writeFile(path.join(brain, 'sources', 'a.md'), 's');
    await fs.symlink(
      path.join(brain, 'sources'),
      path.join(brain, 'wiki', 'link'),
      'junction',
    );
    // Closed by its own name, though it leads to an open folder; and a link to that link.
    await fs.symlink(
      path.join(brain, 'plain'),
      path.join(brain, 'wiki', 'way-link.md'),
      'junction',
    );
    await fs.symlink(
      path.join(brain, 'wiki', 'way-link.md'),
      path.join(brain, 'wiki', 'two'),
      'junction',
    );
    await fs.symlink(brain, at('alias'), 'junction');
  });

  const REFUSED = [
    'sources/a.md',
    'sources/new.md',
    'sources',
    'SOURCES/a.md',
    'SOURCES/new.md',
    'wiki/../sources/a.md',
    'wiki/way-x.md',
    // Not on the disk yet, so the disk cannot tell that it is the same name.
    'wiki/WAY-new.md',
    'wiki/wa\u200cy-x.md',
    'wiki/way-a\uff0fb.md',
    'brain/Conflicts.json',
    // It would put a folder where Shellie keeps a file.
    'brain/conflicts.json/x.md',
    path.join(real, 'brain', 'sources', 'a.md'),
    // Links.
    'wiki/link/a.md',
    'wiki/way-link.md/x.md',
    'wiki/two/x.md',
  ];
  it.each(REFUSED)('does not write or remove %s', async (asked) => {
    expect(await judge(r, 'write', asked)).toEqual(ONLY_SHELLIE);
    expect((await judge(r, 'remove', asked)).ok).toBe(false);
  });
  it.each(REFUSED)('reads %s', async (asked) => {
    expect((await judge(r, 'read', asked)).ok).toBe(true);
  });

  it.each([
    'wiki/sources/a.md',
    'wiki/ways.md',
    'wiki/x/way-x.md',
    'brain/state.json',
    'sources2/a.md',
    'plain/x.md',
  ])('writes, removes and reads %s', async (asked) => {
    for (const use of ['write', 'remove', 'read'] as const)
      expect(await judge(r, use, asked)).toEqual({
        ok: true,
        file: path.join(real, 'brain', ...asked.split('/')),
      });
  });

  // A link to a file needs rights on Windows.
  it.runIf(process.platform !== 'win32')(
    'does not write by a link to a closed file',
    async () => {
      await fs.symlink('../sources/a.md', path.join(brain, 'wiki', 'l.md'));
      expect(await judge(r, 'write', 'wiki/l.md')).toEqual(ONLY_SHELLIE);
    },
  );

  // Windows takes `..` out of a target before it is followed, so only here is a path cut there.
  it.runIf(process.platform !== 'win32')(
    'writes by a relative link out of a folder with something closed in it',
    async () => {
      const link = (to: string, name: string) =>
        fs.symlink(to, path.join(brain, 'wiki', name));
      await fs.writeFile(path.join(brain, 'plain/a.md'), 'a');
      await link('../plain/a.md', 'rel.md');
      expect(await judge(r, 'write', 'wiki/rel.md')).toEqual({
        ok: true,
        file: path.join(real, 'brain', 'plain', 'a.md'),
      });
      // What such a link passes or leads to stays closed.
      await link('../plain/a.md', 'way-rel.md');
      await link('../wiki/way-x.md', 'round.md');
      await link('way-link.md/../plain/a.md', 'by.md');
      await link('../sources/a.md', 'closed.md');
      for (const name of ['way-rel.md', 'round.md', 'by.md', 'closed.md'])
        for (const use of ['write', 'remove'] as const)
          expect((await judge(r, use, `wiki/${name}`)).ok, name).toBe(false);
      await link('../wiki', 'self');
      expect((await judge(r, 'write', 'wiki/self')).ok).toBe(false);
    },
  );

  it('knows the closed folder when it is named another way than the run’s', async () => {
    const alias: FolderRules = {
      ...r,
      base: at('alias'),
      read: [at('alias')],
      write: [at('alias')],
      closed: [{ folder: path.join(real, 'brain'), write: CLOSED }],
    };
    for (const asked of ['sources/a.md', 'wiki/way-link.md/x', 'wiki/way-n.md'])
      expect(await judge(alias, 'write', asked)).toEqual(ONLY_SHELLIE);
  });

  it('closes for writing what is closed for reading, and says so', async () => {
    const closed = [{ folder: brain, read: ['**/.env'], write: ['**/*'] }];
    const both = { ...r, closed };
    expect(await judge(both, 'read', 'a/.env')).toEqual({
      ok: false,
      why: 'This file may not be read.',
    });
    expect((await judge(both, 'read', 'a/b')).ok).toBe(true);
    for (const use of ['write', 'remove'] as const)
      expect(await judge(both, use, 'a/.env')).toEqual({
        ok: false,
        why: 'This file may not be read or changed.',
      });
  });

  it('keeps the words of a protected name', async () => {
    const all = { ...r, closed: [{ folder: brain, write: ['**'] }] };
    for (const use of ['write', 'remove'] as const)
      expect(await judge(all, use, '.git/config')).toEqual({
        ok: false,
        why: 'This file may not be changed: .git is protected.',
      });
  });

  it('opens nothing when it cannot tell where a closed folder is', async () => {
    const closed = [{ folder: at('out/link-gone'), read: ['**'] }];
    expect(await judge({ ...r, closed }, 'read', 'wiki/a.md')).toEqual({
      ok: false,
      why: 'Shellie cannot tell what is closed here.',
    });
  });

  it.each([
    '/a',
    'a/',
    '../a',
    './a',
    'a//b',
    '',
    'a\\b',
    '{a,b}'.repeat(50),
    '{a/,b}',
    '{../a,b}',
    '{,a}',
    '{a}',
    '*.[pk]em',
    '!a',
    // Full-width: `/`, `{`, `,`, `*` and `?`, and a name that is only a character that is not shown.
    'a\uff0fb',
    '\uff5ba,b}',
    '{a\uff0cb}',
    '\uff0a.md',
    'a\uff1f',
    'a/\u200c',
  ])(
    'does not take the pattern %j, which would close nothing',
    async (pattern) => {
      const closed = [{ folder: brain, write: [pattern] }];
      await expect(judge({ ...r, closed }, 'read', 'x')).rejects.toThrow(
        'Not a pattern',
      );
    },
  );
  it('does not let a file stand where a closed path needs a folder', async () => {
    const closed = [
      { folder: brain, write: ['new/deep/x.json', 'way/*/y', '**/z'] },
      { folder: path.join(brain, 'none', 'repo'), read: ['.env'] },
    ];
    const no = {
      ok: false,
      why: 'That has to stay a folder: something closed belongs in it.',
    };
    const all = { ...r, closed };
    for (const asked of ['new', 'NEW/deep', 'way', 'none', 'none/repo', '.'])
      expect(await judge(all, 'write', asked), asked).toEqual(no);
    for (const asked of ['new/a', 'way/a', 'a', 'none/a', 'none/repo/a'])
      expect((await judge(all, 'write', asked)).ok, asked).toBe(true);
    // A file that is there already is in the way: it may be read and may go.
    expect((await judge(all, 'read', 'new')).ok).toBe(true);
    expect((await judge(all, 'remove', 'new')).ok).toBe(true);
  });

  it('closes a place in a link that is a folder of the run too', async () => {
    await fs.mkdir(at('far/keep'), { recursive: true });
    await fs.symlink(at('far'), path.join(brain, 'pub'), 'junction');
    await fs.symlink(
      path.join(brain, 'pub'),
      path.join(brain, 'via'),
      'junction',
    );
    const two: FolderRules = {
      ...r,
      write: [brain, path.join(brain, 'pub')],
      closed: [{ folder: brain, write: ['pub/keep/**', 'pub/*.pem'] }],
    };
    for (const folder of ['pub', 'via', at('far'), path.join(real, 'far')])
      for (const name of ['keep/a', 'x.pem'])
        expect(
          (await judge(two, 'write', path.join(folder, name))).ok,
          `${folder} ${name}`,
        ).toBe(false);
    expect((await judge(two, 'write', 'via/open')).ok).toBe(true);
    expect(
      await judge(two, 'write', path.join(real, 'far', 'keep', 'a')),
    ).toEqual(ONLY_SHELLIE);
  });

  // Windows makes one path of a link's target before it looks at the disk; the others go name by name.
  it.runIf(process.platform !== 'win32')(
    'goes up from where a link leads, as the system does',
    async () => {
      await fs.mkdir(path.join(brain, 'deep/er'), { recursive: true });
      await fs.writeFile(path.join(brain, 'deep/t.md'), 'deep');
      await fs.writeFile(path.join(brain, 'wiki/t.md'), 'wiki');
      await fs.symlink('../deep/er', path.join(brain, 'wiki/er'));
      await fs.symlink('er/../t.md', path.join(brain, 'wiki/up'));
      const link = path.join(brain, 'wiki/up');
      expect(await fs.readFile(link, 'utf8')).toBe('deep');
      expect(await judge(r, 'read', 'wiki/up')).toEqual({
        ok: true,
        file: await fs.realpath(link),
      });
      const closed = [{ folder: brain, read: ['deep/t.md'] }];
      expect((await judge({ ...r, closed }, 'read', 'wiki/up')).ok).toBe(false);
      await fs.symlink('gone/../t.md', path.join(brain, 'wiki/none'));
      expect((await judge(r, 'read', 'wiki/none')).ok).toBe(false);
    },
  );

  it('does not take a closed folder that is not absolute', async () => {
    const closed = [{ folder: 'brain', write: ['**'] }];
    await expect(judge({ ...r, closed }, 'read', 'x')).rejects.toThrow(
      'absolute',
    );
  });
});

/**
 * A disk as Windows shows it: `Z:` is mapped to a share, `C:\\code` is the person's own link to that share, and the
 * share holds links. `contacted` has what was asked of `\\\\evil`: that is what gives the sign-in away.
 */
function windowsDisk(
  links: Record<string, string>,
): Disk & { contacted: string[] } {
  const contacted: string[] = [];
  const files = ['C:\\', '\\\\nas\\code\\work', '\\\\nas\\code\\work\\a.txt'];
  const all: Record<string, string> = { 'C:\\code': '\\\\nas\\code', ...links };
  const missing = () => Object.assign(new Error('none'), { code: 'ENOENT' });
  const long = (file: string) => {
    if (/evil/i.test(file)) contacted.push(file);
    return file
      .replace(/^Z:\\/i, '\\\\nas\\code\\')
      .replace(/^C:\\code\\/i, '\\\\nas\\code\\');
  };
  return {
    contacted,
    isWindows: true,
    path: path.win32,
    realpath: async (file) => {
      let at = long(file);
      for (let i = 0; i < 9; i++)
        for (const [link, to] of Object.entries(all))
          if (at === link || at.startsWith(`${link}\\`))
            at = long(
              path.win32.resolve(path.win32.dirname(link), to) +
                at.slice(link.length),
            );
      if (!files.includes(at)) throw missing();
      return at;
    },
    lstat: async (file) => {
      const at = long(file);
      if (!(at in all) && !files.includes(at)) throw missing();
      return { isSymbolicLink: () => at in all };
    },
    readlink: async (file) => all[long(file)]!,
  };
}

describe('judge on a Windows share', () => {
  const file = '\\\\nas\\code\\work\\a.txt';

  it.each(['Z:\\work', 'C:\\code\\work', '\\\\nas\\code\\work'])(
    'knows the run folder %s by its real path too',
    async (base) => {
      const r: FolderRules = { base, read: [], write: [base] };
      const disk = windowsDisk({});
      for (const asked of ['a.txt', `${base}\\a.txt`, file])
        for (const use of ['read', 'write'] as const)
          expect(await judge(r, use, asked, disk)).toEqual({ ok: true, file });
      expect((await judge(r, 'read', '\\\\nas\\code\\x', disk)).ok).toBe(false);
    },
  );

  it.each([
    ['a link', { away: '\\\\evil\\share' }],
    ['a link with slashes', { away: '//evil/share' }],
    ['a link by a device path', { away: '\\\\?\\UNC\\evil\\share' }],
    [
      'a chain of links',
      { away: 'two', two: '.\\three', three: '\\\\evil\\share' },
    ],
    ['a chain that leaves the folder', { away: 'C:\\two' }],
  ])('never asks the other computer of %s', async (_, links) => {
    const work = '\\\\nas\\code\\work\\';
    const disk = windowsDisk({
      'C:\\two': '\\\\evil\\share',
      ...Object.fromEntries(
        Object.entries(links).map(([name, to]) => [work + name, to]),
      ),
    });
    const r: FolderRules = { base: 'Z:\\work', read: [], write: ['Z:\\work'] };
    for (const asked of ['away', 'away\\s.txt', `${work}away`])
      for (const use of ['read', 'write'] as const)
        expect(await judge(r, use, asked, disk)).toEqual({
          ok: false,
          why: OUTSIDE,
        });
    expect(disk.contacted).toEqual([]);
  });

  it('follows a link that stays inside, and ends on links in a circle', async () => {
    const work = '\\\\nas\\code\\work\\';
    const disk = windowsDisk({ [`${work}near`]: 'a.txt' });
    const r: FolderRules = { base: 'Z:\\work', read: ['Z:\\work'], write: [] };
    expect(await judge(r, 'read', 'near', disk)).toEqual({ ok: true, file });
    const round = windowsDisk({ [`${work}x`]: 'y', [`${work}y`]: 'x' });
    expect((await judge(r, 'read', 'x', round)).ok).toBe(false);
  });
});

describe('closed places on a Windows share', () => {
  const work = '\\\\nas\\code\\work\\';
  const r: FolderRules = {
    base: 'Z:\\work',
    read: ['Z:\\work'],
    write: ['Z:\\work'],
    canRemove: true,
    closed: [{ folder: 'Z:\\work', write: ['sources/**', 'a.txt', '*.md'] }],
  };
  const no = { ok: false, why: 'Only Shellie changes this file.' };

  it.each([
    'A.TXT',
    'Sources\\new.txt',
    'x/../SOURCES/new.txt',
    'Z:\\work\\a.txt',
    `${work}a.txt`,
    'near',
  ])('refuses %s', async (asked) => {
    const disk = windowsDisk({ [`${work}near`]: 'a.txt' });
    for (const use of ['write', 'remove'] as const)
      expect((await judge(r, use, asked, disk)).ok, use).toBe(false);
    expect(await judge(r, 'write', asked, disk)).toEqual(no);
    expect((await judge(r, 'read', 'a.txt', disk)).ok).toBe(true);
  });

  it('refuses a closed name that is a link, by each name of its folder', async () => {
    const open = { ...r, closed: [{ folder: 'Z:\\work', write: ['*.md'] }] };
    const disk = windowsDisk({
      [`${work}x.md`]: 'a.txt',
      [`${work}two`]: 'x.md',
      [`${work}ok`]: 'a.txt',
    });
    for (const base of ['Z:\\work\\', work, ''])
      for (const name of ['x.md', 'two'])
        expect(await judge(open, 'write', base + name, disk)).toEqual(no);
    expect((await judge(open, 'write', 'ok', disk)).ok).toBe(true);
    expect((await judge(open, 'remove', 'ok', disk)).ok).toBe(false);
  });

  it('is quick with the deepest path and many patterns', async () => {
    const deep = `${'a/'.repeat(1990)}a`;
    const closed = Array.from({ length: 5 }, () => ({
      folder: 'Z:\\work',
      read: SECRET_PATHS,
    }));
    const took = [];
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      const j = await judge({ ...r, closed }, 'read', deep, windowsDisk({}));
      took.push(performance.now() - start);
      expect(j.ok).toBe(true);
    }
    // About 25 ms here; it was 12 seconds when each folder on the way was matched by itself.
    expect(Math.min(...took)).toBeLessThan(1000);
    const secret = `${'a/'.repeat(1990)}.env`;
    expect(
      (await judge({ ...r, closed }, 'read', secret, windowsDisk({}))).ok,
    ).toBe(false);
  });

  it('refuses by the long name of a short one', async () => {
    const disk = windowsDisk({});
    const short: Disk = {
      ...disk,
      realpath: (file) => disk.realpath(file.replace(/A~1\.TXT$/, 'a.txt')),
      lstat: (file) => disk.lstat(file.replace(/A~1\.TXT$/, 'a.txt')),
    };
    expect(await judge(r, 'write', 'A~1.TXT', short)).toEqual(no);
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
