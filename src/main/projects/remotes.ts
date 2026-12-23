/**
 * A folder's git remote as a repository page may hold it: read through git, given up on when it takes too long, a few
 * at a time. Used by the Project view, the fetch queue, the join and "Let Shellie keep it".
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mapLimit, TIMED_OUT, withTimeout } from '../async';
import { pathExists } from '../fsRetry';
import { pathKey } from '../paths';
import {
  checkAddress,
  cleanAddress,
  remoteIdentity,
} from '../../shared/remoteIdentity';
import { GitError, type GitClient } from '../services/GitClient';
import { homeDriveAnswers, homeOnDrive } from '../services/gitHomes';

/**
 * The `origin` remote of a folder, null when it has none; a rejection when it cannot be read. `signal` aborts when
 * the read took too long: the git it started is to be killed then.
 */
export type RemoteUrl = (
  path: string,
  signal: AbortSignal,
) => Promise<string | null>;

/** How remotes are read: `remoteUrl`, each read given at most `timeoutMs` (a dead network drive never answers); default 10 s. */
export type RemoteReader = {
  remoteUrl: RemoteUrl;
  timeoutMs?: number;
  /** For tests that name an address of their own: every address a push of `origin` goes to. Else git is asked. */
  pushUrls?: (folder: string) => Promise<string[]>;
};

/**
 * `RemoteUrl` on GitClient: `origin`'s URL, null when the folder has no `origin`. Any other failure (a
 * folder that is gone, a broken repository) rejects, and so does a read the view gave up on (its git is killed).
 */
export function gitRemoteUrl(git: Pick<GitClient, 'run'>): RemoteUrl {
  return (folder, signal) =>
    git
      .run(folder, ['remote', 'get-url', 'origin'], {
        timeoutMs: 15_000,
        signal,
      })
      .then(
        (out) => out.trim() || null,
        (e: unknown) => {
          if (e instanceof GitError && /no such remote/i.test(e.stderr))
            return null;
          throw e;
        },
      );
}

/** How many remotes are read at once: each is a git process, and Windows starts them one at a time. */
export const REMOTE_READS_AT_ONCE = 8;

/** Why a folder's remote is not known: git failed, or did not answer in time. Not "it has none". */
export const REMOTE_UNREAD = 'Its remote could not be read.';
export const REMOTE_LATE = 'Its remote could not be read in time.';

export type RemoteRead =
  | { ok: true; address: string; identity: string }
  | { ok: false; reason: string };

/**
 * A folder's remote as a page may hold it: credentials dropped, refused with a reason when it cannot be one. Gives
 * up after `timeoutMs` (default 10 s); the fetch queue reads remotes through it too.
 */
export async function readRemote(
  d: RemoteReader,
  folder: string,
): Promise<RemoteRead> {
  const stop = new AbortController();
  let url: string | null | typeof TIMED_OUT;
  try {
    // Given up on: the read is aborted, so its git is killed.
    url = await withTimeout<string | null | typeof TIMED_OUT>(
      d.remoteUrl(folder, stop.signal),
      d.timeoutMs ?? 10_000,
      () => {
        stop.abort();
        return TIMED_OUT;
      },
    );
  } catch {
    return { ok: false, reason: REMOTE_UNREAD };
  }
  if (url === TIMED_OUT) return { ok: false, reason: REMOTE_LATE };
  if (url === null)
    return { ok: false, reason: 'This folder has no git address.' };
  const clean = cleanAddress(url);
  if (clean === null || remoteIdentity(clean) === null)
    return {
      ok: false,
      reason: 'Its remote is a folder or an address Shellie cannot read.',
    };
  const check = checkAddress(clean);
  if (!check.ok)
    return { ok: false, reason: `Its remote's address ${check.problem}.` };
  return { ok: true, address: check.clean, identity: check.identity };
}

/**
 * The remote of each repository, in the order of `repos`, read at most `REMOTE_READS_AT_ONCE` at a time. With
 * `gone: 'skip'` a repository whose folder is not on this computer is not read (`remote` null); with `gone: 'read'`
 * every folder is read, and a gone one gives the read's own failure.
 */
export function remotesOf<R extends { path: string }>(
  repos: readonly R[],
  d: RemoteReader,
  gone: 'skip' | 'read' = 'skip',
): Promise<{ repo: R; remote: RemoteRead | null }[]> {
  return mapLimit(repos, REMOTE_READS_AT_ONCE, async (repo) => ({
    repo,
    remote:
      gone === 'read' || (await pathExists(repo.path))
        ? await readRemote(d, repo.path)
        : null,
  }));
}

/**
 * The longest a folder's remote read is kept while no settings file it depends on changed: only for what the stamps do
 * not see (the machine-wide git settings, a file one of them includes). Every config load may ask for a remote, so a
 * short time here means a git process per repository each time it is over.
 */
export const REMOTE_KEPT_MS = 10 * 60_000;

/** The person's own git settings, which can rewrite an address (`url.<base>.insteadOf`): where git looks for them. */
export function personalGitConfigs(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (env.GIT_CONFIG_GLOBAL) return [env.GIT_CONFIG_GLOBAL];
  const home = env.HOME || os.homedir();
  // Git for Windows without HOME looks on the home drive first, which a company network may put elsewhere.
  const drive = homeOnDrive(env);
  return [
    ...(drive ? [path.join(drive, '.gitconfig')] : []),
    path.join(home, '.gitconfig'),
    path.join(
      env.XDG_CONFIG_HOME || path.join(home, '.config'),
      'git',
      'config',
    ),
  ];
}

