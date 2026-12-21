/**
 * "Use another folder" on a repository: the record keeps its id and gets the new path. Refused while an open task
 * has a workspace of the repository, and when the folder's address is not the repository's (the folder it had, or the
 * fork the person confirmed). The old folder is never touched.
 */
import type { Repo, Task } from '../../shared/types';
import { usesRepo } from '../../shared/workspaces';
import type { RemoteRead } from './remotes';

export type RepointDeps = {
  repo: (id: string) => Repo | undefined;
  tasks: () => readonly Task[];
  /** A folder's remote, through main's shared remote cache. */
  remote: (folder: string) => Promise<RemoteRead>;
  /** `RepoRegistry.repoint`. */
  repoint: (id: string, folder: string) => Promise<unknown>;
};

export type RepointResult = { ok: true } | { ok: false; reason: string };

export async function repointRepo(
  d: RepointDeps,
  repoId: string,
  folder: string,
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
  // The address the repository has: the fork the person confirmed, else what its folder says. A folder that is gone
  // says nothing, and the new folder's address is then all there is.
  const had = repo.acceptedRemote
    ? { ok: true as const, identity: repo.acceptedRemote }
    : await d.remote(repo.path);
  if (had.ok && had.identity !== now.identity)
    return {
      ok: false,
      reason: `That folder has the address ${now.identity}, not ${had.identity}. Pick the folder of ${repo.name}.`,
    };
  try {
    await d.repoint(repoId, folder);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true };
}
