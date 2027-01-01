/** The repositories a project works on, as its brain says; without a brain, those linked to it on this computer. */
import {
  readRepositoryPage,
  type RepositoryRole,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { Connection, Repo } from '../../shared/types';
import { identityOfPageText, type ShelliePages } from '../brain/project/pages';
import { remotesOf, type RemoteUrl } from './remotes';

export type ProjectRepositoriesDeps = {
  /** The pages of the connection's live brain; null when it has none. */
  pages: (connectionId: string) => Promise<ShelliePages | null>;
  repos: () => Pick<Repo, 'path' | 'connectionId'>[];
  remoteUrl: RemoteUrl;
};

/** The repositories a GitHub project started with; none for one of an owner or a board. */
export const repositoriesStarted = (
  c: Pick<Connection, 'github'>,
): { name: string; role: RepositoryRole }[] =>
  c.github?.startsWith ??
  (c.github?.repository ? [{ name: c.github.repository, role: 'work' }] : []);

/** The repository pages by role: what is worked on, and every page that can be read. */
export function rolesOf(pages: ReadonlyMap<string, string>): {
  work: string[];
  all: Set<string>;
} {
  const work: string[] = [];
  const all = new Set<string>();
  for (const text of pages.values()) {
    const id = identityOfPageText(text);
    const read = readRepositoryPage(text);
    // A page that does not fit the form says nothing of its role.
    if (!id || !read.ok) continue;
    all.add(id);
    if (read.facts.role === 'work') work.push(id);
  }
  return { work, all };
}

/** The identities (`remoteIdentity`) of the repositories the project of `c` works on. */
export async function repositoriesOf(
  d: ProjectRepositoriesDeps,
  c: Pick<Connection, 'id' | 'github'>,
): Promise<string[]> {
  const pages = await d.pages(c.id).catch(() => null);
  const roles =
    pages && !pages.folderUnread ? rolesOf(pages.repositories) : null;
  const out = new Set(roles?.all.size ? roles.work : await linkedHere(d, c.id));
  const { owner, repository } = c.github ?? {};
  const began =
    owner && repository
      ? remoteIdentity(`https://github.com/${owner}/${repository}`)
      : null;
  // A page that gives it another role has the last word.
  if (began && !roles?.all.has(began)) out.add(began);
  return [...out];
}

/** The identities of the repositories linked to the connection whose remote can be read. */
async function linkedHere(
  d: ProjectRepositoriesDeps,
  connectionId: string,
): Promise<string[]> {
  const mine = d.repos().filter((r) => r.connectionId === connectionId);
  const read = await remotesOf(mine, { remoteUrl: d.remoteUrl }, 'read');
  return read.flatMap(({ remote }) => (remote?.ok ? [remote.identity] : []));
}
