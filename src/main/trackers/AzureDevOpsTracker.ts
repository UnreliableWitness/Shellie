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
import { azurePrLock } from './azure/prLock';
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
    this.marks = {
      updateItemTags: (id, rev, tags) =>
        client.updateWorkItemTags(id, rev, tags),
      // Work item ids are the organization's: a key with a repository is never one of them.
      botCandidates: (place, since, skip, tags) =>
        client.botCandidates(place, since, skip && placeIds(skip), tags),
      staleBotClaims: (...a) => client.staleBotClaims(...a),
      keeperCandidates: (place, since, skip, tags) =>
        client.keeperCandidates(place, since, skip && placeIds(skip), tags),
      staleKeeperClaims: (...a) => client.staleKeeperClaims(...a),
      markedItems: (...a) => client.markedItems(...a),
      taggedItems: (place, o, skip) =>
        client.taggedItems(place, o, skip && placeIds(skip)),
      ...azurePrLock(client),
      createRef: (...a) => client.createRef(...a),
      deleteRef: (...a) => client.deleteRef(...a),
      refsUnder: async (...a) =>
        (await client.refsUnder(...a)).map((r) => r.name),
      // Azure DevOps names who made each ref in the one list: `pick` costs nothing to apply afterwards.
      refsWithCreator: async (place, repositoryId, prefix, pick) => {
        const all = await client.refsUnder(place, repositoryId, prefix);
        if (!pick) return all;
        const kept = new Set(pick(all.map((r) => r.name)));
        return all.filter((r) => kept.has(r.name));
      },
    };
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

  readonly marks: MarksPart;

  readonly wiki: WikiPart = {
    wikis: (...a) => this.#client.wikis(...a),
    wikiPages: (...a) => this.#client.wikiPages(...a),
    wikiPage: (place, wikiId, path) =>
      this.#client.wikiPage(place, wikiId, path),
    saveWikiPage: (...a) => this.#client.saveWikiPage(...a),
  };

  readonly repos: ReposPart;
}
