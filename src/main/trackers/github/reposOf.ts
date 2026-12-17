import type { Connection, Repo } from '../../../shared/types';
import { parseGithubRemote } from './remote';

/**
 * The names of the repositories added to Shellie for a GitHub connection: those linked to it whose `origin` is a
 * github.com repository of the connection's owner (any casing). A remote is read once per path for the life of the
 * process; a read that fails or finds no origin leaves the repository out and is tried again next time.
 */
export function createReposOf(deps: {
  repos: () => Repo[];
  connection: (id: string) => Pick<Connection, 'github'> | undefined;
  remoteUrl: (path: string) => Promise<string | null>;
}): (connectionId: string) => Promise<string[]> {
  const remembered = new Map<string, string | null>();
  const nameOf = async (path: string): Promise<string | null> => {
    let url = remembered.get(path);
    if (url === undefined) {
      try {
        url = await deps.remoteUrl(path);
      } catch {
        return null;
      }
      if (url) remembered.set(path, url);
    }
    return url ? (parseGithubRemote(url)?.name ?? null) : null;
  };
  const ownerOf = (url: string | null | undefined) =>
    url ? (parseGithubRemote(url)?.owner.toLowerCase() ?? null) : null;
  return async (connectionId) => {
    const owner = deps.connection(connectionId)?.github?.owner.toLowerCase();
    if (!owner) return [];
    const names = await Promise.all(
      deps
        .repos()
        .filter((r) => r.connectionId === connectionId)
        .map(async (r) => {
          const name = await nameOf(r.path);
          return name && ownerOf(remembered.get(r.path)) === owner
            ? name
            : null;
        }),
    );
    return names.filter((n): n is string => n !== null);
  };
}
