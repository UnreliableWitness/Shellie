import type { ReviewRepo } from '../../shared/review';

/** A repo group folded or opened by hand, valid while the repo's files are what they were then. */
export type RepoFold = { how: 'open' | 'closed'; at: string };

/** The repo's files and their content: a hand-made fold lasts until this changes. */
export const repoSignature = (repo: ReviewRepo): string =>
  repo.files.map((f) => `${f.path}:${f.hash}`).join('\n');

/** Whether the repo's group is folded: only by hand, and only while its files are unchanged. */
export function isFolded(
  repo: ReviewRepo,
  fold: RepoFold | undefined,
): boolean {
  return !!fold && fold.at === repoSignature(repo) && fold.how === 'closed';
}
