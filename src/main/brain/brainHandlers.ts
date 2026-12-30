import { brainModelString } from '../../shared/agentModel';
import { botAgentOf, isBotModel } from '../../shared/agentModel';
import { brainModelPatch, isBrainWork } from '../../shared/brainWork';
import { NO_PRICE } from '../../shared/bots';
import type { BrainRun } from '../../shared/brainRuns';
import { onlyWayPages } from './projectGuard';
import { followsWiki, isConfluence, wikiFields } from '../../shared/brainWiki';
import {
  refreshConfluence,
  type ConfluenceRefresh,
} from './confluence/refresh';
import { createSiteHandlers } from './confluence/siteHandlers';
import type { SiteStore } from './confluence/SiteStore';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { errorMessage } from '../../shared/errors';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BRAIN_AGENT_LABELS,
  brainLimitOf,
  BrainOptionsSchema,
  BrainSchema,
  ontologyReady,
  projectReady,
  WikiChoiceSchema,
  type WikiChoice,
  picturesReady,
  tidyReady,
  linkReady,
  waysReady,
  mailReady,
  TIDY_KINDS,
  findingKey,
  bookReady,
  isBookJob,
  SOURCE_JOB_KINDS,
  SourceTypeSchema,
  type AddSourceResult,
  type Brain,
  type BrainView,
  type RefreshResult,
  type SourceType,
  isBrainModel,
  isOpencodeModel,
  SettleDecisionSchema,
  settleReady,
  conflictIdOf,
  conflictOf,
  writeReady,
  writeTarget,
} from '../../shared/brain';
import {
  ASK_LEFT_BY_QUIT,
  askOwner,
  askWithContext,
} from '../../shared/brainAsk';
import type { Events, Handlers } from '../../shared/ipc';
import type { GithubSignIn } from './share/githubSignIn';
import type { SignInForProject } from '../../shared/projectConnection';
import { dayKey } from '../../shared/time';
import { azureOnly, type TrackerProvider } from '../../shared/trackers';
import type { Connection, Repo, Task } from '../../shared/types';
import { taskConnectionId } from '../../shared/workspaces';
import {
  listDocs,
  readAsset,
  readDoc,
  resolveInWorktree,
} from '../docs/worktreeFiles';
import { pathExists } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import type { WikiPart } from '../trackers/Tracker';
import {
  brainAccessList,
  brainReaders,
  giveBrainAccess,
} from '../trackers/github/brainAccess';
import { createBrainRepo } from '../trackers/github/brainRepo';
import type { GitHubClient } from '../trackers/github/GitHubClient';
import type { GitHubScope } from '../trackers/github/items';
import type { BrainJobRunner } from './jobs';
import type { BrainHomeStore } from './share/BrainHomeStore';
import type { RepoSignInDeps } from './share/repoSignIn';
import type { BrainSync } from './share/BrainSync';
import type { SyncRouter } from './share/SyncRouter';
import {
  discoverCustomerBrains,
  joinBrain,
  previewJoin,
  type DiscoverCache,
  type JoinDeps,
  type JoinProjectDeps,
} from './share/join';
import { WaitingClones, WAITING_FOLDER } from './share/joinWaiting';
import { LEFT_OUT_FILE, LeftOutStore } from './project/leftOutStore';
import { createLinkActions } from './links/linkActions';
import type { LessonStore } from './lessons/LessonStore';
import { keepLesson, LESSON_BUSY } from './lessons/lessonPages';
import { LESSON_PARTS, LessonWordsSchema } from '../../shared/lessons';
import { createWaysActions, type WaysDeps } from './ways/training';
import { SKILLS_NOT_READY } from '../../shared/pageLinks';
import { WAYS_SKILLS_NOT_READY } from '../../shared/ways';
// Pure, and the one place that says what is a row: the tab's number is the length of the list it opens.
import { reviewRows } from '../../shared/waysReview';
import {
  leaveBrain,
  shareBrain,
  stopSharing,
  whenFree,
  type ShareDeps,
  type ShareResult,
} from './share/share';
import {
  handOver,
  isAutomatic,
  keeperOf,
  newerShellieWords,
  patchFacts,
  saveWikiChoice,
  shellieOutdated,
  takeOver,
  takeOverFolder,
} from './share/keeper';
import { SERVER, unsentCount } from './share/gitUtil';
import { readOrigin } from './share/files';
import { gitDirOnDisk, inStepOnDisk, refOnDisk } from './share/onDisk';
import {
  isFolderHome,
  isKeeper,
  linkOf,
  parseRepoJoin,
  parseRepoUrl,
  orgName,
  SCRUB_AGAIN,
  sharedOnGithub,
  type FolderShareResult,
  hostKind,
} from '../../shared/brainShare';
import { githubRepoName } from '../../shared/githubRepoName';
import type { Platform } from '../platform/Platform';
import { joinBrainFromFolder } from './share/folder/joinFromFolder';
import { MARKER_MS, type MarkerReads } from './share/folder/markers';
import { restoreMarker, shareBrainToFolder } from './share/folder/shareFolder';
import {
  gitOnce,
  inspectFolder,
  lookAtTeams,
  shareInFlight,
  type TeamsDeps,
  syncedBy,
} from './share/folder/teams';
import { brainActivity, forgetBrainActivity } from './activity';
import { keptAtHead } from './atHead';
import { getInstallId } from '../installId';
import {
  LESSON_KEPT_MESSAGE,
  INDEX_MESSAGE,
  VERIFIED_PREFIX,
} from './brainCommits';
import type { BrainStore } from './BrainStore';
import type { BrainAzure } from './azure/service';
import {
  checkDraft,
  ontologyTextOf,
  saveOntologyText,
  saveOntologyYaml,
} from './ontology/edit';
import { pagesAddedSince, saveRecord } from './ontology/hooks';
import { loadOntology } from './ontology/modules';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import { PrivateMessageError } from '../telemetry/helpers';
import {
  ontologyMapOf,
  ontologyStatusOf,
  type BackfillHere,
  type MapState,
} from './ontology/map';
import {
  acceptProposal,
  cleanQuestions,
  dismissProposal,
} from './ontology/accept';
import { ontologyJobPending, type createOntologyPass } from './ontology/pass';
import { readProposal, readRecord } from './ontology/proposal';
import type { BrainAsks } from './ask';
import type { AskThreadStore } from './askThreads';
import type { createBrainTerminals } from './brainTerminal';
import {
  imagesBucket,
  joinOutcome,
  ontologyAcceptProps,
  pagesBucket,
  projectSavedProps,
  sizeBucket,
} from './brainTelemetry';
import { readBook } from './book';
import { PENDING } from './bookPass';
import { listConflicts, readConflicts, saveConflicts } from './conflicts';
import { pageRows, rankDocs, relevantPages, searchBrain } from './browse';
import { rankWords } from './rank';
import { claudeBrainUse } from './taskUse';
import {
  connectionProject,
  contextBrain,
  taskBrainOf,
  connectionIsGithub,
  taskWordsText,
} from './context';
import { withBrainGit } from './gitMutex';
import { putBackWays } from './projectGuard';
import { removeTree } from '../fsRetry';
import { AZURE_DIR } from '../../shared/brainAzure';
import { isShellieModule } from '../../shared/brainOntology';
import { brainHealth, ownFindings } from './health';
import { readBotPages } from '../bots/pages';
import { saveProjectPages } from './project/accept';
import { gitRemoteUrl, type RemoteUrl } from '../projects/remotes';
import { projectViewWithFolders } from './project/propose';
import { lastRelateCost, relateRepositories } from './project/relate';
import { dismissSuggestions, readSuggestions } from './project/suggestions';
import type { ProjectCheckFacts } from './project/health';
import {
  canTakeBackOntology,
  takeBackOntology,
  takeBackTidy,
} from './takeBack';
import { prune, readTidy, saveTidy, sortFindings } from './tidy';
import { rebuildIndex } from './indexPage';
import { touches } from './newCommits';
import { listPageFiles, readPages, type WikiPage } from './pages';
import { brainReads, checkWriteTarget } from './reads';
import { absPath, brainRel, JOB_OUTPUT, relUnder } from './paths';
import { refreshMirror, type MirrorAuth } from './mirror';
import {
  DROPPED_FILE,
  MIRROR_SOURCE,
  readDropped,
  sourceCoverage,
  writeDropped,
} from './pictures';
import {
  applyTemplates,
  isBrainFolder,
  scaffoldBrain,
  templateDiff,
} from './scaffold';
import type { Rasterize } from './convert';
import { SCRUB_MIN_LENGTH } from './scrub';
import { scrubWithUnsent, type ScrubResult } from './share/folder/scrubUnsent';
import {
  dropScrubNote,
  gitDirOf,
  scrubUnfinished,
  refuseHeld,
} from './share/folder/scrubMarker';
import { OWN_FOLDER, plainError } from './share/folder/checks';
import { unsentOf, type FolderBrain } from './share/folder/changeFiles';
import { secretValues } from '../secrets/findSecrets';
import { addSource, countSources, listSources, removeSource } from './sources';
import { attachmentChoices } from './mailAttachments';
import { addMail } from './mailAdd';
import { NOT_A_MAIL_MESSAGE } from './convert';
import { readMail } from './convert/mail';
import { recordRun, type RunRecorder } from './runRecorder';
import type { RunLog } from './runLog';
import { withTokens } from './runTokens';
import type { CostRecord } from '../../shared/ledger';
import { acquireLock, readState, releaseLock } from './state';
import { TEMPLATES_VERSION } from './templates';
import { rootGitItemPath, wikiPageUrl } from './wikiAccess';
import { oneLine } from '../../shared/text';
import { taskFileOf } from '../docs/worktreeFiles';

/** A file that is no mail was asked to go in as one. */
const MAIL_TYPE_ONLY_MESSAGE =
  'only an Outlook mail (.eml or .msg) can go in as a mail; pick another type';
/** A mail added to a brain whose skills could not be brought up to mails: it waits for them. */
const MAIL_WAITS_FOR_SKILLS_MESSAGE =
  "Added. Shellie captures mails once this brain's skills are updated.";

/** After a scrub of a brain in a Teams folder that had sent the value already. */
const SENT_BEFORE =
  "Files already sent stay in the Teams folder and in SharePoint's history. Change the secret itself.";

/** After a scrub that left `n` files alone for their size, in what waits to be sent to a Teams folder. */
const unscannedWords = (n: number): string =>
  n === 1
    ? '1 file over 20 MB was not scanned. Nothing is sent until you have checked it.'
    : `${n} files over 20 MB were not scanned. Nothing is sent until you have checked them.`;

const SETTLE_SKILLS = 'Update skills to settle conflicts here';

/** A model from Capture with: a Claude Code one or an OpenCode `provider/model`; anything else never reaches a command line. */
function checkModel(model: string): string {
  if (isBrainModel(model) || isOpencodeModel(model)) return model;
  throw new Error(`Unknown model ${model}`);
}

type BrainChannels =
  | 'brainHome:get'
  | 'brainHome:save'
  | 'brainHome:remove'
  | 'confluence:sites'
  | 'confluence:connect'
  | 'confluence:signOut'
  | 'confluence:spaces'
  | 'confluence:pages'
  | 'brain:list'
  | 'brain:get'
  | 'brain:forTask'
  | 'brain:taught'
  | 'brain:forNewTask'
  | 'brain:create'
  | 'brain:update'
  | 'brain:model'
  | 'brain:second'
  | 'brain:swap'
  | 'brain:delete'
  | 'brain:pickFolder'
  | 'brain:wikis'
  | 'brain:wikiPages'
  | 'brain:addFiles'
  | 'brain:mailPeek'
  | 'brain:addText'
  | 'brain:refresh'
  | 'brain:azure:status'
  | 'brain:ontology:map'
  | 'brain:ontology:status'
  | 'brain:ontology:text'
  | 'brain:ontology:check'
  | 'brain:ontology:save'
  | 'brain:ontology:tag'
  | 'brain:ontology:accept'
  | 'brain:ontology:dismiss'
  | 'brain:ontology:proposeAgain'
  | 'brain:ontology:takeBack'
  | 'brain:ontology:continue'
  | 'brain:project:get'
  | 'brain:project:save'
  | 'brain:project:relate'
  | 'brain:project:suggestions'
  | 'brain:project:dismissSuggestions'
  | 'brain:links:view'
  | 'brain:links:start'
  | 'brain:links:stop'
  | 'brain:links:undo'
  | 'brain:links:remove'
  | 'brain:links:answer'
  | 'brain:ways:view'
  | 'brain:ways:count'
  | 'brain:ways:set'
  | 'brain:ways:save'
  | 'brain:ways:survey'
  | 'brain:ways:train'
  | 'brain:ways:place'
  | 'brain:ways:stop'
  | 'brain:ways:accept'
  | 'brain:ways:forget'
  | 'brain:ways:settle'
  | 'brain:ways:undo'
  | 'brain:lessons:list'
  | 'brain:lessons:answer'
  | 'brain:azure:overviews'
  | 'brain:azure:choices'
  | 'brain:services:list'
  | 'brain:services:answer'
  | 'brain:azure:save'
  | 'brain:azure:read'
  | 'brain:azure:stop'
  | 'brain:run'
  | 'brain:resumeQueue'
  | 'brain:stopJob'
  | 'brain:syncNow'
  | 'brain:share'
  | 'brain:joinLink'
  | 'brain:teams:look'
  | 'brain:teams:inspect'
  | 'brain:teams:open'
  | 'brain:shareFolder'
  | 'brain:joinFolder'
  | 'brain:fillFolderAgain'
  | 'brain:relinkFolder'
  | 'brain:dismissLeft'
  | 'brain:releaseHold'
  | 'brain:activity'
  | 'brain:runs'
  | 'brain:stopSharing'
  | 'brain:leave'
  | 'brain:handOver'
  | 'brain:takeOver'
  | 'brain:previewJoin'
  | 'brain:join'
  | 'brain:abandonJoin'
  | 'brain:joinRunning'
  | 'brain:project:leftOut'
  | 'brain:project:setLeftOut'
  | 'brain:discover'
  | 'brain:readers'
  | 'brain:access'
  | 'brain:giveAccess'
  | 'brain:pendingJoin'
  | 'brain:githubSignIn:start'
  | 'brain:githubSignIn:cancel'
  | 'brain:githubSignIn:openPage'
  | 'brain:githubSignIn:signOut'
  | 'brain:githubSignIn:acceptInvitation'
  | 'brain:sources'
  | 'brain:counts'
  | 'brain:files'
  | 'brain:read'
  | 'brain:verify'
  | 'brain:removeSource'
  | 'brain:conflicts'
  | 'brain:settle'
  | 'brain:settleRetry'
  | 'brain:park'
  | 'brain:answer'
  | 'brain:scrub'
  | 'brain:scrubFound'
  | 'brain:asset'
  | 'brain:terminal'
  | 'brain:templateDiff'
  | 'brain:updateTemplates'
  | 'brain:tidy'
  | 'brain:tidyRetry'
  | 'brain:tidyTakeBack'
  | 'brain:openFolder'
  | 'brain:pages'
  | 'brain:book'
  | 'brain:reads'
  | 'brain:write'
  | 'brain:search'
  | 'brain:relevant'
  | 'brain:taskUse'
  | 'brain:ask'
  | 'brain:askStop'
  | 'brainAsk:load'
  | 'brainAsk:save'
  | 'brain:openSource'
  | 'brain:pictures'
  | 'brain:acceptDrop';

