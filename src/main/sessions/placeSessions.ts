/** Which repository, and which piece of work in it, each agent session on this computer belongs to. */

import nodePath from 'node:path';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { dayKey } from '../../shared/time';
import type { Repo, Task } from '../../shared/types';
import { branchWork, workKey } from '../../shared/ways';
import { taskWorkspaces } from '../../shared/workspaces';
import { mapLimit, tick } from '../async';
import { isInside, pathKey } from '../paths';
import type { FoundSession } from './allSessions';
import { realFolders } from './realFolders';

export type Placed = {
  session: FoundSession;
  /** Empty for a session placed by hand, which is in a brain but in no repository Shellie knows. */
  repoId: string;
  /** `item-<work item>` or `branch-<slug>`, as in a `Sighting`. */
  work: string;
  title: string;
  /** Set only for a session placed by hand: the brain its folder was given to, and the folder as it was given. */
  byHandBrainId?: string;
  byHandFolder?: string;
};
type ByHand = { folder: string; brainId: string };

type Top = { commonDir: string; remote: string | null };
type Worktree = { task: Task; repoId: string; folder: string };
/** What git said of a repository's own folder. */
type Known = { repo: Repo; git: string; remote: string | null };
/** What is known of one folder, however many sessions it had. */
type Place = {
  /** The tasks whose worktree it is, or is in, oldest first. */
  worktrees: Worktree[];
  repoId: string | null;
  /** In a repository or a task's folder Shellie knows, so never given by hand. */
  ours: boolean;
  byHand: ByHand | null;
};

/**
 * How many folders are asked about at once; fewer than Node's four file threads, so that a slow drive leaves some to
 * the rest of the app.
 */
const FOLDERS_AT_ONCE = 2;
/** How many sessions or folders are gone through before the rest of the app gets a turn. */
const PER_TICK = 200;

/** The worktrees whose task's repository has this git folder. */
const agreeing = (
  worktrees: readonly Worktree[],
  git: string,
  tops: readonly Known[],
) =>
  worktrees.filter((w) =>
    tops.some((t) => t.repo.id === w.repoId && t.git === git),
  );

const madeAt = (w: Worktree) => Date.parse(w.task.createdAt) || 0;

