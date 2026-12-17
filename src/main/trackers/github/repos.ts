import type { ReposPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import { notYet } from './notYet';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';

type Me = { login: string; name?: string | null };

/** The repos part for GitHub. The place of a repository is the repository itself. */
export function githubRepos(
  client: GitHubClient,
  scope: GitHubScope,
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
      let path = `/orgs/${encodeURIComponent(owner)}/repos?type=all`;
      if (scope.ownerKind === 'user') {
        const me = await client.rest<Me>('GET', '/user');
        path =
          me.login.toLowerCase() === owner.toLowerCase()
            ? '/user/repos?affiliation=owner'
            : `/users/${encodeURIComponent(owner)}/repos`;
      }
      const repos = await client.restAll<{
        name: string;
        clone_url: string;
        default_branch: string | null;
      }>(path);
      return repos.map((r) => ({
        id: r.name,
        name: r.name,
        remoteUrl: r.clone_url,
        defaultBranch: r.default_branch ?? null,
      }));
    },
    memberIds: async () => [],
    myId: notYet<ReposPart['myId']>('Home', 'comes'),
    myTeams: notYet<ReposPart['myTeams']>('Home', 'comes'),
  };
}
