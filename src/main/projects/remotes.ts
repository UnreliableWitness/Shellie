/**
 * A folder's git remote as a repository page may hold it: read through git, given up on when it takes too long, a few
 * at a time. Used by the Project view, the fetch queue, the join and "Let Shellie keep it".
 */
import { pathExists } from '../fsRetry';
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

/** The read, or TIMED_OUT when it takes longer than `ms` (and `abort` is called, so the read can stop). */
function withTimeout<T>(
  read: Promise<T>,
  ms: number,
  abort: () => void,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      abort();
      resolve(TIMED_OUT);
    }, ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** `f` over `items`, at most `n` at once, results in the order of `items`. */
export async function mapLimited<T, R>(
  items: readonly T[],
  n: number,
  f: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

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
    url = await withTimeout(
      d.remoteUrl(folder, stop.signal),
      d.timeoutMs ?? 10_000,
      () => stop.abort(),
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
  return mapLimited(repos, REMOTE_READS_AT_ONCE, async (repo) => ({
    repo,
    remote:
      gone === 'read' || (await pathExists(repo.path))
        ? await readRemote(d, repo.path)
        : null,
  }));
}
