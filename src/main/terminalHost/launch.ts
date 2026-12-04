import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type { Platform } from '../platform/Platform';
import type { hostFiles } from './endpoint';
import { TERMINAL_HOST_VERSION } from './protocol';

type HostFiles = ReturnType<typeof hostFiles>;

/** One file of the runtime copy: an absolute source (may be inside the app's asar) and its place in the copy. */
export type CopyFile = { from: string; to: string };

const COPY_NAME = /^runtime-[0-9a-f]{16}/;

/**
 * Copies the host's runtime out of the app bundle, so an update that replaces the bundle cannot pull it from under a
 * running host. The folder is named after a hash of the content: the same build reuses its copy, a new build gets
 * its own. The copy is made under a temp name and renamed, so a copy cut short is never taken for a whole one.
 * File modes are kept (node, spawn-helper must stay executable).
 */
export async function ensureHostCopy(o: {
  userData: string;
  files: CopyFile[];
}): Promise<string> {
  const files = [...o.files].sort((a, b) => (a.to < b.to ? -1 : 1));
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f.to).update('\0');
    hash.update(await readFile(f.from)).update('\0');
  }
  const root = path.join(o.userData, 'terminal-host');
  const dir = path.join(root, `runtime-${hash.digest('hex').slice(0, 16)}`);
  if (existsSync(dir)) return dir;

  const tmp = `${dir}.tmp-${randomBytes(4).toString('hex')}`;
  try {
    for (const f of files) {
      const dest = path.join(tmp, f.to);
      await mkdir(path.dirname(dest), { recursive: true });
      const mode = (await stat(f.from)).mode & 0o777;
      await writeFile(dest, await readFile(f.from));
      await chmod(dest, mode);
    }
    await rename(tmp, dir);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    // Another app instance finished the same copy first.
    if (existsSync(dir)) return dir;
    throw e;
  }
  return dir;
}

/**
 * Removes runtime copies (and temp copies left by a crash) other than `keep` and those a running host uses. Only the
 * `runtime-*` folders: the socket, token, pid, spool and log stay. A copy that cannot be removed (a file in use on
 * Windows) is left for next time.
 */
export async function removeOldCopies(
  userData: string,
  keep: string,
  inUse: (dir: string) => boolean,
): Promise<void> {
  const root = path.join(userData, 'terminal-host');
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!COPY_NAME.test(name)) continue;
    const dir = path.join(root, name);
    if (dir === keep || inUse(dir)) continue;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Removes the socket, token and pid files of a host that died without cleaning up, so the next host starts clean.
 * Without a pid file nothing is known (a host may be starting): nothing is removed.
 */
export async function removeStaleFiles(
  files: HostFiles,
  alive: (pid: number) => boolean,
): Promise<void> {
  let pid: number;
  try {
    pid = Number((await readFile(files.pid, 'utf8')).trim());
  } catch {
    return;
  }
  if (Number.isInteger(pid) && pid > 0 && alive(pid)) return;
  // A Windows pipe is no file: it goes with its host.
  const stale = [files.token, files.pid];
  if (!files.address.startsWith('\\\\.\\pipe\\')) stale.push(files.address);
  for (const f of stale) await rm(f, { force: true }).catch(() => {});
}

/** Every file under `dir`, as copy entries under `to`. */
async function tree(dir: string, to: string): Promise<CopyFile[]> {
  const out: CopyFile[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const from = path.join(dir, e.name);
    const dest = path.posix.join(to, e.name);
    if (e.isDirectory()) out.push(...(await tree(from, dest)));
    else if (e.isFile()) out.push({ from, to: dest });
  }
  return out;
}

function launchError(code: 'noRuntime' | 'spawnFailed', cause: unknown) {
  return Object.assign(
    new Error(
      `terminal host ${code}: ${String((cause as Error)?.message ?? cause)}`,
    ),
    { code },
  );
}

/** Main's environment as strings, for the host (terminals get their own environment from each spawn). */
function stringEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  return { ...env, ...extra };
}

/**
 * The `launch` for `TerminalHostClient`: starts a detached terminal host. Packaged, it runs the bundled Node binary
 * from a runtime copy in user data; in dev, Electron as Node runs the built entry with node-pty from the repo. Never
 * throws: rejects with `code` 'noRuntime' (no Node binary, or the copy failed) or 'spawnFailed'.
 */
export function hostLauncher(o: {
  platform: Platform;
  packaged: boolean;
  resourcesPath: string;
  appDir: string;
  userData: string;
  dev: boolean;
}): () => Promise<void> {
  const hostArgs = (entry: string) => [
    entry,
    '--user-data',
    o.userData,
    '--version',
    String(TERMINAL_HOST_VERSION),
    ...(o.dev ? ['--dev'] : []),
  ];
  const spawn = (
    file: string,
    args: string[],
    cwd: string,
    env: Record<string, string>,
  ) => {
    try {
      o.platform.spawnDetached(file, args, { cwd, env });
    } catch (e) {
      throw launchError('spawnFailed', e);
    }
  };

  return async () => {
    if (!o.packaged) {
      const entry = path.join(o.appDir, '.vite', 'build', 'terminalHost.cjs');
      spawn(
        process.execPath,
        hostArgs(entry),
        o.appDir,
        stringEnv({ ELECTRON_RUN_AS_NODE: '1' }),
      );
      return;
    }
    const node = process.platform === 'win32' ? 'node.exe' : 'node';
    const nodeFrom = path.join(o.resourcesPath, 'terminal-host-runtime', node);
    if (!existsSync(nodeFrom))
      throw launchError('noRuntime', `${node} is missing`);
    let copy: string;
    try {
      copy = await ensureHostCopy({
        userData: o.userData,
        files: [
          { from: nodeFrom, to: node },
          {
            from: path.join(o.appDir, '.vite', 'build', 'terminalHost.cjs'),
            to: 'terminalHost.cjs',
          },
          // Next to the entry, so its require('node-pty') finds it.
          ...(await tree(
            path.join(
              o.resourcesPath,
              'app.asar.unpacked',
              'node_modules',
              'node-pty',
            ),
            'node_modules/node-pty',
          )),
        ],
      });
    } catch (e) {
      throw launchError('noRuntime', e);
    }
    spawn(
      path.join(copy, node),
      hostArgs(path.join(copy, 'terminalHost.cjs')),
      copy,
      stringEnv(),
    );
  };
}