/**
 * Places each session by the first rule that matches: the task whose worktree it was in, the repository whose git
 * folder it has (its checkout, or a worktree no task made), the one whose remote it has (another clone), then a folder
 * a person gave to a brain (`byHand`).
 *
 * Lying under a repository's or a task's path is not enough: another repository can be inside it (a clone, a
 * submodule) or have taken its place, and that may be another customer's. So git is asked of every folder that exists,
 * and a task counts only when git names its repository; without an answer, or when the folder cannot be looked at, the
 * session is not placed. A folder that is gone is placed only by the closest path that was stored: exactly a
 * repository's own, or a task's worktree at or above it. When that worktree is still there, git is asked about what is
 * left above the folder, and has to name the task's repository too.
 *
 * `byHand` is for exactly the folders it names, never one below: that may be another customer's. It never reaches into
 * a repository or a task's worktree Shellie knows: what the rules do not place there stays not placed (and is not
 * `assignable`), or a git that fails would hand it to another brain.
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
    byHand?: ByHand[];
    /** Sessions in these folders or below are left out of both lists (the brains' own). */
    leaveOut?: string[];
    /** For tests: the path rules of another platform. */
    path?: typeof nodePath;
  },
): Promise<{
  placed: Placed[];
  notPlaced: { folder: string; sessions: number; assignable: boolean }[];
}> {
  const p = d.path ?? nodePath;
  const real = realFolders(p);
  /** One key for every spelling of a folder: through links, and in any case on Windows. */
  const look = async (folder: string) => {
    const r = await real(folder);
    return { key: pathKey(r.real, p.sep), state: r.state, nearest: r.nearest };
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
  /** The items whose folder is `key` or holds it, by folder, from the closest up. */
  const above = <T>(items: ReadonlyMap<string, T[]>, key: string) => {
    const out: { at: string; items: T[] }[] = [];
    for (let at = key; ; at = p.dirname(at)) {
      const here = items.get(at);
      if (here) out.push({ at, items: here });
      if (p.dirname(at) === at) return out;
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
  const leaveOut = await byKey(d.leaveOut ?? [], (folder) => folder);
  /** Every task's folder, one whose repository Shellie no longer has too: never given by hand. */
  const taskFolders = await byKey(
    d.tasks.flatMap((t) => taskWorkspaces(t).map((w) => w.worktreePath)),
    (folder) => folder,
  );

  /** What git says of a folder that exists: its git folder's key and its remote's identity. Each folder once. */
  type Asked = { git: string; remote: string | null } | null;
  const asked = new Map<string, Promise<Asked>>();
  const ask = async (folder: string): Promise<Asked> => {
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
  const topOf = (folder: string): Promise<Asked> => {
    let answer = asked.get(folder);
    if (!answer) asked.set(folder, (answer = ask(folder)));
    return answer;
  };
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

  /** A folder that is gone: by the closest path stored for it, and git's word on what is left below that path. */
  const goneBelongs = async (
    key: string,
    nearest: string | null,
  ): Promise<Belongs> => {
    const stored = above(worktrees, key)[0];
    const registered = above(repoFolders, key)[0];
    if (registered && !(stored && stored.at.length >= registered.at.length))
      // Never in a repository it only lies under: it may have been another project's.
      return registered.at === key
        ? { worktrees: [], repo: registered.items[0] }
        : NOWHERE;
    if (!stored) return NOWHERE;
    // The worktree itself is gone too: its path is all there is.
    if (nearest === null || !isInside(stored.at, pathKey(nearest, p.sep), p))
      return { worktrees: stored.items, repo: null };
    const top = await topOf(nearest);
    if (!top) return NOWHERE;
    const tops = await topsOfRepos();
    return { worktrees: agreeing(stored.items, top.git, tops), repo: null };
  };

  /** The tasks, else the repository, a folder belongs to. */
  const belongs = async (folder: string): Promise<Belongs> => {
    const { key, state, nearest } = await look(folder);
    if (state === 'unknown') return NOWHERE;
    if (state === 'gone') return goneBelongs(key, nearest);
    const top = await topOf(folder);
    if (!top) return NOWHERE;
    const tops = await topsOfRepos();
    const stored = above(worktrees, key);
    const registered = above(repoFolders, key);
    const agreed = agreeing(stored[0]?.items ?? [], top.git, tops);
    if (agreed.length) return { worktrees: agreed, repo: null };
    const linked = tops.filter((t) => t.git === top.git).map((t) => t.repo);
    // Of repositories that share a git folder (a worktree added on its own), the one the folder is in.
    const under = registered[0]?.items.find((r) => linked.includes(r));
    if (under ?? linked[0]) return { worktrees: [], repo: under ?? linked[0] };
    // It may be of a repository git gave no answer for: then another clone of it is not the one it was in.
    const answered = new Set(tops.map((t) => t.repo.id));
    const unsure = [
      ...stored.flatMap((s) => s.items.map((w) => w.repoId)),
      ...registered.flatMap((r) => r.items.map((repo) => repo.id)),
    ].some((id) => !answered.has(id));
    const clone = unsure
      ? undefined
      : tops.find((t) => t.remote && t.remote === top.remote);
    return { worktrees: [], repo: clone?.repo ?? null };
  };

  const folders = [...new Set(found.map((s) => s.folder))];
  let looked = 0;
  const looks = await mapLimit(folders, FOLDERS_AT_ONCE, async (folder) => {
    if (++looked % PER_TICK === 0) await tick();
    const { key } = await look(folder);
    if (above(leaveOut, key).length) return [folder, null] as const;
    const { worktrees: tasks, repo } = await belongs(folder);
    const ours =
      above(repoFolders, key).length > 0 || above(taskFolders, key).length > 0;
    const place: Place = {
      worktrees: tasks.toSorted((a, b) => madeAt(a) - madeAt(b)),
      repoId: repo?.id ?? null,
      ours,
      byHand: ours ? null : (byHand.get(key)?.[0] ?? null),
    };
    return [folder, { key, place }] as const;
  });
  const places = new Map(looks);

  const placed: Placed[] = [];
  const notPlaced = new Map<
    string,
    { folder: string; sessions: number; assignable: boolean }
  >();
  for (const [i, session] of found.entries()) {
    if ((i + 1) % PER_TICK === 0) await tick();
    const at = places.get(session.folder);
    if (!at) continue;
    const { key, place } = at;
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
    else if (place.byHand)
      placed.push({
        session,
        repoId: '',
        byHandBrainId: place.byHand.brainId,
        byHandFolder: place.byHand.folder,
        ...byBranch(session, p),
      });
    else {
      const row = notPlaced.get(key) ?? {
        folder: session.folder,
        sessions: 0,
        assignable: !place.ours,
      };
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
