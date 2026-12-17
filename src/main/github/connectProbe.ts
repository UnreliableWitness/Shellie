/**
 * What the GitHub connect screen asks before a project is saved: who the token is, which owners it can connect,
 * which scopes it lacks, and the open boards of an owner.
 */
import type { GithubBoard } from '../../shared/types';
import type { GithubOwner } from '../../shared/ipc';
import { GitHubClient } from '../trackers/github/GitHubClient';
import { TrackerError } from '../trackers/TrackerError';

export const FINE_GRAINED =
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

/** A refusal by single sign-on, from a GraphQL error or a REST answer's `x-github-sso`. */
const isSso = (e: TrackerError) =>
  /saml/i.test(e.message) || e.message.startsWith('Authorise this token');

export type ConnectProbe = {
  /** A client for the token, to check it before a save. */
  client: GitHubClient;
  owners(): Promise<{
    login: string;
    owners: GithubOwner[];
    missingScopes: string[];
  }>;
  boards(
    owner: string,
  ): Promise<{ boards: GithubBoard[]; note: string | null }>;
};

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
    async owners() {
      const me = await client.rest<{ login: string }>('GET', '/user');
      const owners: GithubOwner[] = [{ login: me.login, kind: 'user' }];
      let orgsRefused = false;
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
        orgsRefused = true;
      }
      const scopes = client.scopes();
      const wanted = ['repo', 'project', ...(orgsRefused ? ['read:org'] : [])];
      const missingScopes =
        scopes === null
          ? []
          : wanted.filter((w) => !NEEDED[w].some((s) => scopes.includes(s)));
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
        if (!isSso(e)) return { boards: [], note: e.message };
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
  };
}