export type BrainRunner = Pick<
  BrainJobRunner,
  | 'enqueue'
  | 'jobs'
  | 'running'
  | 'resume'
  | 'dropQueued'
  | 'held'
  | 'release'
  | 'roomChanged'
  | 'stopJob'
  | 'markByHand'
>;

export type BrainHandlerDeps = {
  brains: BrainStore;
  /** A registered folder's `origin` URL, through main's remote cache (`RemoteCache`); absent: git is asked each time. */
  remoteUrl?: RemoteUrl;
  /** A brain was deleted (main: its project's waiting and running repository fetches go when no brain is left). */
  brainDeleted?: (connectionId: string | null) => void;
  /** A repository was left out of the brain's project on this computer, or proposed again (the project reports). */
  leftOutChanged?: (brainId: string) => void;
  home: Pick<BrainHomeStore, 'get' | 'save' | 'remove' | 'token'>;
  /** How git signs in to a brain's repo on GitHub or another host; absent: only as the machine's git does. */
  signIn?: RepoSignInDeps;
  /** Shellie's own sign-in to GitHub (createGithubSignIn); absent: not offered (no GitHub app in this build, tests). */
  github?: GithubSignIn;
  /** Converts pictures in formats the agent cannot view (createRasterizer); absent in tests. */
  rasterize?: Rasterize;
  git: GitClient;
  runner: BrainRunner;
  /** One real call of a model (agent and model in one string); null when it alone answered. Absent in tests. */
  testModel?: (
    model: string,
    connectionId: string,
  ) => Promise<{ message: string } | null>;
  /** Whether the model has a price: a limit in euros needs one. */
  modelPriced?: (model: string) => boolean;
  /** Questions from a task's Brain tab (BrainAsks); absent in tests that ask none. */
  asks?: Pick<BrainAsks, 'ask' | 'stop'>;
  /** What was asked and answered, kept over a restart; absent in tests that keep none. */
  askThreads?: Pick<AskThreadStore, 'list' | 'save'>;
  /** The brain's Claude terminal (main); absent in tests that do not open one. */
  terminals?: Pick<ReturnType<typeof createBrainTerminals>, 'open' | 'kill'>;
  mirrorAuth: (connectionId: string, gitUrl: string) => MirrorAuth;
  /** This computer's sign-ins to Confluence; absent: none can be followed (tests). `fetchImpl`, `wait`: tests. */
  confluence?: {
    sites: SiteStore;
    fetchImpl?: typeof fetch;
    wait?: (ms: number) => Promise<void>;
  };
  tracker: (connectionId: string) => {
    wiki: Pick<WikiPart, 'wikis' | 'wikiPages'>;
  };
  /** A GitHub connection's client and scope (the tracker registry), to make and find brains' repos; absent: neither. */
  githubProject?: (connectionId: string) => {
    client: GitHubClient;
    scope: GitHubScope;
  };
  connections: {
    get(id: string): Pick<
      Connection,
      'organizationUrl' | 'project' | 'user' | 'github'
    > & {
      provider?: TrackerProvider;
    };
    list(): (Pick<
      Connection,
      'id' | 'organizationUrl' | 'project' | 'user' | 'github'
    > & { provider?: TrackerProvider })[];
    token(id: string): Promise<string>;
  };
  task: (taskId: string) => Task;
  /** The transcript files of the task's Claude Code sessions that were saved; absent in most tests (none). */
  claudeSessionFiles?: (task: Task) => string[];
  repos: () => Pick<
    Repo,
    'id' | 'connectionId' | 'name' | 'path' | 'baseBranch' | 'discovered'
  >[];
  ledgerToday: (
    brainId: string,
  ) =>
    | { tokens: number; costEur: number }
    | Promise<{ tokens: number; costEur: number }>;
  broadcast: <
    K extends 'brain:changed' | 'brain:shareProgress' | 'brain:joinProgress',
  >(
    event: K,
    payload: Events[K],
  ) => void;
  pickFolder: () => Promise<string | null>;
  /** shell.openPath: resolves to an error message, empty on success. */
  openPath: (absPath: string) => Promise<string>;
  userData: string;
  /** This install's id, read once by main (getInstallId); tests leave it out and it is read from userData. */
  installId?: string;
  /** Telemetry scrubs these from now on (a brain's name and path). */
  remember: (values: string[]) => void;
  event: Telemetry['event'];
  /** A brain's Azure environments and their read (createBrainAzure); absent in tests that read no Azure. */
  azure?: BrainAzure;
  /** Keeps shared brains in step with their server or Teams folder (SyncRouter); absent in tests that do not share. */
  sync?: Pick<BrainSync, 'pull' | 'push' | 'squashUnsent'> &
    Partial<Pick<SyncRouter, 'fillAgain' | 'relink' | 'dismissLeft'>>;
  /** Sharing through a Teams folder; absent: not offered (tests that do not share that way). */
  teams?: Pick<
    Platform,
    'oneDrive' | 'oneDriveRunning' | 'openTeams' | 'openOneDrive'
  > & {
    /** The reads of brain files OneDrive may still have to bring: the same ones `FolderSync` is given. */
    markers: MarkerReads;
    /** `probeGit` of the setup check. */
    probeGit: Parameters<typeof gitOnce>[0];
    /** A brain's scratch folder: the same one `FolderSync` is given. */
    workDir: (brainId: string) => string;
  };
  /** The brain's run log (createRunRecorder); absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  /** The run log's files, read for `brain:runs` and removed with the brain; absent in tests that read no runs. */
  runLog?: Pick<RunLog, 'read' | 'remove'>;
  /** The ledger's records once loaded, and a record's session (LedgerService.lookup); absent: runs cost nothing. */
  runLedger?: () => Promise<{
    records: Iterable<CostRecord>;
    sessionOf: (recordId: string) => string | null;
  }>;
  /** Creates the repo a brain is shared to, and reads one to join; tests pass a fake (default: AdoClient). */
  ado?: (
    organizationUrl: string,
    token: () => Promise<string>,
  ) => ReturnType<NonNullable<ShareDeps['ado']>> &
    ReturnType<NonNullable<JoinDeps['ado']>>;
  now?: () => Date;
  /** The euros of a link pass's tokens (`haikuEuros`, from the price table); tests give their own. */
  linkEuros?: (tokens: number) => number | null;
  /** The ontology's pass (createOntologyPass): an accept and Continue start the back-fill; absent in tests. */
  ontology?: Pick<
    ReturnType<typeof createOntologyPass>,
    'queueBackfill' | 'queueTagging'
  >;
  /** Learning ways of working from the sessions on this computer; absent: its channels are off. */
  ways?: WaysDeps;
  /** What finished work taught and waits for a yes; absent: nothing waits. */
  lessons?: LessonStore;
  /** Returns and clears the join link opened before the renderer asked (main); absent in tests. */
  takePendingJoin?: () => string | null;
  /**
   * Setting up the project a joined brain's project page describes: its connection made from the page (the connect
   * screens' check and save), removed again by `forget`, and the repositories handed to the fetch queue. Absent: the
   * join goes as before (the project connected first).
   */
  projectJoin?: Pick<JoinProjectDeps, 'connection' | 'forget' | 'fetch'>;
  /**
   * The connect screens' GitHub sign-in (`github:connect:*`): the join screen signs in for a GitHub tracker with it,
   * and its token, which never leaves main, makes the page's connection. Absent in tests.
   */
  githubConnect?: { token(): string | null; forget(): void };
};

const ROOT_FILES = new Set(['index.md', 'log.md', 'SCHEMA.md']);
/** What `brain:openSource` hands to the system: a source's original or a picture, never a script or a program. */
const OPENABLE = new Set([
  '.pdf',
  '.docx',
  '.pptx',
  '.xlsx',
  '.vtt',
  '.drawio',
  '.xml',
  '.md',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tif',
  '.tiff',
  '.emf',
  '.wmf',
]);
const BUSY = 'A brain job is running; try again later';
const ONTOLOGY_WAITED =
  'Shellie’s own work on the ontology waited for tomorrow. It starts now; try again when it is done.';
const ONTOLOGY_BUSY =
  'Shellie is working on the ontology; try again when that is done.';
const DecisionsSchema = z.record(z.string(), z.enum(['keep', 'drop', 'same']));
/** Repository identities from the window (`remoteIdentity`). */
const IdentitiesSchema = z.array(z.string().min(1).max(500)).max(500);
const SignInForTrackerSchema = z
  .union([
    z.object({ pat: z.string().max(1000) }).strict(),
    z.object({ connectionId: z.string().min(1).max(200) }).strict(),
    z.object({ signIn: z.literal(true) }).strict(),
    z.null(),
  ])
  .optional();
/** What the person chose on the join screen for a brain with a project page. */
const JoinChoiceSchema = z
  .object({
    signInForTracker: SignInForTrackerSchema,
    connectionId: z.string().min(1).max(200).optional(),
    fetch: IdentitiesSchema,
    leaveOut: IdentitiesSchema,
    joinKey: z.string().max(100).optional(),
    seen: z.string().max(200).optional(),
  })
  .strict();
const ARCHIVED =
  'This brain is archived; restore it in Settings › Project › Brains first';

/** The message of the commit a job start makes of edits done outside a job; not 'Brain:', so Health keeps them. */
export const OUTSIDE_EDIT_MESSAGE = 'Edited outside a capture';

/** The job output paths git can stage: on disk, or tracked (deleted since). An adopted brain may lack some. */
async function stageable(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<string[]> {
  const tracked = (await git.run(brainDir, ['ls-files', '--', ...JOB_OUTPUT]))
    .split('\n')
    .filter(Boolean);
  const out: string[] = [];
  for (const p of JOB_OUTPUT) {
    const onDisk = await pathExists(absPath(brainDir, p));
    if (onDisk || tracked.some((t) => t === p || t.startsWith(`${p}/`)))
      out.push(p);
  }
  return out;
}

/**
 * The runner's `commit` (and, with OUTSIDE_EDIT_MESSAGE, its `beforeJob`): rebuilds index.md from the pages, then
 * stages the job's output paths and commits them when anything changed, nothing else. `onlyForPages`: as `refreshIndex`.
 */
export function commitJobOutput(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
  message: string,
  brainName = 'Brain',
  o: { onlyForPages?: boolean } = {},
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    // A half-finished write of Shellie's own is not an outside edit.
    if (message === OUTSIDE_EDIT_MESSAGE) await putBackWays(git, brainDir);
    if (!o.onlyForPages || (await pagesMoved(git, brainDir)))
      await rebuildIndex(brainDir, brainName, {
        // A pull right after an outside edit has nothing to merge when all that moved is the list of sources.
        forPages: message === OUTSIDE_EDIT_MESSAGE,
      });
    const paths = await stageable(git, brainDir);
    if (!paths.length) return;
    await git.run(brainDir, ['add', '-A', '--', ...paths]);
    const status = await git.run(brainDir, [
      'status',
      '--porcelain',
      '--',
      ...paths,
    ]);
    if (status.trim())
      await git.run(brainDir, ['commit', '-q', '-m', message, '--', ...paths]);
  });
}

/**
 * The runner's `discard`: what a stopped job wrote is set aside, its output paths back as the last commit left them.
 * Set aside in the brain's own git (a stash), not thrown away: a page edited by hand while the job ran can be got
 * back. Sources and anything else in the folder are left alone.
 */
export function discardJobOutput(
  git: GitClient,
  brainDir: string,
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    const paths = await stageable(git, brainDir);
    if (!paths.length) return;
    // Only what changed: a pathspec git does not know (a new folder no file of is tracked) would refuse it all.
    const changed = (
      await git.run(brainDir, [
        'status',
        '--porcelain',
        '-z',
        '--untracked-files=all',
        '--',
        ...paths,
      ])
    )
      .split('\0')
      .filter((e) => e.length > 3)
      .map((e) => e.slice(3));
    if (!changed.length) return;
    // The files come back as they were committed: no line-ending change (Windows' autocrlf) on pages put back.
    await git.run(brainDir, [
      '-c',
      'core.autocrlf=false',
      'stash',
      'push',
      '--include-untracked',
      '-q',
      '-m',
      'Shellie: what a stopped job wrote',
      '--',
      ...changed,
    ]);
  });
}

/** The commit that last changed index.md per brain folder, by the HEAD it was looked up at. */
const keptIndexAt = keptAtHead<string>();
/** The commits the server lacks per brain folder, by the HEAD and the server's commit they were counted for. */
const keptUnsent = keptAtHead<number>();

/** `unsentCount`, counted again only when the brain or what is known of the server moved. */
async function unsentHere(git: GitClient, dir: string): Promise<number> {
  if (await inStepOnDisk(dir)) return 0;
  const gitDir = await gitDirOnDisk(dir);
  const server = gitDir && (await refOnDisk(gitDir, `refs/remotes/${SERVER}`));
  return server
    ? keptUnsent.get(git, dir, server, (rev) =>
        unsentCount(git, dir, rev, server),
      )
    : unsentCount(git, dir);
}

