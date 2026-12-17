// A review carries over GitHub's "Update branch": a merge of main into the PR that GitHub made (it refuses when
// there is a conflict), so the PR's own code is what was reviewed. Without this, bringing a PR up to date cost a
// full new review every time another PR merged.
const MERGE_OF_MAIN = /^Merge branch 'main' into /;

/**
 * Whether a commit (GitHub's API shape) is GitHub's own merge of main into a PR branch. The parents, message and
 * committer name are free text any machine can write; GitHub's signature (verified, committed by web-flow with
 * GitHub's own email) is not.
 */
export const isMergeOfMain = (c) =>
  c?.parents?.length === 2 &&
  MERGE_OF_MAIN.test(c.commit?.message ?? '') &&
  c.commit?.committer?.name === 'GitHub' &&
  c.commit?.committer?.email === 'noreply@github.com' &&
  c.commit?.verification?.verified === true &&
  c.committer?.login === 'web-flow';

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
 * shaped like GitHub's merge of main, its first parent is a head the poller itself asked GitHub to update and not yet
 * used by an earlier carry, and its second parent is a commit `main` contains. The shape alone is free text a commit
 * can forge; the poller's own record is not, and a commit made on the PR's side (say GitHub's own merge commit, reused
 * as a parent) is not on `main`. Anything GitHub cannot answer means no carry.
 * @param {{ getCommit(sha: string): Promise<any>, compare(base: string, head: string): Promise<any> }} gh
 * @param {string} head the PR's head commit
 * @param {Record<string, any>} verify the PR's verifications by commit
 * @param {string[] | undefined} updatedFrom the heads the poller asked GitHub to update with main
 * @returns {Promise<{ sha: string, result: any, used: string[] } | null>} the verification of the last verified
 *   commit, and the recorded heads this carry used up (each update of the poller carries at most once)
 */
export async function carriedVerification(gh, head, verify, updatedFrom) {
  const own = Array.isArray(updatedFrom) ? updatedFrom : [];
  const used = [];
  let sha = head;
  try {
    for (let i = 0; i < 10; i++) {
      const c = await gh.getCommit(sha);
      if (!isMergeOfMain(c)) return null;
      const first = c.parents[0]?.sha;
      if (typeof first !== 'string' || !own.includes(first)) return null;
      if (!(await onMain(gh, c.parents[1]?.sha))) return null;
      used.push(first);
      sha = first;
      const result = Object.hasOwn(verify, sha) ? verify[sha] : undefined;
      if (result) return { sha, result, used };
    }
  } catch {
    // GitHub did not answer: verified again rather than carried
    return null;
  }
  return null;
}

/** Whether `main` contains a commit: comparing main with it finds nothing it adds (ahead_by 0). */
async function onMain(gh, sha) {
  if (typeof sha !== 'string' || !sha) return false;
  const c = await gh.compare('main', sha);
  return c?.ahead_by === 0;
}
