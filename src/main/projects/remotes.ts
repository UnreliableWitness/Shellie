/**
 * A folder's git remote as a repository page may hold it: read through git, given up on when it takes too long, a few
 * at a time. Used by the Project view, the fetch queue, the join and "Let Shellie keep it".
 */
import path from 'node:path';
import { mapLimit, withTimeout } from '../async';
import { pathExists } from '../fsRetry';
import { pathKey } from '../paths';
import {
  checkAddress,
  cleanAddress,
  remoteIdentity,
} from '../../shared/remoteIdentity';
import { GitError, type GitClient } from '../services/GitClient';

/**
 * The `origin` remote of a folder, null when it has none; a rejection when it cannot be read. `signal` aborts when
 * the read took too long: the git it started is to be killed then.
 */
export type RemoteUrl = (
  path: string,
  signal: AbortSignal,
) => Promise<string | null>;

/** How remotes are read: `remoteUrl`, each read given at most `timeoutMs` (a dead network drive never answers); default 10 s. */
export type RemoteReader = { remoteUrl: RemoteUrl; timeoutMs?: number };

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

const TIMED_OUT = Symbol('timed out');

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
    return { ok: false, reason: 'Its remote could not be read.' };
  }
  if (url === TIMED_OUT)
    return { ok: false, reason: 'Its remote could not be read in time.' };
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

/** How long a folder's remote read stays good: a person rarely changes `origin`, and a launch reads every folder. */
export const REMOTE_KEPT_MS = 30_000;

/**
 * The remotes of the registered repositories' folders, read once and kept a short while: the Project view, the fetch
 * queue, the join and "Let Shellie keep it" all read them, often at the same moment. A read under way is shared
 * (one git for readers at the same moment); a read that fails is not kept. `clear` forgets everything: the
 * registered folders changed (`repos:changed`).
 */
export class RemoteCache {
  private readonly kept = new Map<
    string,
    { at: number; url: Promise<string | null> }
  >();

  constructor(
    private readonly read: RemoteUrl,
    private readonly o: { keptMs?: number; now?: () => number } = {},
  ) {}

  /** A `RemoteUrl` through the cache. */
  readonly remoteUrl: RemoteUrl = (folder, signal) => {
    const key = pathKey(path.resolve(folder));
    const now = (this.o.now ?? Date.now)();
    const was = this.kept.get(key);
    if (was && now - was.at < (this.o.keptMs ?? REMOTE_KEPT_MS)) return was.url;
    const url = this.read(folder, signal);
    const entry = { at: now, url };
    this.kept.set(key, entry);
    // A failed read (a folder that is gone, a read given up on) is read again next time.
    url.catch(() => {
      if (this.kept.get(key) === entry) this.kept.delete(key);
    });
    return url;
  };

  clear(): void {
    this.kept.clear();
  }
}
