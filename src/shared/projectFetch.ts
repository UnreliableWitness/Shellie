/**
 * Where the fetch of a project's repository is (the fetch queue in main), as the window shows it. Shared by main and
 * the window.
 */

/** The part of a fetch git is in (see `fetchRepository`'s progress). */
export type FetchStep = 'connecting' | 'receiving' | 'checking-out';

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

/** One repository to fetch: its git identity (`remoteIdentity`), its page's clean address and its default branch. */
export type FetchItem = {
  identity: string;
  address: string;
  defaultBranch: string;
  /** Added by its link: nothing of it runs here before a person's yes (`Repo.asksFirst`). */
  asksFirst?: boolean;
};