/** Whether what index.md lists differs from what it was when index.md was last committed. */
async function pagesMoved(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<boolean> {
  const at = await keptIndexAt.get(
    git,
    dir,
    '',
    async (rev) =>
      (
        await git.run(dir, ['log', '-1', '--format=%H', rev, '--', 'index.md'])
      ).trim(),
    (had, commits) => commits.find((c) => touches(c, 'index.md'))?.id ?? had,
  );
  if (!at) return true;
  const listed = ['wiki', AZURE_DIR, 'brain/azure.json'];
  const moved = await git
    .run(dir, [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      at,
      '--',
      ...listed,
    ])
    .catch(() => null);
  if (moved === null) return true;
  // The index lists no way of working, but a brain's own page with such a name.
  const changed = moved.split('\0').filter(Boolean);
  if (!(await onlyWayPages(git, dir, at, changed))) return true;
  const added = await git.run(dir, [
    'ls-files',
    '-z',
    '--others',
    '--exclude-standard',
    '--',
    ...listed,
  ]);
  // only what the index can list: a .DS_Store that is never committed would make every look a reason to write it
  const pages = added.split('\0').filter((f) => f.endsWith('.md'));
  return !(await onlyWayPages(git, dir, at, pages));
}

/**
 * index.md rebuilt from the pages outside a job (a page added by hand, an older brain) and committed alone, so a
 * human's wiki edits stay outside edits. True when the index changed. `onlyForPages`, for a brain in a Teams folder:
 * not when the pages are as the last index was made from, so two versions of Shellie that write the same pages
 * differently never answer each other.
 */
export async function refreshIndex(
  git: GitClient,
  brainDir: string,
  brainName: string,
  o: {
    onlyForPages?: boolean;
    onPages?: (pages: WikiPage[]) => void;
  } = {},
): Promise<boolean> {
  // Under the git queue like a job's commit, so the two rebuilds never interleave.
  return withBrainGit(brainDir, async () => {
    if (o.onlyForPages && !(await pagesMoved(git, brainDir))) return false;
    if (
      !(await rebuildIndex(brainDir, brainName, {
        forPages: true,
        onPages: o.onPages,
      }))
    )
      return false;
    await git.run(brainDir, ['add', '--', 'index.md']);
    await git.run(brainDir, [
      'commit',
      '-q',
      '-m',
      INDEX_MESSAGE,
      '--',
      'index.md',
    ]);
    return true;
  });
}

/**
 * Marks the source's drop at `where` accepted (now) and commits brain/pictures-dropped.json alone as
 * `Brain: accepted dropped picture`. A drop accepted before keeps its time and makes no commit.
 */
async function acceptDrop(
  git: GitClient,
  brainDir: string,
  source: string,
  where: string,
  now: Date,
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    const drop = (await readDropped(brainDir))[source]?.dropped.find(
      (d) => d.where === where,
    );
    if (!drop) throw new Error('Unknown dropped picture');
    if (drop.accepted) return;
    await writeDropped(brainDir, (f) => ({
      ...f,
      [source]: {
        ...f[source],
        dropped: f[source].dropped.map((d) =>
          d.where === where ? { ...d, accepted: now.toISOString() } : d,
        ),
      },
    }));
    await git.run(brainDir, ['add', '--', DROPPED_FILE]);
    await git.run(brainDir, [
      'commit',
      '-q',
      '-m',
      'Brain: accepted dropped picture',
      '--',
      DROPPED_FILE,
    ]);
  });
}

/**
 * Writes today's local date as the page's `verified` (replacing an earlier one) and commits the page alone as
 * `Brain: verified <page>`. Only a wiki page with frontmatter; the value comes from the clock, never from a skill.
 * An uncommitted edit of the page is committed first as an outside edit, so Health and /sync still see it.
 */
export async function verifyPage(
  git: GitClient,
  brainDir: string,
  page: string,
  now: Date,
): Promise<string> {
  const rel = relUnder(page, 'wiki');
  if (rel === null || !/^wiki\/.+\.md$/.test(rel))
    throw new Error('Only a page under wiki/ can be verified');
  const file = absPath(brainDir, rel);
  const day = dayKey(now);
  return withBrainGit(brainDir, async () => {
    const text = await fs.readFile(file, 'utf8');
    const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
    if (!m) throw new Error('The page has no frontmatter');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = m[1].split(/\r?\n/).filter((l) => !l.startsWith('verified:'));
    lines.push(`verified: ${day}`);
    const next = `---${eol}${lines.join(eol)}${eol}---${m[2]}${text.slice(m[0].length)}`;
    // Already verified today, wherever the line sits: nothing to commit.
    const current = /^verified:[ \t]*(.*?)[ \t]*$/m.exec(m[1])?.[1];
    if (next === text || current === day) return day;
    const dirty = (
      await git.run(brainDir, [
        '--literal-pathspecs',
        'status',
        '--porcelain',
        '--',
        rel,
      ])
    ).trim();
    if (dirty) {
      await git.run(brainDir, ['--literal-pathspecs', 'add', '--', rel]);
      await git.run(brainDir, [
        '--literal-pathspecs',
        'commit',
        '-q',
        '-m',
        OUTSIDE_EDIT_MESSAGE,
        '--',
        rel,
      ]);
    }
    await fs.writeFile(file, next, 'utf8');
    await git.run(brainDir, ['--literal-pathspecs', 'add', '--', rel]);
    await git.run(brainDir, [
      '--literal-pathspecs',
      'commit',
      '-q',
      '-m',
      `${VERIFIED_PREFIX}${rel}`,
      '--',
      rel,
    ]);
    return day;
  });
}

const isEmptyOrMissing = async (dir: string) =>
  fs.readdir(dir).then(
    (e) => e.length === 0,
    () => true,
  );

const FORMATS = new Set([
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'vtt',
  'drawio',
  'xml',
  'md',
  'txt',
]);
/** The format a source arrived in, for telemetry: a known extension, else `other` (never what the user typed). */
const formatOf = (file: string) => {
  const ext = path.extname(file).slice(1).toLowerCase();
  return FORMATS.has(ext) ? ext : 'other';
};

