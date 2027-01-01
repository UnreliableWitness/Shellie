/**
 * Where the fetch of a project's repository is (the fetch queue in main), as the window shows it. Shared by main and
 * the window.
 */

/**
 * The part of a fetch git is in (see `fetchRepository`'s progress). `first-commit`: an empty repository gets its first
 * commit before it is fetched (`project:firstCommit`).
 */
export type FetchStep =
  | 'first-commit'
  | 'connecting'
  | 'receiving'
  | 'checking-out';

export type FetchState =
  | { state: 'waiting' }
  /** `megabytes`: what came in so far, once git says. */
  | {
      state: 'fetching';
      step: FetchStep;
      percent: number | null;
      megabytes?: number;
    }
  /** `note`: what the fetch said about how it went (a branch fallback), when it said something. */
  | { state: 'done'; repoId: string; note?: string }
  | { state: 'failed'; reason: string; message: string }
  | { state: 'cancelled' };

/** Whether a fetch is under way: waiting its turn or fetching. */
export const isUnderWay = (s: FetchState): boolean =>
  s.state === 'waiting' || s.state === 'fetching';

/**
 * Whether a fetch ended because the repository has no commit: the server has none (`empty`), or did not take the one
 * Shellie made (`no-first-commit`).
 */
export const isStillEmpty = (s: FetchState | undefined): boolean =>
  s?.state === 'failed' &&
  (s.reason === 'empty' || s.reason === 'no-first-commit');

/** What a screen adds to the message of an `empty` fetch where it offers "Make the first commit". */
export const FIRST_COMMIT_OFFER =
  'Shellie can make the first one: a README with the project’s name.';

/** One repository to fetch: its git identity (`remoteIdentity`), its page's clean address and its default branch. */
export type FetchItem = {
  identity: string;
  address: string;
  defaultBranch: string;
  /** Added by its link: nothing of it runs here before a person's yes (`Repo.asksFirst`). */
  asksFirst?: boolean;
};
