import type { ReposPart } from '../Tracker';
import {
  TrackerError,
  TrackerRateLimited,
  TrackerTeamUnread,
} from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';

type Me = { login: string; name?: string | null };

/**
 * Where GitHub lists an owner's repositories for the person signed in. Their own account has a list of its own: the
 * public one of an account leaves out the private repositories. `ofAnother`: the list for another person's account.
 */
export async function reposPath(
  client: Pick<GitHubClient, 'rest'>,
  { owner, ownerKind }: Pick<GitHubScope, 'owner' | 'ownerKind'>,
  ofAnother = `/users/${encodeURIComponent(owner)}/repos`,
): Promise<string> {
  if (ownerKind === 'organization')
    return `/orgs/${encodeURIComponent(owner)}/repos?type=all`;
  const me = await client.rest<Me>('GET', '/user');
  return me.login.toLowerCase() === owner.toLowerCase()
    ? '/user/repos?affiliation=owner'
    : ofAnother;
}

/**
 * The repos part for GitHub. The place of a repository is the repository itself. `me` is the signed-in login; a
 * team's id is `org/slug`, as pull request searches name it.
 */
export function githubRepos(
  client: GitHubClient,
  scope: GitHubScope,
  me: () => Promise<string> = async () =>
    (await client.rest<Me>('GET', '/user')).login,
): ReposPart {
  const { owner } = scope;
  const whoAmI = async () => {
    const me = await client.rest<Me>('GET', '/user');
    return { user: me.name || me.login, uniqueName: me.login };
  };
  return {
    whoAmI,
    async probe() {
      const who = await whoAmI();
      await client.rest('GET', `/users/${encodeURIComponent(owner)}`);
      if (scope.board) {
        const root = scope.ownerKind;
        const data = await client.graphql<
          Record<string, { projectV2: { id: string } | null } | null>
        >(
          `query($login:String!,$number:Int!){ ${root}(login:$login){ projectV2(number:$number){ id } } }`,
          { login: owner, number: scope.board.number },
        );
        if (!data?.[root]?.projectV2)
          throw new TrackerError(
            'not-found',
            'GitHub has no such board. Check the board in the project settings.',
          );
      }
      return who;
    },
    async list() {
      const repos = await client.restAll<{
        name: string;
        clone_url: string;
        default_branch: string | null;
      }>(await reposPath(client, scope));
      return repos.map((r) => ({
        id: r.name,
        name: r.name,
        remoteUrl: r.clone_url,
        defaultBranch: r.default_branch ?? null,
      }));
    },
    /**
     * The team is the collaborators of the project's repositories, by login. Listing them needs push access: without
     * it GitHub refuses, and nobody counts as team (the fixer then leaves every pull request's build alone).
     */
    async memberIds() {
      const logins = new Set<string>();
      for (const repo of await scope.repos()) {
        let people: { login: string }[];
        try {
          people = await client.restAll<{ login: string }>(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/collaborators`,
          );
        } catch (e) {
          if (
            e instanceof TrackerError &&
            !(e instanceof TrackerRateLimited) &&
            e.kind === 'http' &&
            e.status === 403
          )
            throw new TrackerTeamUnread(
              'GitHub did not list the repository’s collaborators, so nobody counts as team.',
              403,
            );
          throw e;
        }
        for (const p of people) logins.add(p.login);
      }
      return [...logins];
    },
    async isPublic(_place, repo) {
      const answer = await client.rest<{ private?: unknown }>(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      );
      return typeof answer.private === 'boolean' ? !answer.private : null;
    },
    myId: me,
    /** My teams in the owner organization; a user owner has none. */
    async myTeams() {
      if (scope.ownerKind === 'user') return [];
      const teams = await client.restAll<{
        name: string;
        slug: string;
        organization: { login: string };
      }>('/user/teams');
      return teams
        .filter(
          (t) => t.organization.login.toLowerCase() === owner.toLowerCase(),
        )
        .map((t) => ({
          id: `${t.organization.login}/${t.slug}`,
          name: t.name,
        }));
    },
  };
}
