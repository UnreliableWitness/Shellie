import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  copyKept,
  entrySegments,
  keepChosen,
  keptFiles,
  localFilesOf,
  neededLocalFiles,
  removeKept,
} from './localFiles';

const scratch: string[] = [];
afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

let root: string;
let clone: string;
/** `<project>/local/api`: where the files of the clone `<project>/repos/api` are kept. */
let local: string;
/** A folder of the person's own, outside the data folder. */
let mine: string;
let worktree: string;
const posixIt = it.skipIf(process.platform === 'win32');

beforeEach(() => {
  root = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-local-')),
  );
  scratch.push(root);
  const project = path.join(root, 'data', 'workspaces', 'shop');
  clone = path.join(project, 'repos', 'api');
  local = path.join(project, 'local', 'api');
  mine = path.join(root, 'mine');
  worktree = path.join(project, 'tasks', 't', 'api');
  for (const d of [clone, mine, worktree]) mkdirSync(d, { recursive: true });
});

const put = (file: string, text = 'A=1') => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

describe('localFilesOf', () => {
  it('is the project’s local folder for a clone Shellie keeps, null for an own folder', () => {
    expect(localFilesOf({ managed: true, path: clone })).toBe(local);
    expect(localFilesOf({ managed: false, path: clone })).toBeNull();
    // Not where Shellie keeps its clones.
    expect(localFilesOf({ managed: true, path: mine })).toBeNull();
  });
});

describe('entrySegments', () => {
  it('reads an entry on either kind of slash', () => {
    expect(entrySegments('.env')).toEqual(['.env']);
    expect(entrySegments('./conf\\local/')).toEqual(['conf', 'local']);
  });

  it.each([
    '..',
    '../x',
    'a/../b',
    'a/.. /b',
    '/etc/hosts',
    '\\\\server\\x',
    'C:\\x',
    'c:x',
    '.env:stream',
    '',
    '.',
    '.git/config',
    'a\0b',
  ])('refuses %j', (entry) => {
    expect(entrySegments(entry)).toBeNull();
  });
});

describe('keepChosen', () => {
  it('copies a chosen file, for this user only', async () => {
    put(path.join(mine, 'chosen.txt'), 'SECRET=1');
    expect(
      await keepChosen(local, 'conf/.env', path.join(mine, 'chosen.txt')),
    ).toEqual({ ok: true, links: 0 });
    const kept = path.join(local, 'conf', '.env');
    expect(readFileSync(kept, 'utf8')).toBe('SECRET=1');
    if (process.platform !== 'win32') {
      expect(statSync(kept).mode & 0o777).toBe(0o600);
      for (const d of [path.dirname(local), local, path.dirname(kept)])
        expect(statSync(d).mode & 0o777).toBe(0o700);
    }
    expect(await keptFiles(local)).toEqual(['conf/.env']);
  });

  it('copies a chosen folder, whole', async () => {
    put(path.join(mine, 'certs', 'a.pem'));
    put(path.join(mine, 'certs', 'sub', 'b.pem'));
    expect(await keepChosen(local, 'certs/', path.join(mine, 'certs'))).toEqual(
      { ok: true, links: 0 },
    );
    expect(await keptFiles(local)).toEqual(['certs/a.pem', 'certs/sub/b.pem']);
  });

  it.each(['../x', '/etc/x', 'a/../../x'])(
    'never writes the entry %s',
    async (entry) => {
      put(path.join(mine, 'x'));
      const r = await keepChosen(local, entry, path.join(mine, 'x'));
      expect(r.ok).toBe(false);
      expect(existsSync(local)).toBe(false);
      expect(existsSync(path.join(path.dirname(local), 'x'))).toBe(false);
    },
  );

  it('does not overwrite what is kept already', async () => {
    put(path.join(local, '.env'), 'OLD');
    put(path.join(mine, 'x'), 'NEW');
    expect(await keepChosen(local, '.env', path.join(mine, 'x'))).toEqual({
      ok: false,
      reason: '.env is kept already.',
    });
    expect(readFileSync(path.join(local, '.env'), 'utf8')).toBe('OLD');
  });

  it('refuses a folder that holds Shellie’s own local files', async () => {
    const r = await keepChosen(local, 'conf', path.join(root, 'data'));
    expect(r.ok).toBe(false);
    expect(existsSync(local)).toBe(false);
  });

  posixIt('never writes through a link, at any level', async () => {
    const out = path.join(root, 'out');
    mkdirSync(out);
    put(path.join(mine, 'x'));
    // The entry's folder is a link out of the folder.
    mkdirSync(local, { recursive: true });
    symlinkSync(out, path.join(local, 'conf'));
    expect(
      (await keepChosen(local, 'conf/.env', path.join(mine, 'x'))).ok,
    ).toBe(false);
    // The repository's own folder is.
    const web = path.join(path.dirname(local), 'web');
    symlinkSync(out, web);
    expect((await keepChosen(web, '.env', path.join(mine, 'x'))).ok).toBe(
      false,
    );
    expect(existsSync(path.join(out, '.env'))).toBe(false);
  });

  posixIt(
    'leaves links inside a chosen folder out, and says how many',
    async () => {
      put(path.join(root, 'elsewhere'), 'OTHER');
      put(path.join(mine, 'certs', 'a.pem'));
      symlinkSync(
        path.join(root, 'elsewhere'),
        path.join(mine, 'certs', 'link'),
      );
      expect(
        await keepChosen(local, 'certs', path.join(mine, 'certs')),
      ).toEqual({
        ok: true,
        links: 1,
      });
      expect(await keptFiles(local)).toEqual(['certs/a.pem']);
    },
  );
});

