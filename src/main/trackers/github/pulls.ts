import type { BotPr, BotPrVersion } from '../../../shared/botTracker';
import type { PullInfo, PullPulse, RepoRef } from '../../../shared/tracker';
import type { BotPrState, HomePrRow, PrVote, PullsPart } from '../Tracker';
import { isAnyBotComment } from '../../../shared/botImplement';
import { askedIn, whoMayPush } from '../pullAsks';
import { askedRounds, reviewedOf, unlessStands } from '../changeAsked';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import { REPOS_PER_SEARCH, type GitHubScope } from './items';
import { LANDED_QUERY, landedOnto, type LandedPull } from './landed';
import { toPulse, type GraphPull } from './pulse';

type RestPull = {
  number: number;
  html_url: string;
  state: string;
  draft?: boolean;
  merged_at?: string | null;
  merged?: boolean;
  /** Only on a pull request read by its number. */
  merged_by?: RestUser;
  title?: string;
  body?: string | null;
  user?: { login: string } | null;
  head?: { ref: string; sha?: string; repo?: { full_name: string } | null };
  base?: { ref: string; repo?: { full_name: string } | null };
  created_at?: string;
  updated_at?: string;
  closed_at?: string | null;
  merge_commit_sha?: string | null;
  /** How many commits it has; only on a pull request read by its number. */
  commits?: number;
};

type RestComment = {
  id: number;
  body?: string | null;
  path?: string | null;
  line?: number | null;
  original_line?: number | null;
  in_reply_to_id?: number;
  created_at?: string;
  /** The review a comment on a line was sent with. */
  pull_request_review_id?: number | null;
  user?: RestUser;
};

type RestUser = { login: string; type?: string } | null;

type RestReview = {
  id: number;
  state: string;
  body?: string | null;
  /** Missing on a review not sent yet. */
  submitted_at?: string | null;
  user?: RestUser;
};

/** The requests for changes that still stood at `mergedAt`: a person's later approval or a dismissal ends theirs. */
function standingChanges(
  reviews: RestReview[],
  mergedAt: string,
): RestReview[] {
  const last = new Map<string, { review: RestReview; at: number }>();
  for (const r of reviews) {
    const at = Date.parse(r.submitted_at ?? '');
    // A review that only comments leaves the vote as it was.
    if (r.state === 'COMMENTED' || !(at <= Date.parse(mergedAt))) continue;
    const who = r.user?.login ?? '';
    const had = last.get(who);
    if (!had || at >= had.at) last.set(who, { review: r, at });
  }
  return [...last.values()]
    .map((l) => l.review)
    .filter((r) => r.state === 'CHANGES_REQUESTED');
}

/**
 * Open pull requests a bot looks at, as on Azure DevOps, and closed ones it reads of each repository: one with many
 * does not push out the others, whose bots' work it is too.
 */
const OPEN_MAX = 100;
const CLOSED_MAX = 50;
/** Pages of closed pull requests read per repository, newest changed first. */
const CLOSED_PAGES = 3;

/** A pull request's commits, as GraphQL gives the newest 100: versions are numbered from the first commit. */
const COMMITS_MAX = 100;
/** What one force push adds to every version number, so a rewritten branch never reuses one. */
const VERSIONS_PER_PUSH = 1000;

/** A commit of a pull request as a bot counts it: its version, and the bots' statuses on it when asked. */
export type PrCommit = {
  version: number;
  sha: string;
  committedAt: string;
  statuses: {
    context: string;
    state: string;
    description: string | null;
    createdAt: string;
  }[];
};

/**
 * A pull request's commits, oldest first, the head last: the versions a bot can review. A commit's version is its
 * place in the pull request (the first commit is 1) plus `VERSIONS_PER_PUSH` for every force push the pull request
 * had, so every computer numbers them the same, and a rebase or a squash gives its commits numbers no earlier head
 * had: the bot reviews the new head, and its summary is not taken for the old one's. With `statuses`, the newest
 * status of each context on every commit too.
 */
