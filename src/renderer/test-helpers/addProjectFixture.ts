/** What the Add project pages are fed in tests: a sign-in, its repositories and the brains of its owners. */
import type { RepositoryChoice, TeamBrain } from '../../shared/addProject';
import type { Connection } from '../../shared/types';

export const project = (over: Partial<Connection> = {}): Connection => ({
  id: 'c1',
  name: 'anna',
  provider: 'github',
  organizationUrl: 'https://github.com/anna',
  project: 'Shop',
  user: 'Anna',
  userUniqueName: 'anna',
  status: 'ok',
  checkedAt: null,
  github: {
    owner: 'anna',
    ownerKind: 'user',
    board: null,
    repository: 'shop',
  },
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
  ...over,
});

export const repository = (
  name: string,
  over: Partial<RepositoryChoice> = {},
): RepositoryChoice => ({
  owner: 'acme',
  ownerKind: 'organization',
  name,
  private: true,
  address: `https://github.com/${over.owner ?? 'acme'}/${name}.git`,
  defaultBranch: 'main',
  issues: true,
  mayPush: true,
  pushedAt: null,
  brain: false,
  ...over,
});

/** What `addProject:repositories` answers. */
export const answer = (
  repositories: RepositoryChoice[],
  over: { login?: string; more?: boolean } = {},
) => ({
  login: 'anna',
  missingScopes: [],
  repositories,
  more: false,
  blocked: [],
  ...over,
});

export const teamBrain = (
  projectName: string,
  repositories: [name: string, role: 'work' | 'reference' | 'sample'][],
): TeamBrain => {
  const repo = `${projectName.toLowerCase()}-brain`;
  return {
    repository: repo,
    name: `${projectName} brain`,
    project: projectName,
    joinLink: `shellie://join?url=${encodeURIComponent(`https://github.com/acme/${repo}`)}`,
    repositories: repositories.map(([name, role]) => ({
      identity: `github.com/acme/${name}`,
      name,
      role,
    })),
  };
};
