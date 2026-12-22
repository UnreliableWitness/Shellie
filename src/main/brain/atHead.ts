/**
 * What was worked out from a brain's history, kept until the history moves: opening a brain, and every change of it,
 * asks for the same logs again, and most changes make no commit. On Windows one git call costs about 100 ms, so where
 * HEAD is comes from the files git keeps, not from git.
 */
import type { GitClient } from '../services/GitClient';
import { headOfFolder } from './share/onDisk';

type Git = Pick<GitClient, 'run'>;

/**
 * Keeps one answer per brain folder for the HEAD (and `key`: whatever else it depends on) it was made at; asks that
 * come while it is being made share it. `make` gets the commit to read from, so a commit landing meanwhile is not in
 * an answer kept for the one before; without a HEAD it gets 'HEAD' and nothing is kept, nor is a failure. The answer
 * is shared: callers must not change it.
 */
export function keptAtHead<T>() {
  const kept = new Map<string, { at: string; value: Promise<T> }>();
  return {
    async get(
      git: Git,
      dir: string,
      key: string,
      make: (rev: string) => Promise<T>,
    ): Promise<T> {
      const head = await headOfFolder(git, dir);
      if (!head) {
        kept.delete(dir);
        return make('HEAD');
      }
      const at = `${head} ${key}`;
      const had = kept.get(dir);
      if (had?.at === at) return had.value;
      const entry = { at, value: make(head) };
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
