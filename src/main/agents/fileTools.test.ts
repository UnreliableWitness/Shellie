import { execFileSync } from 'node:child_process';
import { promises as fs, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codexBotRules } from '../bots/codexBot';
import { fileTools, type ToolAnswer } from './fileTools';
import { realDisk, type FolderRules } from './folderRules';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let root: string;
let work: string;
let out: string;
let rules: FolderRules;

beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'file-tools-'));
  work = path.join(root, 'work');
  out = path.join(root, 'out');
  for (const dir of ['work/src/deep', 'work/.git', 'out', 'outside'])
    await fs.mkdir(path.join(root, dir), { recursive: true });
  await fs.writeFile(path.join(root, 'outside', 's.ts'), 'secret');
  rules = { base: work, read: [work], write: [out], neverWrite: ['.git'] };
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const put = (name: string, data: string | Buffer) =>
  fs.writeFile(path.join(root, name), data);
const get = (name: string) => fs.readFile(path.join(root, name), 'utf8');
const call = (name: string, args: unknown, r = rules): Promise<ToolAnswer> =>
  fileTools(r)
    .find((t) => t.name === name)!
    .call(args);
/** The text of an answer that is no error. */
const text = async (name: string, args: unknown, r = rules) => {
  const a = await call(name, args, r);
  expect(a).toEqual({ text: expect.any(String) });
  return (a as { text: string }).text;
};
const failed = (why: unknown) => ({ text: why, isError: true });

describe('fileTools', () => {
  it('offers writing only where something may be written', () => {
    expect(fileTools(rules).map((t) => t.name)).toEqual([
      'read_file',
      'list_files',
      'search_files',
      'write_file',
      'edit_file',
    ]);
    expect(fileTools({ ...rules, write: [] }).map((t) => t.name)).toEqual([
      'read_file',
      'list_files',
      'search_files',
    ]);
  });

  it.each([true, false])(
    'gives a bot the five tools it had, by name, edit: %s',
    (edit) => {
      const tools = fileTools(codexBotRules(work, out, edit));
      expect(tools.map((t) => t.name)).toEqual([
        'read_file',
        'list_files',
        'search_files',
        'write_file',
        'edit_file',
      ]);
    },
  );

  it('removes only where it is said and something may be written', () => {
    const names = (r: FolderRules) => fileTools(r).map((t) => t.name);
    expect(names({ ...rules, canRemove: true })).toContain('remove_file');
    expect(names({ ...rules, canRemove: true, write: [] })).not.toContain(
      'remove_file',
    );
  });

  it('gives no tools for closed places that would close nothing', () => {
    const closed = [{ folder: work, read: ['/src/**'] }];
    expect(() => fileTools({ ...rules, closed })).toThrow('/src/**');
  });

  it('describes its arguments as a closed JSON schema', () => {
    for (const t of fileTools({ ...rules, canRemove: true })) {
      expect(t.inputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
      });
      expect(t.inputSchema).not.toHaveProperty('$schema');
    }
  });

  it.each([
    ['read_file', {}],
    ['read_file', null],
    ['read_file', { path: 'a.txt', lines: 0 }],
    ['read_file', { path: 'a.txt', lines: 2001 }],
    ['read_file', { path: 'a.txt', from_line: 1.5 }],
    ['list_files', { pattern: 1 }],
    ['search_files', { text: '' }],
    ['search_files', { text: 'a\nb' }],
    ['write_file', { path: 'x.txt' }],
    ['write_file', { path: 'x.txt', content: 'x', more: 1 }],
    ['edit_file', { path: 'x.txt', old_text: '', new_text: 'x' }],
  ])('refuses arguments of %s that do not fit: %j', async (name, args) => {
    const r = { ...rules, base: out };
    expect(await call(name, args, r)).toEqual(
      failed(expect.stringMatching(/^The arguments do not fit/)),
    );
    expect(await fs.readdir(out)).toEqual([]);
  });

  it.each([
    ['read_file', { path: '../outside/s.ts' }],
    ['list_files', { folder: '../outside' }],
    ['write_file', { path: '../outside/s.ts', content: 'x' }],
    ['edit_file', { path: '../outside/s.ts', old_text: 's', new_text: 'x' }],
    ['remove_file', { path: '../outside/s.ts' }],
  ])('refuses %s outside its folders', async (name, args) => {
    expect(await call(name, args, { ...rules, canRemove: true })).toEqual(
      failed('That is outside the folders of this work.'),
    );
    expect(await get('outside/s.ts')).toBe('secret');
  });
});

