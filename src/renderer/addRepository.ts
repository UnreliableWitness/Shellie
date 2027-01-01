import type { Connection } from '../shared/types';
import type { Screen } from './store';

/**
 * Where "Add repository" leads: the list of its owner's repositories for a GitHub project, else the page that takes a
 * folder. `repository`: one of that owner to start with.
 */
export function addRepositoryScreen(
  connections: readonly Connection[],
  connectionId: string | null,
  {
    from = 'settings',
    repository,
    returnTo,
  }: {
    from?: 'settings' | 'get-started';
    repository?: string | null;
    returnTo?: Screen;
  },
): Screen {
  const c = connections.find((x) => x.id === connectionId);
  if (c?.github)
    return {
      kind: 'add-project',
      step: 'choose',
      into: c.id,
      ...(repository && {
        link: `https://github.com/${c.github.owner}/${repository}`,
      }),
      ...(returnTo && { returnTo }),
    };
  return {
    kind: 'add-repo',
    from,
    ...(connectionId && { connectionId }),
    ...(returnTo && { returnTo }),
  };
}