export async function prCommits(
  client: GitHubClient,
  owner: string,
  repo: string,
  prId: number,
  o: { statuses?: boolean } = {},
): Promise<{ createdAt: string; baseSha: string | null; commits: PrCommit[] }> {
  const status = o.statuses
    ? 'status { contexts { context state description createdAt } }'
    : '';
  const data = await client.graphql<{
    repository: {
      pullRequest: {
        createdAt: string;
        baseRefOid: string | null;
        headRefOid: string | null;
        pushes: { totalCount: number };
        commits: {
          totalCount: number;
          nodes: {
            commit: {
              oid: string;
              committedDate: string;
              status?: {
                contexts: {
                  context: string;
                  state: string;
                  description: string | null;
                  createdAt: string;
                }[];
              } | null;
            };
          }[];
        };
      } | null;
    } | null;
  }>(
    `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { createdAt baseRefOid headRefOid pushes: timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) { totalCount } commits(last: ${COMMITS_MAX}) { totalCount nodes { commit { oid committedDate ${status} } } } } } }`,
    { owner, name: repo, n: prId },
  );
  const pr = data.repository?.pullRequest;
  if (!pr)
    throw new TrackerError(
      'not-found',
      `GitHub has no pull request ${owner}/${repo}#${prId}, or the token cannot see it.`,
    );
  const first =
    pr.pushes.totalCount * VERSIONS_PER_PUSH +
    pr.commits.totalCount -
    pr.commits.nodes.length +
    1;
  // GitHub lists the commits by date; the head is the newest version whatever its date says.
  const nodes = [
    ...pr.commits.nodes.filter((n) => n.commit.oid !== pr.headRefOid),
    ...pr.commits.nodes.filter((n) => n.commit.oid === pr.headRefOid),
  ];
  return {
    createdAt: pr.createdAt,
    baseSha: pr.baseRefOid,
    commits: nodes.map((n, i) => ({
      version: first + i,
      sha: n.commit.oid,
      committedAt: n.commit.committedDate,
      statuses: n.commit.status?.contexts ?? [],
    })),
  };
}

/** Home's pull requests per list, as on Azure DevOps. */
const ACTIVE_MAX = 100;

/** An open pull request as Home's search finds it. */
export type SearchedPull = {
  number?: number;
  title?: string;
  url?: string;
  createdAt?: string;
  isDraft?: boolean;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  repository?: { name: string };
  author?: { login: string; name?: string | null } | null;
  reviewRequests?: {
    nodes: {
      requestedReviewer?: {
        __typename?: string;
        login?: string;
        combinedSlug?: string;
      } | null;
    }[];
  } | null;
  latestReviews?: {
    nodes: { state: string; author?: { login: string } | null }[];
  } | null;
};

const ACTIVE_QUERY = `query($q: String!) { search(query: $q, type: ISSUE, first: ${ACTIVE_MAX}) { nodes { ... on PullRequest {
  number title url createdAt isDraft mergeable repository { name } author { login ... on User { name } }
  reviewRequests(first: 50) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { combinedSlug } } } }
  latestReviews(first: 50) { nodes { state author { login } } } } } } }`;

/** A review given, as a vote; a dismissed or pending one is none. */
const REVIEW_VOTE: Record<string, PrVote> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-asked',
  COMMENTED: 'waiting',
};

/**
 * A searched pull request as Home lists it, or null for a result that is not one. The reviewers are the people and
 * teams asked for a review, all `waiting` (asked again after a review, it is not given yet), and the people who
 * reviewed and were not asked again, by their latest review.
 */
