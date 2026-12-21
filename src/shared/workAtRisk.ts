/**
 * What removing a repository, or letting Shellie keep a copy of it, would lose: read by main before the person
 * confirms, shown in place, and read again by main when the person confirms. Shared by main and the window.
 */

import { plural } from './text';

/** Work in a repository's folder that exists nowhere else. Names only, never contents. */
export type WorkAtRisk = {
  /** Files with changes not committed (each untracked file counts). */
  uncommitted: number;
  /** Shellie's settings file (`.shellie.yml`) is among them: changed and not committed, or never committed. */
  settingsFile: boolean;
  /**
   * The first few of them that look like settings (`.env`, `.env.*`, the `copy:` sources) and git does not track:
   * named, since a copy never has them. Absent: none.
   */
  settingsNames?: string[];
  /** Local branches with commits that are on no remote, by name. */
  unpushed: string[];
  /** Commits on a detached HEAD that no branch and no remote holds. */
  detached: number;
  stashes: number;
  /**
   * Files and folders git ignores (a folder counts once): `count`, and `names` the first few that look like settings
   * (`.env`, `.env.*`, the repository's `copy:` sources), which tasks copy from this folder.
   */
  ignored: { count: number; names: string[] };
  /**
   * For a removal: the finished tasks' worktrees beside the clone with changes not committed, by folder name; and
   * every worktree of the clone in another folder (`elsewhere`), with or without changes, since it stops working
   * when the clone goes.
   */
  worktrees: { name: string; uncommitted: number; elsewhere?: true }[];
};

/** What `repos:remove` would do with a repository. */
export type RemovalCheck = {
  /** Shellie's own copy (`managed`, inside the workspaces folder): the removal deletes its folder. */
  deletesFolder: boolean;
  /** Why the removal is refused now (an open task, a terminal open in the folder, a dream, a bot), else null. */
  refusal: string | null;
  /**
   * What deleting the folder loses; null when nothing is deleted, or when the folder could not be read
   * (`unreadable`), or when an earlier removal already deleted part of it (`unfinished`).
   */
  work: WorkAtRisk | null;
  /** Shellie could not read what is in the folder. */
  unreadable?: boolean;
  /** An earlier removal stopped half way (a file was in use): Remove finishes it. */
  unfinished?: boolean;
  /** The local files Shellie keeps for its clone, by path: deleted with it. Absent when nothing is deleted or kept. */
  localFiles?: string[];
  /** What was shown, for `repos:remove`: main refuses when it then finds more than this. */
  seen: string;
};

/** How many local files are named. */
const FILES_SHOWN = 5;

/** The first few file names, and how many more there are. */
export function fileNames(files: readonly string[]): string {
  const more = files.length - FILES_SHOWN;
  return `${files.slice(0, FILES_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** The local files a removal deletes, in one sentence; null when there are none. */
export const localFilesWords = (
  files: readonly string[] | undefined,
): string | null =>
  files?.length
    ? `The local files Shellie keeps for it are deleted too: ${fileNames(files)}.`
    : null;

/** What "Let Shellie keep it" would do with an own folder. */
export type KeepCheck = {
  /** Why it cannot be offered now, else null. */
  refusal: string | null;
  /** What is in that folder and will not be in Shellie's copy; null when it could not be read (`unreadable`). */
  work: WorkAtRisk | null;
  unreadable?: boolean;
  /** What was shown, for `project:keep`: main refuses when it then finds more than this. */
  seen: string;
};

/** No work at all. */
export const NO_WORK: WorkAtRisk = {
  uncommitted: 0,
  settingsFile: false,
  unpushed: [],
  detached: 0,
  stashes: 0,
  ignored: { count: 0, names: [] },
  worktrees: [],
};

/**
 * The work in plain sentences, one per kind; empty when there is none. `keep`: said of what Shellie's copy will not
 * have; `remove`: said of what is deleted.
 */
export function workWords(
  w: WorkAtRisk | null,
  as: 'keep' | 'remove',
): string[] {
  if (!w) return [];
  const out: string[] = [];
  if (w.settingsFile)
    out.push(
      as === 'keep'
        ? 'Shellie’s settings file for this repository is not committed. Shellie’s copy will not have it.'
        : 'Shellie’s settings file for this repository is not committed.',
    );
  const others = w.uncommitted - (w.settingsFile ? 1 : 0);
  if (others > 0)
    out.push(
      `${plural(others, w.settingsFile ? 'other file has' : 'file has', w.settingsFile ? 'other files have' : 'files have')} changes that are not committed${
        w.settingsNames?.length
          ? `, such as ${w.settingsNames.join(', ')}, which git does not track`
          : ''
      }.`,
    );
  if (w.unpushed.length > 0)
    out.push(
      `${w.unpushed.length === 1 ? 'Branch' : 'Branches'} ${w.unpushed.join(', ')} ${w.unpushed.length === 1 ? 'has' : 'have'} commits that are not pushed.`,
    );
  if (w.detached > 0)
    out.push(
      `${plural(w.detached, 'commit is', 'commits are')} on no branch and not pushed.`,
    );
  if (w.stashes > 0)
    out.push(`${plural(w.stashes, 'stash is', 'stashes are')} kept in it.`);
  if (w.ignored.count > 0)
    out.push(
      `${plural(w.ignored.count, 'file or folder git ignores is', 'files or folders git ignores are')} only there${
        w.ignored.names.length ? `, such as ${w.ignored.names.join(', ')}` : ''
      }.`,
    );
  for (const t of w.worktrees)
    out.push(
      t.elsewhere
        ? `A worktree of it in another folder, ${t.name}, stops working${
            t.uncommitted > 0
              ? `; it has ${plural(t.uncommitted, 'file', 'files')} with changes that are not committed`
              : ''
          }.`
        : `The finished task folder ${t.name} has ${plural(t.uncommitted, 'file', 'files')} with changes that are not committed.`,
    );
  return out;
}

/**
 * Whether `now` holds work `shown` did not: a count that grew, or a branch, settings name or task folder that is
 * new. Less than shown is fine: the person agreed to lose more.
 */
export function moreThan(now: WorkAtRisk, shown: WorkAtRisk): boolean {
  if (
    now.uncommitted > shown.uncommitted ||
    now.detached > shown.detached ||
    now.stashes > shown.stashes ||
    now.ignored.count > shown.ignored.count ||
    (now.settingsFile && !shown.settingsFile)
  )
    return true;
  if (now.unpushed.some((b) => !shown.unpushed.includes(b))) return true;
  if (now.ignored.names.some((n) => !shown.ignored.names.includes(n)))
    return true;
  if (
    (now.settingsNames ?? []).some(
      (n) => !(shown.settingsNames ?? []).includes(n),
    )
  )
    return true;
  return now.worktrees.some((t) => {
    const was = shown.worktrees.find((x) => x.name === t.name);
    return !was || t.uncommitted > was.uncommitted;
  });
}
