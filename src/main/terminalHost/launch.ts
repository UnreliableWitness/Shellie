import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { mapLimit } from '../async';
import { readTextIfExists, renameWithRetry } from '../fsRetry';
import type { Platform } from '../platform/Platform';
import { definedEnv } from '../ptyHost/client';
import type { hostFiles } from './endpoint';
import { parsePidFile, readPidFile } from './pidFile';
import { TERMINAL_HOST_VERSION } from './protocol';

type HostFiles = ReturnType<typeof hostFiles>;

/** One file of the runtime copy: an absolute source (may be inside the app's asar) and its place in the copy. */
export type CopyFile = { from: string; to: string };

const COPY_NAME = /^runtime-[0-9a-f]{16}$/;
/** A copy being made (or cut short by a crash): `runtime-<hash>.tmp-<random>`. */
const TMP_NAME = /^runtime-[0-9a-f]{16}\.tmp-/;
/** A temp copy older than this was left by a crash; a younger one may be a copy in progress. */
const TMP_MAX_AGE_MS = 60 * 60 * 1000;
/** Inside an asar archive (not the unpacked folder next to it): only Electron's patched fs reads reach it. */
const IN_ASAR = /\.asar[\\/]/;

/**
 * Copies the host's runtime out of the app bundle, so an update that replaces the bundle cannot pull it from under a
 * running host. The folder is named after a hash of the content: the same build reuses its copy, a new build gets
 * its own. The copy is made under a temp name and renamed, so a copy cut short is never taken for a whole one.
 * File modes are kept (node, spawn-helper must stay executable).
 */
export async function ensureHostCopy(o: {
  /** The host's folder (`terminalHostRoot`). */
  root: string;
  files: CopyFile[];
  /** The copy's folder when already known (`hostCopyDir` of these files), so the content is not hashed again. */
  dir?: string;
}): Promise<string> {
  const dir = o.dir ?? (await hostCopyDir(o.root, o.files));
  if (existsSync(dir)) return dir;

  const tmp = `${dir}.tmp-${randomBytes(4).toString('hex')}`;
  try {
    const folders = new Set(
      o.files.map((f) => path.dirname(path.join(tmp, f.to))),
    );
    for (const d of folders) await mkdir(d, { recursive: true });
    await mapLimit(o.files, 8, async (f) => {
      const dest = path.join(tmp, f.to);
      if (IN_ASAR.test(f.from)) {
        await writeFile(dest, await readFile(f.from));
        await chmod(dest, (await stat(f.from)).mode & 0o777);
      } else {
        // copyFile keeps the mode.
        await copyFile(f.from, dest);
      }
    });
    // Retried while antivirus or the indexer holds the folder (EPERM/EBUSY on Windows).
    await renameWithRetry(tmp, dir);
  } catch (e) {
    // No copy is still at work here (mapLimit). Retried while antivirus or the indexer holds a file (Windows), and
    // never in the way of the error itself: a temp folder that stays is cleared later as a crashed copy's.
    await rm(tmp, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }).catch(() => undefined);
    // Another app instance finished the same copy first.
    if (existsSync(dir)) return dir;
    throw e;
  }
  return dir;
}

/** A file up to this size is hashed whole; of a bigger one (the Node binary) its first and last `HASH_EDGE` bytes. */
const HASH_WHOLE_MAX = 8 * 1024 * 1024;
const HASH_EDGE = 1024 * 1024;

/**
 * Where the copy of `files` goes: named after a hash of their names, sizes and content (made or not). Only the ends
 * of a big file are read, so a launch does not read the whole runtime (some 100 MB); a new Node build differs in
 * size or in those bytes.
 */
async function hostCopyDir(root: string, files: CopyFile[]): Promise<string> {
  const hash = createHash('sha256');
  for (const f of [...files].sort((a, b) => (a.to < b.to ? -1 : 1))) {
    const { size } = await stat(f.from);
    hash.update(f.to).update('\0').update(String(size)).update('\0');
    // Streams, as the asar-patched fs reads them inside the app's archive too.
    const parts =
      size <= HASH_WHOLE_MAX
        ? [{ start: 0 }]
        : [{ start: 0, end: HASH_EDGE - 1 }, { start: size - HASH_EDGE }];
    for (const part of parts)
      for await (const chunk of createReadStream(f.from, part))
        hash.update(chunk as Buffer);
    hash.update('\0');
  }
  return path.join(root, `runtime-${hash.digest('hex').slice(0, 16)}`);
}

/** The runtime folders that live hosts (any version or flavour) name in their pid files in the host's folder `root`. */
export async function copiesInUse(
  root: string,
  alive: (pid: number) => boolean,
): Promise<Set<string>> {
  const used = new Set<string>();
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return used;
  }
  for (const name of names) {
    if (!/^v.*\.pid$/.test(name)) continue;
    const p = await readPidFile(path.join(root, name));
    if (p && p.runtimeDir && alive(p.pid)) used.add(p.runtimeDir);
  }
  return used;
}

/**
 * Removes runtime copies other than `keep` and those `inUse`, temp copies older than an hour (left by a crash; a
 * younger one may be a copy in progress), and `trash-*` folders left by an earlier cleanup. Only those folders: the socket, token, pid, spool and log stay. A copy is first renamed to
 * `trash-<random>` and removed only when the rename worked: on Windows a folder with a file in use cannot be renamed,
 * so a copy a host still runs from stays whole instead of half deleted. A copy that cannot be renamed is left for
 * next time.
 */
