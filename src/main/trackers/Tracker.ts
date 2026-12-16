import type { AdoClient } from '../services/AdoClient';
import type { StateCategory } from '../../shared/tracker';
import type { WorkItemTypeMeta } from '../../shared/types';

/**
 * What the IPC handlers need from an issue tracker, under neutral names.
 * Parameter and return types are those of the Azure DevOps client.
 */
export interface Tracker {
  probe: AdoClient['verify'];
  currentIteration: AdoClient['currentIteration'];
  iteration: AdoClient['sprint'];
  iterations: AdoClient['iterations'];
  allIterations: AdoClient['allIterations'];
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
  itemDetails: AdoClient['workItemDetails'];
  updateItem: AdoClient['updateWorkItem'];
  itemEstimate: AdoClient['workItemEstimate'];
  repositoryId: AdoClient['repositoryId'];
  wikis: AdoClient['wikis'];
  wikiPages: AdoClient['wikiPages'];
  findActivePullRequest: AdoClient['findActivePullRequest'];
  createPullRequest: AdoClient['createPullRequest'];
  pullRequest: AdoClient['pullRequest'];
  pullRequestsForBranch: AdoClient['pullRequestsForBranch'];
  policyEvaluations: AdoClient['policyEvaluations'];
  pullRequestStatuses: AdoClient['pullRequestStatuses'];
  pullRequestThreads: AdoClient['pullRequestThreads'];
  addItemComment: AdoClient['addComment'];
  itemComments: AdoClient['workItemComments'];
  itemForBot: AdoClient['workItemForBot'];
  updateItemTags: AdoClient['updateWorkItemTags'];
  botCandidates: AdoClient['botCandidates'];
  staleBotClaims: AdoClient['staleBotClaims'];
  keeperCandidates: AdoClient['keeperCandidates'];
  staleKeeperClaims: AdoClient['staleKeeperClaims'];
  itemPullRequests: AdoClient['itemPullRequests'];
  recentItems: AdoClient['recentWorkItems'];
  openPullRequests: AdoClient['openPullRequests'];
  pullRequestVersions: AdoClient['pullRequestVersions'];
  pullRequestWorkItems: AdoClient['pullRequestWorkItems'];
  prStatuses: AdoClient['botPrStatuses'];
  addPrStatus: AdoClient['addPrStatus'];
  deletePrStatus: AdoClient['deletePrStatus'];
  prThreadTexts: AdoClient['prThreadTexts'];
  addPrThread: AdoClient['addPrThread'];
  failedBuilds: AdoClient['failedBuilds'];
  isNewestBuild: AdoClient['isNewestBuild'];
  failedBuildSteps: AdoClient['failedBuildSteps'];
  buildLog: AdoClient['buildLog'];
  pipelineFile: AdoClient['pipelineFile'];
  createRef: AdoClient['createRef'];
  deleteRef: AdoClient['deleteRef'];
  refsUnder: AdoClient['refsUnder'];
  teamMemberIds: AdoClient['teamMemberIds'];
  closedPullRequests: AdoClient['closedPullRequests'];
  botPullRequest: AdoClient['botPullRequest'];
  wikiPage: AdoClient['wikiPage'];
  saveWikiPage: AdoClient['saveWikiPage'];
  repositories: AdoClient['repositories'];
  refsWithCreator: AdoClient['refsWithCreator'];
  buildsByIds: AdoClient['buildsByIds'];
  markedItems: AdoClient['markedItems'];
}