export function homeRowOf(p: SearchedPull): HomePrRow | null {
  if (typeof p.number !== 'number' || !p.repository || !p.url) return null;
  const reviewers: HomePrRow['reviewers'] = [];
  for (const n of p.reviewRequests?.nodes ?? []) {
    const r = n.requestedReviewer;
    const id = r?.login ?? r?.combinedSlug;
    if (id) reviewers.push({ id, vote: 'waiting' });
  }
  const asked = new Set(reviewers.map((r) => r.id));
  for (const r of p.latestReviews?.nodes ?? []) {
    const vote = REVIEW_VOTE[r.state];
    const id = r.author?.login;
    if (vote && id && !asked.has(id)) reviewers.push({ id, vote });
  }
  return {
    id: p.number,
    title: p.title ?? '',
    createdAt: p.createdAt ?? '',
    isDraft: p.isDraft === true,
    conflicts: p.mergeable === 'CONFLICTING',
    repo: p.repository.name,
    author: {
      id: p.author?.login ?? '',
      name: p.author?.name || p.author?.login || '',
    },
    reviewers,
    url: p.url,
  };
}

const WINDOW_MS = 50;
const MAX_ALIASES = 20;

const PULL_FIELDS = `number url state isDraft createdAt closedAt mergedAt mergeable reviewDecision
  latestReviews(first: 20) { nodes { state author { login } } }
  reviewThreads(first: 50) { nodes { isResolved comments(last: 1) { nodes { author { login } } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 50) { nodes {
    __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }`;

type Wanted = {
  repo: string;
  branch: string;
  resolve: (prs: GraphPull[]) => void;
  reject: (e: unknown) => void;
};

/** The pull request of this task: an open one, else the newest to end since the task was opened. */
function pick(prs: GraphPull[], openedAt: string | null): GraphPull | null {
  const open = prs.find((p) => p.state === 'OPEN');
  if (open) return open;
  const since = openedAt === null ? null : Date.parse(openedAt);
  const ended = (p: GraphPull) =>
    Date.parse(p.mergedAt ?? p.closedAt ?? p.createdAt) || 0;
  return (
    prs
      .filter((p) => since === null || ended(p) >= since)
      .sort((a, b) => ended(b) - ended(a))[0] ?? null
  );
}

/**
 * The pulls part for GitHub. The place of a repository is the repository itself, so the name is what counts.
 * Pulse calls made within a short window are asked as one GraphQL query.
 */
