import type { AdoClient } from '../services/AdoClient';
import type { ItemDetails, ItemKey, StateCategory } from '../../shared/tracker';
import type {
  SprintItem,
  WorkItemSummary,
  WorkItemTypeMeta,
} from '../../shared/types';

/** The items part of a tracker. Single items are named by an `ItemKey`. */
export interface ItemsPart {
  list(place: string, ids: number[]): Promise<SprintItem[]>;
  search(opts: {
    place: string;
    scope: 'sprint' | 'mine';
    text: string;
    iterationPath: string | null;
  }): Promise<WorkItemSummary[]>;
  types(
    place: string,
  ): Promise<(Omit<WorkItemTypeMeta, 'icon'> & { iconUrl: string | null })[]>;
  icon(iconUrl: string): Promise<string | null>;
  typeStates(
    place: string,
    type: string,
  ): Promise<{ name: string; category: StateCategory | null }[]>;
  forStart(
    key: ItemKey,
  ): Promise<{ type: string; state: string; assignedTo: string | null }>;
  details(key: ItemKey): Promise<ItemDetails>;
  update(
    key: ItemKey,
    change: { state?: string; assignedTo?: string },
  ): Promise<void>;
  estimate(key: ItemKey): Promise<{
    type: string;
    originalEstimate: number | null;
    remainingWork: number | null;
    completedWork: number | null;
  }>;
  comments(
    key: ItemKey,
    opts?: { strict?: boolean },
  ): Promise<{ author: string; createdDate: string; text: string }[]>;
  addComment(key: ItemKey, markdown: string): Promise<{ id: number }>;
  /** The item's page on the web. */
  link(key: ItemKey): string;
  // Bot reads, typed as the Azure DevOps client's until step 4:
  forBot: AdoClient['workItemForBot'];
  recent: AdoClient['recentWorkItems'];
  pullRequests: AdoClient['itemPullRequests'];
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