/** How a wiki refresh ended, for the run log; a failure's counts say what only a person can put right. Null: it threw. */
function wikiRun(
  done: ConfluenceRefresh | null,
): Pick<BrainRun, 'outcome' | 'counts'> {
  const r = done?.result;
  if (!r?.ok) return { outcome: 'failed', counts: done?.problem ?? {} };
  return {
    outcome: r.added + r.changed + r.removed > 0 ? 'changed' : 'nothing',
    counts: {
      added: r.added,
      changed: r.changed,
      removed: r.removed,
      pictures: r.attachments,
      ...(r.leftOut === undefined ? {} : { leftOut: r.leftOut }),
    },
  };
}
export function createBrainHandlers(
  d: BrainHandlerDeps,
): Pick<Handlers, BrainChannels> {
  const now = d.now ?? (() => new Date());
  /** Counts the choices of a model, and which was kept last for each kind of work. */
  let modelAsks = 0;
  const modelKept = new Map<string, number>();
  const remoteUrl = d.remoteUrl ?? gitRemoteUrl(d.git);
  /**
   * Queues a conflict's settle (the person's decision or Retry: by hand), unless one for it is queued, running or
   * paused already: that one becomes the person's.
   */
  const queueSettle = (id: string, conflictId: string) => {
    const waiting = d.runner
      .jobs(id)
      .find(
        (j) =>
          j.kind === 'settle' &&
          j.conflict === conflictId &&
          PENDING.has(j.status),
      );
    if (waiting) d.runner.markByHand(id, waiting.id);
    else
      d.runner.enqueue(id, 'settle', null, {
        conflict: conflictId,
        byHand: true,
      });
  };
  /**
   * Queues a capture the person asked for (by hand), on the model asked for (Capture with), checked before anything
   * is written; none is the brain's.
   */
  const captureWith = (model: string | undefined) => {
    const m = model ? checkModel(model) : null;
    return (id: string, source: string) =>
      d.runner.enqueue(id, 'capture', source, {
        ...(m && { model: m }),
        byHand: true,
      });
  };
  const changed = (brainId: string) =>
    d.broadcast('brain:changed', { brainId });
  let installId: Promise<string> | null = null;
  const myInstall = () =>
    (installId ??= d.installId
      ? Promise.resolve(d.installId)
      : getInstallId(d.userData));
  /** The brain's record goes, and its folder too when asked (only a brain folder, or an empty one). */
  const deleteBrain = async (id: string, deleteFolder: boolean) => {
    const b = brainOf(id);
    if (
      deleteFolder &&
      !(await isEmptyOrMissing(b.path)) &&
      !(await isBrainFolder(b.path))
    )
      throw new Error('The folder is not a brain; it was not deleted');
    if (b.terminal) await d.terminals?.kill(b.terminal.id);
    const scratch = d.teams?.workDir(id);
    // Queued jobs of the brain stay in the runner; they fail on the missing folder or brain.
    await d.brains.remove(id);
    d.brainDeleted?.(b.connectionId);
    forgetBrainActivity(b.path);
    // Archiving keeps the log; only a brain gone from this computer loses it.
    await d.runLog?.remove(id);
    await leftOut
      .remove(id)
      .catch((e: unknown) =>
        console.warn('[brain] left-out list not removed', errorMessage(e)),
      );
    if (deleteFolder) await fs.rm(b.path, { recursive: true, force: true });
    if (scratch)
      await removeTree(scratch).catch((e: unknown) =>
        console.error('[brain] scratch folder not removed', errorMessage(e)),
      );
    d.event('brain.deleted', { folder: deleteFolder });
    changed(id);
  };
  // The repositories a person left out of a brain's project on this computer: the Project view's and the join's.
  const leftOut = new LeftOutStore(path.join(d.userData, LEFT_OUT_FILE));
  // A brain being joined waits here between the preview and the join; what an earlier run left goes after a day.
  const waiting = new WaitingClones(path.join(d.userData, WAITING_FOLDER));
  if (d.projectJoin)
    // Nothing of an earlier run can ask for its clones: every one goes.
    void waiting
      .sweep()
      .catch((e: unknown) =>
        console.warn('[brain] waiting clones not swept', errorMessage(e)),
      );
  const joinDeps: JoinDeps = {
    brains: d.brains,
    git: d.git,
    home: d.home,
    connections: d.connections,
    userData: d.userData,
    installId: myInstall,
    ado: d.ado,
    githubProject: d.githubProject,
    signIn: d.signIn,
    github: d.github,
    now: d.now,
    ...(d.projectJoin && {
      project: {
        ...d.projectJoin,
        waiting,
        repos: d.repos,
        remoteUrl: remoteUrl,
        leftOut,
      },
    }),
  };
  const azure = (): BrainAzure => {
    if (!d.azure) throw new Error('Azure is not set up in this build');
    return d.azure;
  };
  /**
   * The joins main is working on, by link: a join screen opened again while one runs shows it as running and makes no
   * preview (no second clone of the brain). `project`: it was a join with a project page.
   */
  const runningJoins = new Map<string, { project: boolean }>();
  /**
   * The tracker's sign-in for the join: the connect screens' GitHub sign-in becomes its token here, in main. Without
   * one the preview asks again (none), and the join is refused.
   */
  const trackerSignIn = (
    given: z.infer<typeof SignInForTrackerSchema>,
    joining: boolean,
  ): SignInForProject | undefined => {
    if (!given || !('signIn' in given)) return given;
    const pat = d.githubConnect?.token() ?? null;
    // Saved as made with a sign-in, so the connect telemetry counts it as one.
    if (pat) return { pat, way: 'sign-in' };
    if (joining) throw new Error('Sign in with GitHub first.');
    return null;
  };
  /** A join that fails names the repo of its link in its message, which telemetry gets: these are redacted from it. */
  const rememberRepoOf = (link: string) => {
    const at = parseRepoJoin(link);
    if (at) d.remember([at.owner, at.name]);
  };
  /** Shellie's GitHub sign-in, or the words for a build that has none. */
  const github = (): GithubSignIn => {
    if (!d.github) throw new Error("Shellie's GitHub sign-in is not set up");
    return d.github;
  };
  const shareDeps: ShareDeps = {
    brains: d.brains,
    git: d.git,
    home: d.home,
    connections: d.connections,
    runner: d.runner,
    installId: myInstall,
    ado: d.ado,
    github:
      d.githubProject &&
      ((connectionId) => {
        const { client, scope } = d.githubProject!(connectionId);
        return {
          create: (name) => createBrainRepo(client, scope, name),
          board: scope.board?.number ?? null,
        };
      }),
    signIn: d.signIn,
    progress: (brainId, step, percent) =>
      d.broadcast('brain:shareProgress', {
        brainId,
        step,
        percent: percent ?? null,
      }),
    now: d.now,
  };
  const teams = () => {
    if (!d.teams)
      throw new Error('Sharing through a Teams folder is not set up');
    return d.teams;
  };
  const synced = (folder: string) => syncedBy(teams().oneDrive)(folder);
  const gitLook = gitOnce(() => teams().probeGit());
  const teamsDeps = (): TeamsDeps => ({
    brains: d.brains,
    connections: d.connections,
    markers: teams().markers,
    oneDrive: teams().oneDrive,
    git: gitLook,
  });
  const teamsLook = shareInFlight(async () => lookAtTeams(teamsDeps()));
  /** The shared brains found per connection this app session (the Join card). */
  const discovered: DiscoverCache = new Map();
  const brainOf = (id: string): Brain => {
    const b = d.brains.get(id);
    if (!b) throw new Error(`Unknown brain ${id}`);
    return b;
  };
  /** A brain in a Teams folder as the exchange takes it; null for any other, and where that way is not set up. */
  const folderBrainOf = (b: Brain): FolderBrain | null =>
    d.teams && b.sharing?.folder && isFolderHome(b.sharing)
      ? {
          git: d.git,
          dir: b.path,
          folder: b.sharing.folder.path,
          work: d.teams.workDir(b.id),
          installDir: b.sharing.folder.installDir,
          // the syncer's to know, from the folder's marker
          root: '',
        }
      : null;
  /** Scrubs the values in one pass; a failure says what to do and nothing of a value (an error may hold a path named after it). */
  const scrubOrSay = async (b: Brain, values: string[]) => {
    const folder = isFolderHome(b.sharing);
    const scrub = () => scrubWithUnsent(d.git, b.path, values, { folder });
    if (!folder) return saidPlainly(scrub);
    let r: ScrubResult = { files: 0, skipped: 0 };
    // Under the brain's lock: no sync or job is half-way while commits are made again.
    await whenFree(b.path, async () => {
      r = await saidPlainly(scrub, b.path);
    });
    const { unscanned, ...told } = r;
    const note = [
      unscanned && unscannedWords(unscanned),
      told.sentBefore && SENT_BEFORE,
    ]
      .filter(Boolean)
      .join(' ');
    return note ? { ...told, note } : told;
  };
  /** Whether a scrub of a brain in a Teams folder did not finish: nothing is sent. */
  const scrubOpen = async (b: Brain): Promise<boolean> =>
    isFolderHome(b.sharing) &&
    (await gitDirOf(d.git, b.path).then(scrubUnfinished, () => false));
  /** `folder`: the brain's folder when it is in a Teams folder, where a scrub that broke off holds it. */
  const saidPlainly = async (
    scrub: () => Promise<ScrubResult>,
    folder?: string,
  ) => {
    try {
      return await scrub();
    } catch (e) {
      console.error('[brain] scrub failed', e instanceof Error ? e.name : '');
      if (folder && (await scrubUnfinished(await gitDirOf(d.git, folder))))
        throw new Error(`The scrub stopped halfway. ${SCRUB_AGAIN}.`);
      throw new Error(
        'The scrub stopped halfway; check the brain folder with git status and try again',
      );
    }
  };
  /**
   * After a scrub: a shared brain held for a secret folds its unsent commits into one, so the old text never goes out
   * (in a Teams folder the scrub itself cleaned them), and sends.
   */
  const afterScrub = async (id: string) => {
    // held already, or from now on: the sync says so
    if (
      d.sync &&
      (d.brains.get(id)?.sharing?.status === 'held' ||
        (await scrubOpen(brainOf(id))))
    ) {
      await d.sync
        .squashUnsent(id)
        .catch((e: unknown) =>
          console.error('[brain] fold unsent commits', errorMessage(e)),
        );
      void d.sync.push(id);
    }
    changed(id);
  };
  /** Whether an ontology job of the brain is queued, running or paused here. */
  const ontologyPending = (id: string) => ontologyJobPending(d.runner.jobs(id));
  /** Lets the ontology jobs go that wait for a budget or tomorrow; whether there were any. */
  const goOnWithOntology = (id: string): boolean => {
    const held = d.runner
      .jobs(id)
      .filter(
        (j) => j.kind === 'ontology' && j.status === 'queued' && j.waitsFor,
      );
    for (const j of held) d.runner.markByHand(id, j.id);
    return held.length > 0;
  };
  const refuseWhileOntologyRuns = (id: string): void => {
    if (!ontologyPending(id)) return;
    throw new Error(goOnWithOntology(id) ? ONTOLOGY_WAITED : ONTOLOGY_BUSY);
  };
  /** Whether a relate pass of the brain is queued, running or paused here. */
  const relatePending = (id: string) =>
    d.runner.jobs(id).some((j) => j.kind === 'relate' && PENDING.has(j.status));
  /** The Project view of a brain, with each repository's folder on this computer by identity. */
  const projectViewOf = async (b: Brain) => {
    const connection = (() => {
      try {
        return d.connections.get(b.connectionId);
      } catch {
        return null;
      }
    })();
    return projectViewWithFolders({
      dir: b.path,
      brain: b,
      connection: connection && {
        organizationUrl: connection.organizationUrl,
        provider: connection.provider ?? 'azure-devops',
        github: connection.github,
      },
      repos: d.repos().filter((r) => r.connectionId === b.connectionId),
      // Read alongside the remotes, not before them.
      bots: readBotPages(d.git, b.path).then((p) => [
        ...p.bots.map(({ id, name }) => ({ id, name })),
        // A page this Shellie cannot read is still the brain's: named by its id, never "no longer in this brain".
        ...p.broken.map(({ id }) => ({ id, name: id })),
      ]),
      remoteUrl: remoteUrl,
    });
  };
  /** What only this machine knows of a brain's back-fill: its apply jobs here, and who keeps the brain. */
  const backfillHere = async (b: Brain): Promise<BackfillHere> => {
    const keptHere = isAutomatic(b, await myInstall());
    return {
      applyPending: ontologyJobPending(d.runner.jobs(b.id), 'apply'),
      keptHere,
      keeper: keptHere
        ? null
        : ((await keeperOf(b.path, await myInstall()).catch(() => null))
            ?.name ?? null),
      now: now().getTime(),
    };
  };
  /**
   * What a draft check takes from the saved map, per brain: the answers that cost git, and the pages that do not fit
   * the saved ontology. Kept from each map read (the tab reads the map again whenever the brain changes).
   */
  const draftBase = new Map<
    string,
    Pick<MapState, 'canTakeBack' | 'addedAfterAccept'> & {
      unfit?: ReadonlySet<string>;
    }
  >();
  /** Connecting pages to the parts: the view and a person's actions on it (`links/linkActions.ts`). */
  const links = createLinkActions({
    git: d.git,
    runner: d.runner,
    now,
    ...(d.linkEuros && { euros: d.linkEuros }),
    installId: () => myInstall(),
  });
  /** Ways of working: a person's look at them, and the training (`ways/training.ts`). */
  const ways =
    d.ways &&
    createWaysActions({
      ...d.ways,
      git: d.git,
      // A connection's repositories are its own project's: a brain of another project on it has none of them.
      reposOf: (b) =>
        projectOf(b.connectionId) === b.project
          ? d
              .repos()
              .filter((r) => r.connectionId === b.connectionId)
              .map((r) => r.id)
          : [],
      brains: () => d.brains.list(),
      installId: () => myInstall(),
      now,
      event: d.event,
      automatic: async (b) => isAutomatic(b, await myInstall()),
    });
  /** A brain that takes work: an archived one is read-only until restored. */
  const live = (id: string): Brain => {
    const b = brainOf(id);
    if (b.archived) throw new Error(ARCHIVED);
    return b;
  };
  /** A person's action on the ways of a live brain whose skills know them; the window is told after. */
  const onWays = async <T>(
    id: string,
    act: (w: NonNullable<typeof ways>, b: Brain) => Promise<T>,
  ): Promise<T> => {
    const b = live(id);
    if (!ways || !waysReady(b)) throw new Error(WAYS_SKILLS_NOT_READY);
    const r = await act(ways, b);
    changed(id);
    return r;
  };
  /** A live shared brain, for the actions only a shared one has. */
  const sharedBrain = (id: string, o: { live?: boolean } = {}) => {
    const b = o.live ? live(id) : brainOf(id);
    const sharing = b.sharing;
    if (!sharing) throw new Error('This brain is not shared');
    return { ...b, sharing };
  };
  /**
   * The GitHub repo of a brain that others may be given access to, for its keeper alone. Everything comes from main's
   * own records: the window names the brain and nothing else.
   */
  const brainRepoToGive = async (brainId: string) => {
    const b = sharedBrain(z.string().min(1).parse(brainId), { live: true });
    if (!sharedOnGithub(b.sharing))
      throw new Error('This brain does not live with a GitHub project');
    const origin = await readOrigin(b.path);
    if (!origin || !isKeeper(origin, await myInstall()))
      throw new Error(
        'Only the keeper of this brain can give others access to it',
      );
    if (!d.githubProject) throw new Error('GitHub is not set up here');
    const { client, scope } = d.githubProject(b.connectionId);
    const owner = orgName(b.sharing.homeOrganizationUrl);
    const repo = b.sharing.homeProject;
    // The calls go to the connection's owner: under another one they would be about another repo.
    if (owner.toLowerCase() !== scope.owner.toLowerCase())
      throw new Error(
        `The brain's repo belongs to ${owner}, and this project is connected to ${scope.owner} now. Give access on GitHub instead.`,
      );
    d.remember([owner, repo]);
    return { client, scope, repo };
  };
  const projectOf = (id: string) => connectionProject(d.connections, id);
  const isGithub = (id: string) => connectionIsGithub(d.connections, id);
  /** How many commits the server, or the Teams folder, does not have yet. */
  const waitingToSend = async (b: Brain): Promise<number> => {
    if (!isFolderHome(b.sharing)) return unsentHere(d.git, b.path);
    const folder = folderBrainOf(b);
    return folder ? (await unsentOf(folder)).length : 0;
  };
  /** The brain's connection for Health's project check; none once it was removed. */
  const brainConnection = (b: Brain): ProjectCheckFacts['connection'] => {
    try {
      const c = d.connections.get(b.connectionId);
      return { ...c, provider: c.provider ?? 'azure-devops' };
    } catch {
      return null;
    }
  };
  /** Health costs git calls, a ledger scan and reading every source: only for `brain:get`. */
  const view = async (b: Brain, withHealth = false): Promise<BrainView> => {
    const jobs = d.runner.jobs(b.id);
    const paused = jobs.some((j) => j.status === 'paused');
    // A stale index (a page added by hand) is rebuilt here, never while a job writes the brain.
    let pages: WikiPage[] | undefined;
    if (withHealth && !d.runner.running(b.id))
      await refreshIndex(d.git, b.path, b.name, {
        onlyForPages: isFolderHome(b.sharing),
        onPages: (read) => (pages = read),
      }).catch((e: unknown) => console.error('[brain] index not rebuilt', e));
    // A source with a capture queued or running is not "uncaptured": a job is on it.
    const inFlight = jobs.flatMap((j) =>
      SOURCE_JOB_KINDS.has(j.kind) &&
      j.source &&
      (j.status === 'queued' || j.status === 'running' || j.status === 'paused')
        ? [j.source]
        : [],
    );
    const newerShellie = shellieOutdated(b);
    const health = withHealth
      ? await brainHealth(
          b.path,
          d.git,
          await d.ledgerToday(b.id),
          paused,
          now(),
          inFlight,
          d.runner.held(b.id),
          { connection: brainConnection(b) },
          pages,
        )
      : null;
    // Held for a newer Shellie, not for the skills: updating the skills here would not help.
    if (health && newerShellie && health.queueHeld)
      health.queueHeld = newerShellieWords(b);
    // Who keeps the brain, and the commits the server does not have yet (every commit before the first push).
    // Only the brain page (brain:get) reads ahead; the list refetches on every change and starts no git for it.
    const [ahead, keeper] = b.sharing
      ? await Promise.all([
          withHealth ? waitingToSend(b).catch(() => 0) : undefined,
          myInstall().then((me) => keeperOf(b.path, me)),
        ])
      : [undefined, null];
    return {
      ...b,
      sharing: b.sharing
        ? { ...b.sharing, ...(ahead === undefined ? {} : { ahead }) }
        : null,
      health,
      jobs,
      keeper,
      newerShellie,
      confluenceEmail:
        d.confluence?.sites
          .list()
          .find((x) => x.siteUrl === b.confluence?.siteUrl)?.email ?? null,
      confluenceSignedInAt:
        (b.confluence &&
          d.confluence?.sites.signedInAt(b.confluence.siteUrl)) ??
        null,
    };
  };
  const sourceAdded = (
    type: SourceType,
    format: string,
    bytes: number,
    r: AddSourceResult,
    noted: boolean,
  ) =>
    d.event('brain.source.added', {
      type,
      format,
      sizeKb: sizeBucket(bytes),
      outcome: r.ok ? 'ok' : r.reason,
      images: imagesBucket(r.ok ? r.images : 0),
      noted,
    });

  /** The project's Azure DevOps wikis; a GitHub project has none to read into a brain. */
  const wikiOf = (connectionId: string) => {
    if (!azureOnly(d.connections.get(connectionId)))
      throw new Error(
        'A wiki can be read into a brain for Azure DevOps projects only.',
      );
    return d.tracker(connectionId).wiki;
  };
  const mirror = async (b: Brain): Promise<RefreshResult> => {
    const wiki = b.wiki;
    if (!wiki) return { ok: false, message: 'This brain has no wiki' };
    try {
      const root = await rootGitItemPath(wiki, () =>
        wikiOf(b.connectionId).wikiPages(b.project, wiki.wikiId),
      );
      if (!root.ok) return root;
      const org = d.connections.get(b.connectionId).organizationUrl;
      return await refreshMirror(
        d.git,
        b.path,
        wiki,
        root.path,
        d.mirrorAuth(b.connectionId, wiki.gitUrl),
        (gitItemPath) => wikiPageUrl(org, b.project, wiki, gitItemPath),
        now,
      );
    } catch (e) {
      return { ok: false, message: errorMessage(e) };
    }
  };
  /** Hands over or takes over the keeper role of a live shared brain, after a pull. */
  const keeperChange = async (
    id: string,
    fn: (dir: string, installId: string) => Promise<void>,
  ) => {
    const b = sharedBrain(id, { live: true });
    await d.sync?.pull(id);
    await fn(b.path, await myInstall());
    changed(id);
  };
  /** Who keeps the brain, when that is another computer; null: this one does its automatic work. */
  const keptBy = async (b: Brain): Promise<string | null> => {
    const me = await myInstall();
    if (isAutomatic(b, me)) return null;
    return (await keeperOf(b.path, me))?.name ?? 'its keeper';
  };
  /** The brain when this computer may refresh its Confluence copy, else why not: only the keeper's does. */
  const mayRefresh = async (id: string): Promise<Brain | string> => {
    const b = d.brains.get(id);
    if (!b) return 'This brain is no longer in Shellie';
    if (b.archived) return ARCHIVED;
    const keeper = await keptBy(b);
    return keeper === null
      ? b
      : `This brain is refreshed on ${keeper}'s Shellie`;
  };
  /** Refreshes the Azure DevOps wiki's copy, holding the brain's lock throughout. */
  const refreshAzure = async (b: Brain): Promise<ConfluenceRefresh> => {
    // The mirror commits in the brain folder: never while a job runs there (the runner retries its lock).
    try {
      if (!(await acquireLock(b.path)))
        return { ran: false, result: { ok: false, message: BUSY } };
    } catch (e) {
      return { ran: true, result: { ok: false, message: errorMessage(e) } };
    }
    try {
      return { ran: true, result: await mirror(b) };
    } finally {
      await releaseLock(b.path).catch(() => undefined);
    }
  };
  // One refresh per brain at a time (the button and the scheduler share it).
  const refreshing = new Map<string, Promise<RefreshResult>>();
  /** `byHand`: the Refresh button, not the scheduler or a task being set up. */
  const refresh = async (
    id: string,
    byHand = false,
    acceptLost?: number,
  ): Promise<RefreshResult> => {
    const b = brainOf(id);
    // An archived brain's mirror stays as it is; the scheduler skips it, a click gets the answer.
    if (b.archived) return { ok: false, message: ARCHIVED };
    const startedAt = now().toISOString();
    const started = Date.now();
    let done: ConfluenceRefresh | null = null;
    try {
      done = b.confluence
        ? await refreshConfluence(
            {
              git: d.git,
              signIn: async (siteUrl) =>
                (await d.confluence?.sites.get(siteUrl)) ?? null,
              now,
              still: () => mayRefresh(id),
              fetchImpl: d.confluence?.fetchImpl,
              wait: d.confluence?.wait,
            },
            acceptLost,
          )
        : await refreshAzure(b);
    } finally {
      // A brain with no wiki chosen has no wiki runs: the page shows it as not set up. Null: it threw.
      if (followsWiki(b) && done?.ran !== false)
        recordRun(d.runs, {
          brainId: id,
          channel: 'wiki',
          ...wikiRun(done),
          startedAt,
          byHand,
        });
    }
    const r = done.result;
    if (!done.ran) return r;
    d.event('brain.refresh', {
      wiki: b.confluence ? 'confluence' : 'azure',
      outcome: r.ok ? 'ok' : 'failed',
      pages: pagesBucket(r.ok ? r.pages : 0),
      ms: Date.now() - started,
    });
    if (r.ok) {
      await patchFacts(d, id, { lastRefreshAt: now().toISOString() }, now());
      // The brain-wide work after a refresh runs on the keeper's machine only (a local brain: here).
      const automatic = isAutomatic(b, await myInstall());
      if (
        automatic &&
        b.options.syncAfterRefresh &&
        r.added + r.changed + r.removed > 0
      )
        // Marked as the refresh's, so the run log shows it on the wiki.
        d.runner.enqueue(id, 'sync', null, { cause: 'refresh' });
      // New or changed pictures: one re-evaluation of the mirror, which checks for gaps when it starts.
      if (automatic && r.attachments > 0 && picturesReady(b))
        d.runner.enqueue(id, 'pictures', MIRROR_SOURCE);
    }
    changed(id);
    return r;
  };

  const updateTemplates = async (id: string, paths: string[]) => {
    const b = brainOf(id);
    // This Shellie's skills are older than the brain's: applying them would undo a colleague's update.
    if (shellieOutdated(b)) throw new Error(newerShellieWords(b));
    await applyTemplates(d.git, b.path, b.name, paths);
    // On a shared brain the new version goes to everyone.
    await patchFacts(d, id, { templatesVersion: TEMPLATES_VERSION }, now());
    // Jobs held for skills older than OpenCode's start now.
    d.runner.release(id);
    changed(id);
  };

  const siteHandlers = createSiteHandlers({
    sites: d.confluence?.sites,
    fetchImpl: d.confluence?.fetchImpl,
    wait: d.confluence?.wait,
    changed: (siteUrl) => {
      for (const b of d.brains.list())
        if (b.confluence?.siteUrl === siteUrl) changed(b.id);
    },
    remember: d.remember,
  });
  /** Refuses Confluence for a shared brain another computer keeps: only the keeper's reads it. */
  const mayFollow = async (b: Brain, choice: WikiChoice | null) => {
    if (!choice || !isConfluence(choice)) return;
    const keeper = await keptBy(b);
    if (keeper !== null)
      throw new Error(`Only ${keeper} can choose Confluence for this brain`);
  };
  return privateErrors({
    'brainHome:get': async () => d.home.get(),
    'brainHome:save': async (input) => d.home.save(input),
    'brainHome:remove': async () => d.home.remove(),
    ...siteHandlers,
    'brain:list': async () => Promise.all(d.brains.list().map((b) => view(b))),
    'brain:get': async (id) => view(brainOf(id), true),
    'brain:forTask': async (taskId) => {
      const task = d.task(taskId);
      const b = taskBrainOf(
        d.brains,
        taskConnectionId(task, d.repos()),
        task.workItem?.project,
        projectOf,
        isGithub,
      );
      return b ? view(b) : null;
    },
    'brain:taught': async (taskId) => {
      const task = d.task(taskId);
      const b = taskBrainOf(
        d.brains,
        taskConnectionId(task, d.repos()),
        task.workItem?.project,
        projectOf,
        isGithub,
      );
      return b && ways && waysReady(b) ? ways.taught(b, taskId) : null;
    },
    'brain:forNewTask': async (connectionId, project) =>
      contextBrain(
        taskBrainOf(d.brains, connectionId, project, projectOf, isGithub),
      )?.name ?? null,
    'brain:create': async (input) => {
      const name = input.name.trim();
      if (!name) throw new Error('A brain needs a name');
      const wiki = WikiChoiceSchema.nullable().parse(input.wiki);
      const id = randomUUID();
      const dir = input.path ?? path.join(d.userData, 'brains', id);
      let templatesVersion = TEMPLATES_VERSION;
      if (input.path && (await isBrainFolder(dir))) templatesVersion = 0;
      else if (!(await isEmptyOrMissing(dir)))
        throw new Error('Folder is not empty and not a brain');
      else await scaffoldBrain(d.git, dir, name);
      const brain = BrainSchema.parse({
        id,
        name,
        connectionId: input.connectionId,
        project: input.project,
        path: dir,
        ...wikiFields(wiki),
        templatesVersion,
        options: {
          agent: input.agent,
          opencodeModel: input.opencodeModel ?? null,
        },
        createdAt: now().toISOString(),
      });
      await d.brains.add(brain);
      d.remember([name, dir]);
      d.event('brain.created', {
        wiki: followsWiki(brain),
        wikiKind: brain.confluence
          ? 'confluence'
          : brain.wiki
            ? 'azure'
            : 'none',
        agent: brain.options.agent,
      });
      changed(id);
      return view(brain);
    },
    'brain:update': async (id, patch) => {
      const b = brainOf(id);
      const name = patch.name?.trim();
      if (patch.name !== undefined && !name)
        throw new Error('A brain needs a name');
      if (patch.wiki !== undefined) {
        const wiki = WikiChoiceSchema.nullable().parse(patch.wiki);
        await mayFollow(b, wiki);
        // A shared brain's colleagues get the new choice too.
        await saveWikiChoice(d, id, wiki, now());
      }
      const updated = await d.brains.patch(id, {
        ...(name ? { name } : {}),
        ...(patch.options
          ? {
              options: BrainOptionsSchema.parse({
                ...b.options,
                ...patch.options,
              }),
            }
          : {}),
        ...(typeof patch.archived === 'boolean'
          ? { archived: patch.archived }
          : {}),
      });
      if (name) d.remember([name]);
      // Jobs held for the old agent's skills may run on the new one.
      if (updated.options.agent !== b.options.agent) d.runner.release(id);
      // A raised limit has room again.
      if (patch.options) d.runner.roomChanged();
      changed(id);
      return view(updated);
    },
    'brain:swap': async (id) => {
      const o = brainOf(id).options;
      const first = brainModelString(o);
      if (!first || !o.secondModel) return;
      const n = (modelAsks += 1);
      modelKept.set(`${id} `, n);
      modelKept.set(`${id} second`, n);
      const updated = await d.brains.patch(id, {
        options: BrainOptionsSchema.parse({
          ...o,
          ...brainModelPatch(o, null, o.secondModel),
          secondModel: first,
        }),
      });
      if (updated.options.agent !== o.agent) d.runner.release(id);
      d.runner.roomChanged();
      changed(id);
    },
    'brain:second': async (id, model) => {
      const b = brainOf(id);
      const key = `${id} second`;
      const n = (modelAsks += 1);
      if (model !== null) {
        if (typeof model !== 'string' || !isBotModel(model))
          return {
            ok: false,
            message: `${String(model)} is not a model a brain can run with`,
          };
        if (
          brainLimitOf(b.options).kind === 'eur' &&
          d.modelPriced?.(model) === false
        )
          return { ok: false, message: NO_PRICE };
        const failure = await d.testModel?.(model, b.connectionId);
        if (failure) return { ok: false, message: failure.message };
      }
      if ((modelKept.get(key) ?? 0) > n) return { ok: true };
      modelKept.set(key, n);
      const { secondModel: _was, ...now } = brainOf(id).options;
      await d.brains.patch(id, {
        options: BrainOptionsSchema.parse({
          ...now,
          ...(model ? { secondModel: model } : {}),
        }),
      });
      // What waited for the budget may go on now.
      d.runner.roomChanged();
      changed(id);
      return { ok: true };
    },
    'brain:model': async (id, work, model) => {
      const b = brainOf(id);
      if (work !== null && !isBrainWork(work))
        throw new Error(`${String(work)} is no kind of brain work`);
      const key = `${id} ${work ?? ''}`;
      const n = (modelAsks += 1);
      if (model === null) {
        if (work === null) throw new Error('A brain needs a model');
      } else {
        if (typeof model !== 'string' || !isBotModel(model))
          return {
            ok: false,
            message: `${String(model)} is not a model a brain can run with`,
          };
        if (work !== null && botAgentOf(model) !== b.options.agent)
          return {
            ok: false,
            message: `This brain runs on ${BRAIN_AGENT_LABELS[b.options.agent]}`,
          };
        if (
          brainLimitOf(b.options).kind === 'eur' &&
          d.modelPriced?.(model) === false
        )
          return { ok: false, message: NO_PRICE };
        const failure = await d.testModel?.(model, b.connectionId);
        if (failure) return { ok: false, message: failure.message };
      }
      // Of two choices at once for the same work, the one made last stays.
      if ((modelKept.get(key) ?? 0) > n) return { ok: true };
      modelKept.set(key, n);
      // Read again: the options may have changed while the model was tested.
      const now = brainOf(id).options;
      const updated = await d.brains.patch(id, {
        options: BrainOptionsSchema.parse({
          ...now,
          ...brainModelPatch(now, work, model),
        }),
      });
      if (updated.options.agent !== now.agent) d.runner.release(id);
      d.runner.roomChanged();
      changed(id);
      return { ok: true };
    },
    'brain:delete': (id, deleteFolder) => deleteBrain(id, deleteFolder),
    'brain:pickFolder': () => d.pickFolder(),
    'brain:wikis': async (connectionId, project) =>
      wikiOf(connectionId).wikis(project),
    'brain:wikiPages': async (connectionId, project, wikiId) =>
      wikiOf(connectionId).wikiPages(project, wikiId),
    'brain:mailPeek': async (file) => {
      try {
        const msg = await readMail(await fs.readFile(file), path.extname(file));
        if (msg === 'not-a-mail')
          return { ok: false, message: NOT_A_MAIL_MESSAGE };
        const { from, to, cc, sent, subject } = msg;
        return {
          ok: true,
          from,
          to,
          cc,
          sent,
          subject,
          attachments: attachmentChoices(msg)
            .filter((a) => !a.hidden)
            .map(({ name, bytes, ticked, reason }) => ({
              name,
              bytes,
              ticked,
              ...(reason ? { reason } : {}),
            })),
        };
      } catch {
        return {
          ok: false,
          message:
            "Shellie can't open this mail: the file is gone or can't be read.",
        };
      }
    },
    'brain:addFiles': async (id, files, model, opts) => {
      let b = live(id);
      const capture =
        opts?.capture === false ? () => undefined : captureWith(model);
      const out: AddSourceResult[] = [];
      const added = async (
        file: string,
        type: SourceType,
        r: AddSourceResult,
        note: string | undefined,
      ) => {
        const bytes = await fs.stat(file).then(
          (s) => s.size,
          () => 0,
        );
        sourceAdded(type, formatOf(file), bytes, r, !!note?.trim());
      };
      const add = async (
        file: string,
        type: SourceType,
        note: string | undefined,
      ) => {
        const r = await addSource(
          d.git,
          b.path,
          { file, note },
          type,
          undefined,
          { rasterize: d.rasterize },
        );
        await added(file, type, r, note);
        if (r.ok) capture(id, r.path);
        return r;
      };
      const isMailPath = (p: string) => /^\.(eml|msg)$/i.test(path.extname(p));
      // Skills older than mails miss the newest-message rule: brought up to date first, as Tidy does.
      let mailCapture = true;
      if (files.some((f) => isMailPath(f.path)) && !mailReady(b)) {
        try {
          const differing = (await templateDiff(b.path, b.name))
            .filter((f) => f.status !== 'same')
            .map((f) => f.path);
          await updateTemplates(id, differing);
          b = live(id);
        } catch (e) {
          console.warn(
            '[brain] skills not updated for a mail',
            errorMessage(e),
          );
        }
        mailCapture = mailReady(b);
      }
      for (const f of files) {
        const name = path.basename(f.path);
        const isMail = isMailPath(f.path);
        if (!isMail && f.type === 'mail') {
          out.push({
            ok: false,
            reason: 'unsupported',
            message: `${name}: ${MAIL_TYPE_ONLY_MESSAGE}`,
          });
          continue;
        }
        // A mail file always goes in as a mail, whatever type a draft kept for it.
        const type: SourceType = isMail
          ? 'mail'
          : SourceTypeSchema.parse(f.type);
        if (!isMail) {
          out.push(await add(f.path, type, f.note));
          continue;
        }
        const m = await addMail(d.git, b.path, f, {
          convert: { rasterize: d.rasterize },
          onAdded: (file, t, r) => added(file, t, r, f.note),
        });
        out.push(...m.results);
        // The mail is captured first, then its attachments; a brain whose skills could not be updated waits.
        if (m.mail) {
          if (mailCapture) capture(id, m.mail.path);
          else m.mail.warnings.push(MAIL_WAITS_FOR_SKILLS_MESSAGE);
          for (const p of m.queued) capture(id, p);
        }
        d.event('brain.mail.added', {
          format: path.extname(f.path).slice(1).toLowerCase(),
          outcome: m.outcome,
          offered: imagesBucket(m.offered),
          ticked: imagesBucket(m.ticked),
          added: imagesBucket(m.attached),
        });
      }
      changed(id);
      return out;
    },
    'brain:addText': async (id, text, title, type, note, model, opts) => {
      const b = live(id);
      const capture = captureWith(model);
      const t = SourceTypeSchema.parse(type);
      const r = await addSource(d.git, b.path, { text, title, note }, t);
      sourceAdded(t, 'text', Buffer.byteLength(text), r, !!note?.trim());
      if (r.ok && opts?.capture !== false) capture(id, r.path);
      changed(id);
      return r;
    },
    'brain:refresh': (id, background, acceptLost) => {
      const pending = refreshing.get(id);
      if (pending) return pending;
      const p = refresh(id, background !== true, acceptLost).finally(() =>
        refreshing.delete(id),
      );
      refreshing.set(id, p);
      return p;
    },
    'brain:azure:status': (id, askAz) => azure().status(id, askAz === true),
    'brain:ontology:map': async (id) => {
      const b = brainOf(id);
      const dir = b.path;
      const [proposal, record, canTakeBack, here] = await Promise.all([
        readProposal(dir),
        readRecord(dir),
        canTakeBackOntology(d.git, dir),
        backfillHere(b),
      ]);
      const addedAfterAccept = await pagesAddedSince(
        d.git,
        dir,
        record.acceptedAt,
      );
      draftBase.set(id, { canTakeBack, addedAfterAccept });
      return ontologyMapOf(dir, {
        proposal,
        record,
        canTakeBack,
        addedAfterAccept,
        ...here,
      });
    },
    'brain:ontology:status': async (id) => {
      const b = brainOf(id);
      const dir = b.path;
      const [proposal, record, canTakeBack, here] = await Promise.all([
        readProposal(dir),
        readRecord(dir),
        canTakeBackOntology(d.git, dir),
        backfillHere(b),
      ]);
      return ontologyStatusOf(dir, {
        proposal,
        record,
        canTakeBack,
        ...here,
      });
    },
    'brain:ontology:text': async (id) => {
      const b = brainOf(id);
      return ontologyTextOf(b.path, b.name);
    },
    'brain:ontology:check': async (id, text, asYaml) => {
      const b = brainOf(id);
      if (typeof text !== 'string')
        throw new Error('The text could not be read.');
      const dir = b.path;
      const [proposal, record, here] = await Promise.all([
        readProposal(dir),
        readRecord(dir),
        backfillHere(b),
      ]);
      let base = draftBase.get(id);
      if (!base) {
        base = {
          canTakeBack: await canTakeBackOntology(d.git, dir),
          addedAfterAccept: await pagesAddedSince(
            d.git,
            dir,
            record.acceptedAt,
          ),
        };
        draftBase.set(id, base);
      }
      return checkDraft(
        dir,
        b.name,
        text,
        {
          proposal,
          record,
          canTakeBack: base.canTakeBack,
          addedAfterAccept: base.addedAfterAccept,
          ...here,
        },
        asYaml === true,
        base,
      );
    },
    'brain:ontology:save': async (id, text, asYaml, version) => {
      const b = live(id);
      if (typeof text !== 'string')
        throw new Error('The text could not be read.');
      // A batch running here would tag its pages against the module as it was.
      refuseWhileOntologyRuns(id);
      await (asYaml === true ? saveOntologyYaml : saveOntologyText)(
        b.path,
        d.git,
        b.name,
        text,
        now(),
        typeof version === 'number' ? version : undefined,
      );
      const { ontology } = await loadOntology(b.path);
      const own = (x: { module: string }) => !isShellieModule(x.module);
      d.event('brain.ontology', {
        action: 'edited',
        kinds: Object.values(ontology.types).filter(own).length,
        relations: Object.values(ontology.relations).filter(own).length,
      });
      changed(id);
    },
    'brain:ontology:tag': async (id, which) => {
      live(id);
      if (which !== 'unfit' && which !== 'all')
        throw new Error('The choice could not be read.');
      refuseWhileOntologyRuns(id);
      const pages = (await d.ontology?.queueTagging(id, which)) ?? 0;
      if (pages === 0)
        throw new Error(
          'There is nothing to tag: this brain has no kinds of its own, or the pages were written after the ontology last changed, so the agent followed it already.',
        );
      d.event('brain.ontology', { action: 'tagAsked', which });
      changed(id);
    },
    'brain:ontology:accept': async (id, decisions, proposalId) => {
      const b = live(id);
      const parsed = DecisionsSchema.safeParse(decisions);
      if (!parsed.success) throw new Error('The choices could not be read.');
      if (typeof proposalId !== 'string')
        throw new Error('The choices could not be read.');
      // A batch running here would tag its pages against the module as it was and count them as offered under the
      // new one; a proposal running would land on top of the decision. Only this computer's jobs are seen: a shared
      // brain's keeper may be running one: its batch counts under the older accept, so the merge keeps the newer lists and
      // those pages are offered again.
      refuseWhileOntologyRuns(id);
      const { skipped } = await acceptProposal(
        b.path,
        d.git,
        b.name,
        parsed.data,
        proposalId,
        now(),
      );
      d.event('brain.ontology', ontologyAcceptProps(parsed.data, skipped));
      changed(id);
      // The module is committed whatever happens next: the back-fill can be continued by hand.
      await d.ontology
        ?.queueBackfill(id)
        .catch((e: unknown) =>
          console.error('[brain] ontology back-fill', errorMessage(e)),
        );
      return { skipped };
    },
    'brain:ontology:dismiss': async (id) => {
      const b = live(id);
      // A proposal being made would land on top of the dismissal.
      refuseWhileOntologyRuns(id);
      await dismissProposal(b.path, d.git, now());
      d.event('brain.ontology', { action: 'dismissed' });
      changed(id);
    },
    'brain:ontology:proposeAgain': async (id, questions) => {
      const b = live(id);
      const asked = cleanQuestions(questions);
      if (!ontologyReady(b))
        throw new Error('Update skills to propose an ontology');
      if (b.sharing && !isAutomatic(b, await myInstall())) {
        const keeper = await keeperOf(b.path, await myInstall());
        throw new Error(
          keeper
            ? `${keeper.name}'s Shellie keeps this brain and proposes its ontology; ask there.`
            : 'The Shellie that keeps this brain proposes its ontology; ask there.',
        );
      }
      refuseWhileOntologyRuns(id);
      // The waiting proposal stays until the new job writes its own: one that fails, is stopped or is refused puts
      // the file back as it was (the propose guard), so nothing a person was reviewing is lost.
      // A person asked: Shellie may propose by itself again after this.
      if ((await readRecord(b.path)).proposeFailures)
        await saveRecord(d.git, b.path, (r) => ({ ...r, proposeFailures: 0 }));
      d.runner.enqueue(id, 'ontology', null, {
        target: 'propose',
        ...(asked.length ? { input: JSON.stringify(asked) } : {}),
        byHand: true,
      });
      changed(id);
    },
    'brain:ontology:takeBack': async (id) => {
      const b = live(id);
      refuseWhileOntologyRuns(id);
      const r = await takeBackOntology(d.git, b.path, now());
      if (!r.ok) throw new Error(r.reason);
      d.event('brain.ontology', {
        action: 'takenBack',
        pages: r.pages.length,
      });
      changed(id);
    },
    'brain:ontology:continue': async (id) => {
      const b = live(id);
      // By hand: the day's wait after a failed batch ends here (the keeper's wait is the keeper's to end).
      if (
        isAutomatic(b, await myInstall()) &&
        (await readRecord(b.path)).failedAt !== null
      )
        await saveRecord(d.git, b.path, (r) => ({ ...r, failedAt: null }));
      if (!goOnWithOntology(id)) await d.ontology?.queueBackfill(id);
      changed(id);
    },
    'brain:project:get': async (id) => (await projectViewOf(brainOf(id))).view,
    'brain:project:save': async (id, save) => {
      const b = live(id);
      if (!projectReady(b))
        throw new Error('Update skills to describe the project in this brain.');
      const r = await saveProjectPages(b.path, d.git, b.name, save, now());
      d.event('brain.project', projectSavedProps(r));
      if (save.suggestions?.used.length)
        d.event('brain.project', {
          action: 'suggestionsUsed',
          repositories: save.suggestions.used.length,
        });
      // The suggestions file may have changed without a page.
      if (r.saved.length || save.suggestions) changed(id);
      return { saved: r.saved, note: r.note };
    },
    'brain:project:relate': async (id, leftOut) => {
      const b = live(id);
      if (!projectReady(b))
        throw new Error('Update skills to describe the project in this brain.');
      if (b.sharing && !isAutomatic(b, await myInstall())) {
        const keeper = await keeperOf(b.path, await myInstall());
        throw new Error(
          keeper
            ? `${keeper.name}'s Shellie keeps this brain and runs its agent passes; ask there.`
            : 'The Shellie that keeps this brain runs its agent passes; ask there.',
        );
      }
      if (relatePending(id))
        throw new Error('Shellie is already working out how the parts fit.');
      const { view, folders } = await projectViewOf(b);
      const input = relateRepositories(
        view,
        folders,
        new Set(
          Array.isArray(leftOut)
            ? leftOut.filter((x): x is string => typeof x === 'string')
            : [],
        ),
      );
      if (!input.some((r) => r.folder !== null))
        throw new Error(
          'None of these repositories is on this computer, so there is nothing to read. Add one in Settings first.',
        );
      d.runner.enqueue(id, 'relate', null, {
        input: JSON.stringify(input),
        byHand: true,
      });
      d.event('brain.project', {
        action: 'relateAsked',
        repositories: input.length,
        here: input.filter((r) => r.folder !== null).length,
      });
      changed(id);
    },
    'brain:project:suggestions': async (id) => {
      const b = brainOf(id);
      const [suggestions, logged = [], ledger] = await Promise.all([
        readSuggestions(d.git, b.path, now()),
        d.runLog?.read(id),
        d.runLedger?.(),
      ]);
      const runs = withTokens(
        [...logged].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)),
        ledger?.records ?? [],
        ledger?.sessionOf ?? (() => null),
      );
      return { suggestions, lastPass: lastRelateCost(runs) };
    },
    'brain:project:dismissSuggestions': async (id, at, repositories) => {
      const b = live(id);
      if (
        typeof at !== 'string' ||
        (repositories !== null &&
          (!Array.isArray(repositories) ||
            repositories.some((r) => typeof r !== 'string')))
      )
        throw new Error('The suggestions to dismiss could not be read.');
      const done = await dismissSuggestions(
        d.git,
        b.path,
        at,
        repositories ?? 'all',
      );
      d.event('brain.project', {
        action: 'suggestionsDismissed',
        all: repositories === null,
        repositories: repositories?.length ?? 0,
      });
      if (done) changed(id);
    },
    'brain:ways:view': async (id) => {
      const b = brainOf(id);
      return ways && waysReady(b)
        ? ways.view(b)
        : {
            ready: false,
            ways: [],
            training: { state: 'idle', done: 0, of: 0, reason: null },
            staged: [],
            waits: [],
            byItself: null,
            week: { proven: [], doubtful: [], cameBack: [] },
            notWanted: 0,
          };
    },
    'brain:ways:count': async (id) => {
      const b = brainOf(id);
      if (!d.ways || !ways || !waysReady(b)) return 0;
      // Mostly nothing waits: then no page is read.
      await d.ways.queue.load();
      if (!d.ways.queue.staged(b.id).length) return 0;
      const view = await ways.view(b);
      return reviewRows(view.staged, view.ways).rows.length;
    },
    'brain:ways:set': (id, page, set) =>
      onWays(id, (w, b) => w.set(b, page, set)),
    'brain:ways:save': (id, page, way) =>
      onWays(id, (w, b) => w.save(b, page, way)),
    'brain:ways:survey': async (id) => {
      const b = live(id);
      if (!ways || !waysReady(b)) throw new Error(WAYS_SKILLS_NOT_READY);
      return ways.survey(b);
    },
    'brain:ways:train': (id) => onWays(id, (w, b) => w.train(b)),
    'brain:ways:place': (id, folder, mine) =>
      onWays(id, (w, b) => w.place(b, folder, mine)),
    // Also of a brain that takes no work any more.
    'brain:ways:stop': async (id) => {
      await ways?.stop(brainOf(id));
      changed(id);
    },
    'brain:ways:accept': (id, keep, drop) =>
      onWays(id, (w, b) => w.accept(b, keep, drop)),
    'brain:ways:forget': (id) => onWays(id, (w, b) => w.forget(b)),
    'brain:ways:settle': async (id) => {
      const b = brainOf(id);
      if (!ways || b.archived || !waysReady(b)) return 0;
      const waiting = () =>
        d.ways?.queue.staged(b.id).flatMap((s) => s.ways).length ?? 0;
      await d.ways?.queue.load();
      const before = waiting();
      const done = await ways.settle(b);
      // What was only let go of changes what waits too.
      if (done || waiting() !== before) changed(id);
      return done;
    },
    'brain:ways:undo': (id, done) => onWays(id, (w, b) => w.undo(b, done)),
    'brain:lessons:list': async (id) => {
      const b = brainOf(id);
      await d.lessons?.load();
      return d.lessons?.waiting(b.id) ?? [];
    },
    'brain:lessons:answer': async (id, lessonId, keep) => {
      const b = live(id);
      await d.lessons?.load();
      const it = d.lessons?.waiting(id).find((l) => l.id === lessonId);
      // Answered before, in another window.
      if (!d.lessons || !it) return;
      const words = keep === null ? null : LessonWordsSchema.parse(keep);
      if (words) {
        // A job's lock is only taken once it writes; its own change must not go into this commit.
        if (d.runner.running(id)) throw new Error(LESSON_BUSY);
        const at = now();
        await keepLesson(b.path, words, {
          today: dayKey(at),
          at: at.toISOString(),
          from: it.from,
          repository: it.repository,
          commit: (what) =>
            commitJobOutput(
              d.git,
              b.path,
              what === 'outside' ? OUTSIDE_EDIT_MESSAGE : LESSON_KEPT_MESSAGE,
              b.name,
              { onlyForPages: isFolderHome(b.sharing) },
            ),
        });
      }
      await d.lessons.answered(id, lessonId, words === null);
      await d.ways?.queue.settled(id, [lessonId], words !== null);
      d.event('brain.lesson', {
        action: words ? 'kept' : 'leftOut',
        reworded:
          !!words &&
          LESSON_PARTS.some((k) => oneLine(words[k]) !== oneLine(it[k])),
      });
      changed(id);
    },
    'brain:links:view': (id) => {
      const b = brainOf(id);
      return links.view(id, b.path, linkReady(b));
    },
    'brain:links:start': async (id) => {
      const b = live(id);
      // A member of a shared brain may start it: it runs on this computer, under its own limit.
      if (!linkReady(b)) throw new Error(SKILLS_NOT_READY);
      const r = await links.start(id, b.path);
      d.event('brain.links', { action: 'started', ...r });
      changed(id);
      return r;
    },
    'brain:links:stop': async (id) => {
      const r = await links.stop(id, brainOf(id).path);
      if (r) d.event('brain.links', { action: 'stopped', ...r });
      changed(id);
      return r;
    },
    'brain:links:undo': async (id, passId) => {
      const b = live(id);
      if (typeof passId !== 'string')
        throw new Error('The pass to take back could not be read.');
      const taken = await links.undo(id, b.path, passId);
      d.event('brain.links', { action: 'undone', links: taken });
      changed(id);
      return taken;
    },
    'brain:links:remove': async (id, page, repository) => {
      const b = live(id);
      await links.remove(id, b.path, page, repository);
      d.event('brain.links', { action: 'removed' });
      changed(id);
    },
    'brain:links:answer': async (id, page, repository, yes) => {
      const b = live(id);
      await links.answer(id, b.path, page, repository, yes === true);
      d.event('brain.links', { action: 'answered', yes: yes === true ? 1 : 0 });
      changed(id);
    },
    'brain:azure:overviews': (id) => azure().overviews(id),
    'brain:services:list': (id) => azure().services(id),
    'brain:services:answer': (id, answers) => azure().answer(id, answers),
    'brain:azure:choices': (id, subscriptionId) =>
      azure().choices(id, subscriptionId),
    'brain:azure:save': (id, config) => azure().save(id, config),
    'brain:azure:read': (id) => azure().read(id),
    'brain:azure:stop': async (id) => azure().stop(id),
    'brain:run': async (id, kind, source, model) => {
      const b = live(id);
      // A settle runs only from its decision (brain:settle).
      if ((kind as string) === 'settle')
        throw new Error('A settle needs a decision');
      // A long read is written about something (brain:write).
      if ((kind as string) === 'write')
        throw new Error('A long read needs something to write about');
      // The repositories' pass is asked for on the Project view (brain:project:relate), with its repositories.
      if ((kind as string) === 'relate')
        throw new Error('Ask for this on the Project view');
      // Connecting pages to the parts is asked for on Home (brain:links:start), which prepares its batches.
      if ((kind as string) === 'link')
        throw new Error('Ask for this on the brain’s Home');
      // Ways of working are learned from work that was put in the queue for it.
      if ((kind as string) === 'ways')
        throw new Error('Shellie learns ways of working from finished work');
      // A retried capture keeps the model it was added with; every other job runs on the brain's.
      if (kind === 'capture' && source && model)
        return captureWith(model)(id, source);
      if (kind === 'pictures' && !picturesReady(b))
        throw new Error('Update skills to re-evaluate pictures');
      if (kind === 'tidy' && !tidyReady(b))
        throw new Error('Update skills to tidy');
      // A Sync from Run now also arranges a missing book, as its own job: plain /sync leaves the book alone.
      let arrange = false;
      if (kind === 'sync' && bookReady(b)) {
        const pages = await readPages(b.path).catch(() => []);
        arrange = pages.length > 0 && !(await readBook(b.path, pages));
      }
      // Judged last, in the turn that queues: a book job queued while the reads were in flight is seen.
      const book =
        arrange &&
        d.runner.jobs(id).find((j) => isBookJob(j) && PENDING.has(j.status));
      if (book) {
        // The book job already waiting becomes the person's.
        d.runner.markByHand(id, book.id);
        arrange = false;
      }
      const job = d.runner.enqueue(id, kind, source ?? null, { byHand: true });
      // The book job waits in the background lane, and is still the person's.
      if (arrange)
        d.runner.enqueue(id, 'sync', null, { background: true, byHand: true });
      return job;
    },
    'brain:conflicts': async (id) => {
      const b = brainOf(id);
      const [{ state }, saved] = await Promise.all([
        readState(b.path),
        readConflicts(b.path),
      ]);
      return listConflicts(
        state?.findings ?? [],
        saved,
        now(),
        await myInstall(),
      );
    },
    'brain:settle': async (id, input) => {
      const b = live(id);
      if (!settleReady(b)) throw new Error(SETTLE_SKILLS);
      const decision = SettleDecisionSchema.parse(input);
      const at = now().toISOString();
      await saveConflicts(
        d.git,
        b.path,
        (f) => ({
          ...f,
          conflicts: {
            ...f.conflicts,
            [decision.id]: {
              // A dream's raised conflict keeps its record of origin.
              ...(f.conflicts[decision.id]?.raised && {
                raised: f.conflicts[decision.id].raised,
              }),
              settled: {
                at,
                status: 'pending',
                decision,
                page: null,
                error: null,
              },
            },
          },
        }),
        'Brain: settle conflict',
      );
      queueSettle(id, decision.id);
      changed(id);
    },
    'brain:settleRetry': async (id, conflictId) => {
      const b = live(id);
      if (!settleReady(b)) throw new Error(SETTLE_SKILLS);
      const file = await saveConflicts(
        d.git,
        b.path,
        (f) => {
          const rec = f.conflicts[conflictId];
          if (rec?.settled?.status !== 'failed') return f;
          return {
            ...f,
            conflicts: {
              ...f.conflicts,
              [conflictId]: {
                ...rec,
                settled: { ...rec.settled, status: 'pending', error: null },
              },
            },
          };
        },
        'Brain: retry settle',
      );
      if (file.conflicts[conflictId]?.settled?.status === 'pending')
        queueSettle(id, conflictId);
      changed(id);
    },
    'brain:park': async (id, conflictId, question) => {
      const b = live(id);
      const at = now().toISOString();
      // The record keeps what it had (an earlier settle of a reopened conflict) and gains the question.
      await saveConflicts(
        d.git,
        b.path,
        (f) => ({
          ...f,
          conflicts: {
            ...f.conflicts,
            [conflictId]: {
              ...f.conflicts[conflictId],
              parked: { question, at },
            },
          },
        }),
        'Brain: park conflict',
      );
      changed(id);
    },
    'brain:answer': async (id, conflictId, text) => {
      const b = live(id);
      const [{ state }, saved] = await Promise.all([
        readState(b.path),
        readConflicts(b.path),
      ]);
      const f = [
        ...(state?.findings ?? []),
        ...(saved.conflicts[conflictId]?.raised
          ? [saved.conflicts[conflictId].raised.finding]
          : []),
      ].find((x) => conflictIdOf(x) === conflictId);
      const question = f ? (conflictOf(f)?.question ?? f.detail) : 'a conflict';
      // A source the settle reads: no capture of its own.
      const r = await addSource(
        d.git,
        b.path,
        { text, title: `Answer: ${question}`, note: 'Answer to a conflict' },
        'note',
      );
      if (!r.ok) throw new Error(r.message);
      const at = now().toISOString();
      await saveConflicts(
        d.git,
        b.path,
        (file) => {
          const { parked: _p, ...rest } = file.conflicts[conflictId] ?? {};
          return {
            ...file,
            conflicts: {
              ...file.conflicts,
              [conflictId]: { ...rest, answered: { path: r.path, text, at } },
            },
          };
        },
        'Brain: answer to a conflict',
      );
      changed(id);
      return { path: r.path };
    },
    'brain:stopJob': async (id, jobId) => {
      brainOf(id);
      return typeof jobId === 'string' && d.runner.stopJob(id, jobId);
    },
    'brain:resumeQueue': async (id) => {
      live(id);
      d.runner.resume(id);
    },
    'brain:syncNow': async (id) => {
      const { sharing } = live(id);
      if (!sharing || !d.sync) return;
      // With a Teams folder one sync sends and reads.
      if (isFolderHome(sharing)) return d.sync.pull(id, { byHand: true });
      // The person's Sync now: both are logged by hand.
      await d.sync.pull(id, { byHand: true });
      await d.sync.push(id, { byHand: true });
    },
    'brain:share': async (input) => {
      // Only the three fixed homes reach telemetry, whatever the window sent.
      const home =
        input.home === 'company' || input.home === 'repo'
          ? input.home
          : 'customer';
      let outcome: ShareResult['status'] | 'failed' = 'failed';
      // Said from the chosen home, as most shares end before the repo has an address. Company brain homes are in
      // Azure DevOps.
      let host =
        home === 'company'
          ? 'azure'
          : home === 'repo'
            ? hostKind(input.repoUrl ?? '')
            : 'other';
      try {
        const { connectionId } = live(input.brainId);
        if (home === 'customer')
          try {
            host = azureOnly(d.connections.get(connectionId))
              ? 'azure'
              : 'github';
          } catch {
            // No such connection: the share says so itself.
          }
        // A share that fails names the repo in its message, which telemetry gets: these are redacted from it. The
        // name as typed and as GitHub spells it, and whose repo a pasted address names (git says both).
        const pasted =
          input.home === 'repo' ? parseRepoUrl(input.repoUrl ?? '') : null;
        d.remember(
          [
            input.repoName.trim(),
            githubRepoName(input.repoName),
            pasted?.owner,
            pasted?.name,
          ].filter((v): v is string => !!v),
        );
        const r = await shareBrain(shareDeps, input);
        outcome = r.status;
        changed(input.brainId);
        return r;
      } finally {
        d.event('brain.share', { home, outcome, host });
      }
    },
    'brain:teams:look': teamsLook,
    'brain:teams:inspect': async (folder) => inspectFolder(teamsDeps(), folder),
    'brain:teams:open': async (what) =>
      what === 'onedrive' ? teams().openOneDrive() : teams().openTeams(),
    'brain:shareFolder': async (input) => {
      let outcome: FolderShareResult['status'] | 'failed' = 'failed';
      try {
        live(input.brainId);
        const r = await shareBrainToFolder(
          {
            ...shareDeps,
            connections: d.connections,
            markers: teams().markers,
            workDir: teams().workDir,
            synced,
          },
          input,
        );
        outcome = r.status;
        if (r.status === 'shared') d.remember([r.folder]);
        changed(input.brainId);
        return r;
      } finally {
        d.event('brain.share', { home: 'folder', outcome });
      }
    },
    'brain:joinFolder': async (input) => {
      const how = {
        home: 'folder',
        via: input.via === 'card' ? 'card' : 'folder',
      };
      let b: Brain;
      try {
        b = await joinBrainFromFolder(
          {
            ...joinDeps,
            markers: teams().markers,
            workDir: teams().workDir,
            synced,
            joinProgress: (p) => d.broadcast('brain:joinProgress', p),
          },
          input,
        );
      } catch (e) {
        d.event('brain.join', { ...how, outcome: joinOutcome(e) });
        throw e;
      }
      d.event('brain.join', { ...how, outcome: 'joined' });
      d.remember([b.name, b.path, path.resolve(input.folder)]);
      changed(b.id);
      return b;
    },
    'brain:fillFolderAgain': async (id) => {
      const b = live(id);
      if (!d.sync?.fillAgain) throw new Error('This brain does not sync here');
      await refuseHeld(d.git, b);
      await restoreMarker({ git: d.git, markers: teams().markers }, b);
      await d.sync.fillAgain(id);
      changed(id);
    },
    'brain:relinkFolder': async (id, folder) => {
      live(id);
      if (!d.sync?.relink) throw new Error('This brain does not sync here');
      await d.sync.relink(id, folder);
      const at = d.brains.get(id)?.sharing?.folder?.path;
      if (at) d.remember([at]);
      changed(id);
    },
    'brain:dismissLeft': async (id) => {
      live(id);
      if (!d.sync?.dismissLeft)
        throw new Error('This brain does not sync here');
      await d.sync.dismissLeft(id);
      changed(id);
    },
    'brain:releaseHold': async (id) => {
      const b = brainOf(id);
      if (d.runner.running(id)) throw new Error(BUSY);
      let released = false;
      // A git home is never held for this. The note itself is asked, as the status can be older.
      if (!b.sharing || isFolderHome(b.sharing))
        await whenFree(b.path, async () => {
          try {
            released = await withBrainGit(b.path, async () => {
              const s = d.brains.get(id)?.sharing;
              // The person was asked about another hold than the note's: the next sync tells them of it.
              if (s?.status === 'held' && s.heldReason !== 'scrub')
                throw new Error(
                  'This brain is held for another reason now. Press Sync now and look again.',
                );
              if (!(await dropScrubNote(d.git, b.path))) return false;
              // At once: the sync after this may fail, and leaves a held brain as it is.
              // Read again: the syncer writes the record without this queue.
              const is = d.brains.get(id)?.sharing;
              if (is?.status === 'held')
                await d.brains.patch(id, {
                  sharing: {
                    ...is,
                    status: 'pending',
                    heldReason: null,
                    heldFile: null,
                  },
                });
              return true;
            });
          } catch (e) {
            console.error('[brain] hold not released', errorMessage(e));
            throw plainError(e, OWN_FOLDER);
          }
        });
      if (!released)
        throw new Error('This brain has no unfinished removal of a secret');
      // The sync checks for secrets as always, and can hold the brain again for one.
      if (b.sharing) await d.sync?.pull(id, { byHand: true });
      changed(id);
    },
    'brain:joinLink': async (id) => {
      const { sharing } = sharedBrain(id);
      // A Teams folder has no link: the colleague finds the folder in Teams.
      return linkOf(sharing);
    },
    'brain:activity': async (id) => {
      const b = brainOf(id);
      return brainActivity(d.git, b.path, {
        installId: b.sharing ? await myInstall() : null,
      });
    },
    'brain:runs': async (id) => {
      brainOf(id);
      // The log read and the ledger's readiness, together.
      const [logged = [], ledger] = await Promise.all([
        d.runLog?.read(id),
        d.runLedger?.(),
      ]);
      // By end time: a rewritten line (a job turned failed) sits at the end of the file.
      const byEnd = logged
        .map((r) => ({ r, t: Date.parse(r.at) }))
        .sort((a, b) => a.t - b.t)
        .map((x) => x.r);
      const runs = withTokens(
        byEnd,
        ledger?.records ?? [],
        ledger?.sessionOf ?? (() => null),
      );
      return { since: runs[0]?.at ?? null, runs };
    },
    'brain:stopSharing': async (id) => {
      brainOf(id);
      await stopSharing(shareDeps, id);
      changed(id);
    },
    'brain:leave': async (id, then, deleteFolder) => {
      if (d.runner.running(id)) throw new Error(BUSY);
      await leaveBrain({ ...shareDeps, sync: d.sync }, id);
      changed(id);
      if (then === 'delete') await deleteBrain(id, deleteFolder === true);
      else {
        await d.brains.patch(id, { archived: true });
        changed(id);
      }
    },
    // Both pull first: the latest members list (a colleague who just joined can be picked), and the server's latest
    // for a take-over (the keeper's newest commit and the current origin.json).
    'brain:handOver': (id, target) =>
      keeperChange(id, (dir, me) => handOver(d.git, dir, me, target)),
    'brain:takeOver': (id) =>
      keeperChange(id, async (dir, me) => {
        const folder = folderBrainOf(brainOf(id));
        return folder
          ? takeOverFolder(
              d.git,
              folder,
              me,
              now(),
              { running: await teams().oneDriveRunning() },
              (at) => teams().markers.read(at, MARKER_MS, { first: true }),
            )
          : takeOver(d.git, dir, me, now());
      }),
    'brain:previewJoin': async (link, pat, signInForTracker, joinKey) => {
      rememberRepoOf(link);
      const p = await previewJoin(joinDeps, link, {
        pat,
        joinKey: z.string().max(100).optional().parse(joinKey),
        signInForTracker: trackerSignIn(
          SignInForTrackerSchema.parse(signInForTracker),
          false,
        ),
      });
      const problem = p.github?.problem?.kind;
      if (problem) d.event('brain.joinProblem', { problem });
      return p;
    },
    'brain:githubSignIn:start': () => github().start(),
    'brain:githubSignIn:cancel': async () => d.github?.cancel(),
    'brain:githubSignIn:openPage': async () => d.github?.openPage(),
    'brain:githubSignIn:signOut': async () => d.github?.signOut(),
    'brain:githubSignIn:acceptInvitation': (id) =>
      github().acceptInvitation(id),
    'brain:join': async (link, pat, via, project) => {
      const from = via === 'card' ? 'card' : 'link';
      let b: Brain;
      const choice = JoinChoiceSchema.optional().parse(project);
      const githubSignIn =
        !!choice?.signInForTracker && 'signIn' in choice.signInForTracker;
      const runKey = String(link).trim();
      const mine = !runningJoins.has(runKey);
      if (mine) runningJoins.set(runKey, { project: !!choice?.seen });
      try {
        rememberRepoOf(link);
        b = await joinBrain(joinDeps, link, {
          pat,
          project: choice && {
            ...choice,
            signInForTracker: trackerSignIn(choice.signInForTracker, true),
          },
        });
      } catch (e) {
        d.event('brain.join', { via: from, outcome: joinOutcome(e) });
        throw e;
      } finally {
        if (mine) runningJoins.delete(runKey);
        // Made or not, the join is over: the sign-in lets go of its token, as the connect screens' save does.
        if (githubSignIn) d.githubConnect?.forget();
      }
      d.event('brain.join', { via: from, outcome: 'joined' });
      d.remember([b.name, b.path]);
      changed(b.id);
      return view(b);
    },
    'brain:pendingJoin': async () => d.takePendingJoin?.() ?? null,
    'brain:joinRunning': async (link) =>
      runningJoins.get(z.string().max(4000).parse(link).trim()) ?? null,
    'brain:abandonJoin': (joinKey) =>
      waiting.abandon(z.string().max(100).parse(joinKey)),
    'brain:project:leftOut': (id, fromWindow) =>
      leftOut.get(
        z.string().min(1).parse(id),
        IdentitiesSchema.optional().parse(fromWindow),
      ),
    'brain:project:setLeftOut': async (id, identity, out) => {
      const brainId = z.string().min(1).parse(id);
      const list = await leftOut.set(
        brainId,
        z.string().min(1).max(500).parse(identity),
        z.boolean().parse(out),
      );
      d.leftOutChanged?.(brainId);
      return list;
    },
    'brain:discover': (connectionId, refresh) =>
      discoverCustomerBrains(joinDeps, connectionId, {
        cache: discovered,
        refresh,
      }),
    'brain:readers': async (connectionId) => {
      const id = z.string().parse(connectionId);
      let c: ReturnType<typeof d.connections.get>;
      try {
        c = d.connections.get(id);
      } catch {
        return { unknown: '' };
      }
      if (azureOnly(c))
        return { everyone: `${orgName(c.organizationUrl)}/${c.project}` };
      const owner = c.github?.owner ?? orgName(c.organizationUrl);
      let github: ReturnType<NonNullable<typeof d.githubProject>> | undefined;
      try {
        github = d.githubProject?.(id);
      } catch {
        // A project that has to be connected again: the screen that asks says nothing of it.
      }
      return github
        ? brainReaders(github.client, github.scope)
        : { unknown: owner };
    },
    'brain:access': async (brainId) => {
      const { client, scope, repo } = await brainRepoToGive(brainId);
      return brainAccessList(client, scope, repo, d.remember);
    },
    'brain:giveAccess': async (brainId, ids) => {
      const asked = z.array(z.string().max(200)).max(1000).parse(ids);
      const { client, scope, repo } = await brainRepoToGive(brainId);
      const results = await giveBrainAccess(
        client,
        scope,
        repo,
        asked,
        d.remember,
      );
      // Counts only: who was given access is nobody's business but the keeper's.
      const count = { given: 0, invited: 0, failed: 0 };
      for (const r of results)
        count[r.ok ? (r.invited ? 'invited' : 'given') : 'failed']++;
      d.event('brain.access', count);
      return results;
    },
    'brain:counts': async (id) => {
      const b = brainOf(id);
      // Counted, not read: no state, no page parsing.
      const [sources, pages] = await Promise.all([
        countSources(b.path).catch(() => 0),
        listPageFiles(b.path).then(
          (f) => f.length,
          () => 0,
        ),
      ]);
      return { pages, sources };
    },
    'brain:sources': async (id) => {
      const b = brainOf(id);
      return listSources(b.path, (await readState(b.path)).state);
    },
    'brain:files': async (id, dir) => {
      const b = brainOf(id);
      const keep =
        dir === 'root'
          ? (p: string) => ROOT_FILES.has(p)
          : dir === 'wiki' || dir === 'sources'
            ? (p: string) => p.startsWith(`${dir}/`)
            : null;
      if (!keep) throw new Error(`Unknown folder ${String(dir)}`);
      return (await listDocs(d.git, b.path, null)).filter((f) => keep(f.path));
    },
    'brain:read': async (id, rel) => ({
      text: (await readDoc(brainOf(id).path, rel)).text,
    }),
    'brain:removeSource': async (id, source) => {
      const b = live(id);
      if (d.runner.running(id)) throw new Error(BUSY);
      // A capture still queued for it would write it back into the state.
      d.runner.dropQueued(id, source);
      await removeSource(d.git, b.path, source);
      // Its claims come out of the pages; the Health check lists any link left to it meanwhile.
      d.runner.enqueue(id, 'retract', source, { byHand: true });
      changed(id);
    },
    'brain:scrub': async (id, value) => {
      const b = brainOf(id);
      if (d.runner.running(id)) throw new Error(BUSY);
      const held = await scrubOpen(b);
      const r = await scrubOrSay(b, [value]);
      const released = held && !(await scrubOpen(b));
      await afterScrub(id);
      return released ? { ...r, released: true } : r;
    },
    'brain:scrubFound': async (id, files) => {
      const b = brainOf(id);
      if (d.runner.running(id)) throw new Error(BUSY);
      // What the scan flags in those files, read here: the values never leave main.
      const values = new Set<string>();
      for (const f of files) {
        const rel = brainRel(f);
        if (!rel) continue;
        const text = await fs
          .readFile(absPath(b.path, rel), 'utf8')
          .catch(() => '');
        for (const v of secretValues(text)) values.add(v);
      }
      const found = [...values].filter(
        (v) => v.trim().length >= SCRUB_MIN_LENGTH,
      );
      if (!found.length) return { values: 0, files: 0 };
      // One pass and one commit for all of them; a file two values touched counts once.
      const r = await scrubOrSay(b, found);
      await afterScrub(id);
      const { skipped: _, ...told } = r;
      return { values: found.length, ...told };
    },
    'brain:verify': async (id, page) => {
      const b = brainOf(id);
      // A running skill may be halfway through the page: the person would verify text they never saw.
      if (d.runner.running(id)) throw new Error(BUSY);
      const verified = await verifyPage(d.git, b.path, page, now());
      changed(id);
      return { verified };
    },
    'brain:asset': async (id, rel) => readAsset(brainOf(id).path, rel),
    'brain:terminal': async (id, resumeSession, prompt, agent) => {
      brainOf(id);
      if (!d.terminals) throw new Error('Brain terminals are not available');
      return d.terminals.open(id, resumeSession, prompt, agent);
    },
    'brain:templateDiff': async (id) => {
      const b = brainOf(id);
      return templateDiff(b.path, b.name);
    },
    'brain:updateTemplates': async (id, paths) => updateTemplates(id, paths),
    'brain:tidy': async (id) => {
      const b = live(id);
      // One click: skills from before /tidy are brought up to date first, every managed file that differs.
      if (!tidyReady(b)) {
        const differing = (await templateDiff(b.path, b.name))
          .filter((f) => f.status !== 'same')
          .map((f) => f.path);
        await updateTemplates(id, differing);
      }
      const pending = d.runner
        .jobs(id)
        .find((j) => j.kind === 'tidy' && PENDING.has(j.status));
      // A tidy already waiting (the automatic one) becomes the person's.
      if (pending) d.runner.markByHand(id, pending.id);
      else d.runner.enqueue(id, 'tidy', null, { byHand: true });
    },
    'brain:tidyRetry': async (id) => {
      const b = live(id);
      const file = await readTidy(b.path);
      const aside = new Set(
        sortFindings(await ownFindings(b.path), file).setAside.map(findingKey),
      );
      await saveTidy(d.git, b.path, (f) =>
        aside.size
          ? prune(
              f,
              new Set(Object.keys(f.findings).filter((k) => !aside.has(k))),
            )
          : f,
      );
      changed(id);
    },
    'brain:tidyTakeBack': async (id, commit) => {
      const b = live(id);
      const r = await takeBackTidy(d.git, b.path, String(commit));
      if (!r.ok) throw new Error(r.reason);
      // What the pages have again is the person's choice: no tidy fixes it a second time.
      const pages = new Set(r.pages);
      const back = (await ownFindings(b.path))
        .filter((f) => TIDY_KINDS.has(f.kind) && pages.has(f.page))
        .map(findingKey);
      await saveTidy(d.git, b.path, (f) => ({
        version: 1,
        findings: {
          ...f.findings,
          ...Object.fromEntries(
            back.map((k) => [
              k,
              {
                attempts: f.findings[k]?.attempts ?? 0,
                takenBack: true as const,
              },
            ]),
          ),
        },
      }));
      changed(id);
    },
    'brain:openFolder': async (id) => {
      const error = await d.openPath(brainOf(id).path);
      if (error) throw new Error(`Could not open the folder: ${error}`);
    },
    'brain:pages': async (id) => pageRows(brainOf(id).path),
    'brain:book': async (id) => readBook(brainOf(id).path),
    'brain:reads': async (id) => brainReads(brainOf(id).path),
    'brain:write': async (id, target) => {
      const b = live(id);
      if (!writeReady(b)) throw new Error('Update skills to write long reads');
      const t = writeTarget(await checkWriteTarget(b.path, String(target)));
      // Judged last, in the turn that queues: one write per target at a time.
      const waiting = d.runner
        .jobs(id)
        .find(
          (j) => j.kind === 'write' && j.target === t && PENDING.has(j.status),
        );
      if (waiting) {
        d.runner.markByHand(id, waiting.id);
        return waiting;
      }
      return d.runner.enqueue(id, 'write', null, { target: t, byHand: true });
    },
    'brain:search': async (id, query) => searchBrain(brainOf(id).path, query),
    'brain:relevant': async (id, taskId) => {
      const b = brainOf(id);
      const task = d.task(taskId);
      const texts = [task.workItem?.title ?? '', task.name];
      const taskMd = await fs
        .readFile(taskFileOf(task), 'utf8')
        .catch(() => '');
      if (taskMd) texts.push(taskWordsText(taskMd));
      return relevantPages(rankDocs(await readPages(b.path)), rankWords(texts));
    },
    'brain:taskUse': async (id, taskId) => {
      const b = brainOf(id);
      return claudeBrainUse(
        d.claudeSessionFiles?.(d.task(taskId)) ?? [],
        b.path,
      );
    },
    'brain:ask': async (id, taskId, question, resume, key, resumeAgent) => {
      brainOf(id);
      if (!d.asks) throw new Error('Asking a brain is not available');
      // The key is the asker's own: no window can run, stop or stand in for another asker's question.
      if (key !== askOwner(taskId, id))
        throw new Error('The question has no asker');
      // From a task, "this" is its work item; from the brain's own page the question stands alone.
      const task = taskId === null ? null : d.task(taskId);
      return d.asks.ask(
        key,
        id,
        task
          ? askWithContext(question, {
              workItemId: task.workItem?.id ?? null,
              title: task.workItem?.title || task.name,
            })
          : oneLine(question),
        resume,
        resumeAgent,
      );
    },
    'brain:askStop': async (key) => {
      d.asks?.stop(key);
    },
    // A window asks for the threads when it starts. One that was being answered then has nobody waiting for it
    // any more (the window was reloaded): its run is stopped, and it reads as a question that could not finish.
    'brainAsk:load': async () =>
      (d.askThreads?.list() ?? []).map((t) => {
        if (!t.exchanges.some((e) => e.status === 'running')) return t;
        d.asks?.stop(askOwner(t.taskId, t.brainId));
        return {
          ...t,
          exchanges: t.exchanges.map((e) =>
            e.status === 'running'
              ? {
                  ...e,
                  status: 'failed' as const,
                  error: ASK_LEFT_BY_QUIT,
                  answer: null,
                }
              : e,
          ),
        };
      }),
    'brainAsk:save': async (threads) => {
      await d.askThreads?.save(threads);
    },
    'brain:openSource': async (id, rel) => {
      const b = brainOf(id);
      const p = relUnder(rel, 'sources');
      if (p === null)
        throw new Error('Only a file under sources/ can be opened');
      // Documents and pictures only: shell.openPath would run a script or a program. A link is judged by the file it
      // leads to, not by its own name.
      const real = await resolveInWorktree(b.path, p);
      const realRel = path.relative(await fs.realpath(b.path), real);
      if (
        relUnder(realRel, 'sources') === null ||
        ![p, real].every((x) => OPENABLE.has(path.extname(x).toLowerCase()))
      )
        throw new Error('Only a document or a picture can be opened');
      const error = await d.openPath(real);
      if (error) throw new Error(`Could not open the file: ${error}`);
    },
    'brain:pictures': async (id, source) => {
      const b = brainOf(id);
      const rel = relUnder(source, 'sources');
      if (rel === null)
        throw new Error('Only a source under sources/ has pictures');
      // What Health computes for this one source; no picture is read.
      return sourceCoverage(
        b.path,
        await readPages(b.path).catch(() => []),
        rel,
      );
    },
    'brain:acceptDrop': async (id, source, where) => {
      const b = live(id);
      await acceptDrop(d.git, b.path, source, where, now());
      changed(id);
    },
  });
}

