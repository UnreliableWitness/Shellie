/**
 * Whether a shared brain is of a connection's project. An Azure DevOps project is its organization and its name. A
 * GitHub project is a repository, or a board of an owner, known by its number: the name a connection gives it is the board's title,
 * which people change, and an older Shellie writes origin.json without the number.
 */
import type { Origin } from '../../../shared/brainShare';
import type { GithubConnection } from '../../../shared/types';
import { sameName } from '../../../shared/text';
import { organizationOf } from '../../services/azureRepos';

/** `maybe`: the same GitHub owner, and a side that does not say its board or its repository. */
type Match = 'same' | 'maybe' | 'no';

/** The owner of a GitHub project's address, `https://github.com/<owner>`, in lower case; null for any other. */
export const githubOwner = (url: string): string | null =>
  /^https:\/\/github\.com\/([^/?#]+)\/*$/i
    .exec(url.trim())?.[1]
    .toLowerCase() ?? null;

/** The same Azure DevOps organization, or the same GitHub owner. */
export const sameOrg = (a: string, b: string) => {
  const x = organizationOf(a);
  if (x !== null) return x === organizationOf(b);
  const owner = githubOwner(a);
  return owner !== null && owner === githubOwner(b);
};

export function matchProject(
  origin: Pick<Origin, 'organizationUrl' | 'project' | 'board' | 'repository'>,
  c: { organizationUrl: string; project: string; github?: GithubConnection },
): Match {
  if (!sameOrg(origin.organizationUrl, c.organizationUrl)) return 'no';
  const named = sameName(origin.project, c.project);
  if (githubOwner(origin.organizationUrl) === null)
    return named ? 'same' : 'no';
  const repository = c.github?.repository;
  if (repository) {
    if (!origin.repository) return 'maybe';
    return sameName(origin.repository, repository) ? 'same' : 'no';
  }
  const board = c.github?.board?.number;
  if (origin.board !== undefined && board !== undefined)
    return origin.board === board ? 'same' : 'no';
  return named ? 'same' : 'maybe';
}
