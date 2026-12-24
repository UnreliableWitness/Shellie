import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { realFolders } from './realFolders';

describe('realFolders', () => {
  it('resolves a folder through a link, and one that is gone through its nearest parent', async () => {
    const root = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'real-')),
    );
    const there = path.join(root, 'there');
    mkdirSync(there);
    const link = path.join(root, 'link');
    symlinkSync(there, link, 'junction');
    const real = realFolders();
    expect(await real(link)).toEqual({
      real: there,
      state: 'exists',
      nearest: there,
    });
    expect(await real(path.join(link, 'gone', 'src'))).toEqual({
      real: path.join(there, 'gone', 'src'),
      state: 'gone',
      nearest: there,
    });
  });

  it('asks a drive that cannot be reached once, and keeps the spelling of its folders', async () => {
    const stat = vi.spyOn(fsp, 'stat').mockRejectedValue(new Error('timeout'));
    const realpath = vi.spyOn(fsp, 'realpath');
    try {
      const real = realFolders(path.win32);
      const found = await Promise.all(
        ['Z:\\a\\b', 'Z:\\a\\c', 'Z:\\a\\b'].map(real),
      );
      expect(found.map((f) => f.real)).toEqual([
        'Z:\\a\\b',
        'Z:\\a\\c',
        'Z:\\a\\b',
      ]);
      expect(found.map((f) => f.state)).toEqual(Array(3).fill('unknown'));
      expect(stat).toHaveBeenCalledTimes(1);
      expect(realpath).not.toHaveBeenCalled();
    } finally {
      stat.mockRestore();
      realpath.mockRestore();
    }
  });

  it('does not call a folder gone when what is above it may not be read', async () => {
    const closed = path.join(os.tmpdir(), 'closed');
    const realpath = vi.spyOn(fsp, 'realpath').mockImplementation((async (
      f: string,
    ) => {
      throw Object.assign(new Error('no'), {
        code: f === closed ? 'EACCES' : 'ENOENT',
      });
    }) as typeof fsp.realpath);
    try {
      expect(await realFolders()(path.join(closed, 'x'))).toMatchObject({
        state: 'unknown',
        nearest: null,
      });
    } finally {
      realpath.mockRestore();
    }
  });

  it('does not call a folder gone that may not be read', async () => {
    const realpath = vi
      .spyOn(fsp, 'realpath')
      .mockRejectedValue(Object.assign(new Error('no'), { code: 'EACCES' }));
    try {
      const folder = path.join(os.tmpdir(), 'closed');
      expect(await realFolders()(folder)).toEqual({
        real: folder,
        state: 'unknown',
        nearest: null,
      });
    } finally {
      realpath.mockRestore();
    }
  });
});
