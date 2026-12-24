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
  /** The tasks whose worktree it is, or is in, oldest first. */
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
 * Places each session by the first rule that matches: the task whose worktree it was in, the repository whose git
 * folder it has (its checkout, or a worktree no task made), the one whose remote it has (another clone), then a folder
 * a person gave to a brain (`byHand`).
 *
 * Lying under a repository's or a task's path is not enough: another repository can be inside it (a clone, a
 * submodule) or have taken its place, and that may be another customer's. So git is asked of every folder that exists,
 * and a task counts only when git names its repository; without an answer, or when the folder cannot be looked at, the
 * session is not placed. A folder that is gone is placed only by a path that was stored: a task's worktree, at or
 * above it, or exactly a repository's own path.
 *
 * `byHand` never reaches into a repository or a task's worktree Shellie knows: what the rules do not place there stays
 * not placed, or a git that fails would hand it to another brain.
 *
 * `found` is without Shellie's own runs (`isOwnRun`), so their folders are not in `notPlaced` either.
 */
export async function placeSessions(
  found: FoundSession[],
  d: {
    tasks: Task[];
    repos: Repo[];
    /**
     * The git folder and `origin` of a folder that exists; null when it is in no repository. Asked of every such
     * folder, so it has to have a timeout: a git that hangs would hold up the whole listing.
     */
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
    return { key: pathKey(r.real, p.sep), state: r.state };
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
  /** Every task's folder, one whose repository Shellie no longer has too: never given by hand. */
  const taskFolders = await byKey(
    d.tasks.flatMap((t) => taskWorkspaces(t).map((w) => w.worktreePath)),
    (folder) => folder,
  );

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
  /** Asked once, and only when git knows a folder that exists. */
  let repoTops: Promise<Known[]> | null = null;
  const topsOfRepos = () =>
    (repoTops ??= mapLimit(d.repos, FOLDERS_AT_ONCE, async (repo) => {
      const { state } = await look(repo.path);
      const top = state === 'exists' ? await topOf(repo.path) : null;
      return top ? [{ repo, ...top }] : [];
    }).then((tops) => tops.flat()));

  type Belongs = { worktrees: Worktree[]; repo: Repo | null };
  const NOWHERE: Belongs = { worktrees: [], repo: null };
  /** The tasks, else the repository, a folder belongs to. */
  const belongs = async (folder: string): Promise<Belongs> => {
    const { key, state } = await look(folder);
    if (state === 'unknown') return NOWHERE;
    const stored = closest(worktrees, key);
    if (state === 'gone')
      return stored.length
        ? { worktrees: stored, repo: null }
        : // Never by the folders above it.
          { worktrees: [], repo: repoFolders.get(key)?.[0] ?? null };
    const top = await topOf(folder);
    if (!top) return NOWHERE;
    const tops = await topsOfRepos();
    const linked = tops.filter((t) => t.git === top.git).map((t) => t.repo);
    const agreed = stored.filter((w) => linked.some((r) => r.id === w.repoId));
    if (agreed.length) return { worktrees: agreed, repo: null };
    // Of repositories that share a git folder (a worktree added on its own), the one the folder is in.
    const under = closest(repoFolders, key).find((r) => linked.includes(r));
    const clone = tops.find((t) => t.remote && t.remote === top.remote);
    return { worktrees: [], repo: under ?? linked[0] ?? clone?.repo ?? null };
  };

  const folders = [...new Set(found.map((s) => s.folder))];
  let looked = 0;
  const looks = await mapLimit(folders, FOLDERS_AT_ONCE, async (folder) => {
    if (++looked % PER_TICK === 0) await tick();
    const { key } = await look(folder);
    const { worktrees: tasks, repo } = await belongs(folder);
    const ours =
      closest(repoFolders, key).length > 0 ||
      closest(taskFolders, key).length > 0;
    const place: Place = {
      worktrees: tasks.toSorted((a, b) => madeAt(a) - madeAt(b)),
      repoId: repo?.id ?? null,
      byHandBrainId: ours ? null : (closest(byHand, key)[0]?.brainId ?? null),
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
