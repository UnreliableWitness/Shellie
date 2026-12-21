/**
 * A registered repository's page in its project's brain, matched by the remote identity of its folder: the page the
 * settings move writes to, and the settings every config load reads. Cheap: the remote comes through main's remote
 * cache (no git while the folder's git settings file is unchanged), the pages are plain file reads.
 */
import {
  readRepositoryPage,
  type PageSettings,
  type RepositoryFacts,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { Repo } from '../../shared/types';
import { readShelliePages } from '../brain/project/pages';
import { readRemote, type RemoteUrl } from './remotes';
import { pageIdentityOf } from './repoint';

export type RepositoryPage = {
  /** `wiki/shellie-repo-<name>.md`. */
  rel: string;
  text: string;
  facts: RepositoryFacts;
};

/**
 * The page in the brain at `dir` whose address is the folder's remote (the first by path when several are); for a
 * fork the person confirmed (`acceptedRemote`), the page whose repository has its name. Null when the folder's remote
 * cannot be read or no page fits.
 */
export async function repositoryPageOf(
  repo: Repo,
  dir: string,
  remoteUrl: RemoteUrl,
): Promise<RepositoryPage | null> {
  const remote = await readRemote({ remoteUrl }, repo.path);
  if (!remote.ok) return null;
  const { repositories } = await readShelliePages(dir);
  const byIdentity = new Map<string, RepositoryPage>();
  for (const [rel, text] of repositories) {
    const read = readRepositoryPage(text);
    if (!read.ok) continue;
    const identity = remoteIdentity(read.facts.address);
    if (identity && !byIdentity.has(identity))
      byIdentity.set(identity, { rel, text, facts: read.facts });
  }
  const page = byIdentity.get(remote.identity);
  if (page) return page;
  if (repo.acceptedRemote !== remote.identity) return null;
  const named = pageIdentityOf(repositories.values(), repo.name);
  return named ? (byIdentity.get(named) ?? null) : null;
}

/**
 * `EffectiveConfigDeps.pageSettings`: the settings on the repository's page in the brain of its connection; null for
 * a repository with no project, a project with no brain here, or no page.
 */
export function pageSettingsOf(d: {
  brainDirOf: (connectionId: string) => string | null;
  remoteUrl: RemoteUrl;
}): (repo: Repo) => Promise<PageSettings | null> {
  return async (repo) => {
    const dir = repo.connectionId ? d.brainDirOf(repo.connectionId) : null;
    if (!dir) return null;
    return (
      (await repositoryPageOf(repo, dir, d.remoteUrl))?.facts.settings ?? null
    );
  };
}