/**
 * Where a folder's git settings file is, found without starting git: `<folder>/.git/config`, or for a linked worktree
 * (its `.git` is a file) the `config` of the main clone its `gitdir:` and `commondir` name. Null when it cannot be told.
 */
export async function gitConfigFileOf(folder: string): Promise<string | null> {
  const dotGit = path.join(folder, '.git');
  const st = await fs.stat(dotGit).catch(() => null);
  if (!st) return null;
  if (st.isDirectory()) return path.join(dotGit, 'config');
  const text = await fs.readFile(dotGit, 'utf8').catch(() => null);
  const line = text && /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1];
  if (!line) return null;
  const gitDir = path.resolve(folder, line);
  const common = await fs
    .readFile(path.join(gitDir, 'commondir'), 'utf8')
    .then((c) => path.resolve(gitDir, c.trim()))
    .catch(() => gitDir);
  return path.join(common, 'config');
}

/** The settings file as it is now (which file, when it was written, its size); null when it cannot be read. */
async function stampOf(config: string | null): Promise<string | null> {
  if (config === null) return null;
  const st = await fs.stat(config).catch(() => null);
  // git rewrites its settings through a lock file and a rename: a new file, so `ino` changes too.
  return st ? `${st.ino}:${st.mtimeMs}:${st.size}` : null;
}

type Kept = {
  url: Promise<string | null>;
  /** The stamps of the settings files when the read started; null: never served from the cache. */
  stamp: string | null;
  at: number;
  /** While the read runs: its git's abort, and how many readers still wait for it. */
  stop: AbortController | null;
  waiting: number;
};

/**
 * The remotes of the registered repositories' folders, read once and kept: the Project view, the fetch queue, the join
 * and "Let Shellie keep it" all read them, often at the same moment. A kept read is served only while the folder's git
 * settings file (where `origin` lives: a `git remote set-url` rewrites it) and the person's own git settings are the
 * ones it was read with, and for at most `REMOTE_KEPT_MS`; a folder whose settings file cannot be found or read (gone, moved) is read again each time. A read
 * under way is shared: each reader keeps its own time limit, and the git is stopped only when every reader waiting for
 * it has given up. A read that fails is not kept. `clear` forgets everything: the registered folders changed
 * (`repos:changed`).
 */
export class RemoteCache {
  private readonly kept = new Map<string, Kept>();
  private readonly configs = new Map<string, Promise<string | null>>();

  constructor(
    private readonly read: RemoteUrl,
    private readonly o: {
      keptMs?: number;
      now?: () => number;
      /** The person's own git settings files (`personalGitConfigs`). */
      personal?: string[];
    } = {},
  ) {}

  /** A `RemoteUrl` through the cache. */
  readonly remoteUrl: RemoteUrl = async (folder, signal) => {
    const key = pathKey(path.resolve(folder));
    let config = this.configs.get(key);
    if (!config) {
      config = gitConfigFileOf(folder);
      this.configs.set(key, config);
    }
    const file = await config;
    // Not found: maybe the folder moved or is not cloned yet; looked for again next time.
    if (file === null) this.configs.delete(key);
    const stamp = await this.stamp(file);
    const now = (this.o.now ?? Date.now)();
    let entry = this.kept.get(key);
    const fresh =
      entry !== undefined &&
      stamp !== null &&
      entry.stamp === stamp &&
      now - entry.at < (this.o.keptMs ?? REMOTE_KEPT_MS);
    if (!fresh || !entry) {
      const stop = new AbortController();
      const made: Kept = {
        url: this.read(folder, stop.signal),
        stamp,
        at: now,
        stop,
        waiting: 0,
      };
      entry = made;
      this.kept.set(key, made);
      made.url.then(
        () => {
          made.stop = null;
          if (made.stamp === null && this.kept.get(key) === made)
            this.kept.delete(key);
        },
        () => {
          made.stop = null;
          // A failed read (a folder that is gone, a read given up on) is read again next time.
          if (this.kept.get(key) === made) this.kept.delete(key);
        },
      );
    }
    return this.wait(key, entry, signal);
  };

  /** The folder's settings file and the person's own as they are now; null when the folder's cannot be read. */
  private async stamp(file: string | null): Promise<string | null> {
    const reachable = await homeDriveAnswers();
    const [own, ...personal] = await Promise.all(
      [
        file,
        ...(reachable ? (this.o.personal ?? personalGitConfigs()) : []),
      ].map(stampOf),
    );
    // A personal file that is not there counts too: one made later changes the stamp.
    return own === null ? null : [own, ...personal].join(' ');
  }

  /** One reader's wait for a read: it ends when the reader gives up; the read stops when no reader waits any more. */
  private wait(
    key: string,
    entry: Kept,
    signal: AbortSignal,
  ): Promise<string | null> {
    if (!entry.stop) return entry.url;
    entry.waiting++;
    return new Promise<string | null>((resolve, reject) => {
      let over = false;
      const end = () => {
        over = true;
        entry.waiting--;
        signal.removeEventListener('abort', giveUp);
      };
      const giveUp = (): void => {
        if (over) return;
        end();
        reject(new Error('The remote read was given up on.'));
        // The last reader waiting for it gave up: its git is stopped, and the next reader starts a new read.
        if (entry.waiting === 0 && entry.stop) {
          if (this.kept.get(key) === entry) this.kept.delete(key);
          entry.stop.abort();
        }
      };
      if (signal.aborted) return giveUp();
      signal.addEventListener('abort', giveUp, { once: true });
      entry.url.then(
        (v) => {
          if (over) return;
          end();
          resolve(v);
        },
        (e: unknown) => {
          if (over) return;
          end();
          reject(e);
        },
      );
    });
  }

  clear(): void {
    this.kept.clear();
    this.configs.clear();
  }
}