/** What telemetry gets when a `brain:ontology:*` call fails, with its channel: never the reason itself. */
const ONTOLOGY_FAILED_PUBLIC =
  'An ontology call failed; its reason can name pages, kinds or people, so it is not sent.';

export const TEAMS_FAILED_PUBLIC =
  'A Teams folder call failed; its reason can name a folder, project or person, so it is not sent.';

/** What telemetry gets when a `brain:project:*` call fails: its reason can name a page, a repository or an address. */
export const PROJECT_FAILED_PUBLIC =
  'A project call failed; its reason can name pages, repositories or addresses, so it is not sent.';

/** What telemetry gets when a `brain:links:*` call fails: its reason can name a page or a repository page. */
const LINKS_FAILED_PUBLIC =
  'A call about connecting pages to the parts failed; its reason can name pages or repositories, so it is not sent.';

/** What telemetry gets when a `brain:ways:*` call fails: its reason can name a page or a folder. */
export const WAYS_FAILED_PUBLIC =
  'A call about ways of working failed; its reason can name pages or folders, so it is not sent.';

/** What telemetry gets when a join fails: its reason can name an organization, owner, project or keeper. */
const JOIN_FAILED_PUBLIC =
  'A join call failed; its reason can name an organization, owner, project or person, so it is not sent.';
