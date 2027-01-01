/**
 * What the GitHub connect screen asks before a project is saved: who the token is, which owners it can connect,
 * which scopes it lacks, and the open boards of an owner.
 */
import type { GithubBoard } from '../../shared/types';
import type {
  BlockedOwner,
  RepositoryChoice,
  TeamBrains,
} from '../../shared/addProject';
import type { GithubOwner } from '../../shared/ipc';
import { mapLimit } from '../async';
import { readBrain } from '../trackers/github/brainPages';
import { BRAIN_TOPIC, brainRepos } from '../trackers/github/brainRepo';
import { GitHubClient } from '../trackers/github/GitHubClient';
import { TrackerError } from '../trackers/TrackerError';

const FINE_GRAINED =
  'This is a fine-grained token. Shellie needs a classic token, because fine-grained tokens cannot reach every Projects board.';

/** Scopes a project needs, and those that include each one. */
const NEEDED: Record<string, string[]> = {
  repo: ['repo'],
  project: ['project'],
  'read:org': ['read:org', 'write:org', 'admin:org'],
};

type FieldNode = { __typename?: string; id?: string; name?: string } | null;
type BoardNode = {
  number: number;
  id: string;
  title: string;
  closed: boolean;
  fields: { nodes: FieldNode[] | null } | null;
} | null;

const BOARDS = `query($login:String!){ repositoryOwner(login:$login){ __typename
  ... on Organization { projectsV2(first:50){ ...boards } }
  ... on User { projectsV2(first:50){ ...boards } } } }
fragment boards on ProjectV2Connection { nodes { number id title closed fields(first:30){ nodes { __typename
  ... on ProjectV2SingleSelectField { id name }
  ... on ProjectV2IterationField { id name } } } } }`;

type ConnectProbe = {
  /** A client for the token, to check it before a save. */
  client: GitHubClient;
  /** The name and email of the account, to put on commits. */
  person(): Promise<{ name: string; email: string }>;
  owners(): Promise<{
    login: string;
    owners: GithubOwner[];
    missingScopes: string[];
  }>;
  boards(
    owner: string,
  ): Promise<{ boards: GithubBoard[]; note: string | null }>;
  /** The repositories the token reaches, last pushed first, without archived ones; `more`: there are others. */
  repositories(): Promise<{ repositories: RepositoryChoice[]; more: boolean }>;
  /** Which of these organizations hide their repositories from the token; one that does not answer is left out. */
  blocked(organizations: readonly string[]): Promise<BlockedOwner[]>;
  /** One repository, as GitHub names it now: a renamed or moved one answers with its present owner and name. */
  repository(owner: string, name: string): Promise<RepositoryChoice>;
  /** The brains shared under an owner. Throws when the owner's repositories cannot be listed. */
  brains(
    owner: string,
    ownerKind: RepositoryChoice['ownerKind'],
  ): Promise<TeamBrains>;
};

/** Why an owner hides its repositories, read from GitHub's refusal; null for any other failure. */
export function blockedBy(e: unknown, owner: string): BlockedOwner | null {
  if (!(e instanceof TrackerError)) return null;
  if (e.hint === 'sso')
    return {
      owner,
      why: 'sign-in',
      url: /https:\/\/github\.com\/\S+/.exec(e.message)?.[0] ?? null,
    };
  return e.status === 403 && /OAuth App access restrictions/i.test(e.message)
    ? { owner, why: 'approval', url: null }
    : null;
}

/** More organizations than this are not asked one by one. */
const MAX_ORGANIZATIONS = 30;
const MAX_REPOSITORIES = 1000;

type ApiRepository = {
  name: string;
  owner: { login: string; type?: string };
  private: boolean;
  clone_url: string;
  default_branch: string | null;
  has_issues?: boolean;
  archived?: boolean;
  pushed_at: string | null;
  permissions?: { push?: boolean };
  topics?: string[];
};

const choiceOf = (r: ApiRepository): RepositoryChoice => ({
  owner: r.owner.login,
  ownerKind: r.owner.type === 'Organization' ? 'organization' : 'user',
  name: r.name,
  private: r.private,
  address: r.clone_url,
  defaultBranch: r.default_branch ?? 'main',
  issues: r.has_issues !== false,
  mayPush: r.permissions?.push === true,
  pushedAt: r.pushed_at,
  brain: r.topics?.includes(BRAIN_TOPIC) === true,
});