describe('read_file', () => {
  const lines = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);

  it('gives a small file as it is', async () => {
    await put('work/a.txt', 'one\r\ntwo é\r\n');
    expect(await text('read_file', { path: 'a.txt' })).toBe('one\r\ntwo é\r\n');
    await put('work/empty.txt', '');
    expect(await text('read_file', { path: 'empty.txt' })).toBe(
      'The file is empty.',
    );
  });

  it('gives at most 2,000 lines and says how many there are', async () => {
    await put('work/long.txt', `${lines(1, 9000).join('\n')}\n`);
    expect(await text('read_file', { path: 'long.txt' })).toBe(
      `${lines(1, 2000).join('\n')}\n\nLines 1 to 2000 of 9000.`,
    );
    expect(await text('read_file', { path: 'long.txt', from_line: 8999 })).toBe(
      'line 8999\nline 9000\n\nLines 8999 to 9000 of 9000.',
    );
    expect(
      await text('read_file', { path: 'long.txt', from_line: 2, lines: 1 }),
    ).toBe('line 2\n\nLines 2 to 2 of 9000.');
    expect(
      await call('read_file', { path: 'long.txt', from_line: 9001 }),
    ).toEqual(failed('The file has 9000 lines.'));
  });

  it('gives at most 200,000 characters, in whole lines', async () => {
    const wide = 'é'.repeat(1500);
    await put('work/wide.txt', Array(1000).fill(wide).join('\n'));
    const got = await text('read_file', { path: 'wide.txt' });
    // 133 lines of 1,501 characters fit.
    expect(got).toBe(
      `${Array(133).fill(wide).join('\n')}\n\nLines 1 to 133 of 1000.`,
    );
  });

  it('cuts one line that is longer than an answer', async () => {
    await put('work/min.js', `${'x'.repeat(300_000)}\nend`);
    expect(await text('read_file', { path: 'min.js' })).toBe(
      `${'x'.repeat(200_000)}\n\nLines 1 to 1 of 2. Line 1 is cut at 200000 characters.`,
    );
  });

  it.each([
    ['png', 'image/png', PNG],
    ['jpg', 'image/jpeg', Buffer.from('ffd8ffe000104a464946', 'hex')],
    ['gif', 'image/gif', Buffer.from('GIF89a\0\0')],
    ['webp', 'image/webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 ')],
  ])('gives a %s as a picture', async (ext, mimeType, data) => {
    await put(`work/p.${ext}`, data);
    expect(await call('read_file', { path: `p.${ext}` })).toEqual({
      image: { data: data.toString('base64'), mimeType },
    });
  });

  it('does not give a picture over 5 MB', async () => {
    await put('work/big.png', PNG);
    await fs.truncate(path.join(work, 'big.png'), 5 * 1024 * 1024 + 1);
    expect(await call('read_file', { path: 'big.png' })).toEqual(
      failed('That picture is larger than 5 MB.'),
    );
  });

  it('does not give what is not text', async () => {
    await put('work/a.zip', Buffer.from('504b0304140000000800', 'hex'));
    // Also when it only shows further on.
    await put(
      'work/late.txt',
      Buffer.concat([Buffer.alloc(3_000_000, 'a\n'), Buffer.alloc(1)]),
    );
    for (const p of ['a.zip', 'late.txt'])
      expect(await call('read_file', { path: p })).toEqual(
        failed('That file is not text.'),
      );
  });

  it('answers soon on a text of 200 MB', async () => {
    const part = Buffer.alloc(10 * 1024 * 1024, 'a line of text.\n');
    const file = await fs.open(path.join(work, 'huge.log'), 'w');
    for (let i = 0; i < 20; i++) await file.write(part);
    await file.close();
    const start = Date.now();
    const got = await text('read_file', { path: 'huge.log' });
    expect(Date.now() - start).toBeLessThan(2000);
    expect(got).toMatch(/\n\nLines 1 to 2000 of 13107200\.$/);
  });

  it('says what is wrong without a path of this computer', async () => {
    expect(await call('read_file', { path: 'none.txt' })).toEqual(
      failed('There is no such file or folder.'),
    );
    expect(await call('read_file', { path: 'src' })).toEqual(
      failed('That is a folder, not a file.'),
    );
  });

  it.runIf(process.platform !== 'win32')(
    'does not wait on a pipe',
    async () => {
      execFileSync('mkfifo', [path.join(work, 'pipe')]);
      expect(await call('read_file', { path: 'pipe' })).toEqual(
        failed('That is not an ordinary file.'),
      );
      expect(await text('search_files', { text: 'x' })).toBe('Nothing found.');
    },
  );
});

