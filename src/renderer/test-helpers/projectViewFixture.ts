import type { RepositoryFacts } from '../../shared/projectPages';
import type {
  ProjectView,
  ProjectViewRepository,
} from '../../shared/projectView';

/** A repository's facts with no needs and no relations. */
export const repoFacts = (
  over: Partial<RepositoryFacts> = {},
): RepositoryFacts => ({
  address: 'https://dev.azure.com/acme/Shop/_git/api',
  role: 'work',
  defaultBranch: 'main',
  needs: [],
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
  ...over,
});

/** A repository as the Project view lists it: a page in the brain that fits the form, on this computer. */
export const viewRepo = (
  over: Partial<ProjectViewRepository> = {},
): ProjectViewRepository => ({
  name: 'api',
  path: 'wiki/shellie-repo-api.md',
  state: 'there',
  facts: repoFacts(),
  summary: 'The shop backend.',
  here: 'added',
  problems: [],
  ...over,
});

/** A Project view of a brain on templates v20: its project page there, the given repositories, nothing left out. */
export const projectView = (over: Partial<ProjectView> = {}): ProjectView => ({
  ready: true,
  project: {
    state: 'there',
    path: 'wiki/shellie-project.md',
    facts: {
      name: 'Shop',
      tracker: { kind: 'azure-devops', organization: 'acme', project: 'Shop' },
      signIns: ['Azure DevOps (acme)'],
      bots: ['scope-guard'],
    },
    problems: [],
  },
  repositories: [],
  notProposed: [],
  ...over,
});
