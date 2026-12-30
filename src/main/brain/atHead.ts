/**
 * What was worked out from a brain's history, kept until the history moves: opening a brain, and every change of it,
 * asks for the same logs again, and most changes make no commit. On Windows one git call costs about 100 ms, so where
 * HEAD is comes from the files git keeps, not from git.
 */
import type { GitClient } from '../services/GitClient';
import { commitsSince, type LoggedCommit } from './newCommits';
import { headOfFolder } from './share/onDisk';

type Git = Pick<GitClient, 'run'>;

/**
 * Keeps one answer per brain folder for the HEAD (and `key`: whatever else it depends on) it was made at; asks that
 * come while it is being made share it. `make` gets the commit to read from, so a commit landing meanwhile is not in
 * an answer kept for the one before; without a HEAD it gets 'HEAD' and nothing is kept, nor is a failure. The answer
 * is shared: callers must not change it.
 *
 * `add`: the answer after the commits (newest first) that came on top of the HEAD it was made at, without changing the
 * one it is given; undefined when they do not tell. Without it, or when the history did not simply go on, `make` reads
 * it anew.
 */
export function keptAtHead<T>() {
  type Entry = { head: string; key: string; value: Promise<T> };
  const kept = new Map<string, Entry>();
  const goOn = async (
    git: Git,
    dir: string,
    had: Entry,
    head: string,
    add: (had: T, commits: LoggedCommit[]) => T | undefined,
  ): Promise<T | undefined> => {
    const before = await had.value.then(
      (value) => ({ value }),
      () => null,
    );
    const commits = before && (await commitsSince(git, dir, had.head, head));
    return before && commits ? add(before.value, commits) : undefined;
  };
  return {
    async get(
      git: Git,
      dir: string,
      key: string,
      make: (rev: string) => Promise<T>,
      add?: (had: T, commits: LoggedCommit[]) => T | undefined,
    ): Promise<T> {
      const head = await headOfFolder(git, dir);
      if (!head) {
        kept.delete(dir);
        return make('HEAD');
      }
      const had = kept.get(dir);
      if (had?.head === head && had.key === key) return had.value;
      const value =
        add && had?.key === key
          ? goOn(git, dir, had, head, add).then((v) =>
              v === undefined ? make(head) : v,
            )
          : make(head);
      const entry: Entry = { head, key, value };
      kept.set(dir, entry);
      entry.value.catch(() => {
        if (kept.get(dir) === entry) kept.delete(dir);
      });
      return entry.value;
    },
    forget(dir: string): void {
      kept.delete(dir);
    },
  };
}