describe('list_files', () => {
  beforeEach(async () => {
    for (const f of [
      'b.ts',
      'a.ts',
      'a.md',
      'src/c.ts',
      'src/deep/d.tsx',
      '.git/x.ts',
    ])
      await put(`work/${f}`, 'x');
  });

  it('gives sorted paths with /', async () => {
    expect(await text('list_files', { pattern: '**/*.ts' })).toBe(
      'a.ts\nb.ts\nsrc/c.ts',
    );
    expect(await text('list_files', {})).toBe(
      'a.md\na.ts\nb.ts\nsrc/c.ts\nsrc/deep/d.tsx',
    );
    expect(await text('list_files', { pattern: '*.rs' })).toBe('No files.');
  });

  it('starts the pattern in the folder, and gives paths read_file takes', async () => {
    expect(await text('list_files', { folder: 'src', pattern: '*.ts' })).toBe(
      'src/c.ts',
    );
    await put('out/r.md', 'report');
    const found = await text('list_files', { folder: out });
    expect(found).toBe(
      path.join(realpathSync.native(out), 'r.md').split(path.sep).join('/'),
    );
    expect(await text('read_file', { path: found })).toBe('report');
  });

  it('says when there are more than 1,000', async () => {
    await Promise.all(
      Array.from({ length: 1001 }, (_, i) => put(`work/src/deep/${i}.x`, '')),
    );
    const got = (await text('list_files', { pattern: '**/*.x' })).split('\n');
    expect(got).toHaveLength(1002);
    expect(got.slice(-2)).toEqual([
      '',
      'The first 1000 of 1001 files. Ask with a narrower pattern or folder.',
    ]);
  });

  it('does not follow links to folders', async () => {
    await fs.symlink(
      path.join(root, 'outside'),
      path.join(work, 'away'),
      'junction',
    );
    await fs.symlink(work, path.join(work, 'src', 'round'), 'junction');
    expect(await text('list_files', { pattern: '**/*.ts' })).toBe(
      'a.ts\nb.ts\nsrc/c.ts',
    );
    expect(await text('search_files', { text: 'secret' })).toBe(
      'Nothing found.',
    );
  });

  it('stops in a folder with very many links', async () => {
    for (let i = 0; i < 100; i++)
      await fs.symlink(
        path.join(work, 'src'),
        path.join(work, 'src', 'deep', `l${i}`),
        'junction',
      );
    // Each look at the clock is a second later.
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    const stat = vi.spyOn(fs, 'stat');
    try {
      expect(await text('list_files', { folder: 'src/deep' })).toContain(
        'Stopped after 30 seconds',
      );
      expect(stat.mock.calls.length).toBeLessThan(40);
    } finally {
      clock.mockRestore();
      stat.mockRestore();
    }
  });

  it.each(['list_files', 'search_files'])(
    '%s says that the folder cannot be opened',
    async (name) => {
      const readdir = vi
        .spyOn(fs, 'readdir')
        .mockRejectedValue(Object.assign(new Error(work), { code: 'EACCES' }));
      const args = name === 'list_files' ? {} : { text: 'x' };
      try {
        expect(await call(name, args)).toEqual(
          failed(
            'The system does not allow that, or another program holds the file.',
          ),
        );
      } finally {
        readdir.mockRestore();
      }
      expect(await call(name, { ...args, folder: 'a.ts' })).toEqual(
        failed('That is a file, not a folder.'),
      );
    },
  );

  // Elsewhere such a target is an ordinary name, so only the Windows rule leaves the link out.
  it.runIf(process.platform !== 'win32')(
    'leaves out a link to another computer on Windows',
    async () => {
      await put('work/\\\\server\\share', 'secret');
      await fs.symlink('\\\\server\\share', path.join(work, 'away.ts'));
      const tools = fileTools(rules, { ...realDisk, isWindows: true });
      const ask = (name: string, args: object) =>
        tools.find((t) => t.name === name)!.call(args);
      expect(await ask('list_files', { pattern: '*.ts' })).toEqual({
        text: 'a.ts\nb.ts',
      });
      expect(
        await ask('search_files', { text: 'secret', pattern: '*.ts' }),
      ).toEqual({ text: 'Nothing found.' });
    },
  );

  // A link to a file needs rights on Windows.
  it.runIf(process.platform !== 'win32')(
    'leaves out a link to a file outside and keeps one inside',
    async () => {
      await fs.symlink(
        path.join(root, 'outside', 's.ts'),
        path.join(work, 'away.ts'),
      );
      await fs.symlink(path.join(work, 'a.ts'), path.join(work, 'near.ts'));
      await fs.symlink(path.join(work, 'gone'), path.join(work, 'gone.ts'));
      expect(await text('list_files', { pattern: '*.ts' })).toBe(
        'a.ts\nb.ts\nnear.ts',
      );
      expect(await text('search_files', { text: 'secret' })).toBe(
        'Nothing found.',
      );
    },
  );
});

