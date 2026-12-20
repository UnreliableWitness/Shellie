import {
  addressName,
  repositoryDisplayName,
} from '../../../../shared/projectPages';
import type { ProjectViewRepository } from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';

const identityOf = (r: ProjectViewRepository): string | null =>
  r.facts && remoteIdentity(r.facts.address);

/** A repository's own name, from its address when the view has one (its capitals kept); else the name the view gives. */
export const ownName = (r: ProjectViewRepository): string => {
  const identity = identityOf(r);
  if (!identity) return r.name;
  const own = repositoryDisplayName(identity);
  const written = addressName(r.facts!.address);
  return written && written.toLowerCase() === own ? written : own;
};

/**
 * The title a new page gets: the repository's own name when its address has capitals, else the folder's name (the
 * name the view gives a repository on this computer).
 */
export const titleName = (r: ProjectViewRepository): string => {
  const own = ownName(r);
  return own !== own.toLowerCase() || !r.name.trim() ? own : r.name;
};

/**
 * The name each repository goes by on screen, by page path: its own name when no other repository of the view has
 * it, else as many of its address's last parts as tell them apart (`acme/api` beside `contoso/api`).
 */
export function repositoryNames(
  repos: ProjectViewRepository[],
): Map<string, string> {
  const parts = new Map(
    repos.map((r) => {
      const identity = identityOf(r);
      return [
        r.path,
        identity ? identity.split('/').filter(Boolean) : [ownName(r)],
      ] as const;
    }),
  );
  const nameWith = (path: string, n: number) =>
    parts.get(path)!.slice(-n).join('/');
  const out = new Map<string, string>();
  for (const r of repos) {
    const mine = parts.get(r.path)!;
    let n = 1;
    // Longer until no other repository's name of the same length reads the same, or the whole address is used.
    while (
      n < mine.length &&
      repos.some(
        (o) => o.path !== r.path && nameWith(o.path, n) === nameWith(r.path, n),
      )
    )
      n++;
    out.set(r.path, n === 1 ? ownName(r) : nameWith(r.path, n));
  }
  return out;
}
