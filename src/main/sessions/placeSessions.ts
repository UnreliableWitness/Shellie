/** Which repository, and which piece of work in it, each agent session on this computer belongs to. */

import nodePath from 'node:path';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { dayKey } from '../../shared/time';
import type { Repo, Task } from '../../shared/types';
import { branchWork, workKey } from '../../shared/ways';
import { taskWorkspaces } from '../../shared/workspaces';
import { mapLimit, tick } from '../async';
import { pathKey } from '../paths';
import type { FoundSession } from './allSessions';
import { realFolders } from './realFolders';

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
type Worktree = { task: Task; repoId: string; folder: string };
/** What is known of one folder, however many sessions it had. */
type Place = {
  /** The tasks that had it as a worktree, or a folder it is in, oldest first. */
  worktrees: Worktree[];
  repoId: string | null;
  byHandBrainId: string | null;
};

/**
 * How many folders are asked about at once; fewer than Node's four file threads, so that a slow drive leaves some to
 * the rest of the app.
 */
const FOLDERS_AT_ONCE = 2;
/** How many sessions or folders are gone through before the rest of the app gets a turn. */
const PER_TICK = 200;

const madeAt = (w: Worktree) => Date.parse(w.task.createdAt) || 0;

/**
 * Places each session by the first rule that matches: a task's stored worktree path (kept after the worktree is
 * gone), the repository whose git folder it has (its checkout, or a worktree no task made), the one whose remote it
 * has (another clone), then a folder a person gave to a brain (`byHand`).
 *
 * Lying under a repository's path is not enough: another repository can be inside it (a clone, a submodule), and that
 * may be another customer's. So git is asked of a folder that exists, and when it does not answer, the folder is not
 * placed. A folder that is gone is placed only by a path that was stored for it: a task's worktree, or exactly a
 * repository's own path.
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
  const real = realFolders(p);
  /** One key for every spelling of a folder: through links, and in any case on Windows. */
  const look = async (folder: string) => {
    const r = await real(folder);
    return { key: pathKey(r.real, p.sep), exists: r.exists };
  };

  /** Items by their folder's key, the ones with the same folder together. */
  const byKey = async <T>(items: readonly T[], folder: (item: T) => string) => {
    const keys = await mapLimit(items, FOLDERS_AT_ONCE, (item) =>
      look(folder(item)),
    );
    const out = new Map<string, T[]>();
    for (const [i, { key }] of keys.entries()) {
      const same = out.get(key);
      if (same) same.push(items[i]);
      else out.set(key, [items[i]]);
    }
    return out;
  };
  /** The items of the closest folder that is `key` or holds it: from the folder up, so the longest path wins. */
  const closest = <T>(items: ReadonlyMap<string, T[]>, key: string): T[] => {
    for (let at = key; ; at = p.dirname(at)) {
      const here = items.get(at);
      if (here || p.dirname(at) === at) return here ?? [];
    }
  };

  const known = new Set(d.repos.map((r) => r.id));
  const worktrees = await byKey(
    d.tasks.flatMap((task) => {
      // A task without a repository of its own counts for the first one it joined.
      const home = task.repoId ?? task.extraWorkspaces[0]?.repoId;
      return taskWorkspaces(task).flatMap((w): Worktree[] => {
        const repoId = w.repoId || home;
        return repoId && known.has(repoId)
          ? [{ task, repoId, folder: w.worktreePath }]
          : [];
      });
    }),
    (w) => w.folder,
  );
  const repoFolders = await byKey(d.repos, (r) => r.path);
  const byHand = await byKey(d.byHand ?? [], (h) => h.folder);

  /** What git says of a folder that exists: its git folder's key and its remote's identity. */
  const topOf = async (folder: string) => {
    try {
      const top = await d.topOf(folder);
      if (!top) return null;
      return {
        git: (await look(top.commonDir)).key,
        remote: top.remote && remoteIdentity(top.remote),
      };
    } catch {
      return null;
    }
  };
  type Known = { repo: Repo; git: string; remote: string | null };
  /** Asked once, and only when a folder that exists is in no task's worktree. */
  let repoTops: Promise<Known[]> | null = null;
  const topsOfRepos = () =>
    (repoTops ??= mapLimit(d.repos, FOLDERS_AT_ONCE, async (repo) => {
      const { exists } = await look(repo.path);
      const top = exists ? await topOf(repo.path) : null;
      return top ? [{ repo, ...top }] : [];
    }).then((tops) => tops.flat()));

  const repoOf = async (
    folder: string,
    key: string,
    exists: boolean,
  ): Promise<Repo | null> => {
    // Never by the folders above one that is gone.
    if (!exists) return repoFolders.get(key)?.[0] ?? null;
    const top = await topOf(folder);
    if (!top) return null;
    const tops = await topsOfRepos();
    const linked = tops.filter((t) => t.git === top.git).map((t) => t.repo);
    // Of repositories that share a git folder (a worktree added on its own), the one the folder is in.
    const under = closest(repoFolders, key).find((r) => linked.includes(r));
    const clone = tops.find((t) => t.remote && t.remote === top.remote);
    return under ?? linked[0] ?? clone?.repo ?? null;
  };

  const folders = [...new Set(found.map((s) => s.folder))];
  let looked = 0;
  const looks = await mapLimit(folders, FOLDERS_AT_ONCE, async (folder) => {
    if (++looked % PER_TICK === 0) await tick();
    const { key, exists } = await look(folder);
    const tasks = closest(worktrees, key).toSorted(
      (a, b) => madeAt(a) - madeAt(b),
    );
    const repo = tasks.length ? null : await repoOf(folder, key, exists);
    const place: Place = {
      worktrees: tasks,
      repoId: repo?.id ?? null,
      byHandBrainId: closest(byHand, key)[0]?.brainId ?? null,
    };
    return [folder, { key, place }] as const;
  });
  const places = new Map(looks);

  const placed: Placed[] = [];
  const notPlaced = new Map<string, { folder: string; sessions: number }>();
  for (const [i, session] of found.entries()) {
    if ((i + 1) % PER_TICK === 0) await tick();
    const { key, place } = places.get(session.folder)!;
    const [oldest] = place.worktrees;
    if (oldest) {
      // Of several tasks that had the path, the last one made before the session ended.
      const w = place.worktrees.findLast((t) => madeAt(t) <= session.last);
      placed.push({
        session,
        repoId: (w ?? oldest).repoId,
        // Older than every task there: the repository's, but none of these tasks' work.
        ...(w
          ? {
              work: workKey(w.task),
              title: w.task.workItem?.title ?? w.task.name,
            }
          : byBranch(session, p)),
      });
    } else if (place.repoId !== null)
      placed.push({ session, repoId: place.repoId, ...byBranchOrDay(session) });
    else if (place.byHandBrainId !== null)
      placed.push({
        session,
        repoId: '',
        byHandBrainId: place.byHandBrainId,
        ...byBranch(session, p),
      });
    else {
      const row = notPlaced.get(key) ?? { folder: session.folder, sessions: 0 };
      row.sessions++;
      notPlaced.set(key, row);
    }
  }
  return {
    placed,
    notPlaced: [...notPlaced.values()].sort(
      (a, b) => b.sessions - a.sessions || a.folder.localeCompare(b.folder),
    ),
  };
}

type Named = Pick<Placed, 'work' | 'title'>;

/** A session's work by its branch, else by its folder's name. */
function byBranch(s: FoundSession, p: typeof nodePath): Named {
  const name = s.branch ?? p.basename(p.resolve(s.folder));
  return { work: branchWork(name), title: name };
}

/** A session's work in a repository by its branch; on `main` or `master`, or without a branch, a work per day. */
function byBranchOrDay(s: FoundSession): Named {
  const branch = s.branch ?? 'main';
  if (branch !== 'main' && branch !== 'master')
    return { work: branchWork(branch), title: branch };
  const day = dayKey(new Date(s.first));
  return { work: branchWork(`${branch}-${day}`), title: `${branch} on ${day}` };
}
