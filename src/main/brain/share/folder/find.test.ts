import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OneDriveAccount } from '../../../platform/Platform';
import {
  brainFolderName,
  channelFolders,
  findBrainFolders,
  isSynced,
} from './find';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'shellie-find-'));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));
/** Making a symlink needs a privilege on Windows: false (the caller skips) when it is refused. */
const link = (target: string, at: string): boolean => {
  try {
    symlinkSync(target, at);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw e;
  }
};
const mk = (...p: string[]) =>
  mkdirSync(path.join(tmp, ...p), { recursive: true });

describe('brainFolderName', () => {
  it('names the folder after the brain, safe for Windows', () => {
    expect(brainFolderName('Webshop')).toBe('Shellie brain - Webshop');
    expect(brainFolderName('a/b:c?  d. ')).toBe('Shellie brain - a b c d');
  });
});

it('keeps the folder name short', () => {
  const name = `${'a'.repeat(58)}. b${'c'.repeat(100)}`;
  expect(brainFolderName(name)).toBe(`Shellie brain - ${'a'.repeat(58)}`);
  // counted in characters: none is cut in half
  expect(brainFolderName('\u{1F9E0}'.repeat(70))).toBe(
    `Shellie brain - ${'\u{1F9E0}'.repeat(60)}`,
  );
});

describe('channelFolders', () => {
  it('lists the top-level folders of work accounts only', async () => {
    mk('work', 'Team - General');
    mk('work', '.hidden');
    writeFileSync(path.join(tmp, 'work', 'file.txt'), 'x');
    mk('me', 'Documents');
    const accounts: OneDriveAccount[] = [
      { kind: 'work', name: 'Contoso', root: path.join(tmp, 'work') },
      { kind: 'personal', name: 'Personal', root: path.join(tmp, 'me') },
    ];
    expect(await channelFolders(accounts)).toEqual([
      {
        name: 'Team - General',
        path: path.join(tmp, 'work', 'Team - General'),
        account: 'Contoso',
      },
    ]);
  });
  it('lists a library as a channel folder of the folder it is in', async () => {
    mk('Contoso', 'Webshop - General', 'Docs');
    const at = path.join(tmp, 'Contoso', 'Webshop - General');
    const library = { name: 'Webshop - General', path: at };
    expect(await channelFolders([], [library])).toEqual([
      { ...library, account: 'Contoso' },
    ]);
    expect(isSynced(path.join(at, 'Docs'), [], [library])).toBe(true);
    expect(isSynced(path.join(tmp, 'Contoso'), [], [library])).toBe(false);
  });
  it('skips an account whose folder is missing', async () => {
    expect(
      await channelFolders([
        { kind: 'work', name: 'X', root: path.join(tmp, 'gone') },
      ]),
    ).toEqual([]);
  });
});

describe('findBrainFolders', () => {
  it('finds a brain folder two levels down, not a file or a fourth level', async () => {
    mk('r', 'Team', 'Shellie brain - Webshop');
    writeFileSync(
      path.join(tmp, 'r', 'Team', 'Shellie brain - Webshop (1).txt'),
      'x',
    );
    mk('r', 'a', 'b', 'c', 'Shellie brain - Deep');
    expect(await findBrainFolders([path.join(tmp, 'r')])).toEqual([
      {
        path: path.join(tmp, 'r', 'Team', 'Shellie brain - Webshop'),
        name: 'Webshop',
      },
    ]);
  });
  it('finds a brain folder on the third level', async () => {
    mk('r', 'a', 'b', 'Shellie brain - Three');
    expect(
      (await findBrainFolders([path.join(tmp, 'r')])).map((f) => f.name),
    ).toEqual(['Three']);
  });
  it('skips a root that cannot be listed', async () => {
    expect(await findBrainFolders([path.join(tmp, 'gone')])).toEqual([]);
  });
  it('visits at most 2000 folders per root', async () => {
    for (let i = 0; i < 2100; i++) mk('r', `Shellie brain - ${i}`);
    expect(await findBrainFolders([path.join(tmp, 'r')])).toHaveLength(2000);
  });
});

describe('listing trouble', () => {
  it('skips an entry that cannot be told, keeping the others', async (ctx) => {
    mk('r', 'ok', 'Shellie brain - A');
    if (!link('loop', path.join(tmp, 'r', 'loop'))) return ctx.skip(); // ELOOP on stat
    expect(
      (await findBrainFolders([path.join(tmp, 'r')])).map((f) => f.name),
    ).toEqual(['A']);
  });
});

describe('isSynced', () => {
  it('treats a folder named ..foo as inside the root', () => {
    mk('root', '..foo');
    expect(
      isSynced(path.join(tmp, 'root', '..foo'), [
        { kind: 'work', name: 'X', root: path.join(tmp, 'root') },
      ]),
    ).toBe(true);
  });
  it('is true inside a root reached through a symlink, false outside', (ctx) => {
    mk('real', 'Team');
    mk('other');
    if (!link(path.join(tmp, 'real'), path.join(tmp, 'link')))
      return ctx.skip();
    const accounts: OneDriveAccount[] = [
      { kind: 'work', name: 'X', root: path.join(tmp, 'real') },
    ];
    expect(isSynced(path.join(tmp, 'link', 'Team'), accounts)).toBe(true);
    expect(isSynced(path.join(tmp, 'real'), accounts)).toBe(true);
    expect(isSynced(path.join(tmp, 'other'), accounts)).toBe(false);
  });
});
