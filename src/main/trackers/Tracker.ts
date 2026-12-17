import type { AdoClient } from '../services/AdoClient';
import type {
  ItemDetails,
  ItemKey,
  PullInfo,
  PullPulse,
  RepoRef,
  StateCategory,
} from '../../shared/tracker';
import type {
  PullRequestRef,
  Sprint,
  SprintItem,
  SprintIteration,
  WorkItemSummary,
  WorkItemTypeMeta,
} from '../../shared/types';

/** The items part of a tracker. Single items are named by an `ItemKey`. */
export interface ItemsPart {
  list(place: string, ids: number[]): Promise<SprintItem[]>;
  search(opts: {
    place: string;
    scope: 'sprint' | 'mine' | 'open';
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

/**
 * The sprints part of a tracker, in Shellie's own types. `team` is a team name
 * from `SprintIteration.team`, for Azure DevOps only (without one, the
 * project's default team); other trackers ignore it.
 */
export interface SprintsPart {
  /** The sprint holding today, null between sprints. */
  current(project: string, team?: string): Promise<SprintIteration | null>;
  /** A sprint as rows: the one with `sprintId`, else the current one. */
  sprint(project: string, sprintId?: string, team?: string): Promise<Sprint>;
  /** The sprints the Sprint page offers. */
  list(project: string): Promise<SprintIteration[]>;
  /** My items, open and closed, in any of the sprints. */
  mine(project: string, sprints: SprintIteration[]): Promise<SprintItem[]>;
}

/** The pulls part of a tracker. Repositories are named by a `RepoRef`. */
export interface PullsPart {
  /** The open pull request of a branch, null without one. */
  findOpen(repo: RepoRef, branch: string): Promise<PullInfo | null>;
  create(
    repo: RepoRef,
    input: {
      source: string;
      target: string;
      title: string;
      description: string;
      item: ItemKey | null;
      isDraft?: boolean;
    },
  ): Promise<PullInfo>;
  /** Where a known pull request stands now. */
  state(
    repo: RepoRef,
    pull: { id: number; repositoryId: string },
  ): Promise<{ status: PullRequestRef['status']; isDraft: boolean }>;
  /** The branch's pull request and its CI, review and comments. `openedAt` picks among several, as `pickPr` does. */
  pulse(
    repo: RepoRef,
    branch: string,
    openedAt: string | null,
    now: Date,
  ): Promise<PullPulse>;
  /** The pull request's page on the web. */
  link(repo: RepoRef, id: number): string;
  // Bot reads and writes, typed as the Azure DevOps client's until step 4:
  get: AdoClient['pullRequest'];
  open: AdoClient['openPullRequests'];
  closed: AdoClient['closedPullRequests'];
  forBot: AdoClient['botPullRequest'];
  /** Creates a pull request in the repository with the id a build gave. */
  createForBot: AdoClient['createPullRequest'];
  versions: AdoClient['pullRequestVersions'];
  workItems: AdoClient['pullRequestWorkItems'];
  threadTexts: AdoClient['prThreadTexts'];
  addThread: AdoClient['addPrThread'];
  /** Home's pull requests, typed as the Azure DevOps client's until Home reads GitHub's. */
  active: AdoClient['activePullRequests'];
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
  /** Checks the sign-in against a place; who is signed in. */
  probe(place: string): Promise<{ user: string; uniqueName: string | null }>;
  whoAmI(): Promise<{ user: string; uniqueName: string | null }>;
  list: AdoClient['repositories'];
  memberIds(place: string): Promise<string[]>;
  /** The id of the signed-in user, as pull requests name their people. */
  myId(): Promise<string>;
  /** My teams in a place, typed as the Azure DevOps client's until Home reads GitHub's. */
  myTeams: AdoClient['myTeams'];
}

/**
 * What the IPC handlers need from an issue tracker, under neutral names, in
 * seven parts. `items`, `sprints`, `pulls` and `repos` speak Shellie's own
 * types (the bot and Home methods on them excepted); `builds`, `marks` and
 * `wiki` still speak the Azure DevOps client's.
 */
export interface Tracker {
  items: ItemsPart;
  /** Null for a tracker without sprints. */
  sprints: SprintsPart | null;
  pulls: PullsPart;
  builds: BuildsPart;
  marks: MarksPart;
  wiki: WikiPart;
  repos: ReposPart;
}
