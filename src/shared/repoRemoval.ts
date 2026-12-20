/**
 * What removing a repository, or letting Shellie keep a copy of it, would lose: read by main before the person
 * confirms, shown in place. Shared by main and the window.
 */

/** Work in a repository's folder that exists nowhere else. */
export type WorkAtRisk = {
  /** Files with changes not committed (untracked files count too). */
  uncommitted: number;
  /** Local branches with commits that are on no remote, by name. */
  unpushed: string[];
  stashes: number;
};

/** What `repos:remove` would do with a repository. */
export type RemovalCheck = {
  /** Shellie's own copy (`managed`, inside the workspaces folder): the removal deletes its folder. */
  deletesFolder: boolean;
  /** Why the removal is refused now (an open task, a terminal open in the folder), else null. */
  refusal: string | null;
  /** What deleting the folder loses; null when nothing is deleted or the folder could not be read. */
  work: WorkAtRisk | null;
};

/** What "Let Shellie keep it" would do with an own folder. */
export type KeepCheck = {
  /** Why it cannot be offered now, else null. */
  refusal: string | null;
  /** Where the person's folder is: it stays as it is. */
  folder: string;
  /** What is in that folder and will not be in Shellie's copy; null when the folder could not be read. */
  work: WorkAtRisk | null;
};

/** Whether `work` holds anything. */
export const hasWork = (w: WorkAtRisk | null): w is WorkAtRisk =>
  !!w && (w.uncommitted > 0 || w.unpushed.length > 0 || w.stashes > 0);

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The work in plain sentences, one per kind; empty when there is none. */
export function workWords(w: WorkAtRisk | null): string[] {
  if (!w) return [];
  const out: string[] = [];
  if (w.uncommitted > 0)
    out.push(
      `${plural(w.uncommitted, 'file has', 'files have')} changes that are not committed.`,
    );
  if (w.unpushed.length > 0)
    out.push(
      `${w.unpushed.length === 1 ? 'Branch' : 'Branches'} ${w.unpushed.join(', ')} ${w.unpushed.length === 1 ? 'has' : 'have'} commits that are not pushed.`,
    );
  if (w.stashes > 0)
    out.push(`${plural(w.stashes, 'stash is', 'stashes are')} kept in it.`);
  return out;
}
