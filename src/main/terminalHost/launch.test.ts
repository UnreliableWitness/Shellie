import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Platform } from '../platform/Platform';
import { hostFiles } from './endpoint';
import {
  copiesInUse,
  ensureHostCopy,
  hostLauncher,
  removeOldCopies,
  removeStaleFiles,
} from './launch';

const dirs: string[] = [];
/** The host's folder in a user data folder, as `terminalHostRoot` gives it on macOS. */
const hostDir = (userData: string) => path.join(userData, 'terminal-host');
function tmp() {
  const d = mkdtempSync(path.join(os.tmpdir(), 'shellie-launch-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A source folder with a node binary, the entry and a node-pty file. */
function source() {
  const src = tmp();
  writeFileSync(path.join(src, 'node'), 'binary', { mode: 0o755 });
  writeFileSync(path.join(src, 'terminalHost.cjs'), 'entry');
  mkdirSync(path.join(src, 'pty', 'lib'), { recursive: true });
  writeFileSync(path.join(src, 'pty', 'lib', 'index.js'), 'pty');
  return {
    src,
    files: [
      { from: path.join(src, 'node'), to: 'node' },
      { from: path.join(src, 'terminalHost.cjs'), to: 'terminalHost.cjs' },
      {
        from: path.join(src, 'pty', 'lib', 'index.js'),
        to: 'node_modules/node-pty/lib/index.js',
      },
    ],
  };
}

describe('ensureHostCopy', () => {
  it('ensureHostCopy copies once per content hash and reuses it', async () => {
    const userData = tmp();
    const { src, files } = source();
    const dir = await ensureHostCopy({ root: hostDir(userData), files });
    expect(path.dirname(dir)).toBe(path.join(userData, 'terminal-host'));
    expect(path.basename(dir)).toMatch(/^runtime-[0-9a-f]{16}$/);
    expect(readFileSync(path.join(dir, 'terminalHost.cjs'), 'utf8')).toBe(
      'entry',
    );
    expect(
      readFileSync(
        path.join(dir, 'node_modules', 'node-pty', 'lib', 'index.js'),
        'utf8',
      ),
    ).toBe('pty');
    if (process.platform !== 'win32')
      expect(statSync(path.join(dir, 'node')).mode & 0o777).toBe(0o755);

    // Same content: the same folder, not copied again (a marker left in it survives).
    writeFileSync(path.join(dir, 'marker'), '');
    expect(await ensureHostCopy({ root: hostDir(userData), files })).toBe(dir);
    expect(existsSync(path.join(dir, 'marker'))).toBe(true);

    // New content: a new folder next to it.
    writeFileSync(path.join(src, 'terminalHost.cjs'), 'entry 2');
    const next = await ensureHostCopy({ root: hostDir(userData), files });
    expect(next).not.toBe(dir);
    expect(readFileSync(path.join(next, 'terminalHost.cjs'), 'utf8')).toBe(
      'entry 2',
    );
  });

  it('a half copy (tmp dir) is never returned', async () => {
    const userData = tmp();
    const { files } = source();
    // A copy that fails half way (a file where a folder must go) leaves nothing behind, not even its temp folder.
    await expect(
      ensureHostCopy({
        root: hostDir(userData),
        files: [
          ...files,
          { from: files[1].from, to: 'zz' },
          { from: files[1].from, to: 'zz/after' },
        ],
      }),
    ).rejects.toThrow();
    const root = path.join(userData, 'terminal-host');
    expect(readdirSync(root)).toEqual([]);

    // A tmp folder left by a crashed copy is not taken for the copy.
    const dir = await ensureHostCopy({ root: hostDir(userData), files });
    rmSync(dir, { recursive: true });
    mkdirSync(`${dir}.tmp-abc`);
    const again = await ensureHostCopy({ root: hostDir(userData), files });
    expect(again).toBe(dir);
    expect(readFileSync(path.join(again, 'terminalHost.cjs'), 'utf8')).toBe(
      'entry',
    );
  });
});

describe('removeOldCopies', () => {
  it('removeOldCopies keeps the current and in-use copies', async () => {
    const userData = tmp();
    const root = path.join(userData, 'terminal-host');
    const names = [
      'runtime-aaaaaaaaaaaaaaaa',
      'runtime-bbbbbbbbbbbbbbbb',
      'runtime-cccccccccccccccc',
      'runtime-dddddddddddddddd.tmp-1234',
      'runtime-eeeeeeeeeeeeeeee.tmp-5678',
      'trash-12345678',
    ];
    for (const n of names) mkdirSync(path.join(root, n), { recursive: true });
    // A temp copy older than an hour was left by a crash; a younger one may be a copy in progress.
    const twoHoursAgo = (Date.now() - 2 * 3600_000) / 1000;
    utimesSync(path.join(root, names[4]), twoHoursAgo, twoHoursAgo);
    const others = ['v1.sock', 'v1.token', 'v1.pid', 'host.log'];
    for (const n of others) writeFileSync(path.join(root, n), '');
    mkdirSync(path.join(root, 'otlp-spool'));

    const keep = path.join(root, names[0]);
    const used = path.join(root, names[1]);
    await removeOldCopies(hostDir(userData), keep, (d) => d === used);

    expect(readdirSync(root).sort()).toEqual(
      [names[0], names[1], names[3], ...others, 'otlp-spool'].sort(),
    );
  });

  it('a .tmp- folder is not treated as a copy', async () => {
    const userData = tmp();
    const root = path.join(userData, 'terminal-host');
    const copy = path.join(root, 'runtime-aaaaaaaaaaaaaaaa');
    const inProgress = `${copy}.tmp-1234`;
    mkdirSync(copy, { recursive: true });
    mkdirSync(inProgress);
    // Neither kept nor in use: the copy goes, the temp folder is left because it is no copy (and young).
    await removeOldCopies(hostDir(userData), '', () => false);
    expect(existsSync(inProgress)).toBe(true);
    expect(existsSync(copy)).toBe(false);
  });

  it('copiesInUse names the copies of live hosts only', async () => {
    const userData = tmp();
    const root = path.join(userData, 'terminal-host');
    mkdirSync(root);
    const live = path.join(root, 'runtime-aaaaaaaaaaaaaaaa');
    const dead = path.join(root, 'runtime-bbbbbbbbbbbbbbbb');
    writeFileSync(path.join(root, 'v1.pid'), `100\n${live}`);
    writeFileSync(path.join(root, 'v1-dev.pid'), `200\n${dead}`);
    writeFileSync(path.join(root, 'v2.pid'), '100');
    const used = await copiesInUse(hostDir(userData), (pid) => pid === 100);
    expect([...used]).toEqual([live]);
  });

  it('keeps a copy named in a live pid file and removes one whose host is dead', async () => {
    const userData = tmp();
    const root = path.join(userData, 'terminal-host');
    const live = path.join(root, 'runtime-aaaaaaaaaaaaaaaa');
    const dead = path.join(root, 'runtime-bbbbbbbbbbbbbbbb');
    const current = path.join(root, 'runtime-cccccccccccccccc');
    for (const d of [live, dead, current]) mkdirSync(d, { recursive: true });
    writeFileSync(path.join(root, 'v1.pid'), `100\n${live}`);
    writeFileSync(path.join(root, 'v1-dev.pid'), `200\n${dead}`);
    const used = await copiesInUse(hostDir(userData), (pid) => pid === 100);
    await removeOldCopies(hostDir(userData), current, (d) => used.has(d));
    expect(existsSync(live)).toBe(true);
    expect(existsSync(current)).toBe(true);
    expect(existsSync(dead)).toBe(false);
  });

  it('does nothing when there is no terminal-host folder', async () => {
    await expect(
      removeOldCopies(tmp(), '/nowhere', () => false),
    ).resolves.toBeUndefined();
  });
});

describe('removeStaleFiles', () => {
  it("removeStaleFiles removes files of a dead pid and keeps a live one's", async () => {
    const userData = tmp();
    const files = hostFiles(userData, {
      version: 1,
      dev: false,
      platform: 'darwin',
    });
    const write = () => {
      mkdirSync(files.dir, { recursive: true });
      writeFileSync(files.address, '');
      writeFileSync(files.token, 't');
      writeFileSync(files.pid, '4242\n/rt/runtime-x');
    };
    write();
    await removeStaleFiles(files, (pid) => pid === 4242);
    for (const f of [files.address, files.token, files.pid])
      expect(existsSync(f)).toBe(true);

    await removeStaleFiles(files, () => false);
    for (const f of [files.address, files.token, files.pid])
      expect(existsSync(f)).toBe(false);
  });

  it('leaves the files alone when there is no pid file', async () => {
    const files = hostFiles(tmp(), {
      version: 1,
      dev: false,
      platform: 'darwin',
    });
    mkdirSync(files.dir, { recursive: true });
    writeFileSync(files.token, 't');
    await removeStaleFiles(files, () => false);
    expect(existsSync(files.token)).toBe(true);
  });
});

describe('hostLauncher', () => {
  type Spawned = {
    file: string;
    args: string[];
    o: { cwd: string; env: Record<string, string> };
  };
  const fakePlatform = (spawned: Spawned[], fail = false) =>
    ({
      spawnDetached: (file: string, args: string[], o: Spawned['o']) => {
        if (fail) throw new Error('spawn failed');
        spawned.push({ file, args, o });
      },
    }) as unknown as Platform;

  /** A packaged app's resources: the Node binary, the host entry and node-pty. */
  const packagedApp = () => {
    const resourcesPath = tmp();
    const appDir = path.join(resourcesPath, 'app.asar');
    const userData = tmp();
    const node = process.platform === 'win32' ? 'node.exe' : 'node';
    mkdirSync(path.join(resourcesPath, 'terminal-host-runtime'));
    writeFileSync(
      path.join(resourcesPath, 'terminal-host-runtime', node),
      'n',
      {
        mode: 0o755,
      },
    );
    mkdirSync(path.join(appDir, '.vite', 'build'), { recursive: true });
    writeFileSync(path.join(appDir, '.vite', 'build', 'terminalHost.cjs'), 'e');
    const pty = path.join(
      resourcesPath,
      'app.asar.unpacked',
      'node_modules',
      'node-pty',
    );
    mkdirSync(path.join(pty, 'build', 'Release'), { recursive: true });
    writeFileSync(path.join(pty, 'package.json'), '{}');
    writeFileSync(path.join(pty, 'build', 'Release', 'spawn-helper'), 'h', {
      mode: 0o755,
    });

    return { resourcesPath, appDir, userData, node };
  };

  it('runs the bundled entry with Electron as Node in dev, from the repo', async () => {
    const spawned: Spawned[] = [];
    const appDir = tmp();
    const userData = tmp();
    await hostLauncher({
      platform: fakePlatform(spawned),
      packaged: false,
      resourcesPath: '/unused',
      appDir,
      userData,
      hostDir: hostDir(userData),
    })();
    expect(spawned).toHaveLength(1);
    expect(spawned[0].file).toBe(process.execPath);
    expect(spawned[0].args).toEqual([
      path.join(appDir, '.vite', 'build', 'terminalHost.cjs'),
      '--user-data',
      userData,
      '--host-dir',
      hostDir(userData),
      '--version',
      '1',
      '--dev',
    ]);
    expect(spawned[0].o.env.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(spawned[0].o.env.PATH).toBe(process.env.PATH);
  });

  it('starts the host without NODE_OPTIONS or NODE_PATH from main', async () => {
    const saved = {
      NODE_OPTIONS: process.env.NODE_OPTIONS,
      NODE_PATH: process.env.NODE_PATH,
    };
    process.env.NODE_OPTIONS = '--require /tmp/evil.js';
    process.env.NODE_PATH = '/tmp/mods';
    try {
      const spawned: Spawned[] = [];
      const { resourcesPath, appDir, userData } = packagedApp();
      await hostLauncher({
        platform: fakePlatform(spawned),
        packaged: true,
        resourcesPath,
        appDir,
        userData,
        hostDir: hostDir(userData),
      })();
      await hostLauncher({
        platform: fakePlatform(spawned),
        packaged: false,
        resourcesPath,
        appDir,
        userData,
        hostDir: hostDir(userData),
      })();
      expect(spawned).toHaveLength(2);
      for (const s of spawned) {
        expect(s.o.env).not.toHaveProperty('NODE_OPTIONS');
        expect(s.o.env).not.toHaveProperty('NODE_PATH');
        expect(s.o.env.PATH).toBe(process.env.PATH);
      }
    } finally {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  });

  it('copies the runtime when packaged and runs it from the copy', async () => {
    const spawned: Spawned[] = [];
    const { resourcesPath, appDir, userData, node } = packagedApp();
    // Apart from user data, as on Windows (local app data).
    const host = tmp();
    await hostLauncher({
      platform: fakePlatform(spawned),
      packaged: true,
      resourcesPath,
      appDir,
      userData,
      hostDir: host,
    })();
    expect(spawned).toHaveLength(1);
    const copy = path.dirname(spawned[0].file);
    expect(path.dirname(copy)).toBe(host);
    expect(path.basename(copy)).toMatch(/^runtime-[0-9a-f]{16}$/);
    expect(spawned[0].file).toBe(path.join(copy, node));
    expect(spawned[0].args).toEqual([
      path.join(copy, 'terminalHost.cjs'),
      '--user-data',
      userData,
      '--host-dir',
      host,
      '--version',
      '1',
    ]);
    expect(spawned[0].o.cwd).toBe(copy);
    expect(spawned[0].o.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    const helper = path.join(
      copy,
      'node_modules',
      'node-pty',
      'build',
      'Release',
      'spawn-helper',
    );
    expect(readFileSync(helper, 'utf8')).toBe('h');
    if (process.platform !== 'win32')
      expect(statSync(helper).mode & 0o777).toBe(0o755);
    expect(
      existsSync(path.join(copy, 'node_modules', 'node-pty', 'package.json')),
    ).toBe(true);
  });

  it('currentCopyDir names the copy a launch runs from without copying, and removeOldCopies keeps it', async () => {
    const spawned: Spawned[] = [];
    const { resourcesPath, appDir, userData } = packagedApp();
    const launch = hostLauncher({
      platform: fakePlatform(spawned),
      packaged: true,
      resourcesPath,
      appDir,
      userData,
      hostDir: hostDir(userData),
    });
    const current = await launch.currentCopyDir();
    expect(current).not.toBeNull();
    expect(existsSync(current!)).toBe(false);
    await launch();
    expect(path.dirname(spawned[0].file)).toBe(current);
    await removeOldCopies(hostDir(userData), current!, () => false);
    expect(existsSync(current!)).toBe(true);
  });

  it('hashes the runtime once per process: currentCopyDir and the launch share it', async () => {
    const spawned: Spawned[] = [];
    const { resourcesPath, appDir, userData } = packagedApp();
    const launch = hostLauncher({
      platform: fakePlatform(spawned),
      packaged: true,
      resourcesPath,
      appDir,
      userData,
      hostDir: hostDir(userData),
    });
    const current = await launch.currentCopyDir();
    // Not hashed again: a change to the sources after the first hash does not move the copy.
    writeFileSync(path.join(appDir, '.vite', 'build', 'terminalHost.cjs'), 'x');
    expect(await launch.currentCopyDir()).toBe(current);
    await launch();
    expect(path.dirname(spawned[0].file)).toBe(current);
  });

  it('currentCopyDir is null in dev and without a runtime', async () => {
    const o = {
      platform: fakePlatform([]),
      resourcesPath: tmp(),
      appDir: tmp(),
      userData: tmp(),
      hostDir: tmp(),
    };
    expect(
      await hostLauncher({ ...o, packaged: false }).currentCopyDir(),
    ).toBeNull();
    expect(
      await hostLauncher({ ...o, packaged: true }).currentCopyDir(),
    ).toBeNull();
  });

  it("rejects with code 'noRuntime' when the node binary is missing", async () => {
    const spawned: Spawned[] = [];
    await expect(
      hostLauncher({
        platform: fakePlatform(spawned),
        packaged: true,
        resourcesPath: tmp(),
        appDir: tmp(),
        userData: tmp(),
        hostDir: tmp(),
      })(),
    ).rejects.toMatchObject({ code: 'noRuntime' });
    expect(spawned).toEqual([]);
  });

  it("rejects with code 'spawnFailed' when the spawn throws", async () => {
    await expect(
      hostLauncher({
        platform: fakePlatform([], true),
        packaged: false,
        resourcesPath: '/unused',
        appDir: tmp(),
        userData: tmp(),
        hostDir: tmp(),
      })(),
    ).rejects.toMatchObject({ code: 'spawnFailed' });
  });
});
