/** Which repository, and which piece of work in it, each agent session on this computer belongs to. */

import nodePath from 'node:path';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { dayKey } from '../../shared/time';
import type { Repo, Task } from '../../shared/types';
import { branchWork, workKey } from '../../shared/ways';
import { taskWorkspaces } from '../../shared/workspaces';
import { mapLimit } from '../async';
import { pathExists } from '../fsRetry';
import { folderPaths, isInside, pathKey, sameFolder } from '../paths';
import type { FoundSession } from './allSessions';

export type Placed = {
  session: FoundSession;
  /** Empty for a session placed by hand, which is in a brain but in no repository Shellie knows. */
  repoId: string;
  /** `item-<work item>` or `branch-<slug>`, as in a `Sighting`. */
  work: string;
  title: string;
  /** Set only for a session placed by hand: the brain its folder was given to. */
  byHandBrainId?: string;
};

type Top = { commonDir: string; remote: string | null };
type Rooted<T> = { root: string; of: T };

/** How many folders are asked about at once. */
const FOLDERS_AT_ONCE = 4;

/** Each item with its folder as given and as its real path (OpenCode stores the real one). */
const rooted = <T>(items: readonly T[], folder: (item: T) => string) =>
  items.flatMap((of) =>
    folderPaths(folder(of)).map((root): Rooted<T> => ({ root, of })),
  );

/**
 * Places each session by the first rule that matches: a task's stored worktree path (kept after the worktree is
 * gone), a repository's path, its git folder (a worktree no task made), its remote (another clone), then a folder a
 * person gave to a brain (`byHand`).
 *
 * A folder that is gone is placed only by a path that was stored for it: a task's worktree, or exactly a
 * repository's own path. It may have been another project's, so it is never given to the repository it lies under.
 *
 * `found` is without Shellie's own runs (`isOwnRun`), so their folders are not in `notPlaced` either.
 */
export async function placeSessions(
  found: FoundSession[],
  d: {
    tasks: Task[];
    repos: Repo[];
    /** The git folder and `origin` of a folder that exists; null when it is in no repository. */
    topOf: (folder: string) => Promise<Top | null>;
    byHand?: { folder: string; brainId: string }[];
    /** For tests: the path rules of another platform. */
    path?: typeof nodePath;
  },
): Promise<{
  placed: Placed[];
  notPlaced: { folder: string; sessions: number }[];
}> {
  const p = d.path ?? nodePath;
  const key = (folder: string) => pathKey(p.resolve(folder), p.sep);
  /** Those whose folder holds `folder`, the closest folders only. */
  const closest = <T>(of: readonly Rooted<T>[], folder: string): T[] => {
    const holding = of.filter((r) => isInside(r.root, folder, p));
    const longest = Math.max(...holding.map((r) => key(r.root).length));
    return holding
      .filter((r) => key(r.root).length === longest)
      .map((r) => r.of);
  };

  const known = new Set(d.repos.map((r) => r.id));
  const worktrees = rooted(
    d.tasks.flatMap((task) => {
      // A task without a repository of its own counts for the first one it joined.
      const home = task.repoId ?? task.extraWorkspaces[0]?.repoId;
      return taskWorkspaces(task).flatMap((w) => {
        const repoId = w.repoId || home;
        return repoId && known.has(repoId)
          ? [{ task, repoId, folder: w.worktreePath }]
          : [];
      });
    }),
    (w) => w.folder,
  );
  const repoRoots = rooted(d.repos, (r) => r.path);
  const byHand = rooted(d.byHand ?? [], (h) => h.folder);

  const topOf = async (folder: string): Promise<Top | null> => {
    try {
      return await d.topOf(folder);
    } catch {
      return null;
    }
  };
  /** Asked once, and only when a folder is in no path Shellie knows. */
  let repoTops: Promise<{ repo: Repo; top: Top }[]> | null = null;
  const topsOfRepos = () =>
    (repoTops ??= mapLimit(d.repos, FOLDERS_AT_ONCE, async (repo) => {
      const top = (await pathExists(repo.path)) ? await topOf(repo.path) : null;
      return top ? [{ repo, top }] : [];
    }).then((tops) => tops.flat()));

  /** The repository a folder is in, and what a session there without a branch is named after; null: none. */
  const repoOf = async (
    folder: string,
  ): Promise<{ repoId: string; noBranch: 'day' | 'folder' } | null> => {
    const exists = await pathExists(folder);
    const under = closest(
      exists ? repoRoots : repoRoots.filter((r) => key(r.root) === key(folder)),
      folder,
    )[0];
    if (under) return { repoId: under.id, noBranch: 'day' };
    // Never asked of a folder that is gone.
    const top = exists ? await topOf(folder) : null;
    if (!top) return null;
    const tops = await topsOfRepos();
    const linked = tops.find((t) => sameFolder(t.top.commonDir, top.commonDir));
    if (linked) return { repoId: linked.repo.id, noBranch: 'folder' };
    const remote = top.remote && remoteIdentity(top.remote);
    const clone =
      remote &&
      tops.find((t) => t.top.remote && remoteIdentity(t.top.remote) === remote);
    return clone ? { repoId: clone.repo.id, noBranch: 'day' } : null;
  };

  /** The task a session was in: of several that had the worktree path, the last one made before the session ended. */
  const worktreeOf = (s: FoundSession) => {
    const made = (w: { task: Task }) => Date.parse(w.task.createdAt) || 0;
    const all = closest(worktrees, s.folder).sort((a, b) => made(a) - made(b));
    return all.findLast((w) => made(w) <= s.last) ?? all[0];
  };

  const byBranch = (branch: string) => ({
    work: branchWork(branch),
    title: branch,
  });
  const byFolder = (s: FoundSession) =>
    byBranch(s.branch ?? p.basename(p.resolve(s.folder)));
  const byDay = (s: FoundSession) => {
    if (s.branch) return byBranch(s.branch);
    const day = dayKey(new Date(s.first));
    return { work: branchWork(`main-${day}`), title: `main on ${day}` };
  };

  const inTask = new Map(found.map((s) => [s, worktreeOf(s)]));
  // Each folder is looked at once, however many sessions it had.
  const folders = new Map(
    found.filter((s) => !inTask.get(s)).map((s) => [key(s.folder), s.folder]),
  );
  const repoIn = new Map(
    await mapLimit(
      [...folders],
      FOLDERS_AT_ONCE,
      async ([k, folder]) => [k, await repoOf(folder)] as const,
    ),
  );

  const placed: Placed[] = [];
  const notPlaced = new Map<string, { folder: string; sessions: number }>();
  for (const session of found) {
    const w = inTask.get(session);
    if (w) {
      placed.push({
        session,
        repoId: w.repoId,
        work: workKey(w.task),
        title: w.task.workItem?.title ?? w.task.name,
      });
      continue;
    }
    const k = key(session.folder);
    const repo = repoIn.get(k);
    if (repo) {
      const named = repo.noBranch === 'day' ? byDay : byFolder;
      placed.push({ session, repoId: repo.repoId, ...named(session) });
      continue;
    }
    const hand = closest(byHand, session.folder)[0];
    if (hand) {
      placed.push({
        session,
        repoId: '',
        byHandBrainId: hand.brainId,
        ...byFolder(session),
      });
      continue;
    }
    const row = notPlaced.get(k) ?? { folder: session.folder, sessions: 0 };
    row.sessions++;
    notPlaced.set(k, row);
  }
  return {
    placed,
    notPlaced: [...notPlaced.values()].sort(
      (a, b) => b.sessions - a.sessions || a.folder.localeCompare(b.folder),
    ),
  };
}
