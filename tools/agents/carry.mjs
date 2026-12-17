// A review carries over GitHub's "Update branch": a merge of main into the PR that GitHub made (it refuses when
// there is a conflict), so the PR's own code is what was reviewed. Without this, bringing a PR up to date cost a
// full new review every time another PR merged.
const MERGE_OF_MAIN = /^Merge branch 'main' into /;

/** Whether a commit (GitHub's API shape) is GitHub's own merge of main into a PR branch. */
export const isMergeOfMain = (c) =>
  c?.parents?.length === 2 &&
  MERGE_OF_MAIN.test(c.commit?.message ?? '') &&
  c.commit?.committer?.name === 'GitHub';

/**
 * @param {{ getCommit(sha: string): Promise<any> }} gh
 * @param {string} head the PR's head commit
 * @param {Record<string, any>} reviews the PR's reviews by commit
 * @returns {Promise<{ sha: string, review: any } | null>} the review of the last reviewed commit, when only
 *   GitHub's merges of main came after it
 */
export async function carriedReview(gh, head, reviews) {
  let sha = head;
  for (let i = 0; i < 10; i++) {
    const c = await gh.getCommit(sha);
    if (!isMergeOfMain(c)) return null;
    sha = c.parents[0].sha;
    const review = reviews[sha];
    if (review) return review.verdict === 'error' ? null : { sha, review };
  }
  return null;
}

/**
 * A verification carries over only the poller's own "update the branch with main": every step back from the head is
 * shaped like GitHub's merge of main AND its first parent is a head the poller itself asked GitHub to update. The
 * shape alone is free text a commit can forge; the poller's own record is not.
 * @param {{ getCommit(sha: string): Promise<any> }} gh
 * @param {string} head the PR's head commit
 * @param {Record<string, any>} verify the PR's verifications by commit
 * @param {string[] | undefined} updatedFrom the heads the poller asked GitHub to update with main
 * @returns {Promise<{ sha: string, result: any } | null>} the verification of the last verified commit
 */
export async function carriedVerification(gh, head, verify, updatedFrom) {
  const own = Array.isArray(updatedFrom) ? updatedFrom : [];
  let sha = head;
  for (let i = 0; i < 10; i++) {
    const c = await gh.getCommit(sha);
    if (!isMergeOfMain(c)) return null;
    const first = c.parents[0]?.sha;
    if (typeof first !== 'string' || !own.includes(first)) return null;
    sha = first;
    const result = Object.hasOwn(verify, sha) ? verify[sha] : undefined;
    if (result) return { sha, result };
  }
  return null;
}
