/**
 * "Use another folder" on a repository: the record keeps its id and gets the new path. Refused while an open task
 * has a workspace of the repository, and when the folder's address is not the repository's (the folder it had, or the
 * fork the person confirmed). The old folder is never touched.
 */
import type { Repo, Task } from '../../shared/types';
import {
  repositoryDisplayName,
  readRepositoryPage,
} from '../../shared/projectPages';
import { errorMessage } from '../../shared/errors';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { usesRepo } from '../../shared/workspaces';
import { sameName } from './projectTracker';
import type { RemoteRead } from './remotes';

export type RepointDeps = {
  repo: (id: string) => Repo | undefined;
  tasks: () => readonly Task[];
  /** A folder's remote, through main's shared remote cache. */
  remote: (folder: string) => Promise<RemoteRead>;
  /** The identity the project's repository page gives this repository (by name); null when there is none. */
  pageIdentity: (repo: Repo) => Promise<string | null>;
  /** `RepoRegistry.repoint`. */
  repoint: (id: string, folder: string) => Promise<unknown>;
  /** `RepoRegistry.setAcceptedRemote`: a fork the person confirmed is remembered. */
  accept: (id: string, identity: string) => Promise<unknown>;
};

/** `fork`: the folder's identity, when it looks like a fork of the repository (the person may use it anyway). */
export type RepointResult =
  | { ok: true }
  | { ok: false; reason: string; fork?: string };

/**
 * The identity of the repository page for `name` among a brain's repository pages (the report's rule: the page's
 * repository has the repository's name); null when none or several fit.
 */
export function pageIdentityOf(
  pages: Iterable<string>,
  name: string,
): string | null {
  const found = new Set<string>();
  for (const text of pages) {
    const read = readRepositoryPage(text);
    const identity = read.ok ? remoteIdentity(read.facts.address) : null;
    if (identity && sameName(repositoryDisplayName(identity), name))
      found.add(identity);
  }
  return found.size === 1 ? [...found][0] : null;
}

export async function repointRepo(
  d: RepointDeps,
  repoId: string,
  folder: string,
  o: { acceptFork?: string } = {},
): Promise<RepointResult> {
  const repo = d.repo(repoId);
  if (!repo)
    return { ok: false, reason: 'That repository is no longer in Shellie.' };
  const open = d
    .tasks()
    .filter((t) => t.status !== 'done' && usesRepo(t, repo.id));
  if (open.length)
    return {
      ok: false,
      reason: `${repo.name} is used by open tasks: ${open.map((t) => t.name).join(', ')}. Finish them first.`,
    };
  const now = await d.remote(folder);
  if (!now.ok)
    return {
      ok: false,
      reason: `${now.reason} Pick the folder that has the address of ${repo.name}.`,
    };
  // The address the repository has: the fork the person confirmed, else what its folder says, else its page's. A
  // folder that is gone says nothing, and the page then does.
  const had =
    repo.acceptedRemote ??
    (await d.remote(repo.path).then((r) => (r.ok ? r.identity : null))) ??
    (await d.pageIdentity(repo).catch(() => null));
  if (!had)
    return {
      ok: false,
      reason: `Shellie cannot tell the address of ${repo.name}, so it cannot check that folder. Add the repository page to the project first.`,
    };
  let forked = false;
  if (had !== now.identity) {
    // The report's rule for a fork: an own folder with the repository's name at another address.
    const fork =
      sameName(repositoryDisplayName(now.identity), repo.name) ||
      sameName(repositoryDisplayName(now.identity), repositoryDisplayName(had));
    if (!fork || o.acceptFork !== now.identity)
      return {
        ok: false,
        reason: fork
          ? `That folder has the address ${now.identity}, not ${had}. It may be a fork of ${repo.name}.`
          : `That folder has the address ${now.identity}, not ${had}. Pick the folder of ${repo.name}.`,
        ...(fork && { fork: now.identity }),
      };
    forked = true;
  }
  try {
    await d.repoint(repoId, folder);
  } catch (e) {
    return { ok: false, reason: errorMessage(e) };
  }
  if (forked) await d.accept(repoId, now.identity).catch(() => undefined);
  return { ok: true };
}