/** What telemetry gets when a `confluence:*` call fails: its reason can name a site. */
const CONFLUENCE_FAILED_PUBLIC =
  'A Confluence call failed; its reason can name a site or a space, so it is not sent.';
const JOIN_CHANNEL = /^brain:(previewJoin|join)$/;

/** The channels of a Teams folder: their failures can hold a path in the team's OneDrive, or a project not known here. */
const TEAMS_CHANNEL =
  /^brain:(teams:.*|shareFolder|joinFolder|fillFolderAgain|relinkFolder|dismissLeft|releaseHold)$/;

/**
 * The `brain:ontology:*` handlers' failures as `PrivateMessageError`: their reasons name pages, kinds, the module file
 * (the brain's slug) or a colleague; those of `brain:project:*` (pages, repositories, addresses) and of a Teams folder. The person is shown the full sentence; telemetry gets
 * a fixed one.
 */
function privateErrors<H extends object>(handlers: H): H {
  const out = handlers as Record<string, unknown>;
  for (const [channel, fn] of Object.entries(out)) {
    const said = channel.startsWith('brain:ontology:')
      ? ONTOLOGY_FAILED_PUBLIC
      : channel.startsWith('brain:project:')
        ? PROJECT_FAILED_PUBLIC
        : channel.startsWith('brain:links:')
          ? LINKS_FAILED_PUBLIC
          : channel.startsWith('brain:ways:')
            ? WAYS_FAILED_PUBLIC
            : TEAMS_CHANNEL.test(channel)
              ? TEAMS_FAILED_PUBLIC
              : JOIN_CHANNEL.test(channel)
                ? JOIN_FAILED_PUBLIC
                : channel.startsWith('confluence:')
                  ? CONFLUENCE_FAILED_PUBLIC
                  : null;
    if (!said || typeof fn !== 'function') continue;
    const call = fn as (...args: unknown[]) => Promise<unknown>;
    out[channel] = async (...args: unknown[]) => {
      try {
        return await call(...args);
      } catch (e) {
        const err = new PrivateMessageError(errorMessage(e), said, {
          cause: e,
        });
        if (e instanceof Error && e.stack) err.stack = e.stack;
        throw err;
      }
    };
  }
  return handlers;
}
