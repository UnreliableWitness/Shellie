/**
 * Where a merged pull request began on its target branch. GitHub names only the last commit a merge left there:
 *
 *   merge commit   two parents; the first is where the branch was
 *   squash         one new commit, made by GitHub, with the merge's time as its author date
 *   rebase         a copy of every commit, each with its own author, author date and message; the last one is named
 *
 * So for a rebase the copies are followed back to the first. What fits none of these (commits a maintainer pushed by
 * hand, commits a rebase left out) is `unsure`, for the run to say.
 */
export type LandedCommit = {
  oid: string;
  message: string;
  authoredDate: string;
  committedDate: string;
  committedViaWeb: boolean;
  author: { email: string | null } | null;
  parents: { totalCount: number; nodes: { oid: string }[] };
};
export type LandedPull = {
  commits: { totalCount: number; nodes: { commit: LandedCommit }[] };
  mergeCommit: (LandedCommit & { history: { nodes: LandedCommit[] } }) | null;
};

/** How many commits of the pull request and of the target branch are compared: GitHub's most in one answer. */
const LANDED_MAX = 100;
const COMMIT =
  'oid message authoredDate committedDate committedViaWeb author { email } parents(first: 2) { totalCount nodes { oid } }';
export const LANDED_QUERY = `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { commits(last: ${LANDED_MAX}) { totalCount nodes { commit { ${COMMIT} } } } mergeCommit { ${COMMIT} history(first: ${LANDED_MAX}) { nodes { ${COMMIT} } } } } } }`;

/** One rebase makes its copies together: a copy this much older than the last was left by an earlier merge. */
const TOGETHER_MS = 60_000;

/** What a rebase keeps of a commit. */
const keyOf = (c: LandedCommit): string =>
  JSON.stringify([c.authoredDate, c.author?.email ?? null, c.message.trim()]);

/** The commit the target branch was at before the merge (null: the merge commit's first parent). */
export function landedOnto(p: LandedPull): {
  onto: string | null;
  unsure: boolean;
} {
  const tip = p.mergeCommit;
  if (!tip) return { onto: null, unsure: true };
  const own = p.commits.nodes.map((n) => n.commit);
  if (tip.parents.totalCount > 1)
    // The pull request's own last commit, pushed to the target as it was, says nothing about the ones before it.
    return { onto: null, unsure: own.some((c) => c.oid === tip.oid) };

  // A rebase leaves out the merges a pull request had.
  const left = new Map<string, number>();
  for (const c of own)
    if (c.parents.totalCount < 2)
      left.set(keyOf(c), (left.get(keyOf(c)) ?? 0) + 1);
  const unread = p.commits.totalCount > own.length;
  // Commits pushed as they were keep the dates they were made on.
  const copied = !own.some((c) => c.oid === tip.oid);
  const onTarget = new Map(tip.history.nodes.map((c) => [c.oid, c]));
  let onto: string | null = null;
  let at: LandedCommit | undefined = tip;
  while (at && at.parents.totalCount === 1) {
    const n = left.get(keyOf(at)) ?? 0;
    if (n === 0) break;
    if (
      copied &&
      Date.parse(tip.committedDate) - Date.parse(at.committedDate) > TOGETHER_MS
    )
      break;
    if (n === 1) left.delete(keyOf(at));
    else left.set(keyOf(at), n - 1);
    onto = at.parents.nodes[0].oid;
    at = onTarget.get(onto);
  }
  if (onto !== null) return { onto, unsure: unread || left.size > 0 };
  return {
    onto: null,
    unsure: !(tip.committedViaWeb && tip.authoredDate === tip.committedDate),
  };
}
