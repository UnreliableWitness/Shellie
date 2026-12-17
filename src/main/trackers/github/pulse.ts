import type { CiState, PrPulse, ReviewState } from '../../../shared/pulse';

export type GraphContext =
  | {
      __typename: 'CheckRun';
      name: string;
      status: string;
      conclusion: string | null;
    }
  | { __typename: 'StatusContext'; context: string; state: string };

/** One pull request as the pulse query returns it. */
export type GraphPull = {
  number: number;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  createdAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  latestReviews: {
    nodes: { state: string; author: { login: string } | null }[];
  } | null;
  reviewThreads: {
    nodes: {
      isResolved: boolean;
      comments: { nodes: { author: { login: string } | null }[] };
    }[];
  } | null;
  commits: {
    nodes: {
      commit: {
        statusCheckRollup: { contexts: { nodes: GraphContext[] } } | null;
      };
    }[];
  } | null;
};

const FAILED_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
]);
const FAILED_STATES = new Set(['FAILURE', 'ERROR']);
const PENDING_STATES = new Set(['PENDING', 'EXPECTED']);

function ciOf(contexts: GraphContext[]): {
  ci: CiState;
  ciFailedName: string | null;
} {
  let failed: string | null = null;
  let isFailing = false;
  let running = false;
  for (const c of contexts) {
    if (c.__typename === 'CheckRun') {
      if (c.status !== 'COMPLETED') running = true;
      else if (c.conclusion && FAILED_CONCLUSIONS.has(c.conclusion)) {
        if (!isFailing) failed = c.name;
        isFailing = true;
      }
    } else if (c.__typename === 'StatusContext') {
      if (FAILED_STATES.has(c.state)) {
        if (!isFailing) failed = c.context;
        isFailing = true;
      } else if (PENDING_STATES.has(c.state)) running = true;
    }
  }
  if (isFailing) return { ci: 'failing', ciFailedName: failed };
  if (running) return { ci: 'running', ciFailedName: null };
  return { ci: contexts.length > 0 ? 'passing' : 'none', ciFailedName: null };
}

/** What the task list shows of a branch's pull request. `previous` carries the last conflict value for a `mergeable` GitHub has not worked out yet. */
export function toPulse(
  pr: GraphPull | null,
  me: string,
  previous: { conflict: boolean } | null,
  now: Date,
): Omit<PrPulse, 'workspaceId'> {
  const checkedAt = now.toISOString();
  if (!pr)
    return {
      pr: null,
      ci: 'none',
      ciFailedName: null,
      review: 'none',
      approvals: { have: 0, need: null },
      conflict: false,
      unanswered: 0,
      checkedAt,
    };
  const open = pr.state === 'OPEN';
  const status = open
    ? 'active'
    : pr.state === 'MERGED'
      ? 'completed'
      : 'abandoned';
  const base = {
    pr: {
      id: pr.number,
      url: pr.url,
      status,
      isDraft: pr.isDraft,
      createdAt: pr.createdAt,
      closedAt: pr.mergedAt ?? pr.closedAt,
    } as const,
    checkedAt,
  };
  // The task list reads CI, review and comments only for open pull requests.
  if (!open)
    return {
      ...base,
      ci: 'none',
      ciFailedName: null,
      review: 'none',
      approvals: { have: 0, need: null },
      conflict: false,
      unanswered: 0,
    };
  const contexts =
    pr.commits?.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  let review: ReviewState = 'none';
  if (pr.reviewDecision === 'CHANGES_REQUESTED') review = 'changes-asked';
  else if (pr.reviewDecision === 'APPROVED') review = 'approved';
  else if (!pr.isDraft) review = 'waiting';
  const have = (pr.latestReviews?.nodes ?? []).filter(
    (r) => r.state === 'APPROVED',
  ).length;
  let unanswered = 0;
  for (const t of pr.reviewThreads?.nodes ?? []) {
    if (t.isResolved) continue;
    const last = t.comments.nodes.at(-1);
    if (last && last.author?.login.toLowerCase() !== me.toLowerCase())
      unanswered++;
  }
  return {
    ...base,
    ...ciOf(contexts),
    review,
    approvals: { have, need: null },
    conflict:
      pr.mergeable === 'CONFLICTING'
        ? true
        : pr.mergeable === 'MERGEABLE'
          ? false
          : (previous?.conflict ?? false),
    unanswered,
  };
}
