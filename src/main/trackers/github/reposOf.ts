import type { Connection, Repo } from '../../../shared/types';
import { parseGithubRemote } from './remote';
import { rememberGithubRepoName } from './repoNames';

type Deps = {
  repos: () => Repo[];
  connection: (id: string) => Pick<Connection, 'github'> | undefined;
  remoteUrl: (path: string) => Promise<string | null>;
  /** How long one remote read may take (a dead network drive never answers); default 10 s. */
  timeoutMs?: number;
};

/** The read, or a rejection when it takes longer than `ms`: handled like a failed read. */
function withTimeout<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('remote read timed out')), ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/**
 * The repositories added to Shellie for a GitHub connection, with their names on GitHub: those linked to it whose
 * `origin` is a github.com repository of the connection's owner (any casing). A remote is read once per path for the
 * life of the process; a read that fails or finds no origin leaves the repository out and is tried again next time.
 * A read that takes longer than `timeoutMs` gives up like a failed one. Each name read is also kept for the ledger
 * (`githubRepoName`).
 */
export function createGithubReposOf(
  deps: Deps,
): (connectionId: string) => Promise<{ repoId: string; name: string }[]> {
  const remembered = new Map<string, string | null>();
  const nameOf = async (path: string): Promise<string | null> => {
    let url = remembered.get(path);
    if (url === undefined) {
      try {
        url = await withTimeout(deps.remoteUrl(path), deps.timeoutMs ?? 10_000);
      } catch {
        return null;
      }
      if (url) remembered.set(path, url);
    }
    const name = url ? (parseGithubRemote(url)?.name ?? null) : null;
    if (name) rememberGithubRepoName(path, name);
    return name;
  };
  const ownerOf = (url: string | null | undefined) =>
    url ? (parseGithubRemote(url)?.owner.toLowerCase() ?? null) : null;
  return async (connectionId) => {
    const owner = deps.connection(connectionId)?.github?.owner.toLowerCase();
    if (!owner) return [];
    const found = await Promise.all(
      deps
        .repos()
        .filter((r) => r.connectionId === connectionId)
        .map(async (r) => {
          const name = await nameOf(r.path);
          return name && ownerOf(remembered.get(r.path)) === owner
            ? { repoId: r.id, name }
            : null;
        }),
    );
    return found.filter((f) => f !== null);
  };
}

/** The names on GitHub of the repositories added to Shellie for a GitHub connection (see `createGithubReposOf`). */
export function createReposOf(
  deps: Deps,
): (connectionId: string) => Promise<string[]> {
  const reposOf = createGithubReposOf(deps);
  return async (connectionId) =>
    (await reposOf(connectionId)).map((r) => r.name);
}