export function githubPulls(
  client: GitHubClient,
  scope: GitHubScope,
  me: () => Promise<string>,
): PullsPart {
  const { owner } = scope;
  const repoPath = (repo: RepoRef) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo.name)}`;
  const link = (repo: RepoRef, id: number) =>
    `https://github.com/${owner}/${repo.name}/pull/${id}`;
  const statusOf = (p: RestPull): PullInfo['status'] =>
    p.state === 'open'
      ? 'active'
      : p.merged_at || p.merged
        ? 'completed'
        : 'abandoned';
  const info = (repo: RepoRef, p: RestPull): PullInfo => ({
    id: p.number,
    url: p.html_url,
    repositoryId: repo.name,
    status: statusOf(p),
    isDraft: p.draft === true,
  });

  const restPath = (name: string) => repoPath({ place: name, name });
  const botPr = (repo: string, p: RestPull): BotPr => ({
    id: p.number,
    repo,
    repoId: repo,
    keyRepo: repo,
    title: p.title ?? '',
    description: p.body ?? '',
    author: p.user?.login ?? '',
    source: p.head?.ref ?? '',
    target: p.base?.ref ?? '',
    isDraft: p.draft === true,
    createdAt: p.created_at ?? '',
    head: p.head?.sha ?? null,
    ...(p.state !== 'open' && p.closed_at ? { closedAt: p.closed_at } : {}),
    // GitHub names the merge's commit, not the target's tip before it: the bots take its first parent then, and
    // `forBot` finds where a rebase began.
    ...(p.merged_at
      ? { merged: { commit: p.merge_commit_sha ?? null, onto: null } }
      : {}),
    url: p.html_url,
  });
  const botState = (p: RestPull): BotPrState => ({
    pullRequestId: p.number,
    status: statusOf(p),
    isDraft: p.draft === true,
  });
  /** A head in another repository than the base, or in a fork that was deleted (no repository). */
  const fromFork = (p: RestPull) =>
    !!p.base?.repo && p.head?.repo?.full_name !== p.base.repo.full_name;
  /** Whether `name` is one of the project's repositories: what a bot may read and write. */
  const inProject = async (name: string) =>
    (await scope.repos()).some((r) => r.toLowerCase() === name.toLowerCase());

  const findOpen = async (repo: RepoRef, branch: string) => {
    const found = await client.rest<RestPull[]>(
      'GET',
      `${repoPath(repo)}/pulls?head=${encodeURIComponent(`${owner}:${branch}`)}&state=open`,
    );
    return found[0] ? info(repo, found[0]) : null;
  };

  const create: PullsPart['create'] = async (repo, input) => {
    let body = input.description;
    if (input.item) {
      const closes = `Closes ${owner}/${input.item.place}#${input.item.id}`;
      if (!body.includes(closes)) body = body ? `${body}\n\n${closes}` : closes;
    }
    try {
      const made = await client.rest<RestPull>(
        'POST',
        `${repoPath(repo)}/pulls`,
        {
          title: input.title,
          head: input.source,
          base: input.target,
          body,
          draft: input.isDraft ?? true,
        },
      );
      return info(repo, made);
    } catch (e) {
      // A pull request for the branch exists already: that is the answer.
      if (
        e instanceof TrackerError &&
        e.kind === 'conflict' &&
        /already exists/i.test(e.message)
      ) {
        const open = await findOpen(repo, input.source).catch(() => null);
        if (open) return open;
      }
      throw e;
    }
  };

  const updateDescription: PullsPart['updateDescription'] = async (
    repo,
    id,
    description,
  ) => {
    // The Closes line of create stays: it links the issue.
    const now = await client.rest<{ body?: string | null }>(
      'GET',
      `${repoPath(repo)}/pulls/${id}`,
    );
    const closes = (now.body ?? '').match(/^Closes \S+#\d+\s*$/m)?.[0].trim();
    const body =
      closes && !description.includes(closes)
        ? `${description}\n\n${closes}`
        : description;
    await client.rest('PATCH', `${repoPath(repo)}/pulls/${id}`, { body });
  };

  // The last conflict value per pull request, for a `mergeable` GitHub has not worked out yet.
  const conflicts = new Map<string, boolean>();

  let queue: Wanted[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const batch = queue;
    queue = [];
    for (let i = 0; i < batch.length; i += MAX_ALIASES)
      void ask(batch.slice(i, i + MAX_ALIASES));
  };
  const ask = async (batch: Wanted[]) => {
    const vars: Record<string, string> = { owner };
    const decls = ['$owner: String!'];
    const parts = batch.map((w, i) => {
      vars[`n${i}`] = w.repo;
      vars[`b${i}`] = w.branch;
      decls.push(`$n${i}: String!`, `$b${i}: String!`);
      return `r${i}: repository(owner: $owner, name: $n${i}) { pullRequests(headRefName: $b${i}, first: 5, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${PULL_FIELDS} } } }`;
    });
    try {
      const { data } = await client.graphql<
        Record<string, { pullRequests: { nodes: GraphPull[] } } | null>
      >(`query(${decls.join(', ')}) { ${parts.join('\n')} }`, vars, {
        partial: true,
      });
      batch.forEach((w, i) => {
        const r = data[`r${i}`];
        if (!r)
          w.reject(
            new TrackerError(
              'not-found',
              `GitHub has no repository ${owner}/${w.repo}, or the token cannot see it.`,
            ),
          );
        else w.resolve(r.pullRequests.nodes);
      });
    } catch (e) {
      for (const w of batch) w.reject(e);
    }
  };
  const gather = (repo: string, branch: string) =>
    new Promise<GraphPull[]>((resolve, reject) => {
      queue.push({ repo, branch, resolve, reject });
      timer ??= setTimeout(flush, WINDOW_MS);
    });

  const versions: PullsPart['versions'] = async (
    _place,
    repositoryId,
    prId,
  ): Promise<BotPrVersion[]> => {
    const { createdAt, baseSha, commits } = await prCommits(
      client,
      owner,
      repositoryId,
      prId,
    );
    return commits.map((c) => ({
      id: c.version,
      // GitHub keeps no push time: a commit made before the pull request was opened counts from its opening.
      createdAt:
        Date.parse(c.committedAt) > Date.parse(createdAt)
          ? c.committedAt
          : createdAt,
      head: c.sha,
      base: baseSha,
    }));
  };

  /**
   * What counts for `ended` and `reviewed` on an ended pull request: the reviews, and what was asked with when its
   * author could see it, never by a bot and by its author only with `authorCounts`. `standing`: the requests for
   * changes that stood at the merge; they and their comments on lines count without a push. `byPerson`: as `PullEnd`.
   */
  const askedOn = async (path: string, p: RestPull, authorCounts: boolean) => {
    const [allReviews, inline, talk] = await Promise.all([
      client.restAll<RestReview>(`${path}/pulls/${p.number}/reviews`),
      client.restAll<RestComment>(`${path}/pulls/${p.number}/comments`),
      client.restAll<RestComment>(`${path}/issues/${p.number}/comments`),
    ]);
    const counts = (c: { user?: RestUser; body?: string | null }) =>
      c.user?.type !== 'Bot' &&
      (authorCounts || c.user?.login !== p.user?.login) &&
      !isAnyBotComment(c.body ?? '');
    const reviews = allReviews.filter(counts);
    // A comment on a line is dated when it was written; the author sees it when its review is sent.
    const sentAt = new Map(allReviews.map((r) => [r.id, r.submitted_at]));
    const standing = standingChanges(reviews, p.merged_at ?? '');
    const stood = new Set(standing.map((r) => r.id));
    const said = [
      ...reviews
        .filter(
          (r) =>
            r.state === 'CHANGES_REQUESTED' ||
            (r.state === 'COMMENTED' && r.body?.trim()),
        )
        .map((r) => ({
          at: r.submitted_at,
          text: r.body,
          file: null,
          stands: stood.has(r.id),
        })),
      ...inline.filter(counts).map((c) => ({
        at: sentAt.get(c.pull_request_review_id ?? 0) ?? c.created_at,
        text: c.body,
        file: c.path ?? null,
        stands: stood.has(c.pull_request_review_id ?? 0),
      })),
      ...talk.filter(counts).map((c) => ({
        at: c.created_at,
        text: c.body,
        file: null,
        stands: false,
      })),
    ].map((c) => ({ ...c, at: c.at ?? '', text: c.text ?? '' }));
    const isPerson = (u?: RestUser) => !!u && u.type !== 'Bot';
    const byPerson =
      isPerson(p.merged_by) ||
      allReviews.some(
        (r) =>
          r.state === 'APPROVED' &&
          isPerson(r.user) &&
          !isAnyBotComment(r.body ?? ''),
      );
    return { standing, said, byPerson };
  };

  return {
    findOpen,
    create,
    updateDescription,
    async state(repo, pull) {
      const p = await client.rest<RestPull>(
        'GET',
        `${repoPath(repo)}/pulls/${pull.id}`,
      );
      return { status: statusOf(p), isDraft: p.draft === true };
    },
    async ended(repo, pull, { authorCounts = false } = {}) {
      const path = repoPath(repo);
      const p = await client.rest<RestPull>('GET', `${path}/pulls/${pull.id}`);
      const status = statusOf(p);
      if (status !== 'completed') return { status };
      const { standing, said, byPerson } = await askedOn(path, p, authorCounts);
      const rounds = await askedRounds(said, () =>
        versions(repo.place, repo.name, pull.id),
      ).catch(unlessStands(standing.length > 0));
      return {
        status,
        asked: standing.length > 0 || rounds !== 0,
        rounds,
        mergedAt: p.merged_at ?? '',
        byPerson,
      };
    },
    async reviewed(repo, pull, { authorCounts = false } = {}) {
      const path = repoPath(repo);
      const p = await client.rest<RestPull>('GET', `${path}/pulls/${pull.id}`);
      const status = statusOf(p);
      if (status === 'active') return [];
      const { said } = await askedOn(path, p, authorCounts);
      return reviewedOf(said, status === 'completed', () =>
        versions(repo.place, repo.name, pull.id),
      );
    },
    async pulse(repo, branch, openedAt, now): Promise<PullPulse> {
      const asked = gather(repo.name, branch);
      asked.catch(() => undefined);
      const who = me();
      who.catch(() => undefined);
      const pr = pick(await asked, openedAt);
      const key = `${repo.name}#${pr?.number}`;
      const pulse = toPulse(
        pr,
        await who,
        conflicts.has(key) ? { conflict: conflicts.get(key)! } : null,
        now,
      );
      if (pr) conflicts.set(key, pulse.conflict);
      return {
        pull: pr
          ? {
              id: pr.number,
              url: pr.url,
              repositoryId: repo.name,
              status: pulse.pr!.status,
              isDraft: pr.isDraft,
            }
          : null,
        pulse,
      };
    },
    link,
    async get(_place, repositoryId, id) {
      return botState(
        await client.rest<RestPull>(
          'GET',
          `${restPath(repositoryId)}/pulls/${id}`,
        ),
      );
    },
    async open() {
      const all: BotPr[] = [];
      for (const name of await scope.repos())
        for (const p of await client.restAll<RestPull>(
          `${restPath(name)}/pulls?state=open&sort=created&direction=desc&per_page=100`,
          OPEN_MAX,
        ))
          // A fork's branch is not in the colleague's clone: left out until the bots fetch from forks.
          if (p.draft !== true && !fromFork(p)) all.push(botPr(name, p));
      return all
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, OPEN_MAX);
    },
    async closed(_place, since) {
      const from = Date.parse(since);
      const newest = (prs: BotPr[]) =>
        prs.sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
      const all: BotPr[] = [];
      for (const name of await scope.repos()) {
        const mine: BotPr[] = [];
        // Newest changed first: a pull request closed since `since` has changed since then too.
        for (let page = 1; page <= CLOSED_PAGES; page++) {
          const got = await client.rest<RestPull[]>(
            'GET',
            `${restPath(name)}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
          );
          for (const p of got)
            // A fork's text is an outsider's: it reaches no bot, also after the merge.
            if (p.closed_at && Date.parse(p.closed_at) >= from && !fromFork(p))
              mine.push(botPr(name, p));
          const last = got.at(-1);
          if (
            got.length < 100 ||
            !last ||
            Date.parse(last.updated_at ?? '') < from
          )
            break;
        }
        all.push(...newest(mine).slice(0, CLOSED_MAX));
      }
      return newest(all);
    },
    async forBot(_place, prId, repo) {
      if (repo === null || !(await inProject(repo))) return null;
      try {
        const p = await client.rest<RestPull>(
          'GET',
          `${restPath(repo)}/pulls/${prId}`,
        );
        if (fromFork(p)) return null;
        const pr = botPr(repo, p);
        // One commit began at its parent, however it was merged.
        if (!pr.merged?.commit || p.commits === 1) return pr;
        const landed = (
          await client.graphql<{
            repository: { pullRequest: LandedPull | null } | null;
          }>(LANDED_QUERY, { owner, name: repo, n: prId })
        ).repository?.pullRequest;
        const { onto, unsure } = landed
          ? landedOnto(landed)
          : { onto: null, unsure: true };
        return {
          ...pr,
          merged: { ...pr.merged, onto, ...(unsure ? { unsure } : {}) },
        };
      } catch (e) {
        if (e instanceof TrackerError && e.kind === 'not-found') return null;
        throw e;
      }
    },
    async createForBot(_place, repositoryId, input) {
      const repo = { place: repositoryId, name: repositoryId };
      const made = await create(repo, {
        source: input.source,
        target: input.target,
        title: input.title,
        description: input.description,
        // A build's issue is numbered in the build's repository: the input names no other. A caller with an issue
        // of another repository needs a repository in the input first, or `Closes` names the wrong issue.
        item:
          input.workItemId === null
            ? null
            : { place: repositoryId, id: input.workItemId },
        isDraft: input.isDraft,
      });
      return {
        pullRequestId: made.id,
        status: made.status,
        isDraft: made.isDraft,
      };
    },
    versions,
    async workItems(_place, repositoryId, prId) {
      const data = await client.graphql<{
        repository: {
          pullRequest: {
            closingIssuesReferences: {
              nodes: {
                number: number;
                repository: { name: string; owner: { login: string } };
              }[];
            };
          } | null;
        } | null;
      }>(
        `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { closingIssuesReferences(first: 20) { nodes { number repository { name owner { login } } } } } } }`,
        { owner, name: repositoryId, n: prId },
      );
      // Issues of other owners are no project's.
      return (
        data.repository?.pullRequest?.closingIssuesReferences.nodes ?? []
      ).flatMap((i) =>
        i.repository.owner.login.toLowerCase() === owner.toLowerCase()
          ? [{ repo: i.repository.name, id: i.number }]
          : [],
      );
    },
    async threadTexts(_place, repositoryId, prId) {
      const path = restPath(repositoryId);
      const [review, issue] = await Promise.all([
        client.restAll<RestComment>(`${path}/pulls/${prId}/comments`),
        client.restAll<RestComment>(`${path}/issues/${prId}/comments`),
      ]);
      return [
        // A reply is part of the thread its first comment starts.
        ...review
          .filter((c) => c.in_reply_to_id === undefined)
          .map((c) => ({
            id: c.id,
            text: c.body ?? '',
            file: c.path ?? null,
            line: c.line ?? c.original_line ?? null,
          })),
        ...issue.map((c) => ({
          id: c.id,
          text: c.body ?? '',
          file: null,
          line: null,
        })),
      ];
    },
    async asks(_place, repositoryId, prId) {
      const path = restPath(repositoryId);
      const p = await client.rest<RestPull>('GET', `${path}/pulls/${prId}`);
      const status = statusOf(p);
      if (status !== 'active') return { status, asks: [] };
      const [reviews, inline, talk] = await Promise.all([
        client.restAll<RestReview>(`${path}/pulls/${prId}/reviews`),
        client.restAll<RestComment>(`${path}/pulls/${prId}/comments`),
        client.restAll<RestComment>(`${path}/issues/${prId}/comments`),
      ]);
      const isPerson = (c: { user?: RestUser }) =>
        !!c.user && c.user.type !== 'Bot';
      const mayPush = await whoMayPush(
        [...reviews, ...inline, ...talk]
          .filter(isPerson)
          .map((c) => c.user?.login ?? ''),
        async (login) => {
          try {
            // A maintainer has `write` here, and who may only triage has `read`. "Member" beside a name says neither.
            const { permission } = await client.rest<{ permission?: unknown }>(
              'GET',
              `${path}/collaborators/${encodeURIComponent(login)}/permission`,
            );
            return permission === 'admin' || permission === 'write';
          } catch (e) {
            if (e instanceof TrackerError && e.kind === 'not-found')
              return false;
            throw e;
          }
        },
      );
      const counts = (c: { user?: RestUser }) =>
        isPerson(c) && mayPush.has(c.user?.login ?? '');
      const said = (id: string, c: RestComment, at = c.created_at) => ({
        id,
        at: at ?? '',
        text: c.body ?? '',
        byBot: isAnyBotComment(c.body ?? ''),
      });
      // One that is not sent yet is seen by its writer only, and that is who Shellie signs in as.
      const sentAt = new Map(
        reviews.flatMap((r) =>
          r.submitted_at ? [[r.id, r.submitted_at] as const] : [],
        ),
      );
      const sent = inline.flatMap((c) => {
        const at = c.pull_request_review_id
          ? sentAt.get(c.pull_request_review_id)
          : c.created_at;
        return at ? [{ c, at }] : [];
      });
      const firsts = new Map(
        sent
          .filter(({ c }) => c.in_reply_to_id === undefined)
          .map(({ c }) => [c.id, c]),
      );
      const whole = { thread: null, file: null, line: null };
      return {
        status,
        asks: askedIn([
          ...[...firsts].map(([id, first]) => ({
            thread: id,
            file: first.path ?? null,
            line: first.line ?? first.original_line ?? null,
            said: sent
              .filter(({ c }) => (c.in_reply_to_id ?? c.id) === id && counts(c))
              .map(({ c, at }) => said(`line-${c.id}`, c, at)),
          })),
          ...reviews
            .filter(
              (r) =>
                r.submitted_at &&
                counts(r) &&
                (r.state === 'CHANGES_REQUESTED' || r.state === 'COMMENTED'),
            )
            .map((r) => ({
              ...whole,
              said: [
                said(
                  `review-${r.id}`,
                  { id: r.id, body: r.body },
                  r.submitted_at ?? '',
                ),
              ],
            })),
          ...talk
            .filter(counts)
            .map((c) => ({ ...whole, said: [said(`talk-${c.id}`, c)] })),
        ]),
      };
    },
    async answer(_place, repositoryId, prId, thread, content) {
      const path = restPath(repositoryId);
      await client.rest<unknown>(
        'POST',
        thread === null
          ? `${path}/issues/${prId}/comments`
          : `${path}/pulls/${prId}/comments/${thread}/replies`,
        { body: content },
      );
    },
    // GitHub has no open or closed comments: `closed` says nothing there.
    async addThread(_place, repositoryId, prId, thread) {
      const path = restPath(repositoryId);
      if (!thread.at) {
        const made = await client.rest<{ id: number }>(
          'POST',
          `${path}/issues/${prId}/comments`,
          { body: thread.content },
        );
        return made.id;
      }
      const at = thread.at;
      const commit = (
        await prCommits(client, owner, repositoryId, prId)
      ).commits.find((c) => c.version === at.version);
      if (!commit)
        throw new TrackerError(
          'not-found',
          `Pull request ${prId} has no version ${at.version} any more.`,
        );
      const on = {
        body: thread.content,
        commit_id: commit.sha,
        path: at.file.replace(/^\/+/, ''),
      };
      try {
        return (
          await client.rest<{ id: number }>(
            'POST',
            `${path}/pulls/${prId}/comments`,
            { ...on, line: at.line, side: 'RIGHT' },
          )
        ).id;
      } catch (e) {
        if (!(e instanceof TrackerError && e.kind === 'conflict')) throw e;
        // GitHub takes a line only where the diff shows it; the comment goes on the file instead.
        return (
          await client.rest<{ id: number }>(
            'POST',
            `${path}/pulls/${prId}/comments`,
            { ...on, subject_type: 'file' },
          )
        ).id;
      }
    },
    /**
     * GitHub search across the project's repositories: review requested from a login by name (not through one of
     * its teams) or from a team (`org/slug`), or authored by a login. Newest first, at most 100.
     */
    async active(_place, criteria) {
      const repos = await scope.repos();
      if (repos.length === 0) return [];
      const who =
        'creatorId' in criteria
          ? `author:${criteria.creatorId}`
          : criteria.reviewerId.includes('/')
            ? `team-review-requested:${criteria.reviewerId}`
            : `user-review-requested:${criteria.reviewerId}`;
      const groups: string[][] = [];
      for (let i = 0; i < repos.length; i += REPOS_PER_SEARCH)
        groups.push(repos.slice(i, i + REPOS_PER_SEARCH));
      const found = await Promise.all(
        groups.map(async (group) => {
          const q = [
            'is:pr',
            'is:open',
            who,
            ...group.map((r) => `repo:${owner}/${r}`),
          ].join(' ');
          const data = await client.graphql<{
            search: { nodes: (SearchedPull | null)[] };
          }>(ACTIVE_QUERY, { q });
          return data.search.nodes.flatMap((n) => {
            const row = n && homeRowOf(n);
            return row ? [row] : [];
          });
        }),
      );
      return found
        .flat()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, ACTIVE_MAX);
    },
  };
}
