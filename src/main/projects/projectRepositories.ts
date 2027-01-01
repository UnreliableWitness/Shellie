/** The repositories a project works on, as its brain says; without a brain, those linked to it on this computer. */
import type { Brain } from '../../shared/brain';
import {
  readRepositoryPage,
  type RepositoryRole,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { Connection, Repo } from '../../shared/types';
import {
  identityOfPageText,
  readShelliePages,
  type ShelliePages,
} from '../brain/project/pages';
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

/** The pages of a project's live brain, read from its folder; null when it has none. */
export const livePages =
  (brains: () => readonly Brain[]) =>
  async (connectionId: string): Promise<ShelliePages | null> => {
    const b = brains().find(
      (x) => x.connectionId === connectionId && !x.archived,
    );
    return b ? readShelliePages(b.path) : null;
  };

type Listed = {
  ids: string[];
  /** False: no brain says it. */
  byBrain: boolean;
};

async function listedBy(
  d: Pick<ProjectRepositoriesDeps, 'pages'>,
  c: Pick<Connection, 'id' | 'github'>,
): Promise<Listed> {
  const pages = await d.pages(c.id).catch(() => null);
  const roles =
    pages && !pages.folderUnread ? rolesOf(pages.repositories) : null;
  const byBrain = !!roles?.all.size;
  const out = new Set(roles?.work);
  const { owner, repository } = c.github ?? {};
  const began = byBrain
    ? [repository]
    : repositoriesStarted(c)
        .filter((r) => r.role === 'work')
        .map((r) => r.name);
  for (const name of began) {
    const id =
      owner && name
        ? remoteIdentity(`https://github.com/${owner}/${name}`)
        : null;
    // A page that gives it another role has the last word.
    if (id && !roles?.all.has(id)) out.add(id);
  }
  return { ids: [...out], byBrain };
}

/**
 * The identities of the repositories the project of `c` says it works on: its brain's pages, else those it was made
 * from. None for a project of an owner or a board without a brain, whatever is linked to it here.
 */
export const repositoriesListed = async (
  d: Pick<ProjectRepositoriesDeps, 'pages'>,
  c: Pick<Connection, 'id' | 'github'>,
): Promise<string[]> => (await listedBy(d, c)).ids;

/** The identities (`remoteIdentity`) of the repositories the project of `c` works on. */
export async function repositoriesOf(
  d: ProjectRepositoriesDeps,
  c: Pick<Connection, 'id' | 'github'>,
): Promise<string[]> {
  const { ids, byBrain } = await listedBy(d, c);
  return byBrain ? ids : [...new Set([...(await linkedHere(d, c.id)), ...ids])];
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
