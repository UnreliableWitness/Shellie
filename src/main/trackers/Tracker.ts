import type { AdoClient } from '../services/AdoClient';
import type { ItemDetails, StateCategory } from '../../shared/tracker';
import type { WorkItemTypeMeta } from '../../shared/types';

/** The items part of a tracker. */
export interface ItemsPart {
  items: AdoClient['workItems'];
  searchItems: AdoClient['searchWorkItems'];
  itemTypes: (
    project: string,
  ) => Promise<(Omit<WorkItemTypeMeta, 'icon'> & { iconUrl: string | null })[]>;
  iconDataUrl: AdoClient['iconDataUrl'];
  typeStates: (
    project: string,
    type: string,
  ) => Promise<{ name: string; category: StateCategory | null }[]>;
  itemForStart: AdoClient['workItemForStart'];
  itemDetails: (id: number) => Promise<ItemDetails>;
  updateItem: AdoClient['updateWorkItem'];
  itemEstimate: AdoClient['workItemEstimate'];
  addItemComment: AdoClient['addComment'];
  itemComments: AdoClient['workItemComments'];
  itemForBot: AdoClient['workItemForBot'];
  recentItems: AdoClient['recentWorkItems'];
  itemPullRequests: AdoClient['itemPullRequests'];
}

/** The sprints part of a tracker. */
export interface SprintsPart {
  currentIteration: AdoClient['currentIteration'];
  iteration: AdoClient['sprint'];
  iterations: AdoClient['iterations'];
  allIterations: AdoClient['allIterations'];
}

/** The pulls part of a tracker. */
export interface PullsPart {
  findActivePullRequest: AdoClient['findActivePullRequest'];
  createPullRequest: AdoClient['createPullRequest'];
  pullRequest: AdoClient['pullRequest'];
  pullRequestsForBranch: AdoClient['pullRequestsForBranch'];
  policyEvaluations: AdoClient['policyEvaluations'];
  pullRequestStatuses: AdoClient['pullRequestStatuses'];
  pullRequestThreads: AdoClient['pullRequestThreads'];
  openPullRequests: AdoClient['openPullRequests'];
  closedPullRequests: AdoClient['closedPullRequests'];
  botPullRequest: AdoClient['botPullRequest'];
  pullRequestVersions: AdoClient['pullRequestVersions'];
  pullRequestWorkItems: AdoClient['pullRequestWorkItems'];
  prThreadTexts: AdoClient['prThreadTexts'];
  addPrThread: AdoClient['addPrThread'];
}

/** The builds part of a tracker. */
export interface BuildsPart {
  failedBuilds: AdoClient['failedBuilds'];
  isNewestBuild: AdoClient['isNewestBuild'];
  failedBuildSteps: AdoClient['failedBuildSteps'];
  buildLog: AdoClient['buildLog'];
  pipelineFile: AdoClient['pipelineFile'];
  buildsByIds: AdoClient['buildsByIds'];
}

/** The marks part of a tracker. */
export interface MarksPart {
  updateItemTags: AdoClient['updateWorkItemTags'];
  botCandidates: AdoClient['botCandidates'];
  staleBotClaims: AdoClient['staleBotClaims'];
  keeperCandidates: AdoClient['keeperCandidates'];
  staleKeeperClaims: AdoClient['staleKeeperClaims'];
  markedItems: AdoClient['markedItems'];
  prStatuses: AdoClient['botPrStatuses'];
  addPrStatus: AdoClient['addPrStatus'];
  deletePrStatus: AdoClient['deletePrStatus'];
  createRef: AdoClient['createRef'];
  deleteRef: AdoClient['deleteRef'];
  refsUnder: AdoClient['refsUnder'];
  refsWithCreator: AdoClient['refsWithCreator'];
}

/** The wiki part of a tracker. */
export interface WikiPart {
  wikis: AdoClient['wikis'];
  wikiPages: AdoClient['wikiPages'];
  wikiPage: AdoClient['wikiPage'];
  saveWikiPage: AdoClient['saveWikiPage'];
}

/** The repos part of a tracker. */
export interface ReposPart {
  probe: AdoClient['verify'];
  repositoryId: AdoClient['repositoryId'];
  repositories: AdoClient['repositories'];
  teamMemberIds: AdoClient['teamMemberIds'];
}

/**
 * What the IPC handlers need from an issue tracker, under neutral names, in
 * seven parts. Parameter and return types are those of the Azure DevOps client.
 */
export interface Tracker {
  items: ItemsPart;
  sprints: SprintsPart;
  pulls: PullsPart;
  builds: BuildsPart;
  marks: MarksPart;
  wiki: WikiPart;
  repos: ReposPart;
}
