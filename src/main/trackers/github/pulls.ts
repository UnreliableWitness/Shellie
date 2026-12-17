import type { PullInfo, PullPulse, RepoRef } from '../../../shared/tracker';
import type { PullsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';
import { notYet } from './notYet';
import { toPulse, type GraphPull } from './pulse';

type RestPull = {
  number: number;
  html_url: string;
  state: string;
  draft?: boolean;
  merged_at?: string | null;
  merged?: boolean;
};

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

  const findOpen = async (repo: RepoRef, branch: string) => {
    const found = await client.rest<RestPull[]>(
      'GET',
      `${repoPath(repo)}/pulls?head=${encodeURIComponent(`${owner}:${branch}`)}&state=open`,
    );
    return found[0] ? info(repo, found[0]) : null;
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

  return {
    findOpen,
    async create(repo, input) {
      let body = input.description;
      if (input.item) {
        const closes = `Closes ${owner}/${input.item.place}#${input.item.id}`;
        if (!body.includes(closes))
          body = body ? `${body}\n\n${closes}` : closes;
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
    },
    async state(repo, pull) {
      const p = await client.rest<RestPull>(
        'GET',
        `${repoPath(repo)}/pulls/${pull.id}`,
      );
      return { status: statusOf(p), isDraft: p.draft === true };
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
    get: notYet<PullsPart['get']>('Bots'),
    open: notYet<PullsPart['open']>('Bots'),
    closed: notYet<PullsPart['closed']>('Bots'),
    forBot: notYet<PullsPart['forBot']>('Bots'),
    createForBot: notYet<PullsPart['createForBot']>('Bots'),
    versions: notYet<PullsPart['versions']>('Bots'),
    workItems: notYet<PullsPart['workItems']>('Bots'),
    threadTexts: notYet<PullsPart['threadTexts']>('Bots'),
    addThread: notYet<PullsPart['addThread']>('Bots'),
    active: notYet<PullsPart['active']>('Home', 'comes'),
  };
}
