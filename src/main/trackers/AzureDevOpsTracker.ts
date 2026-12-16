import type { AdoClient } from '../services/AdoClient';
import type {
  BuildsPart,
  ItemsPart,
  MarksPart,
  PullsPart,
  ReposPart,
  SprintsPart,
  Tracker,
  WikiPart,
} from './Tracker';
import { azureItems } from './azure/items';

/** The Tracker for Azure DevOps: delegation to the AdoClient, in parts. */
export class AzureDevOpsTracker implements Tracker {
  // A true private field, so the instance holds only the seven parts.
  readonly #client: AdoClient;

  constructor(client: AdoClient, organizationUrl: string) {
    this.#client = client;
    this.items = azureItems(client, organizationUrl);
  }

  readonly items: ItemsPart;

  readonly sprints: SprintsPart = {
    currentIteration: (...a) => this.#client.currentIteration(...a),
    iteration: (...a) => this.#client.sprint(...a),
    iterations: (...a) => this.#client.iterations(...a),
    allIterations: (...a) => this.#client.allIterations(...a),
  };

  readonly pulls: PullsPart = {
    findActivePullRequest: (...a) => this.#client.findActivePullRequest(...a),
    createPullRequest: (...a) => this.#client.createPullRequest(...a),
    pullRequest: (...a) => this.#client.pullRequest(...a),
    pullRequestsForBranch: (...a) => this.#client.pullRequestsForBranch(...a),
    policyEvaluations: (...a) => this.#client.policyEvaluations(...a),
    pullRequestStatuses: (...a) => this.#client.pullRequestStatuses(...a),
    pullRequestThreads: (...a) => this.#client.pullRequestThreads(...a),
    openPullRequests: (...a) => this.#client.openPullRequests(...a),
    closedPullRequests: (...a) => this.#client.closedPullRequests(...a),
    botPullRequest: (...a) => this.#client.botPullRequest(...a),
    pullRequestVersions: (...a) => this.#client.pullRequestVersions(...a),
    pullRequestWorkItems: (...a) => this.#client.pullRequestWorkItems(...a),
    prThreadTexts: (...a) => this.#client.prThreadTexts(...a),
    addPrThread: (...a) => this.#client.addPrThread(...a),
  };

  readonly builds: BuildsPart = {
    failedBuilds: (...a) => this.#client.failedBuilds(...a),
    isNewestBuild: (...a) => this.#client.isNewestBuild(...a),
    failedBuildSteps: (...a) => this.#client.failedBuildSteps(...a),
    buildLog: (...a) => this.#client.buildLog(...a),
    pipelineFile: (...a) => this.#client.pipelineFile(...a),
    buildsByIds: (...a) => this.#client.buildsByIds(...a),
  };

  readonly marks: MarksPart = {
    updateItemTags: (...a) => this.#client.updateWorkItemTags(...a),
    botCandidates: (...a) => this.#client.botCandidates(...a),
    staleBotClaims: (...a) => this.#client.staleBotClaims(...a),
    keeperCandidates: (...a) => this.#client.keeperCandidates(...a),
    staleKeeperClaims: (...a) => this.#client.staleKeeperClaims(...a),
    markedItems: (...a) => this.#client.markedItems(...a),
    prStatuses: (...a) => this.#client.botPrStatuses(...a),
    addPrStatus: (...a) => this.#client.addPrStatus(...a),
    deletePrStatus: (...a) => this.#client.deletePrStatus(...a),
    createRef: (...a) => this.#client.createRef(...a),
    deleteRef: (...a) => this.#client.deleteRef(...a),
    refsUnder: (...a) => this.#client.refsUnder(...a),
    refsWithCreator: (...a) => this.#client.refsWithCreator(...a),
  };

  readonly wiki: WikiPart = {
    wikis: (...a) => this.#client.wikis(...a),
    wikiPages: (...a) => this.#client.wikiPages(...a),
    wikiPage: (...a) => this.#client.wikiPage(...a),
    saveWikiPage: (...a) => this.#client.saveWikiPage(...a),
  };

  readonly repos: ReposPart = {
    probe: (...a) => this.#client.verify(...a),
    repositoryId: (...a) => this.#client.repositoryId(...a),
    repositories: (...a) => this.#client.repositories(...a),
    teamMemberIds: (...a) => this.#client.teamMemberIds(...a),
  };
}