describe('copyKept', () => {
  it('copies a kept file and folder into the worktree', async () => {
    put(path.join(local, '.env'), 'KEPT');
    put(path.join(local, 'conf', 'a.json'));
    expect(await copyKept(local, '.env', worktree)).toEqual({
      state: 'copied',
      dest: path.join(worktree, '.env'),
      links: 0,
    });
    expect(readFileSync(path.join(worktree, '.env'), 'utf8')).toBe('KEPT');
    expect((await copyKept(local, 'conf/', worktree)).state).toBe('copied');
    expect(existsSync(path.join(worktree, 'conf', 'a.json'))).toBe(true);
    expect((await copyKept(local, 'gone', worktree)).state).toBe('missing');
    expect((await copyKept(local, '../api/.env', worktree)).state).toBe(
      'outside',
    );
  });

  posixIt('never reads or writes through a link', async () => {
    const out = path.join(root, 'out');
    put(path.join(out, 'secret'), 'OUT');
    mkdirSync(local, { recursive: true });
    symlinkSync(path.join(out, 'secret'), path.join(local, '.env'));
    symlinkSync(out, path.join(local, 'conf'));
    expect((await copyKept(local, '.env', worktree)).state).toBe('link');
    expect((await copyKept(local, 'conf/secret', worktree)).state).toBe('link');
    expect(existsSync(path.join(worktree, '.env'))).toBe(false);
    // The repository has a link where the file would go.
    put(path.join(local, 'real', 'x'), 'KEPT');
    symlinkSync(out, path.join(worktree, 'real'));
    expect((await copyKept(local, 'real/x', worktree)).state).toBe('link');
    expect(existsSync(path.join(out, 'x'))).toBe(false);
    // Inside a copied folder too.
    symlinkSync(path.join(out, 'secret'), path.join(local, 'real', 'link'));
    const other = path.join(root, 'wt2');
    mkdirSync(other);
    expect(await copyKept(local, 'real', other)).toMatchObject({
      state: 'copied',
      links: 1,
    });
    expect(existsSync(path.join(other, 'real', 'link'))).toBe(false);
    expect(await keptFiles(local)).toEqual(['real/x']);
  });
});

describe('neededLocalFiles', () => {
  const repo = () => ({ managed: true, path: clone });

  it('names what is missing, a file or a folder, and what can never be kept, once each', async () => {
    put(path.join(local, '.env'));
    mkdirSync(path.join(clone, 'my.conf'));
    expect(
      await neededLocalFiles(repo(), [
        '.env',
        '.env.local',
        './.env.local',
        'certs',
        'my.conf',
        'x.d/',
        '../up',
      ]),
    ).toEqual([
      { entry: '.env.local', state: 'missing', folder: false },
      { entry: 'certs', state: 'missing', folder: true },
      { entry: 'my.conf', state: 'missing', folder: true },
      { entry: 'x.d/', state: 'missing', folder: true },
      { entry: '../up', state: 'outside', folder: false },
    ]);
  });

  it('asks nothing for an own folder', async () => {
    expect(
      await neededLocalFiles({ managed: false, path: mine }, ['.env']),
    ).toEqual([]);
  });

  posixIt('says when what is kept is a link', async () => {
    mkdirSync(local, { recursive: true });
    symlinkSync(mine, path.join(local, 'conf'));
    expect(await neededLocalFiles(repo(), ['conf'])).toEqual([
      { entry: 'conf', state: 'link', folder: true },
    ]);
  });
});

describe('removeKept', () => {
  it('deletes the repository’s kept files only', async () => {
    put(path.join(local, '.env'));
    const web = path.join(path.dirname(local), 'web', '.env');
    put(web);
    await removeKept(local);
    expect(existsSync(local)).toBe(false);
    expect(existsSync(web)).toBe(true);
    await removeKept(local);
  });
});
