/**
 * The checks the Teams-folder way makes before it sends or starts: the git version, the secrets scan over what is
 * about to go out, and the clearing of half-written packs a crash left behind.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../../../../shared/errors';
import { GIT_MISSING } from '../../../services/gitBinary';
import {
  GitAbortedError,
  GitError,
  GitTimeoutError,
} from '../../../services/GitClient';
import { isInside } from '../../../paths';
import type { GitRun } from '../gitUtil';
import { unsentSecretFile } from '../secretScan';

/** The code of a system error ('EIO'); '' for any other error. */
export const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};

/** Said of trouble with the brain's own repo, which is no trouble of the Teams folder. */
export const OWN_FOLDER =
  "The brain's own folder on this computer could not be read or changed. Check that it is still there and that there is room on the disk, then try again.";

/** Said when the brain could not be put in its Teams folder. */
const NOT_WRITTEN =
  'The brain could not be written to this folder. Check that there is room on the disk and that OneDrive is running, then try again.';

/** Said of a brain file in a Teams folder that was read, and makes no sense. */
export const DAMAGED =
  "This folder's brain file is damaged. Ask the person who shared it.";

const isGitError = (e: unknown): boolean =>
  e instanceof GitError ||
  e instanceof GitTimeoutError ||
  e instanceof GitAbortedError;

/**
 * Whose trouble it is while the Teams folder is written: git runs in the brain's own folder (`dir`) only, so its errors
 * and the system's about a file in there are never the Teams folder's.
 */
export function whoseTrouble(e: unknown, dir: string): string {
  const at = (e as { path?: unknown } | null)?.path;
  return isGitError(e) || (typeof at === 'string' && isInside(dir, at))
    ? OWN_FOLDER
    : NOT_WRITTEN;
}

/**
 * The error as a person is told it: git's and the system's own words name commands and paths, so `said` goes in their
 * place, with the original as `cause`. Any other error is in plain words already, and stays.
 */
export function plainError(e: unknown, said: string): unknown {
  if (!isGitError(e) && !codeOf(e)) return e;
  const missing = e instanceof GitError && e.stderr === GIT_MISSING;
  return new Error(missing ? GIT_MISSING : said, { cause: e });
}

/** `plainError`'s words, then `after`: what came of it. */
export const plainly = (e: unknown, said: string, after: string): string =>
  `${errorMessage(plainError(e, said)).replace(/\.?\s*$/, '')}. ${after}`;

/** The oldest git (major, minor) the folder way works with. */
export const MIN_GIT = [2, 33];

export class OldGitError extends Error {
  constructor(
    message: string,
    readonly version: string,
  ) {
    super(message);
    this.name = 'OldGitError';
  }
}

/** Whether the version in `text` ("git version 2.47.1") is older than `MIN_GIT`, and which it is; null for none. */
export function gitAge(text: string): { version: string; old: boolean } | null {
  const m = /(\d+)\.(\d+)(?:\.\d+)?/.exec(text);
  if (!m) return null;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  const [needMajor, needMinor] = MIN_GIT;
  const old = major < needMajor || (major === needMajor && minor < needMinor);
  return { version: m[0], old };
}

/** Throws `OldGitError` when git is older than `MIN_GIT`, and a plain Error when its version cannot be read. */
export async function requireGit(git: GitRun, dir: string): Promise<void> {
  const out = (await git.run(dir, ['--version'])).trim();
  const found = gitAge(out);
  if (!found)
    throw new Error(
      `Shellie could not read the git version for a Teams folder ("${out.slice(0, 80)}").`,
    );
  if (found.old)
    throw new OldGitError(
      `Shellie needs git ${MIN_GIT.join('.')} or newer for a Teams folder; this is ${found.version}.`,
      found.version,
    );
}

/**
 * For `SyncOptions.mayStillSend`: false when a possible secret is in `range` (the file goes to `onHit`) or the scan
 * cannot run (`onHit(null)`). Merges are scanned too: a merge a person resolved by hand is sent. It takes no lock:
 * it runs inside the brain's git queue already.
 */
export function mayStillSendOf(
  dir: string,
  clean: Set<string>,
  onHit: (file: string | null) => void,
): (range: string) => Promise<boolean> {
  return async (range) => {
    let file: string | null;
    try {
      file = await unsentSecretFile(dir, range, clean, { merges: true });
    } catch {
      onHit(null);
      return false;
    }
    if (file === null) return true;
    onHit(file);
    return false;
  };
}

const PACK_AGE_MS = 60 * 60 * 1000;

/** Removes `tmp_pack_*` in the brain's object store older than an hour; returns how many. */
export async function clearOldPacks(
  gitDir: string,
  now: Date,
): Promise<number> {
  let removed = 0;
  for (const sub of ['objects/pack', 'objects']) {
    const folder = path.join(gitDir, sub);
    let names: string[];
    try {
      names = await fs.readdir(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith('tmp_pack_')) continue;
      const file = path.join(folder, name);
      try {
        const stat = await fs.stat(file);
        if (!stat.isFile() || now.getTime() - stat.mtimeMs <= PACK_AGE_MS)
          continue;
        await fs.rm(file, { force: true });
        removed++;
      } catch {
        // gone already, or in use: the next start tries again
      }
    }
  }
  return removed;
}

/** Change files larger than this are not read automatically: they wait, and the status says from whom. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
