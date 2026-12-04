// Puts the official Node binary the terminal host runs on (src/main/terminalHost/launch.ts) in
// out/terminal-host-runtime/, from where packaging adds it to the app's resources (forge.config.mts, extraResource).
// The host runs on plain Node, not Electron, so a copy of it outside the app bundle survives an update.
// Run by the prePackage hook and from CI before every make; the archive is checked against the checksum pinned here
// and kept in out/node-download/, so a second run downloads nothing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withRetries } from './fetch-electron.mjs';

/** Node 22 LTS. From https://nodejs.org/dist/v22.23.5/SHASUMS256.txt (2026-12-04). */
const VERSION = 'v22.23.5';
const SHA256 = {
  'darwin-arm64':
    'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d',
  'win-x64': '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3',
};

/**
 * The release archive for a build target: its file name, the binary inside it, the binary's name in the runtime
 * folder, the marker that says it was extracted, and the pinned checksum. Throws for a target without a pinned checksum.
 * @param {string} platform
 * @param {string} arch
 */
export function nodeArchive(platform, arch) {
  const target = `${platform === 'win32' ? 'win' : platform}-${arch}`;
  const sha256 = SHA256[target];
  if (!sha256) throw new Error(`no pinned Node binary for ${target}`);
  const base = `node-${VERSION}-${target}`;
  return platform === 'win32'
    ? {
        name: `${base}.zip`,
        binary: `${base}/node.exe`,
        out: 'node.exe',
        marker: `.${base}`,
        sha256,
      }
    : {
        name: `${base}.tar.gz`,
        binary: `${base}/bin/node`,
        out: 'node',
        marker: `.${base}`,
        sha256,
      };
}

/**
 * Rejects when the file's SHA-256 is not `sha256`.
 * @param {string} file
 * @param {string} sha256
 */
export async function checkArchive(file, sha256) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const actual = hash.digest('hex');
  if (actual !== sha256)
    throw new Error(
      `checksum mismatch for ${path.basename(file)}: ${actual}, expected ${sha256}`,
    );
}

/**
 * Downloads (or takes from the cache) the target's Node archive and extracts the binary to `<out>/terminal-host-runtime/`.
 * @param {{ platform: string, arch: string, out?: string, log?: (line: string) => void }} o
 * @returns {Promise<string>} the binary's path
 */
export async function fetchNode(o) {
  const out = o.out ?? 'out';
  const log = o.log ?? console.log;
  const archive = nodeArchive(o.platform, o.arch);
  const cacheDir = path.join(out, 'node-download');
  const file = path.join(cacheDir, archive.name);
  const runtime = path.join(out, 'terminal-host-runtime');
  const dest = path.join(runtime, archive.out);
  // Holds the checksum of the archive the binary came from. Kept in the cache, not next to the binary: the runtime
  // folder ships as it is.
  const marker = path.join(cacheDir, archive.marker);
  if (
    existsSync(dest) &&
    (await readFile(marker, 'utf8').catch(() => '')) === archive.sha256
  ) {
    log(`Node ${VERSION} (${o.platform}-${o.arch}): ${dest} (up to date)`);
    return dest;
  }

  const cached =
    existsSync(file) &&
    (await checkArchive(file, archive.sha256).then(
      () => true,
      () => false,
    ));
  if (!cached) {
    await mkdir(cacheDir, { recursive: true });
    await withRetries(
      async () => {
        const url = `https://nodejs.org/dist/${VERSION}/${archive.name}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        const tmp = `${file}.download`;
        await writeFile(tmp, Buffer.from(await res.arrayBuffer()));
        // A bad download is not retried into the cache: it fails here and the next attempt downloads again.
        await checkArchive(tmp, archive.sha256);
        await rename(tmp, file);
      },
      { log },
    );
  }

  // Only the binary: the folder is shipped as it is.
  await rm(marker, { force: true });
  const unpack = path.join(cacheDir, 'unpack');
  await rm(unpack, { recursive: true, force: true });
  await mkdir(unpack, { recursive: true });
  // bsdtar reads both the .tar.gz and the .zip; on Windows take the system's, not Git's GNU tar.
  const tar =
    o.platform === 'win32' && process.platform === 'win32'
      ? path.join(
          process.env.SystemRoot ?? 'C:\\Windows',
          'System32',
          'tar.exe',
        )
      : 'tar';
  const r = spawnSync(tar, ['-xf', file, '-C', unpack, archive.binary], {
    stdio: 'inherit',
  });
  if (r.status !== 0)
    throw new Error(`could not extract ${archive.binary} from ${archive.name}`);
  await rm(runtime, { recursive: true, force: true });
  await mkdir(runtime, { recursive: true });
  await rename(path.join(unpack, archive.binary), dest);
  await chmod(dest, 0o755);
  await rm(unpack, { recursive: true, force: true });
  await writeFile(marker, archive.sha256);
  log(`Node ${VERSION} (${o.platform}-${o.arch}): ${dest}`);
  return dest;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await fetchNode({ platform: process.platform, arch: process.arch });
  // A timed-out attempt may still hold its connection open.
  process.exit(0);
}
