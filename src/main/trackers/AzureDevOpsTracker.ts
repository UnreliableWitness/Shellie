import type { AdoClient } from '../services/AdoClient';
import type { Tracker } from './Tracker';
import { toCategory } from './azure/states';

/** The Tracker for Azure DevOps: pure delegation to the AdoClient. */
export class AzureDevOpsTracker implements Tracker {
  constructor(private readonly client: AdoClient) {}

  probe: Tracker['probe'] = (...a) => this.client.verify(...a);
  currentIteration: Tracker['currentIteration'] = (...a) =>
    this.client.currentIteration(...a);
  iteration: Tracker['iteration'] = (...a) => this.client.sprint(...a);
  iterations: Tracker['iterations'] = (...a) => this.client.iterations(...a);
  allIterations: Tracker['allIterations'] = (...a) =>
    this.client.allIterations(...a);
  items: Tracker['items'] = (...a) => this.client.workItems(...a);
  searchItems: Tracker['searchItems'] = (...a) =>
    this.client.searchWorkItems(...a);
  itemTypes: Tracker['itemTypes'] = async (...a) =>
    (await this.client.workItemTypes(...a)).map((t) => ({
      ...t,
      states: t.states.map((s) => ({ ...s, category: toCategory(s.category) })),
    }));
  iconDataUrl: Tracker['iconDataUrl'] = (...a) => this.client.iconDataUrl(...a);
  typeStates: Tracker['typeStates'] = async (...a) =>
    (await this.client.typeStates(...a)).map((s) => ({
      ...s,
      category: toCategory(s.category),
    }));
  itemForStart: Tracker['itemForStart'] = (...a) =>
    this.client.workItemForStart(...a);
  itemDetails: Tracker['itemDetails'] = (...a) =>
    this.client.workItemDetails(...a);
  updateItem: Tracker['updateItem'] = (...a) =>
    this.client.updateWorkItem(...a);
  itemEstimate: Tracker['itemEstimate'] = (...a) =>
    this.client.workItemEstimate(...a);
  repositoryId: Tracker['repositoryId'] = (...a) =>
    this.client.repositoryId(...a);
  wikis: Tracker['wikis'] = (...a) => this.client.wikis(...a);
  wikiPages: Tracker['wikiPages'] = (...a) => this.client.wikiPages(...a);
  findActivePullRequest: Tracker['findActivePullRequest'] = (...a) =>
    this.client.findActivePullRequest(...a);
  createPullRequest: Tracker['createPullRequest'] = (...a) =>
    this.client.createPullRequest(...a);
  pullRequest: Tracker['pullRequest'] = (...a) => this.client.pullRequest(...a);
  pullRequestsForBranch: Tracker['pullRequestsForBranch'] = (...a) =>
    this.client.pullRequestsForBranch(...a);
  policyEvaluations: Tracker['policyEvaluations'] = (...a) =>
    this.client.policyEvaluations(...a);
  pullRequestStatuses: Tracker['pullRequestStatuses'] = (...a) =>
    this.client.pullRequestStatuses(...a);
  pullRequestThreads: Tracker['pullRequestThreads'] = (...a) =>
    this.client.pullRequestThreads(...a);
  addItemComment: Tracker['addItemComment'] = (...a) =>
    this.client.addComment(...a);
  itemComments: Tracker['itemComments'] = (...a) =>
    this.client.workItemComments(...a);
  itemForBot: Tracker['itemForBot'] = (...a) =>
    this.client.workItemForBot(...a);
  updateItemTags: Tracker['updateItemTags'] = (...a) =>
    this.client.updateWorkItemTags(...a);
  botCandidates: Tracker['botCandidates'] = (...a) =>
    this.client.botCandidates(...a);
  staleBotClaims: Tracker['staleBotClaims'] = (...a) =>
    this.client.staleBotClaims(...a);
  keeperCandidates: Tracker['keeperCandidates'] = (...a) =>
    this.client.keeperCandidates(...a);
  staleKeeperClaims: Tracker['staleKeeperClaims'] = (...a) =>
    this.client.staleKeeperClaims(...a);
  itemPullRequests: Tracker['itemPullRequests'] = (...a) =>
    this.client.itemPullRequests(...a);
  recentItems: Tracker['recentItems'] = (...a) =>
    this.client.recentWorkItems(...a);
  openPullRequests: Tracker['openPullRequests'] = (...a) =>
    this.client.openPullRequests(...a);
  pullRequestVersions: Tracker['pullRequestVersions'] = (...a) =>
    this.client.pullRequestVersions(...a);
  pullRequestWorkItems: Tracker['pullRequestWorkItems'] = (...a) =>
    this.client.pullRequestWorkItems(...a);
  prStatuses: Tracker['prStatuses'] = (...a) => this.client.botPrStatuses(...a);
  addPrStatus: Tracker['addPrStatus'] = (...a) => this.client.addPrStatus(...a);
  deletePrStatus: Tracker['deletePrStatus'] = (...a) =>
    this.client.deletePrStatus(...a);
  prThreadTexts: Tracker['prThreadTexts'] = (...a) =>
    this.client.prThreadTexts(...a);
  addPrThread: Tracker['addPrThread'] = (...a) => this.client.addPrThread(...a);
  failedBuilds: Tracker['failedBuilds'] = (...a) =>
    this.client.failedBuilds(...a);
  isNewestBuild: Tracker['isNewestBuild'] = (...a) =>
    this.client.isNewestBuild(...a);
  failedBuildSteps: Tracker['failedBuildSteps'] = (...a) =>
    this.client.failedBuildSteps(...a);
  buildLog: Tracker['buildLog'] = (...a) => this.client.buildLog(...a);
  pipelineFile: Tracker['pipelineFile'] = (...a) =>
    this.client.pipelineFile(...a);
  createRef: Tracker['createRef'] = (...a) => this.client.createRef(...a);
  deleteRef: Tracker['deleteRef'] = (...a) => this.client.deleteRef(...a);
  refsUnder: Tracker['refsUnder'] = (...a) => this.client.refsUnder(...a);
  teamMemberIds: Tracker['teamMemberIds'] = (...a) =>
    this.client.teamMemberIds(...a);
  closedPullRequests: Tracker['closedPullRequests'] = (...a) =>
    this.client.closedPullRequests(...a);
  botPullRequest: Tracker['botPullRequest'] = (...a) =>
    this.client.botPullRequest(...a);
  wikiPage: Tracker['wikiPage'] = (...a) => this.client.wikiPage(...a);
  saveWikiPage: Tracker['saveWikiPage'] = (...a) =>
    this.client.saveWikiPage(...a);
  repositories: Tracker['repositories'] = (...a) =>
    this.client.repositories(...a);
  refsWithCreator: Tracker['refsWithCreator'] = (...a) =>
    this.client.refsWithCreator(...a);
  buildsByIds: Tracker['buildsByIds'] = (...a) => this.client.buildsByIds(...a);
  markedItems: Tracker['markedItems'] = (...a) => this.client.markedItems(...a);
}