describe('search_files', () => {
  it('gives the path, the line number and the line', async () => {
    await put('work/a.ts', 'no\r\nA.*b here\r\n');
    await put('work/src/b.ts', 'a.*B\naxxb');
    await put('work/.git/c', 'A.*b');
    expect(await text('search_files', { text: 'A.*b' })).toBe(
      'a.ts:2: A.*b here',
    );
    expect(
      await text('search_files', { text: 'A.*b', ignore_case: true }),
    ).toBe('a.ts:2: A.*b here\nsrc/b.ts:1: a.*B');
    expect(
      await text('search_files', {
        text: 'A.*b',
        ignore_case: true,
        pattern: 'src/**',
      }),
    ).toBe('src/b.ts:1: a.*B');
  });

  it('searches another folder of the run', async () => {
    await put('work/src/b.ts', 'find');
    await put('work/b.ts', 'find');
    await put('out/r.md', 'find');
    expect(
      await text('search_files', {
        text: 'find',
        folder: 'src',
        pattern: '*.ts',
      }),
    ).toBe('src/b.ts:1: find');
    const hit = await text('search_files', { text: 'find', folder: out });
    expect(hit).toMatch(/\/out\/r\.md:1: find$/);
    expect(
      await call('search_files', { text: 's', folder: '../outside' }),
    ).toEqual(failed('That is outside the folders of this work.'));
  });

  it('has no text that keeps it busy', async () => {
    for (let i = 0; i < 10; i++)
      await put(`work/${i}.txt`, Buffer.alloc(5 * 1024 * 1024, 'a'));
    const start = Date.now();
    expect(
      await text('search_files', {
        text: `${'a'.repeat(500)}b${'a'.repeat(499)}`,
      }),
    ).toBe('Nothing found.');
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it('gives at most 200 lines, each cut at 400 characters', async () => {
    await put('work/a.txt', `${'x'.repeat(500)}\n`.repeat(201));
    const got = (await text('search_files', { text: 'x' })).split('\n');
    expect(got).toHaveLength(202);
    expect(got[0]).toBe(`a.txt:1: ${'x'.repeat(400)}…`);
    expect(got.at(-1)).toBe(
      'Only the first 200 lines. Ask with a longer text or a narrower pattern.',
    );
  });

  it('skips what is not text, and says when it skipped a large file', async () => {
    await put('work/a.bin', 'find\0');
    await put('work/b.log', 'find');
    await fs.truncate(path.join(work, 'b.log'), 5 * 1024 * 1024 + 1);
    await put('work/c.txt', 'find');
    expect(await text('search_files', { text: 'find' })).toBe(
      'c.txt:1: find\n\nNot searched, larger than 5 MB: 1.',
    );
  });
});

describe('write_file', () => {
  it('makes its folders and replaces a whole file', async () => {
    const p = path.join(out, 'new', 'deep', 'a.md');
    await text('write_file', { path: p, content: 'one' });
    await text('write_file', { path: p, content: 'two é' });
    expect(await get('out/new/deep/a.md')).toBe('two é');
    expect(await fs.readdir(path.dirname(p))).toEqual(['a.md']);
  });

  it('does not write what is closed, a folder, or below a file', async () => {
    const at = (p: string) => ({ path: path.join(out, p), content: 'x' });
    await put('out/file', 'old');
    await fs.mkdir(path.join(out, 'dir'));
    for (const p of ['.git/config', 'dir', 'file/below'])
      expect(await call('write_file', at(p))).toMatchObject({ isError: true });
    expect((await fs.readdir(out)).sort()).toEqual(['dir', 'file']);
    expect(await get('out/file')).toBe('old');
  });

  it('leaves the old file, and nothing else, when writing fails', async () => {
    await put('out/a.md', 'old');
    // The name fits, the temporary one beside it does not.
    const long = `${'n'.repeat(250)}.md`;
    await put(`out/${long}`, 'old');
    expect(
      await call('write_file', { path: path.join(out, long), content: 'new' }),
    ).toEqual(failed(expect.not.stringContaining(root)));
    expect(await get(`out/${long}`)).toBe('old');
    expect(await fs.readdir(out)).toHaveLength(2);
  });

  it('leaves the old file when its rights cannot be kept', async () => {
    await put('out/a.md', 'old');
    const chmod = vi.spyOn(fs, 'chmod').mockRejectedValue(new Error('no'));
    try {
      expect(
        await call('write_file', {
          path: path.join(out, 'a.md'),
          content: 'b',
        }),
      ).toEqual(failed('That did not work.'));
    } finally {
      chmod.mockRestore();
    }
    expect(await get('out/a.md')).toBe('old');
    expect(await fs.readdir(out)).toEqual(['a.md']);
  });

  // Windows has no such bit.
  it.runIf(process.platform !== 'win32')(
    'keeps a script a script',
    async () => {
      await put('out/run.sh', 'a');
      await fs.chmod(path.join(out, 'run.sh'), 0o755);
      await text('write_file', {
        path: path.join(out, 'run.sh'),
        content: 'b',
      });
      expect((await fs.stat(path.join(out, 'run.sh'))).mode & 0o777).toBe(
        0o755,
      );
    },
  );
});

describe('edit_file', () => {
  const edit = (old_text: string, new_text: string) =>
    call('edit_file', { path: path.join(out, 'a.txt'), old_text, new_text });

  it('replaces one exact text', async () => {
    await put('out/a.txt', 'one two three');
    expect(await edit('two', '$& $1')).toEqual({ text: expect.any(String) });
    expect(await get('out/a.txt')).toBe('one $& $1 three');
  });

  it('changes nothing when the text is there never or twice', async () => {
    await put('out/a.txt', 'aaa b');
    expect(await edit('c', 'x')).toEqual(
      failed('old_text is not in the file. Read the file and copy it exactly.'),
    );
    for (const twice of ['a', 'aa'])
      expect(await edit(twice, 'x')).toEqual(
        failed(
          'old_text is in the file more than once. Give more of the text around it.',
        ),
      );
    expect(await get('out/a.txt')).toBe('aaa b');
  });

  it('has no text that keeps it busy', async () => {
    await put('out/a.txt', Buffer.alloc(5 * 1024 * 1024, 'a'));
    const half = 'a'.repeat(16_001);
    const start = Date.now();
    expect(await edit(`${half}b${half}`, 'x')).toMatchObject({ isError: true });
    // The second look, for another place, is held to the same.
    await put('out/a.txt', `${half}b${'a'.repeat(5_000_000)}`);
    expect(await edit(`${half}b${half}`, 'x')).toEqual({ text: 'Changed.' });
    expect(Date.now() - start).toBeLessThan(4000);
  });

  it('keeps CRLF', async () => {
    await put('out/a.txt', 'one\r\ntwo\r\nthree\r\n');
    await edit('one\ntwo', '1\n2\n2b');
    await edit('three', '3\n4');
    expect(await get('out/a.txt')).toBe('1\r\n2\r\n2b\r\n3\r\n4\r\n');
    await put('out/a.txt', 'one\ntwo\n');
    await edit('two', '2\n3');
    expect(await get('out/a.txt')).toBe('one\n2\n3\n');
  });

  it('does not touch a file it would damage', async () => {
    const latin = Buffer.from([0x61, 0xe9, 0x62]);
    await put('out/a.txt', latin);
    expect(await edit('a', 'x')).toEqual(
      failed('That file is not UTF-8 text.'),
    );
    expect(await fs.readFile(path.join(out, 'a.txt'))).toEqual(latin);
    await put('out/a.txt', '\ufeffone');
    await edit('one', 'two');
    expect(await get('out/a.txt')).toBe('\ufefftwo');
  });

  it('does two edits of one file asked at once', async () => {
    await put('out/a.txt', 'one two');
    const tool = fileTools(rules).find((t) => t.name === 'edit_file')!;
    const p = path.join(out, 'a.txt');
    await Promise.all([
      tool.call({ path: p, old_text: 'one', new_text: '1' }),
      tool.call({ path: p, old_text: 'two', new_text: '2' }),
    ]);
    expect(await get('out/a.txt')).toBe('1 2');
  });
});

describe('remove_file', () => {
  const ONLY_SHELLIE = 'Only Shellie changes this file.';
  let brain: FolderRules;
  beforeEach(async () => {
    brain = {
      base: work,
      read: [work],
      write: [work],
      neverWrite: ['.git'],
      canRemove: true,
      closed: [{ folder: work, write: ['sources/**'] }],
    };
    for (const dir of ['wiki', 'sources']) await fs.mkdir(path.join(work, dir));
    await put('work/wiki/a.md', 'a');
    await put('work/wiki/b.md', 'b');
    await put('work/sources/a.md', 's');
    await put('work/.git/config', 'g');
  });
  const remove = (file: string) => call('remove_file', { path: file }, brain);

  it('removes one file and nothing beside it', async () => {
    expect(await remove('wiki/a.md')).toEqual({ text: 'Removed.' });
    expect(await fs.readdir(path.join(work, 'wiki'))).toEqual(['b.md']);
  });

  it.each([
    ['what only Shellie changes', 'sources/a.md', ONLY_SHELLIE],
    ['the closed folder', 'sources', ONLY_SHELLIE],
    [
      'a protected file',
      '.git/config',
      'This file may not be changed: .git is protected.',
    ],
    ['a folder', 'wiki/', 'That is a folder, not a file.'],
    ['what is not there', 'wiki/c.md', 'There is no such file or folder.'],
  ])('does not remove %s', async (_, file, why) => {
    expect(await remove(file)).toEqual(failed(why));
    expect(await get('work/sources/a.md')).toBe('s');
    expect(await get('work/.git/config')).toBe('g');
    expect(await fs.readdir(path.join(work, 'wiki'))).toHaveLength(2);
  });

  // A link to a file needs rights on Windows; one to a folder does not.
  it('does not remove a link, nor what it leads to', async () => {
    await fs.mkdir(path.join(work, 'dir'));
    await fs.symlink(
      path.join(work, 'dir'),
      path.join(work, 'wiki', 'l'),
      'junction',
    );
    expect(await remove('wiki/l')).toEqual(
      failed('That is a link, and only an ordinary file can be removed.'),
    );
    expect(await fs.readdir(path.join(work, 'wiki'))).toContain('l');
    if (process.platform === 'win32') return;
    await fs.symlink('a.md', path.join(work, 'wiki', 'to-a'));
    expect(await remove('wiki/to-a')).toMatchObject({ isError: true });
    expect(await get('work/wiki/to-a')).toBe('a');
  });

  it('does not try again for a run that stopped while another program held the file', async () => {
    const stop = new AbortController();
    const unlink = vi.spyOn(fs, 'unlink').mockImplementation(async () => {
      stop.abort();
      throw Object.assign(new Error('held'), { code: 'EBUSY' });
    });
    try {
      const answer = await fileTools(brain)
        .find((t) => t.name === 'remove_file')!
        .call({ path: 'wiki/a.md' }, stop.signal);
      expect(answer).toEqual(failed('Stopped before it was done.'));
      expect(unlink).toHaveBeenCalledTimes(1);
    } finally {
      unlink.mockRestore();
    }
  });
});

describe('files closed for reading', () => {
  let repo: FolderRules;
  beforeEach(async () => {
    repo = {
      base: work,
      read: [work],
      write: [],
      closed: [{ folder: work, read: ['**/.env', '**/*.pem', 'keys/**'] }],
    };
    for (const dir of ['a', 'keys']) await fs.mkdir(path.join(work, dir));
    for (const name of ['.env', 'a/.env', 'a/x.pem', 'keys/k', 'a/ok.txt'])
      await put(`work/${name}`, 'WORD');
    // By another name, and a link that has a closed name itself.
    await fs.symlink(
      path.join(work, 'keys'),
      path.join(work, 'a', 'l'),
      'junction',
    );
    if (process.platform === 'win32') return;
    await fs.symlink('.env', path.join(work, 'a', 'plain.txt'));
    await fs.symlink('ok.txt', path.join(work, 'a', 'y.pem'));
  });

  it('read_file refuses them', async () => {
    for (const file of ['.env', 'a/.env', 'a/x.pem', 'keys/k', 'a/l/k'])
      expect(await call('read_file', { path: file }, repo), file).toEqual(
        failed('This file may not be read.'),
      );
  });

  it('list_files and search_files leave them out', async () => {
    expect(await text('list_files', {}, repo)).toBe('a/ok.txt');
    expect(await text('list_files', { pattern: '**/.env' }, repo)).toBe(
      'No files.',
    );
    expect(await text('search_files', { text: 'WORD' }, repo)).toBe(
      'a/ok.txt:1: WORD',
    );
    for (const folder of ['keys', 'a/l'])
      for (const [name, args] of [
        ['list_files', { folder }],
        ['search_files', { folder, text: 'WORD' }],
      ] as const)
        expect(await call(name, args, repo)).toEqual(
          failed('This file may not be read.'),
        );
  });

  it('lets other work go on in a folder of very many files', async () => {
    let looked = 0;
    let most = 0;
    const entries = Array.from({ length: 20_000 }, (_, i) => ({
      name: `f${i}.txt`,
      isDirectory: () => false,
      isSymbolicLink: () => false,
      isFile: () => {
        most = Math.max(most, ++looked);
        return true;
      },
    }));
    const readdir = vi
      .spyOn(fs, 'readdir')
      .mockResolvedValueOnce(entries as never);
    let isDone = false;
    const other = (async () => {
      while (!isDone) {
        await new Promise((next) => setImmediate(next));
        looked = 0;
      }
    })();
    try {
      expect(await text('list_files', {}, repo)).toContain('of 20000 files');
    } finally {
      isDone = true;
      readdir.mockRestore();
      await other;
    }
    // Counted, since a slow computer says nothing with its time.
    expect(most).toBeLessThanOrEqual(500);
  });

  it('write_file, edit_file and remove_file refuse them too', async () => {
    const r: FolderRules = { ...repo, write: [work], canRemove: true };
    const no = failed('This file may not be read or changed.');
    for (const [name, args] of [
      ['write_file', { content: 'x' }],
      ['edit_file', { old_text: 'WORD', new_text: 'x' }],
      ['remove_file', {}],
    ] as const)
      expect(await call(name, { path: 'a/.env', ...args }, r)).toEqual(no);
    expect(await get('work/a/.env')).toBe('WORD');
  });
});

describe('what one call may carry', () => {
  it('writes and edits no more than fits one request', async () => {
    const p = path.join(out, 'a.txt');
    const all = 'a'.repeat(1_000_000);
    await text('write_file', { path: p, content: all });
    expect(await call('write_file', { path: p, content: `${all}a` })).toEqual(
      failed(expect.stringContaining('at most 1,000,000 characters')),
    );
    const half = 'b'.repeat(500_000);
    await put('out/a.txt', 'one');
    await text('edit_file', { path: p, old_text: 'one', new_text: half });
    for (const [old_text, new_text] of [
      [`${half}b`, 'x'],
      ['b', `${half}b`],
    ])
      expect(await call('edit_file', { path: p, old_text, new_text })).toEqual(
        failed(expect.stringContaining('at most 500,000 characters')),
      );
    expect(await get('out/a.txt')).toBe(half);
  });

  it('says how much in its description', () => {
    const said = (name: string) =>
      fileTools(rules).find((t) => t.name === name)!.description;
    expect(said('write_file')).toContain('1,000,000 characters');
    expect(said('edit_file')).toContain('500,000 characters');
  });
});

describe('a stopped run', () => {
  const stopped = failed('Stopped before it was done.');
  const tool = (name: string) =>
    fileTools({ ...rules, canRemove: true }).find((t) => t.name === name)!;

  it.each([
    ['remove_file', {}],
    ['write_file', { content: 'new' }],
    ['edit_file', { old_text: 'old', new_text: 'new' }],
  ])('changes nothing with %s', async (name, args) => {
    await put('out/a.txt', 'old');
    const answer = await tool(name).call(
      { path: path.join(out, 'a.txt'), ...args },
      AbortSignal.abort(),
    );
    expect(answer).toEqual(stopped);
    expect(await get('out/a.txt')).toBe('old');
  });

  it.each([
    ['list_files', {}],
    ['search_files', { text: 'x' }],
  ])('ends the walk of %s', async (name, args) => {
    await put('work/src/deep/a.ts', 'x');
    const stop = new AbortController();
    const readdir = fs.readdir;
    const spy = vi.spyOn(fs, 'readdir').mockImplementation(((
      ...a: Parameters<typeof readdir>
    ) => {
      stop.abort();
      return readdir(...a);
    }) as typeof readdir);
    try {
      expect(await tool(name).call(args, stop.signal)).toEqual(stopped);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
