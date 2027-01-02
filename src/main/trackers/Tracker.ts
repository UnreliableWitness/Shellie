import type { AdoWiki, AdoWikiPage } from '../../shared/brain';
import type { ItemField } from '../../shared/workItemForm';
import type {
  BotBuild,
  BotBuildStep,
  BotItem,
  BotPr,
  BotPrMark,
  BotPrVersion,
  BotWikiPage,
  ItemPullRequest,
} from '../../shared/botTracker';
import type { KindTags } from '../../shared/botTags';
import type {
  ItemDetails,
  ItemKey,
  PullInfo,
  PullPulse,
  RepoRef,
  StateCategory,
} from '../../shared/tracker';
import type {
  NumberedItem,
  PullRequestRef,
  Sprint,
  SprintItem,
  SprintIteration,
  WorkItemSearch,
  WorkItemSummary,
  WorkItemTypeMeta,
} from '../../shared/types';

/** The items part of a tracker. Single items are named by an `ItemKey`. */
export interface ItemsPart {
  list(place: string, ids: number[]): Promise<SprintItem[]>;
  search(opts: {
    place: string;
    scope: WorkItemSearch['scope'];
    text: string;
    iterationPath: string | null;
  }): Promise<WorkItemSummary[]>;
  /** The items of the project with this number, closed ones too: on GitHub one per repository. */
  byNumber(place: string, n: number): Promise<NumberedItem[]>;
  types(
    place: string,
  ): Promise<(Omit<WorkItemTypeMeta, 'icon'> & { iconUrl: string | null })[]>;
  icon(iconUrl: string): Promise<string | null>;
  typeStates(
    place: string,
    type: string,
  ): Promise<{ name: string; category: StateCategory | null }[]>;
  /**
   * `closed`: a GitHub issue that is closed; its state then reads as if it were not on the board. `fresh`: also the
   * status on a GitHub board is read now, not taken from a read of up to 30 seconds ago.
   */
  forStart(
    key: ItemKey,
    opts?: { fresh?: boolean },
  ): Promise<{
    type: string;
    state: string;
    assignedTo: string | null;
    closed?: true;
  }>;
  details(key: ItemKey): Promise<ItemDetails>;
  /** Makes an item, on no sprint and given to nobody but `assignTo`. `repo`: where a GitHub issue goes, one of `newIn`. */
  create(
    place: string,
    o: {
      title: string;
      text: string;
      type: string;
      repo: string | null;
      /** What was filled in of `fields`, by its id. */
      fields?: Record<string, string>;
      /** Who has it from the start, as `update` takes it. */
      assignTo?: string;
    },
  ): Promise<{ id: number; place: string }>;
  /** The fields `create` can fill in for this type beside the title and the text; none on GitHub. */
  fields(place: string, type: string): Promise<ItemField[]>;
  /** The project's repositories an item can be made in; null for a tracker whose items are in none. */
  newIn(): Promise<string[] | null>;
  update(
    key: ItemKey,
    change: {
      state?: string;
      assignedTo?: string;
      /** Takes this person off the item. */
      unassign?: string;
      /** Azure DevOps only: changes nothing and throws when the item is no longer at this revision. */
      rev?: number;
    },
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
  /**
   * An item as a bot reads it; null when it is gone or not in `place`. `repo` is the repository its number counts
   * in (`BotItem.repo`), null on Azure DevOps.
   */
  forBot(
    place: string,
    id: number,
    repo: string | null,
  ): Promise<BotItem | null>;
  /** The place's most recently changed items, at most `top`. */
  recent(place: string, top: number): Promise<BotItem[]>;
  /** The pull requests linked to an item. */
  pullRequests(
    place: string,
    id: number,
    repo: string | null,
  ): Promise<ItemPullRequest[]>;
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

/**
 * A reviewer's vote on a pull request. In order, Azure DevOps' 10, 5, 0, -5 and -10; `waiting` is a review asked
 * for and not given yet, `changes-asked` is Azure DevOps' "waiting for author" and GitHub's "changes requested".
 */
export type PrVote =
  | 'approved'
  | 'approved-with-suggestions'
  | 'waiting'
  | 'changes-asked'
  | 'rejected';

/** An open pull request as Home lists it, whatever the tracker. */
export type HomePrRow = {
  id: number;
  title: string;
  createdAt: string;
  isDraft: boolean;
  conflicts: boolean;
  repo: string;
  author: { id: string; name: string };
  /** The named reviewers, people and teams, by the ids `repos.myId` and `repos.myTeams` give, with their votes. */
  reviewers: { id: string; vote: PrVote }[];
  url: string;
};

/**
 * How a pull request ended. `asked`: a change was asked before it was merged. `rounds`: how often one was asked and then
 * pushed (`askedRounds`); 0 also when a vote for changes only stood at the merge, null when only that vote could be read. `mergedAt`: '' when the tracker does not
 * say. `byPerson`: a person approved or completed it, not only an app or a service; false when nothing says so.
 */
export type PullEnd =
  | { status: 'active' }
  | {
      status: 'completed';
      asked: boolean;
      rounds: number | null;
      mergedAt: string;
      byPerson: boolean;
    }
  | { status: 'abandoned' };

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
  /** Rewrites a pull request's description (its text, not its title). */
  updateDescription(
    repo: RepoRef,
    id: number,
    description: string,
  ): Promise<void>;
  /** Where a known pull request stands now. */
  state(
    repo: RepoRef,
    pull: { id: number; repositoryId: string },
  ): Promise<{ status: PullRequestRef['status']; isDraft: boolean }>;
  /**
   * How a known pull request ended, and when it was merged, whether a change was asked on it: someone other than its
   * author, and no bot, commented or voted for changes and a push came after, or such a vote still stood at the merge.
   * `authorCounts`: the author's own words and votes count too. A bot opens its pull requests as the person who runs
   * it, so there the author is who reviews.
   */
  ended(
    repo: RepoRef,
    pull: { id: number; repositoryId: string },
    opts?: { authorCounts?: boolean },
  ): Promise<PullEnd>;
  /**
   * The words behind `ended`: the comments it counts that say something, of a merged pull request those a push came
   * after and, on GitHub only, those of a request for changes that stood at the merge (a vote of Azure DevOps has no
   * words), of one closed without merging all of them, none of an open one. Oldest first, at most 30, each at most
   * 1,000 characters. For use on this computer only: never log or send the text.
   */
  reviewed(
    repo: RepoRef,
    pull: { id: number; repositoryId: string },
    opts?: { authorCounts?: boolean },
  ): Promise<{ text: string; file: string | null }[]>;
  /** The branch's pull request and its CI, review and comments. `openedAt` picks among several, as `pickPr` does. */
  pulse(
    repo: RepoRef,
    branch: string,
    openedAt: string | null,
    now: Date,
  ): Promise<PullPulse>;
  /** The pull request's page on the web. */
  link(repo: RepoRef, id: number): string;
  // Bot reads and writes. A repository is named by the id the tracker gave it (`BotPr.repoId`, `BotBuild.repoId`).
  get(place: string, repositoryId: string, id: number): Promise<BotPrState>;
  /** The place's open pull requests, drafts left out. */
  open(place: string): Promise<BotPr[]>;
  /** The place's pull requests completed or abandoned since `since`, newest first. */
  closed(place: string, since: string): Promise<BotPr[]>;
  /** One pull request as a bot reads it; null when it is gone. `repo` as `BotPr.keyRepo`. */
  forBot(
    place: string,
    prId: number,
    repo: string | null,
  ): Promise<BotPr | null>;
  /** Creates a pull request in the repository with the id a build gave. */
  createForBot(
    place: string,
    repositoryId: string,
    input: {
      source: string;
      target: string;
      title: string;
      description: string;
      workItemId: number | null;
      /** A draft unless said otherwise. */
      isDraft?: boolean;
    },
  ): Promise<BotPrState>;
  versions(
    place: string,
    repositoryId: string,
    prId: number,
  ): Promise<BotPrVersion[]>;
  /** The items linked to a pull request: their numbers, and the repository each counts in (null on Azure DevOps). */
  workItems(
    place: string,
    repositoryId: string,
    prId: number,
  ): Promise<{ repo: string | null; id: number }[]>;
  /** The pull request's comment threads as texts, with the file and line a thread is on. */
  threadTexts(
    place: string,
    repositoryId: string,
    prId: number,
  ): Promise<
    { id: number; text: string; file: string | null; line: number | null }[]
  >;
  /**
   * What people ask on an open pull request, oldest first; nothing on one that ended. Only of people who may push to
   * the repository (on a public one anybody can write), never of a bot or a service, nothing of a thread somebody
   * closed. Someone of whom that cannot be told is left out. The text is private: never log it.
   */
  asks(
    place: string,
    repositoryId: string,
    prId: number,
  ): Promise<{ status: PullRequestRef['status']; asks: PullAskedFor[] }>;
  /** Answers in the thread of an ask, or on the pull request as a whole where there is none. */
  answer(
    place: string,
    repositoryId: string,
    prId: number,
    thread: number | null,
    content: string,
  ): Promise<void>;
  /** Adds a comment thread; with `at`, on a line of a version's file. The thread's id. */
  addThread(
    place: string,
    repositoryId: string,
    prId: number,
    thread: {
      content: string;
      /** Closed: it says something and asks for nothing. Active otherwise. */
      closed: boolean;
      at?: { file: string; line: number; version: number };
    },
  ): Promise<number>;
  /**
   * Home's pull requests: the open ones of the place where `reviewerId` (me, or one of my teams) is a named
   * reviewer, or that `creatorId` opened; at most 100.
   */
  active(
    place: string,
    criteria: { reviewerId: string } | { creatorId: string },
  ): Promise<HomePrRow[]>;
}

/** One comment of a person on an open pull request (`PullsPart.asks`). */
export type PullAskedFor = {
  /** The same at every read, and of no other comment of the pull request. */
  id: string;
  at: string;
  text: string;
  file: string | null;
  line: number | null;
  /** What to answer in; null: the pull request as a whole. */
  thread: number | null;
  /** What was said before it in its thread, by people who may push and by the bots that run in their name. */
  earlier: string[];
};

/** Where a pull request a bot made or read stands. */
export type BotPrState = {
  pullRequestId: number;
  status: 'active' | 'completed' | 'abandoned';
  isDraft: boolean;
};

/** The builds part of a tracker. */
export interface BuildsPart {
  /** The place's failed builds since `since`, newest first; only the newest of a pipeline on a branch. */
  failedBuilds(place: string, since: string): Promise<BotBuild[]>;
  /** Whether the build is the newest finished one of its pipeline on `ref`. */
  isNewestBuild(
    place: string,
    o: { pipelineId: number; ref: string; buildId: number },
  ): Promise<boolean>;
  /** The steps of a build that failed, in the order they ran. */
  failedBuildSteps(place: string, buildId: number): Promise<BotBuildStep[]>;
  buildLog(place: string, buildId: number, logId: number): Promise<string[]>;
  /** The file a pipeline is defined in, as its repository has it; null when the tracker names none. */
  pipelineFile(place: string, pipelineId: number): Promise<string | null>;
  buildsByIds(
    place: string,
    ids: number[],
  ): Promise<
    {
      id: number;
      number: string;
      pipeline: string;
      finishedAt: string;
      url: string;
    }[]
  >;
}

/**
 * The marks part of a tracker. `skip` lists are target keys (`jobKey`): what the asking computer leaves alone for
 * now, so they cannot fill the look and hide newer ones.
 */
export interface MarksPart {
  /**
   * Replaces an item's tags, but only while its revision is still `rev`: how one computer among several claims an
   * item. `moved` when someone changed the item first, `gone` when it no longer exists. `repo` as `BotItem.repo`.
   */
  updateItemTags(
    id: number,
    rev: number,
    tags: string[],
    repo: string | null,
  ): Promise<'ok' | 'moved' | 'gone'>;
  /**
   * How long a claim waits after its tag write before it reads the item back, for a tracker whose revision test and
   * write are two calls (GitHub): longer than a round trip, so a write that raced it has landed by then. None: read
   * back at once.
   */
  claimSettleMs?: number;
  /** New, open items no bot has touched, oldest first. */
  botCandidates(
    place: string,
    sinceIso: string,
    skip?: string[],
    tags?: KindTags,
  ): Promise<BotItem[]>;
  /** Open items a computer is working on and left untouched since `olderThanIso`, the longest untouched first. */
  staleBotClaims(
    place: string,
    sinceIso: string,
    olderThanIso: string,
    tags?: KindTags,
  ): Promise<BotItem[]>;
  /** Items closed since `sinceIso` the Brain keeper has not touched, oldest closed first. */
  keeperCandidates(
    place: string,
    sinceIso: string,
    skip?: string[],
    tags?: KindTags,
  ): Promise<BotItem[]>;
  /** Closed items a computer's keeper is working on, the longest untouched first. */
  staleKeeperClaims(
    place: string,
    sinceIso: string,
    olderThanIso: string,
    tags?: KindTags,
  ): Promise<BotItem[]>;
  /** Items carrying any of `tags`, changed since `since`. */
  markedItems(place: string, tags: string[], since: string): Promise<BotItem[]>;
  /**
   * Open items that carry every tag of `all` and none of `none`, created since `createdSince`: oldest first, at
   * most 100.
   */
  taggedItems(
    place: string,
    o: { all: string[]; none: string[]; createdSince: string },
    skip?: string[],
  ): Promise<BotItem[]>;
  /**
   * The bots' claims and marks on a pull request: `botId`'s, or every bot's for null. Claims come in the order they
   * rank: of those that are not stale, the first holds the version (`prState`).
   */
  prMarks(
    place: string,
    repositoryId: string,
    prId: number,
    botId: string | null,
  ): Promise<BotPrMark[]>;
  /**
   * One run per bot and version, across computers: claims the version when it is free (`isPrFree`), then reads
   * back who holds it. The claim's handle when this computer holds it; null when the version was not free or
   * another computer won.
   */
  prClaim(
    place: string,
    repositoryId: string,
    prId: number,
    claim: {
      botId: string;
      version: number;
      /** The version's commit, for a tracker that keeps claims by commit. */
      head: string | null;
      /** Six hex characters no other claim has. */
      token: string;
      person: string;
      /** ISO: a claim put there before it is nobody's any more. */
      staleBefore: string;
    },
  ): Promise<string | null>;
  /** Takes a claim away; one that stays counts for half an hour and no longer. */
  prRelease(
    place: string,
    repositoryId: string,
    prId: number,
    claim: string,
  ): Promise<void>;
  /** Puts the bot's mark on a version: `checked` when it is done, `failed` for one failed run. */
  prMark(
    place: string,
    repositoryId: string,
    prId: number,
    mark: {
      botId: string;
      version: number;
      head: string | null;
      state: 'checked' | 'failed';
      person: string;
    },
  ): Promise<void>;
  /** Takes the bot's `failed` marks off a version, so it is read once more. */
  prForgive(
    place: string,
    repositoryId: string,
    prId: number,
    botId: string,
    version: number,
  ): Promise<void>;
  /** Makes a ref at `commit` once; false when it is there already. */
  createRef(
    place: string,
    repositoryId: string,
    name: string,
    commit: string,
  ): Promise<boolean>;
  /** Deletes a ref while it is still at `commit`; false when it was not. */
  deleteRef(
    place: string,
    repositoryId: string,
    name: string,
    commit: string,
  ): Promise<boolean>;
  /** The refs under `prefix`, without `refs/`. */
  refsUnder(
    place: string,
    repositoryId: string,
    prefix: string,
  ): Promise<string[]>;
  /**
   * The refs under `prefix` and who made each, when the tracker says. With `pick`, only the names it keeps (given
   * every name under the prefix, without `refs/`): where who made a ref costs a read of its own (GitHub), only
   * those are read.
   */
  refsWithCreator(
    place: string,
    repositoryId: string,
    prefix: string,
    pick?: (names: string[]) => string[],
  ): Promise<{ name: string; creator: string | null }[]>;
}

/** A wiki and a page in its tree, for every provider; the names are from when there was one. */
export type TrackerWiki = AdoWiki & {
  /** Why nothing can be saved in it, as a sentence; left out when nothing is known against it. */
  unusable?: string;
};
type TrackerWikiPage = AdoWikiPage;

/** The wiki part of a tracker. */
export interface WikiPart {
  wikis(place: string): Promise<TrackerWiki[]>;
  /**
   * One wiki, as `wikis` has it; null when there is none. For a provider where listing asks once per repository
   * (GitHub); left out, the list is filtered.
   */
  wiki?(place: string, wikiId: string): Promise<TrackerWiki | null>;
  wikiPages(place: string, wikiId: string): Promise<TrackerWikiPage[]>;
  /**
   * One page with its text and ETag; null when the wiki has no page there. `fresh`: as the tracker has it now, for
   * the read a save is made on; a provider that always asks (Azure DevOps) does nothing more for it.
   */
  wikiPage(
    place: string,
    wikiId: string,
    path: string,
    o?: { fresh?: boolean },
  ): Promise<BotWikiPage | null>;
  /** Saves a page; not saved when the page changed since its ETag. */
  saveWikiPage(
    place: string,
    wikiId: string,
    path: string,
    content: string,
    o: { etag: string | null; comment: string },
  ): Promise<{ saved: true; url: string | null } | { saved: false }>;
}

/** The repos part of a tracker. */
export interface ReposPart {
  /** Checks the sign-in against a place; who is signed in. */
  probe(place: string): Promise<{ user: string; uniqueName: string | null }>;
  whoAmI(): Promise<{ user: string; uniqueName: string | null }>;
  /** The place's repositories. */
  list(place: string): Promise<
    {
      id: string;
      name: string;
      remoteUrl: string;
      defaultBranch: string | null;
    }[]
  >;
  memberIds(place: string): Promise<string[]>;
  /**
   * Whether anyone can see the repository, and so put work in front of a bot: on Azure DevOps the project of
   * `place` decides, on GitHub the repository itself. Null when the tracker does not say.
   */
  isPublic(place: string, repo: string): Promise<boolean | null>;
  /** The id of the signed-in user, as pull requests name their people. */
  myId(): Promise<string>;
  /** My teams in a place; an id is what `pulls.active` takes as a reviewer. */
  myTeams(place: string): Promise<{ id: string; name: string }[]>;
}

/**
 * What the IPC handlers need from an issue tracker, under neutral names, in
 * seven parts, all in Shellie's own types.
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
