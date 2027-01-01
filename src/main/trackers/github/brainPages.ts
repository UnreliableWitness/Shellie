/** A shared brain on GitHub as it can be told without downloading it: its project and the repositories its pages list. */
import type { TeamBrain } from '../../../shared/addProject';
import { repoJoinLink } from '../../../shared/brainShare';
import { parseGithubRemote } from '../../../shared/githubRemote';
import {
  isShelliePagePath,
  PROJECT_PAGE,
  readRepositoryPage,
} from '../../../shared/projectPages';
import { identityParts, remoteIdentity } from '../../../shared/remoteIdentity';
import { mapLimit } from '../../async';
import { parseOrigin } from '../../brain/share/files';
import { TrackerError } from '../TrackerError';
import { repoText } from './brainRepo';
import type { GitHubClient } from './GitHubClient';

type Client = Pick<GitHubClient, 'rest'>;

/** How many of a brain's files are asked for at once. */
const AT_ONCE = 3;

/** The names of the brain's repository pages (`wiki/shellie-repo-*.md`); none when it has no wiki folder. */
async function pagePaths(
  client: Client,
  owner: string,
  repo: string,
): Promise<string[]> {
  let answer: { truncated?: boolean; tree?: { path: string; type: string }[] };
  try {
    answer = await client.rest(
      'GET',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/HEAD:wiki`,
    );
  } catch (e) {
    if (e instanceof TrackerError && e.kind === 'not-found') return [];
    throw e;
  }
  if (answer.truncated)
    throw new TrackerError(
      'http',
      'GitHub did not give all pages of this brain.',
    );
  return (answer.tree ?? [])
    .filter((f) => f.type === 'blob')
    .map((f) => `wiki/${f.path}`)
    .filter((p) => p !== PROJECT_PAGE && isShelliePagePath(p))
    .sort();
}

/** The repositories the brain's pages list, without the pages that do not fit their form. */
export async function repositoriesIn(
  client: Client,
  owner: string,
  repo: string,
): Promise<TeamBrain['repositories']> {
  const texts = await mapLimit(
    await pagePaths(client, owner, repo),
    AT_ONCE,
    (p) => repoText(client, owner, repo, p),
  );
  return texts.flatMap((text) => {
    const page = text === null ? null : readRepositoryPage(text);
    if (!page?.ok || page.facts.role === null) return [];
    const { address, role } = page.facts;
    const identity = remoteIdentity(address);
    const name =
      parseGithubRemote(address)?.name ??
      (identity ? identityParts(identity).name : undefined);
    return identity && name ? [{ identity, name, role }] : [];
  });
}

/** The identities a brain works on, of what its pages list. */
export const worksOn = (repositories: TeamBrain['repositories']): string[] =>
  repositories.filter((r) => r.role === 'work').map((r) => r.identity);

/** The brain in a repository; null when it holds none. Throws when that cannot be told now. */
export async function readBrain(
  client: Client,
  owner: string,
  repo: string,
): Promise<TeamBrain | null> {
  const text = await repoText(client, owner, repo, 'brain/origin.json');
  const origin = text === null ? null : parseOrigin(text);
  if (!origin) return null;
  return {
    repository: repo,
    name: origin.name,
    project: origin.project,
    ...(origin.projectId && { projectId: origin.projectId }),
    joinLink: repoJoinLink(`https://github.com/${owner}/${repo}.git`),
    repositories: await repositoriesIn(client, owner, repo),
  };
}