export async function removeOldCopies(
  root: string,
  keep: string,
  inUse: (dir: string) => boolean,
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return;
  }
  for (const name of names) {
    const dir = path.join(root, name);
    if (name.startsWith('trash-')) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    if (TMP_NAME.test(name)) {
      const s = await stat(dir).catch(() => null);
      if (s && Date.now() - s.mtimeMs > TMP_MAX_AGE_MS)
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    if (!COPY_NAME.test(name) || dir === keep || inUse(dir)) continue;
    const trash = path.join(root, `trash-${randomBytes(4).toString('hex')}`);
    try {
      await rename(dir, trash);
    } catch {
      continue;
    }
    await rm(trash, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Removes the runtime copies of earlier builds that no live host runs from (`removeOldCopies`); `keep` is this build's
 * copy. Paths are compared by their real path, so a symlinked or differently cased one still matches.
 */
export async function pruneHostCopies(o: {
  root: string;
  keep: string;
  alive: (pid: number) => boolean;
}): Promise<void> {
  const realPath = (p: string) => realpath(p).catch(() => p);
  const inUse = await copiesInUse(o.root, o.alive);
  const names = await readdir(o.root).catch(() => [] as string[]);
  const [used, real] = await Promise.all([
    Promise.all([...inUse].map(realPath)).then((l) => new Set(l)),
    Promise.all(
      names.map(async (n) => {
        const dir = path.join(o.root, n);
        return [dir, await realPath(dir)] as const;
      }),
    ).then((l) => new Map(l)),
  ]);
  await removeOldCopies(o.root, o.keep, (dir) =>
    used.has(real.get(dir) ?? dir),
  );
}

/**
 * Removes the socket, token and pid files of a host that died without cleaning up, so the next host starts clean.
 * Without a pid file nothing is known (a host may be starting): nothing is removed.
 */
export async function removeStaleFiles(
  files: HostFiles,
  alive: (pid: number) => boolean,
): Promise<void> {
  const text = await readTextIfExists(files.pid).catch(() => null);
  if (text === null) return;
  const p = parsePidFile(text);
  if (p && alive(p.pid)) return;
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

/**
 * Main's environment as strings, for the host (terminals get their own environment from each spawn). Without what
 * would load other code into the host's Node: NODE_OPTIONS (`--require`) and NODE_PATH.
 */
function stringEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env = definedEnv(process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return { ...env, ...extra };
}

/**
 * The `launch` for `TerminalHostClient`: starts a detached terminal host. Packaged, it runs the bundled Node binary
 * from a runtime copy in user data; in dev, Electron as Node runs the built entry with node-pty from the repo. Never
 * throws: rejects with `code` 'noRuntime' (no Node binary, or the copy failed) or 'spawnFailed'.
 * `currentCopyDir` names the copy this build runs from without making it (null in dev or without a runtime), so a
 * cleanup keeps it.
 */
export function hostLauncher(o: {
  platform: Platform;
  packaged: boolean;
  resourcesPath: string;
  appDir: string;
  userData: string;
  /** The host's folder (`terminalHostRoot`): the runtime copies, and the host's own files. */
  hostDir: string;
}): (() => Promise<void>) & { currentCopyDir(): Promise<string | null> } {
  const hostArgs = (entry: string) => [
    entry,
    '--user-data',
    o.userData,
    '--host-dir',
    o.hostDir,
    '--version',
    String(TERMINAL_HOST_VERSION),
    // A dev app's host always uses the dev endpoint, so it never takes over the installed app's host.
    ...(o.packaged ? [] : ['--dev']),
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

  const node = process.platform === 'win32' ? 'node.exe' : 'node';
  const nodeFrom = path.join(o.resourcesPath, 'terminal-host-runtime', node);
  /** What the copy holds: the Node binary, the entry and, next to it so its require('node-pty') finds it, node-pty. */
  const runtimeFiles = async (): Promise<CopyFile[]> => [
    { from: nodeFrom, to: node },
    {
      from: path.join(o.appDir, '.vite', 'build', 'terminalHost.cjs'),
      to: 'terminalHost.cjs',
    },
    ...(await tree(
      path.join(
        o.resourcesPath,
        'app.asar.unpacked',
        'node_modules',
        'node-pty',
      ),
      'node_modules/node-pty',
    )),
  ];

  /** The runtime's files and the copy they go to: hashed once per process, shared by launch and cleanup. */
  let planned: Promise<{ files: CopyFile[]; dir: string }> | null = null;
  const plannedCopy = () => {
    if (planned) return planned;
    const p = (async () => {
      const files = await runtimeFiles();
      return { files, dir: await hostCopyDir(o.hostDir, files) };
    })();
    planned = p;
    // A failed read is tried again next time.
    p.catch(() => {
      if (planned === p) planned = null;
    });
    return p;
  };

  const launch = async () => {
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
    if (!existsSync(nodeFrom))
      throw launchError('noRuntime', `${node} is missing`);
    let copy: string;
    try {
      const { files, dir } = await plannedCopy();
      copy = await ensureHostCopy({ root: o.hostDir, files, dir });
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
  return Object.assign(launch, {
    currentCopyDir: async () => {
      if (!o.packaged || !existsSync(nodeFrom)) return null;
      try {
        return (await plannedCopy()).dir;
      } catch {
        return null;
      }
    },
  });
}
