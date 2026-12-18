import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changeFileName,
  installDirName,
  listChangeFiles,
  NewerFormatError,
  parseChangeFileName,
  readMarker,
  writeMarker,
  type SharedFolderInfo,
} from './layout';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'folder-layout-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const sha = 'abcdef0123456789abcdef0123456789abcdef01';
const info: SharedFolderInfo = {
  format: 1,
  id: 'b1',
  name: 'Team',
  organizationUrl: 'https://dev.azure.com/x',
  project: 'P',
  root: sha,
  sharedBy: 'Dries',
  sharedAt: '2026-12-17T10:00:00.000Z',
};
const touch = async (...parts: string[]) => {
  const f = path.join(dir, 'Shellie', ...parts);
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(f, 'x');
};

describe('names', () => {
  it('makes the install folder from person and install id', () => {
    expect(installDirName('Dries Hoebeke', '3f2a9c1e-aaaa')).toBe(
      'dries-hoebeke-3f2a9c',
    );
    expect(installDirName('???', '3f2a9c1e-aaaa')).toBe('shellie-3f2a9c');
  });

  it('round-trips a change file name', () => {
    expect(parseChangeFileName(changeFileName(12, sha, true))).toEqual({
      seq: 12,
      tip: sha.slice(0, 12),
      whole: true,
    });
    expect(changeFileName(3, sha, false)).toBe('000003-abcdef012345.bundle');
    expect(parseChangeFileName(changeFileName(3, sha, false))?.whole).toBe(
      false,
    );
  });

  it.each([
    "000003-aaaaaaaaaaaa-Anna's laptop.bundle",
    '000003-aaaaaaaaaaaa.bundle.tmp',
    '.x.bundle',
    'notes.txt',
  ])('ignores %s', (name) => {
    expect(parseChangeFileName(name)).toBeNull();
  });
});

describe('numbers', () => {
  it('reads nine digits at most, so the next number never prints as 1e+30', () => {
    expect(parseChangeFileName('999999999-aaaaaaaaaaaa.bundle')?.seq).toBe(
      999999999,
    );
    expect(parseChangeFileName('1000000000-aaaaaaaaaaaa.bundle')).toBeNull();
    expect(
      parseChangeFileName(`${'9'.repeat(30)}-aaaaaaaaaaaa.bundle`),
    ).toBeNull();
  });
});

describe('listing', () => {
  it('orders by folder then number and leaves strays out', async () => {
    await touch('zed-111111', '000002-aaaaaaaaaaaa.bundle');
    await touch('anna-222222', '000010-bbbbbbbbbbbb-all.bundle');
    await touch('anna-222222', '000002-cccccccccccc.bundle');
    await touch('anna-222222', 'notes.txt');
    await touch('anna-222222', "000003-aaaaaaaaaaaa-Anna's laptop.bundle");
    await touch('000001-dddddddddddd.bundle');
    await touch('brain.json');
    expect(await listChangeFiles(dir)).toEqual([
      {
        rel: 'anna-222222/000002-cccccccccccc.bundle',
        installDir: 'anna-222222',
        seq: 2,
        tip: 'cccccccccccc',
        whole: false,
      },
      {
        rel: 'anna-222222/000010-bbbbbbbbbbbb-all.bundle',
        installDir: 'anna-222222',
        seq: 10,
        tip: 'bbbbbbbbbbbb',
        whole: true,
      },
      {
        rel: 'zed-111111/000002-aaaaaaaaaaaa.bundle',
        installDir: 'zed-111111',
        seq: 2,
        tip: 'aaaaaaaaaaaa',
        whole: false,
      },
    ]);
  });

  it('lists an install folder that is a link (a cloud folder on Windows reads as one), and leaves hidden ones out', async () => {
    const real = path.join(dir, 'elsewhere', 'bert-333333');
    await mkdir(real, { recursive: true });
    await writeFile(path.join(real, '000001-eeeeeeeeeeee.bundle'), 'x');
    await mkdir(path.join(dir, 'Shellie'), { recursive: true });
    // a junction on Windows needs no rights a test lacks; a link to a folder elsewhere
    await symlink(
      real,
      path.join(dir, 'Shellie', 'bert-333333'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await touch('.hidden-444444', '000001-ffffffffffff.bundle');
    await touch('stray.bundle');
    expect((await listChangeFiles(dir)).map((f) => f.rel)).toEqual([
      'bert-333333/000001-eeeeeeeeeeee.bundle',
    ]);
  });

  it('rejects when the Shellie folder is missing', async () => {
    await expect(listChangeFiles(dir)).rejects.toThrow();
  });
});

describe('marker', () => {
  it('is null when missing and round-trips', async () => {
    expect(await readMarker(dir)).toBeNull();
    await writeMarker(dir, info);
    expect(await readMarker(dir)).toEqual(info);
  });

  it('refuses a second write and keeps the first', async () => {
    await writeMarker(dir, info);
    await expect(
      writeMarker(dir, { ...info, name: 'Other' }),
    ).rejects.toThrow();
    expect((await readMarker(dir))?.name).toBe('Team');
  });

  it('throws NewerFormatError for a newer format', async () => {
    await mkdir(path.join(dir, 'Shellie'));
    await writeFile(
      path.join(dir, 'Shellie', 'brain.json'),
      JSON.stringify({ ...info, format: 2 }),
    );
    await expect(readMarker(dir)).rejects.toBeInstanceOf(NewerFormatError);
  });

  it.each([['2'], [0], [null]])(
    'throws a plain error for an odd format %j',
    async (format) => {
      await mkdir(path.join(dir, 'Shellie'));
      await writeFile(
        path.join(dir, 'Shellie', 'brain.json'),
        JSON.stringify({ ...info, format }),
      );
      const e = await readMarker(dir).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(NewerFormatError);
    },
  );

  it('throws a plain error for broken or wrong-shaped JSON', async () => {
    await mkdir(path.join(dir, 'Shellie'));
    const f = path.join(dir, 'Shellie', 'brain.json');
    await writeFile(f, '{ nope');
    await expect(readMarker(dir)).rejects.toThrow();
    await writeFile(f, JSON.stringify({ format: 1, id: 3 }));
    await expect(readMarker(dir)).rejects.toThrow();
    expect(await readFile(f, 'utf8')).toContain('"id":3');
  });
});
