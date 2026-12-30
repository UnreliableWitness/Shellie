import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { DocsWatcher } from '../docs/DocsWatcher';
import type { GitClient } from '../services/GitClient';
import { indexStamp } from '../services/gitAnswers';
import { changedPaths, ignoredPaths, untrackedPaths } from './reviewGit';

/** How long an answer is built on at most: a watcher can miss changes, and a global ignore file is not watched. */
const KEPT_MS = 30_000;
/** Worktrees remembered at most. */
const MAX_KEPT = 50;

type Kept = {
  base: string;
  /** Where the watcher stood before git was asked. */
  seen: number;
  /** The index and the settings then. */
  stamp: string;
  /** `n`: the entries git listed, which is what the Changes page counts. */
  diff: { paths: ReadonlySet<string>; n: number; at: number };
  untracked: { paths: ReadonlySet<string>; at: number };
  /** Paths looked at already that are no new files: tracked, or ignored. */
  settled: ReadonlySet<string>;
  /** Null until a changed file was found that git may ignore. */
  ignored: ReadonlySet<string> | null;
};

type Now = 'file' | 'folder' | 'gone';

const nowAt = async (file: string): Promise<Now> => {
  try {
    return (await fs.lstat(file)).isDirectory() ? 'folder' : 'file';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'gone';
    throw e;
  }
};

/** Whether git ignores `p`: by itself, or for a folder above it. */
function isIgnored(ignored: ReadonlySet<string> | null, p: string): boolean {
  if (!ignored?.size) return false;
  if (ignored.has(p) || ignored.has(`${p}/`)) return true;
  for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/', i + 1))
    if (ignored.has(p.slice(0, i + 1))) return true;
  return false;
}

/**
 * The number of files All changes lists for a worktree, asked after every burst of changes in it. Each half of the
 * answer (the diff with the base, the untracked files) is a git process of its own, and is only asked again when one of
 * the changed paths can change it: a build writing in an ignored folder asks nothing, an edit of a new file asks
 * nothing, an edit of a tracked file asks the diff.
 */
export class ChangeCounter {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly git: GitClient,
    /** Absent, or a folder it does not watch: git is asked every time. */
    private readonly watcher?: Pick<DocsWatcher, 'seen' | 'changedSince'>,
    private readonly now: () => number = Date.now,
  ) {}

  async count(worktree: string, base: string): Promise<number> {
    // All before git runs: what changes meanwhile is looked at again the next time.
    const at = this.now();
    const seen = this.watcher?.seen(worktree) ?? null;
    const stamp = seen === null ? null : await indexStamp(worktree);
    if (seen === null || stamp === null) {
      this.kept.delete(worktree);
      const [diff, untracked] = await Promise.all([
        changedPaths(this.git, worktree, base),
        untrackedPaths(this.git, worktree),
      ]);
      return diff.length + untracked.length;
    }
    const last = this.kept.get(worktree);
    const had = last?.base === base && last.stamp === stamp ? last : null;
    const changed = had
      ? await this.changes(worktree, had).catch(() => null)
      : null;
    const fresh = (part: { at: number }) => at - part.at < KEPT_MS;
    const keepDiff = had && changed && !changed.diff && fresh(had.diff);
    const keepList = had && changed && !changed.list && fresh(had.untracked);
    const [diff, untracked] = await Promise.all([
      keepDiff
        ? had.diff
        : changedPaths(this.git, worktree, base).then((p) => ({
            paths: new Set(p),
            n: p.length,
            at,
          })),
      keepList
        ? had.untracked
        : untrackedPaths(this.git, worktree).then((p) => ({
            paths: new Set(p),
            at,
          })),
    ]);
    const known = had && changed && !changed.rules ? had : null;
    const settled = new Set(known?.settled);
    let ignored = known?.ignored ?? null;
    if (changed) {
      for (const p of changed.gone) settled.delete(p);
      const old = changed.there.filter((p) => !untracked.paths.has(p));
      // Neither new nor different: git may ignore it, and then more like it come (a build, a log).
      if (old.some((p) => !settled.has(p) && !diff.paths.has(p)))
        ignored = await ignoredPaths(this.git, worktree)
          .then((p) => new Set(p))
          .catch(() => ignored);
      for (const p of old) settled.add(p);
    }
    if (!last && this.kept.size >= MAX_KEPT) this.kept.clear();
    this.kept.set(worktree, {
      base,
      seen,
      stamp,
      diff,
      untracked,
      settled,
      ignored,
    });
    return diff.n + untracked.paths.size;
  }

  /** What the paths that changed since `had` can have changed; null when they are not known. */
  private async changes(worktree: string, had: Kept) {
    const paths = this.watcher?.changedSince(worktree, had.seen);
    if (!paths) return null;
    const out = {
      diff: false,
      list: false,
      /** An ignore file changed: what git ignores is not known any more. */
      rules: false,
      there: [] as string[],
      gone: [] as string[],
    };
    const isRules = (p: string) => path.posix.basename(p) === '.gitignore';
    const open = paths.filter(
      ({ path: p }) => isRules(p) || !isIgnored(had.ignored, p),
    );
    const now = await Promise.all(
      open.map(({ path: p }) => nowAt(path.join(worktree, p))),
    );
    open.forEach(({ path: p, moved }, i) => {
      if (isRules(p)) out.rules = out.list = true;
      if (now[i] === 'folder') {
        // Windows also reports a folder when something in it changed, and that has an event of its own.
        if (!moved) return;
        out.there.push(p);
        out.diff = out.list = true;
        return;
      }
      const wasNew = had.untracked.paths.has(p);
      if (now[i] === 'gone') {
        out.gone.push(p);
        out.diff = true;
        // A folder that went can have held new files.
        out.list ||=
          wasNew || [...had.untracked.paths].some((u) => u.startsWith(`${p}/`));
        return;
      }
      out.there.push(p);
      if (wasNew) return;
      out.diff = true;
      out.list ||= !had.settled.has(p);
    });
    return out;
  }
}
