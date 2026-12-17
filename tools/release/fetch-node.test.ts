import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkArchive, nodeArchive } from './fetch-node.mjs';

describe('fetch-node', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('picks the darwin-arm64 and win-x64 archive names and refuses a checksum mismatch', async () => {
    const mac = nodeArchive('darwin', 'arm64');
    expect(mac.name).toMatch(/^node-v22\.\d+\.\d+-darwin-arm64\.tar\.gz$/);
    expect(mac.binary).toMatch(/^node-v22\.\d+\.\d+-darwin-arm64\/bin\/node$/);
    expect(mac.out).toBe('node');
    expect(mac.marker).toBe(`.${mac.name.replace(/\.tar\.gz$/, '')}`);
    expect(mac.sha256).toMatch(/^[0-9a-f]{64}$/);

    const win = nodeArchive('win32', 'x64');
    expect(win.name).toMatch(/^node-v22\.\d+\.\d+-win-x64\.zip$/);
    expect(win.binary).toMatch(/^node-v22\.\d+\.\d+-win-x64\/node\.exe$/);
    expect(win.out).toBe('node.exe');
    expect(win.marker).not.toBe(mac.marker);
    expect(win.sha256).not.toBe(mac.sha256);

    expect(() => nodeArchive('linux', 'x64')).toThrow(/no pinned Node/);

    dir = mkdtempSync(path.join(os.tmpdir(), 'fetch-node-'));
    const file = path.join(dir, mac.name);
    writeFileSync(file, 'not the real archive');
    await expect(checkArchive(file, mac.sha256)).rejects.toThrow(
      /checksum mismatch/,
    );
    // The SHA-256 of 'not the real archive'.
    await expect(
      checkArchive(
        file,
        '1f7fe4923a566fc06dcd93a876d90d02a1c7dbfa3ce39d3dda227e9cd47fc64b',
      ),
    ).resolves.toBeUndefined();
  });
});