/** Throws a TrackerError for a fine-grained token before anything is asked. */
export function connectProbe(
  token: string,
  fetchImpl: typeof fetch = fetch,
): ConnectProbe {
  if (token.startsWith('github_pat_'))
    throw new TrackerError('http', FINE_GRAINED);
  const client = new GitHubClient(() => Promise.resolve(token), fetchImpl);
  return {
    client,
    async person() {
      const me = await client.rest<{
        id: number;
        login: string;
        name?: string | null;
        email?: string | null;
      }>('GET', '/user');
      return {
        name: me.name?.trim() || me.login,
        // Who hides their address gets the one GitHub gives them, which it knows a commit by.
        email: me.email || `${me.id}+${me.login}@users.noreply.github.com`,
      };
    },
    async owners() {
      const me = await client.rest<{ login: string }>('GET', '/user');
      const owners: GithubOwner[] = [{ login: me.login, kind: 'user' }];
      try {
        const orgs = await client.restAll<{ login: string }>('/user/orgs');
        for (const o of orgs)
          owners.push({ login: o.login, kind: 'organization' });
      } catch (e) {
        if (
          !(e instanceof TrackerError) ||
          !(e.kind === 'unauthorized' || e.status === 403 || e.status === 404)
        )
          throw e;
        // Refused: the user alone, and read:org shows as missing when the token lacks it.
      }
      const scopes = client.scopes();
      // Without read:org GitHub may leave an organization out of the list, or refuse the list.
      const missingScopes =
        scopes === null
          ? []
          : Object.keys(NEEDED).filter(
              (w) => !NEEDED[w].some((s) => scopes.includes(s)),
            );
      return { login: me.login, owners, missingScopes };
    },
    async boards(owner) {
      let nodes: BoardNode[];
      try {
        const data = await client.graphql<{
          repositoryOwner: {
            projectsV2?: { nodes: BoardNode[] | null } | null;
          } | null;
        }>(BOARDS, { login: owner });
        if (!data?.repositoryOwner)
          return {
            boards: [],
            note: `GitHub has no owner named ${owner}. Check the name.`,
          };
        nodes = data.repositoryOwner.projectsV2?.nodes ?? [];
      } catch (e) {
        // Unreachable, or a token GitHub no longer takes: an error, never "no boards".
        if (
          !(e instanceof TrackerError) ||
          e.kind === 'unreachable' ||
          e.status === 401
        )
          throw e;
        if (e.hint !== 'sso') return { boards: [], note: e.message };
        const url =
          /https:\/\/\S+/.exec(e.message)?.[0] ??
          `https://github.com/orgs/${encodeURIComponent(owner)}/sso`;
        return {
          boards: [],
          note: `Authorise this token for ${owner}, then try again: ${url}`,
        };
      }
      const boards = nodes.flatMap((b): GithubBoard[] => {
        if (!b || b.closed) return [];
        const fields = (b.fields?.nodes ?? []).filter((f) => f !== null);
        const status = fields.find(
          (f) =>
            f.__typename === 'ProjectV2SingleSelectField' &&
            f.name === 'Status',
        );
        const iteration = fields.find(
          (f) => f.__typename === 'ProjectV2IterationField',
        );
        return [
          {
            number: b.number,
            id: b.id,
            title: b.title,
            statusFieldId: status?.id ?? null,
            iterationFieldId: iteration?.id ?? null,
          },
        ];
      });
      return { boards, note: null };
    },
    async repositories() {
      // One more than is shown tells whether there are others.
      const all = await client.restAll<ApiRepository>(
        '/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed',
        MAX_REPOSITORIES + 1,
      );
      return {
        repositories: all
          .slice(0, MAX_REPOSITORIES)
          .filter((r) => !r.archived)
          .map(choiceOf),
        more: all.length > MAX_REPOSITORIES,
      };
    },
    async blocked(organizations) {
      const found = await mapLimit(
        organizations.slice(0, MAX_ORGANIZATIONS),
        5,
        (o) =>
          client
            .rest('GET', `/orgs/${encodeURIComponent(o)}/repos?per_page=1`)
            .then(
              () => null,
              (e: unknown) => blockedBy(e, o),
            ),
      );
      return found.filter((b) => b !== null);
    },
    async brains(owner, ownerKind) {
      const repos = await brainRepos(client, { owner, ownerKind });
      let unread = 0;
      const found = await mapLimit(repos, 3, (r) =>
        readBrain(client, owner, r.name).catch(() => {
          unread++;
          return null;
        }),
      );
      return { brains: found.filter((b) => b !== null), unread };
    },
    async repository(owner, name) {
      try {
        return choiceOf(
          await client.rest<ApiRepository>(
            'GET',
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
          ),
        );
      } catch (e) {
        if (e instanceof TrackerError && e.kind === 'not-found')
          throw new TrackerError(
            'not-found',
            `GitHub has no repository ${owner}/${name}, or this sign-in cannot see it.`,
            e.status,
            e.hint,
          );
        throw e;
      }
    },
  };
}
