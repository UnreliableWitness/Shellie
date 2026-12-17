import type { AdoClient } from '../services/AdoClient';
import { placeIds } from '../../shared/botTracker';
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
import { azurePulls } from './azure/pulls';
import { azureRepos } from './azure/repos';

/** The Tracker for Azure DevOps: delegation to the AdoClient, in parts. */
export class AzureDevOpsTracker implements Tracker {
  // A true private field, so the instance holds only the seven parts.
  readonly #client: AdoClient;

  constructor(client: AdoClient, organizationUrl: string) {
    this.#client = client;
    this.items = azureItems(client, organizationUrl);
    this.pulls = azurePulls(client, organizationUrl);
    this.repos = azureRepos(client);
  }

  readonly items: ItemsPart;

  readonly sprints: SprintsPart = {
    current: (...a) => this.#client.currentIteration(...a),
    sprint: (...a) => this.#client.sprint(...a),
    list: (...a) => this.#client.allIterations(...a),
    mine: async (project, sprints) => {
      const ids = await this.#client.assignedInIterations(
        project,
        sprints.map((i) => i.path),
      );
      return ids.length ? this.#client.workItems(project, ids) : [];
    },
  };

  readonly pulls: PullsPart;

  readonly builds: BuildsPart = {
    failedBuilds: (...a) => this.#client.failedBuilds(...a),
    isNewestBuild: (...a) => this.#client.isNewestBuild(...a),
    failedBuildSteps: (...a) => this.#client.failedBuildSteps(...a),
    buildLog: (...a) => this.#client.buildLog(...a),
    pipelineFile: (...a) => this.#client.pipelineFile(...a),
    buildsByIds: (...a) => this.#client.buildsByIds(...a),
  };

  readonly marks: MarksPart = {
    updateItemTags: (id, rev, tags) =>
      this.#client.updateWorkItemTags(id, rev, tags),
    // Work item ids are the organization's: a key with a repository is never one of them.
    botCandidates: (place, since, skip, tags) =>
      this.#client.botCandidates(place, since, skip && placeIds(skip), tags),
    staleBotClaims: (...a) => this.#client.staleBotClaims(...a),
    keeperCandidates: (place, since, skip, tags) =>
      this.#client.keeperCandidates(place, since, skip && placeIds(skip), tags),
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

  readonly repos: ReposPart;
}
