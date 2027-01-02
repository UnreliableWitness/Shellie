import type { RepositoryRole } from './projectPages';
import type { Connection } from './types';

/** The repositories a GitHub project started with; none for one of an owner or a board. */
export const repositoriesStarted = (
  c: Pick<Connection, 'github'>,
): { name: string; role: RepositoryRole }[] =>
  c.github?.startsWith ??
  (c.github?.repository ? [{ name: c.github.repository, role: 'work' }] : []);
