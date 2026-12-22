import { z } from 'zod';
import { readRemote, REMOTE_READS_AT_ONCE } from '../projects/remotes';
import { repointRepo } from '../projects/repoint';
import { isInstallPage } from '../setup/installPages';
import type { SetupCheckId, SetupReport } from '../../shared/setup';
import { noBotHandlers, type BotHandlers } from '../bots/botHandlers';
import {
  noProjectHandlers,
  type ProjectHandlers,
} from '../projects/projectHandlers';
import { connectionInUse } from '../projects/connectionInUse';
import {
  isInsideWorkspaces,
  taskFolderName,
  taskFolderPath,
  taskRepositoryFolderName,
} from '../projects/projectFolder';
import { taskFileOf } from '../docs/worktreeFiles';
import {
  type BriefRepository,
  briefRepositories,
  newRepoCommits,
} from '../projects/briefRepositories';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ENVIRONMENT_LABEL,
  ENVIRONMENTS,
  type Environment,
  type EnvironmentInfo,
  isGuarded,
  LEAK_IN_BRANCH,
  LEAK_UNCHECKED,
  type SecretScope,
  type SecretsStatus,
  type SecretView,
} from '../../shared/secrets';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { LeakWatch } from '../secrets/LeakWatch';
import type { RunHub, RunSpec } from '../secrets/RunHub';
import { branchLeaks } from '../secrets/leakScan';
import { discoveredMeasurements } from '../secrets/telemetry';
import { type ExpiryTimers, scheduleExpiry } from '../secrets/expiry';
import { DiscoveryHold, discoverSecrets } from '../secrets/discover';
import {
  cleanAll,
  cleanWorktree,
  computeStatus,
  holdingSources,
  storedNames,
  trackedIn,
} from '../secrets/status';
import {
  denyRulesFor,
  taskFolderCopyDenyRules,
  taskFolderCopyTargets,
  type CopyEntry,
  folderDenyRules,
  denyTargets,
  editDenyRulesFor,
  inWorktree,
} from '../secrets/deny';
import {
  buildImportPlan,
  importSecrets,
  importSources,
} from '../secrets/importPlan';
import {
  givenToFor,
  holdsSecrets as holdsSecretsFor,
  launchProfileArgs,
  launchProfileFor,
  secretsEnv,
  testCommandFor,
  withLaunchProfile,
} from '../secrets/inject';
import { SecretStore } from '../secrets/SecretStore';
import type { ItemDetails, ItemKey } from '../../shared/tracker';
import { isAgentKind } from '../../shared/terminalFailure';
import type {
  Events,
  Handlers,
  PendingUpdate,
  WhatsNew,
  GithubAuth,
} from '../../shared/ipc';
import {
  claudeContext,
  NO_REPO_TASK_MD_NOTE,
  renderBranch,
  renderTaskMd,
  TASK_MD_NOTE,
  taskSlug,
  withItemState,
} from '../../shared/naming';
import {
  BRAIN_AGENT,
  brainAgentDescription,
  brainAgentPrompt,
  CLAUDE_BRAIN_AGENT,
} from '../../shared/brainAgent';
import type { OpencodeBrainAgent } from '../attention/opencodePlugin';
import {
  claudeHasSessionsIn,
  claudeProjectsDir,
  claudeSessionExists,
  claudeSessionFile,
} from '../services/claudeSessions';
import { WorkspaceDetector } from '../workspaces/WorkspaceDetector';
import {
  matchRepository,
  notInProject,
  projectRepositories,
  rewriteBriefHead,
  UseFailed,
  UseRefused,
  useBaseRef,
  useRefusal,
  type ProjectRepositories,
  type UseTarget,
} from '../workspaces/useRepository';
import type {
  Connection,
  ConnectionInput,
  CreateTaskInput,
  DiscardChecks,
  DiscardedCleanup,
  DiscardWorkspaceCheck,
  FinishOptions,
  FinishRowResult,
  PendingCleanup,
  PullRequestRef,
  Repo,
  RepoOverrides,
  SetupEvent,
  SetupState,
  SetupStepDef,
  Task,
  TaskStatus,
  TaskSummary,
  SetupSummary,
  TaskView,
  TerminalDef,
  Workspace,
  WorkItemRef,
  WorkItemTypeMeta,
  WorkspaceAction,
  WorkspaceCheck,
} from '../../shared/types';
import { EnvironmentSchema } from '../../shared/types';
import { appliedStartSettings, startOf } from '../../shared/startSettings';
import type { StartSettings } from '../../shared/types';
import type { ProjectRepository } from '../../shared/proposedRepository';
import {
  buildSetupSummary,
  setupAgents,
  setupTabLabels,
} from '../../shared/setupSummary';
import type { PageState } from '../../shared/ipc';
import { isPageUnread, type PageSettingsRead } from '../projects/pageSettings';
import {
  configBaseOf,
  copyLists,
  PageSettingsUnread,
  type EffectiveConfig,
} from '../services/effectiveConfig';
import {
  agentRefusalOf,
  commandsFor as gatedCommands,
  refusesAgents,
  runnableOf,
  setupOf,
  setupWaitLineOf,
  setupWaitOf,
  setupWaits,
} from '../services/commandsFor';
import { fieldsWaiting } from '../../shared/commandsGate';
import {
  activeHome,
  activeWorkspaces,
  hasNoRepo,
  HOME_ID,
  isReopening,
  taskConnectionId,
  taskRepoIds,
  taskWorkspaces,
  workspaceById,
  type WorkspaceView,
  parseDocsTarget,
  UNSAVED_WORK,
} from '../../shared/workspaces';
import { plural } from '../../shared/text';
import { pathExists } from '../fsRetry';
import { folderPaths, isInside, samePath, toRel, worktreeRoot } from '../paths';
import type { BudgetService } from '../budget/BudgetService';
import {
  CostServerError,
  hello as costServerHello,
} from '../costServer/client';
import type { CostSender } from '../costServer/CostSender';
import type { CostServerStore } from '../costServer/CostServerStore';
import {
  createReaderHandlers,
  type ReaderHandlerDeps,
} from '../reader/readerHandlers';
import { type CostServerStatus, validServerUrl } from '../../shared/costServer';
import { HomeService } from '../home/HomeService';
import { TaskPulseService } from '../pulse/TaskPulseService';
import type { PulseSnapshot } from '../../shared/pulse';
import {
  openSprintItems,
  ReadingService,
  type ReadingWorkItem,
} from '../reading/ReadingService';
import { itemKey } from '../../shared/itemKey';
import {
  billableEurByTask,
  costConnectionOf,
  ledgerEurByTask,
  homeStats,
} from '../home/homeStats';
import { DocsWatcher } from '../docs/DocsWatcher';
import { GitDirWatcher } from '../review/GitDirWatcher';
import {
  AGENT_IDS,
  type AgentId,
  type AgentsDetected,
  apmTargetsOfList,
} from '../../shared/agents';
import { tabsWithAgent } from '../../shared/terminals';
import {
  detectAgents,
  opencodeModels,
  runProbe,
  type ProbeRunner,
} from '../services/agentDetector';
import { findGit } from '../services/gitBinary';
import type { SetupFake } from '../setup/fake';
import { refreshPath } from '../setup/refreshPath';
import { probeGit, type ProbeDeps } from '../setup/probes';
import { createSetupCheck } from '../setup/SetupCheck';
import { createSetupFixes, isSetupTerminal } from '../setup/SetupFixes';
import { inspectCopyEntries } from '../services/envFiles';
import {
  configDiffYaml,
  configFileFor,
  shellieDefaults,
} from '../services/ShellieConfig';
import { insideDir } from '../services/SetupRunner';
import { createEditorHandlers } from '../editors/editorHandlers';
import {
  detectEditors,
  scanProject,
  systemDetectDeps,
} from '../editors/editors';
import { EditorService } from '../editors/EditorService';
import { createReviewHandlers } from '../review/reviewHandlers';
import { ReviewService } from '../review/ReviewService';
import { ReviewStore } from '../review/ReviewStore';
import { createDocsHandlers } from '../docs/docsHandlers';
import { SessionDocs } from '../docs/sessionDocs';
import type { AttentionHub } from '../attention/AttentionHub';
import type { ActivityTracker } from '../time/ActivityTracker';
import { baselineKey, createTimeHandlers } from '../time/timeHandlers';
import { closestMeasure } from '../time/closestMeasure';
import type { TimeStore } from '../time/TimeStore';
import type { Command, Platform } from '../platform/Platform';
import { OFFICIAL_RATES_AS_OF } from '../pricing/officialRates';
import { nearestOfficial, priceBook } from '../pricing/priceBook';
import { unpricedModels } from '../ledger/unpriced';
import {
  costReport,
  reportCsv,
  requestsCsv,
  type ReportNames,
} from '../ledger/report';
import type { CostRecord } from '../../shared/ledger';
import type { RecordLookup } from '../ledger/LedgerService';
import { workItemsCsv, type WorkItemTask } from '../ledger/workItemsCsv';
import type { CostReportQuery } from '../../shared/costReport';
import { repoNameOnGithub } from '../ledger/attribute';
import { workItemTasks } from '../ledger/workItemTasks';
import { AdoClient, AdoError } from '../services/AdoClient';
import { TrackerError } from '../trackers/TrackerError';
import { createGithubReposOf } from '../trackers/github/reposOf';
import { githubRepos } from '../trackers/github/repos';
import { connectProbe } from '../github/connectProbe';
import type { ConnectSignIn } from '../github/connectSignIn';
import { readApmYmlTargets } from '../services/apmYml';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';
import {
  TokenUnavailableError,
  type ConnectionStore,
} from '../services/ConnectionStore';
import {
  orgKeyOf,
  prAvailability,
  prDescription,
  prTitle,
  PR_DESCRIPTION_MAX,
  targetBranch,
} from '../services/azureRepos';
import { GitAuthError, type GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import { inspectRepo } from '../services/repoInspect';
import {
  planSteps,
  resumeSteps,
  type ExtraRestore,
  type SetupPlan,
  type SetupRunner,
} from '../services/SetupRunner';
import type { TaskStore } from '../services/TaskStore';
import type { TerminalManager } from '../services/TerminalManager';
import { planStartUpdate } from '../services/workItemStart';
import type { CopilotFileTailer } from '../usage/CopilotFileTailer';
import { usageCsv } from '../usage/csv';
import type { SettingsStore } from '../usage/SettingsStore';
import { NoopTelemetry, type Telemetry } from '../telemetry/AppInsightsClient';
import { changedKeys } from '../telemetry/helpers';
import { telemetryEnv } from '../usage/telemetryEnv';
import {
  claudeResult,
  programMissing,
  prOpencodeArgs,
  prOpencodeEnv,
  PR_STYLE_FILE,
  PR_SUMMARY_ENV,
  PR_SUMMARY_TIMEOUT_MS,
  prSummaryFlags,
  prSummaryPrompt,
  runWithInput,
  tidySummary,
} from '../services/prSummary';
import type { UsageReceiver } from '../usage/UsageReceiver';
import type { UsageStore } from '../usage/UsageStore';
import type { ColorScheme, ThemeChoice } from '../../shared/theme';
import { colorFgBg } from '../services/claudeTheme';
import type { TerminalFailures } from '../services/TerminalFailures';
import {
  removeTaskFolder,
  removeWorkspace,
  WorktreeCleanup,
} from '../services/worktreeCleanup';
import { dayKey } from '../../shared/time';
import { errorMessage } from '../../shared/errors';
import type { createBrainTerminals } from '../brain/brainTerminal';
import { BrainStore } from '../brain/BrainStore';
import { anyAzureEnvironments } from '../brain/azure/config';
import { BrainHomeStore } from '../brain/share/BrainHomeStore';
import type { MarkerReads } from '../brain/share/folder/markers';
import type { RepoSignInDeps } from '../brain/share/repoSignIn';
import {
  createBrainHandlers,
  type BrainHandlerDeps,
  type BrainRunner,
} from '../brain/brainHandlers';
import { createRasterizer } from '../brain/convert/raster';
import { mirrorAuthFor } from '../brain/wikiAccess';
import {
  appendBrainContext,
  appendLog,
  connectionProject,
  contextBrain,
  taskBrainOf,
  connectionIsGithub,
  withoutContext,
  closeLine,
} from '../brain/context';
import { sessionDigest, type Turn } from '../brain/sessionDigest';
import { readShelliePages } from '../brain/project/pages';
import { taskRepositoriesSection } from '../brain/project/taskRepositories';
import {
  lastAgentTurnAt as lastClaudeTurnAt,
  readClaudeTurns,
} from '../sessions/claudeTranscript';
import {
  claudeSessionTurns as claudeTaskTurns,
  opencodeSessionTurns as opencodeTaskTurns,
} from '../sessions/taskSessions';
import { claudeSessionIds } from '../sessions/taskTabs';
import { claudeBrainUse } from '../brain/taskUse';
import { useTokens } from '../../shared/brainUse';
import { askTab } from '../prDraft/askTab';
import {
  pickSendTab,
  pickTab,
  tabVerdict,
  type TabCandidate,
} from '../prDraft/pickTab';
import { sendAnswer } from '../brain/sendAnswer';
import {
  PrDrafts,
  type HeadlessResult,
  type PickResult,
} from '../prDraft/PrDrafts';
import { opencodeResultWithSession } from '../brain/opencodeResult';
import type { TabActivity } from '../attention/TabActivity';
import { prRequestLine, prRequestText } from '../prDraft/protocol';
import { addSource } from '../brain/sources';
import {
  opencodeModelArg,
  type Brain,
  type BrainJobKind,
  type RefreshResult,
} from '../../shared/brain';
import { limiter, withTimeout } from '../async';
import { dreamPrDescription, dreamPrTitle } from '../../shared/dreams';
import {
  dreamRefusal,
  noDreams,
  type DreamApi,
  type DreamSent,
  type DreamToSend,
} from '../dreams/dreamHandlers';
import { throttleByKey } from './throttleByKey';
import {
  deletesFolder,
  removalCheck,
  removalRefusal,
  removalFiles,
  removalSeenRefusal,
  removeLocalFiles,
  removeWorktreeFolder,
  type RemovalDeps,
} from '../projects/repoRemoval';
import { entryParts } from '../copyEntry';
import { localFilesOf, rootOf } from '../projects/localFiles';
import { ShownWork } from '../projects/workAtRisk';

export type Services = {
  /** The repositories of a GitHub project with their names on GitHub; main shares its one reader (absent in tests). */
  githubReposOf?: (
    connectionId: string,
  ) => Promise<{ repoId: string; name: string }[]>;
  /** The `dream:*` handlers and what `tasks:create` asks about a task from a dream (main); absent in most tests. */
  dreams?: DreamApi;
  /** The `bot:*` channels; absent in tests that do not care: every call fails. */
  bots?: BotHandlers;
  /** The `project:*` channels (the fetch queue); absent in tests that do not care: every call fails. */
  projects?: ProjectHandlers;
  /**
   * A connection was removed (`connection`), or one of its brains deleted (`brain`): main drops its project's
   * repository fetches (`FetchQueue.forget`) when it has no brain left.
   */
  projectGone?: (connectionId: string, why: 'connection' | 'brain') => void;
  /**
   * The data folder (main: userData), where `<root>/workspaces` holds the repositories Shellie fetched: removing one
   * of them deletes its folder. Absent in tests that do not care: every removal only forgets.
   */
  dataRoot?: string;
  /**
   * `<dataRoot>/workspaces/<project>`, the connection's project folder, made on disk (main: `FetchQueue.projectFolder`);
   * null when the connection is gone. Absent: new tasks keep the layout from before task folders.
   */
  projectFolder?: (connectionId: string) => Promise<string | null>;
  /** The path `projectFolder` would give, writing nothing (main: `FetchQueue.projectFolderPath`); for previews. */
  projectFolderPath?: (connectionId: string) => Promise<string | null>;
  /**
   * Why something else that runs git in a repository uses it now (main: a bot's run of its project), else null: a
   * removal of Shellie's copy and "Let Shellie keep it" are refused meanwhile.
   */
  repoBusy?: (repo: Repo) => string | null;
  /** The identity the project's repository page gives a repository ("Use another folder" checks a new folder with it). */
  repoPageIdentity?: (repo: Repo) => Promise<string | null>;
  /** Each list `agents:opencodeModels` read (null when it could not): main shares it with dreams' model list. */
  opencodeModelsRead?: (models: string[] | null) => void;
  /** The brain's own Claude terminal (main); absent in most tests. */
  brainTerminals?: ReturnType<typeof createBrainTerminals>;
  /**
   * The brains (main: `<userData>/brains.json`), their job queue and today's ledger total per brain; absent in
   * tests, where an empty store under usageDir stands in and jobs cannot be queued.
   */
  brain?: {
    store: BrainStore;
    home: BrainHomeStore;
    /** How git signs in to a brain's repo on GitHub or another host; absent: only as the machine's git does. */
    signIn?: RepoSignInDeps;
    github?: BrainHandlerDeps['github'];
    runner: BrainRunner;
    ledgerToday: (brainId: string) => { tokens: number; costEur: number };
    userData: string;
    installId?: string;
    sync?: BrainHandlerDeps['sync'];
    /** A brain's scratch folder, the same one the syncer gets; absent: sharing through a Teams folder is not set up. */
    workDir?: (brainId: string) => string;
    /** The syncer's reader of Teams folders' markers; with `workDir`. */
    markers?: MarkerReads;
    asks?: BrainHandlerDeps['asks'];
    askThreads?: BrainHandlerDeps['askThreads'];
    takePendingJoin?: BrainHandlerDeps['takePendingJoin'];
    azure?: BrainHandlerDeps['azure'];
    runs?: BrainHandlerDeps['runs'];
    runLog?: BrainHandlerDeps['runLog'];
    ontology?: BrainHandlerDeps['ontology'];
    /** Hands a joined project's repositories to the fetch queue (`FetchQueue.fetch`); absent: a join sets up no project. */
    projectFetch?: NonNullable<BrainHandlerDeps['projectJoin']>['fetch'];
    /** Main's cached remote reads of registered folders (`RemoteCache`); absent: each read runs git. */
    remoteUrl?: BrainHandlerDeps['remoteUrl'];
  };
  /** What needs the developer's attention (main); absent in tests. */
  attention?: Pick<AttentionHub, 'setView' | 'snapshot'> &
    Partial<Pick<AttentionHub, 'muteNextDone' | 'unmute'>>;
  /** Terminal ids whose agent last said it is working (main); absent in tests. */
  working?: () => string[];
  /**
   * Extra env per terminal (main: the attention URL and token, OpenCode's plugin, and for agent tabs the task's
   * `shellie run` link). `runNames`: the names agents are told about, only when the repo has a stored secret. `denyPaths`: the untracked
   * secret files an agent tab must not read (relative to its folder, absolute for another repo's worktree).
   * `brainDir`: the task's brain folder an OpenCode tab may read (when the brain gives tasks read access), with
   * `worktrees`: the tab's folder as given and real, which OpenCode's edit rules are relative to.
   * `context`: for an OpenCode tab, the start context Claude gets as its system prompt (the task, `.shellie/task.md`,
   * the `shellie run` names and the brain), which main gives OpenCode as an instructions file.
   */
  terminalEnv?: (
    def: TerminalDef,
    ctx: {
      taskId: string;
      runNames?: string[];
      denyPaths?: string[];
      brainDir?: string;
      worktrees?: string[];
      /** This OpenCode start leaves the project's own config out. */
      withoutProjectConfig?: boolean;
      /** A task-folder task's folders: those its agents may read, and those they may not edit. */
      folders?: { read: string[]; denyEdit: string[]; denyRead: string[] };
      context?: string;
      /** The brain agent an OpenCode tab gets in its config (opencodeConfigContent). */
      brainAgent?: OpencodeBrainAgent;
    },
  ) => Record<string, string>;
  /** `shellie run` for agents (main); handlers give it the task's tabs, config and leak watch. Absent in most tests. */
  runs?: Pick<
    RunHub,
    'attach' | 'names' | 'data' | 'exit' | 'tabGone' | 'pendingRuns' | 'approve'
  >;
  store: TaskStore;
  git: GitClient;
  platform: Platform;
  repos: RepoRegistry;
  connections: ConnectionStore;
  secrets: SecretStore;
  trackers: TrackerRegistry;
  /** The GitHub connect screen's sign-in (device flow); absent in a build without the app's id, and in tests. */
  githubConnect?: ConnectSignIn;
  /** The fetch GitHub connect calls use; defaults to the global one (tests pass a stand-in). */
  githubFetch?: typeof fetch;
  openExternal: (url: string) => Promise<void>;
  /** Shows a file in Finder or Explorer (main uses shell.showItemInFolder). */
  revealFile?: (absPath: string) => void;
  /** Opens a folder in Explorer or Finder; resolves to an error message, empty on success (shell.openPath). */
  openPath?: (absPath: string) => Promise<string>;
  /** Serves an HTML file in a Shellie tab (main: HtmlViews.grant); absent in tests, where opening one fails. */
  grantView?: (realFile: string) => string;
  /** Owned by main so it can stop on quit; handlers create their own when absent (tests). */
  docsWatcher?: DocsWatcher;
  /** Watches worktrees' git dirs for the Changes page; owned by main so it stops on quit. */
  gitDirWatcher?: GitDirWatcher;
  /** Where `review/<taskId>.json` files live (main: `<userData>/review`); defaults to `<usageDir>/review`. */
  reviewDir?: string;
  terminals: TerminalManager;
  runner: SetupRunner;
  /** `.shellie.yml` with the repo's overrides on top (`loadEffectiveConfig`); `lenient` reports a broken file instead of throwing. */
  loadConfig: (
    repoPath: string,
    opts?: { lenient?: boolean },
  ) => Promise<EffectiveConfig>;
  /** The settings on a repository's page in its project (`pageSettingsOf`); absent: none has any. */
  pageSettings?: (repo: Repo) => Promise<PageSettingsRead>;
  pickFolder: () => Promise<string | null>;
  /** A file dialog opened at `defaultPath`; null when cancelled. */
  pickFile: (defaultPath: string) => Promise<string | null>;
  /** A save dialog for `name` (in Downloads), writing `text`; the path, or null when cancelled. Absent in tests. */
  saveFile?: (name: string, text: string) => Promise<string | null>;
  /** Shows a saved file in Finder or Explorer. */
  showInFolder?: (path: string) => void;
  launch: (cmd: Command) => Promise<void>;
  /** Runs an agent probe with a timeout; defaults to `execFile` (tests inject a fake). */
  runProbe?: ProbeRunner;
  /** Dev hand checks of setup fixes (`SHELLIE_SETUP_FAKE`): stand-ins instead of installs; absent or null: real fixes. */
  setupFake?: SetupFake | null;
  /** The setup fix runner; built here when absent (tests pass a stub). */
  setupFixes?: Pick<
    ReturnType<typeof createSetupFixes>,
    | 'fixes'
    | 'run'
    | 'stop'
    | 'kill'
    | 'identity'
    | 'status'
    | 'clear'
    | 'forgetInstallers'
  >;
  /** Editor detection and launch; handlers build one from platform, settings and launch when absent (tests). */
  editors?: EditorService;
  broadcast: <K extends keyof Events>(event: K, payload: Events[K]) => void;
  usage: UsageStore;
  /** Measured active and agent time per task. */
  time: TimeStore;
  /** Counts active time for the task on screen (main); absent in tests. */
  tracker?: Pick<ActivityTracker, 'setTask' | 'flush'>;
  /** Sees what is typed into a terminal (main estimates OpenCode agent time from it). */
  onTerminalInput?: (id: string, data: string) => void;
  settings: SettingsStore;
  /** The colour scheme on screen (main: nativeTheme); absent in tests, where terminals get no COLORFGBG. */
  colorScheme?: () => ColorScheme;
  /**
   * The settings file Claude Code tabs pass with --settings to pick a theme that suits the scheme on screen
   * (main: claudeTheme.ts), null to leave the user's theme; absent in tests. `deny`: Claude Code permission rules
   * for the task's untracked secret files (and, in a task folder, the folders it may not edit), merged into the
   * same file. `additionalDirectories`: the folders a task-folder task's agents may read (never on the command
   * line, for Windows' command line length).
   */
  claudeThemeSettings?: (o: {
    deny?: string[];
    additionalDirectories?: string[];
  }) => string | null;
  /**
   * The plugin folder that gives a Claude Code tab the brain agent of this brain (`--plugin-dir`); null when it
   * could not be written. Absent in most tests: the tab then starts without the agent.
   */
  brainAgentPlugin?: (brain: Brain) => string | null;
  /** A Claude Code tab was started (or resumed) with the theme claudeThemeSettings gave. */
  claudeSpawned?: (terminalId: string) => void;
  /** A Claude Code or OpenCode tab was started (or resumed): its activity starts clean (TabActivity). */
  agentSpawned?: (terminalId: string) => void;
  /** What each agent tab is doing, so the PR draft can tell whether typing into one is safe; absent in tests that don't care. */
  tabActivity?: Pick<TabActivity, 'view' | 'onState'>;
  /** Explains and logs agent tabs that fail to start (#109); absent in tests that don't care. */
  terminalFailures?: Pick<TerminalFailures, 'get' | 'clear' | 'spawnFailed'>;
  /** Sets nativeTheme.themeSource (main); absent in tests that don't care. */
  applyTheme?: (theme: ThemeChoice) => void;
  appVersion: string;
  /** Windows OS build number (e.g. 22631), null elsewhere. */
  windowsBuild?: number | null;
  receiver: Pick<UsageReceiver, 'start' | 'status'>;
  copilot: Pick<CopilotFileTailer, 'stats' | 'poll'>;
  usageDir: string;
  /** Home's snapshot builder; handlers build one in usageDir when absent (tests). */
  home?: HomeService;
  pulse?: TaskPulseService;
  /** Told once with how to ask when the pulse last refreshed (for the focus check in main). */
  pulseReady?: (
    lastRefreshAt: () => number | null,
    snapshot: () => Promise<PulseSnapshot>,
  ) => void;
  /** Told once with the setup check's last report and its one-line probe (the project reports read them). */
  setupReady?: (check: {
    cached: () => SetupReport | null;
    recheck: (id: SetupCheckId) => Promise<SetupReport>;
  }) => void;
  /** A repository was left out of a brain's project on this computer, or proposed again. */
  projectLeftOut?: (brainId: string) => void;
  /** Told when the pulse snapshot changed (a pull request completed, say). */
  pulseChanged?: () => void;
  budget?: BudgetService;
  /** The ledger's records, for the prices it lacks; absent in tests that don't care. */
  ledgerRecords?: () => Iterable<CostRecord>;
  /** A record's session and task for the cost report (`LedgerService.lookup`), a new one per report. */
  ledgerLookup?: () => RecordLookup;
  /** A dream (`dreamKey`: its repo's name and its id) → the name of the task made from it, for the cost report; a dream without one shows its id alone. */
  dreamNames?: () => Record<string, string>;
  /** Resolves once the ledger has loaded its stored records (readers wait for it after a launch). */
  ledgerReady?: () => Promise<void>;
  /** Settings › Cost server: the saved connection and the background sender; absent in tests that don't care. */
  costServer?: {
    store: Pick<CostServerStore, 'get' | 'set' | 'clear' | 'setBudgets'>;
    sender: Pick<CostSender, 'onConnected' | 'onDisconnected' | 'status'>;
    /** Defaults to the real client's `hello`. */
    hello?: typeof costServerHello;
    /** A fresh ledger pass, so stored records carry the saved email before the sender starts over. */
    ledgerPass?: () => Promise<void>;
  };
  /** Settings › User › Phone: the phone reading site's connection and push; absent in tests that don't care. */
  reader?: ReaderHandlerDeps;
  /**
   * Registers the retry of finished tasks' leftover worktree folders (#115): main runs it shortly after launch and
   * every few minutes; tests capture it.
   */
  onCleanupRetry?: (retryAll: () => Promise<void>) => void;
  /**
   * Hands out the reading list's work links and its "this brain changed": main gives the first to the phone's push
   * and calls the second when a brain's files change; tests capture them.
   */
  onReading?: (
    reading: Pick<ReadingService, 'forPhone' | 'brainChanged'>,
  ) => void;
  /** How long Finish waits after closing terminals so the last telemetry batch arrives (main 2500, tests 0). */
  finishFlushMs: number;
  /** App telemetry (usage, errors, timings); see docs/telemetry.md. Defaults to sending nothing. */
  telemetry?: Telemetry;
  /** Adds values telemetry must scrub from now on, such as the project and repo of a remote. */
  rememberSensitive?: (values: string[]) => void;
  /** Whether Claude Code saved a session with this id (default: looks in ~/.claude/projects). */
  claudeSessionExists?: (sessionId: string) => boolean;
  /** What was said in the top-level OpenCode sessions in `dirs` since `since` (epoch ms), oldest first (main); none when absent. */
  opencodeSessionTexts?: (dirs: readonly string[], since: number) => Turn[][];
  /** The OpenCode session in `dirs` updated last, created since `since` (main); none when absent. */
  opencodeLatestSession?: (
    dirs: readonly string[],
    since: number,
  ) => { id: string; updatedAt: number } | null;
  /** One OpenCode session's turns from `since` (epoch ms) on (main); none when absent. */
  opencodeTurnsSince?: (sessionId: string, since: number) => Turn[];
  /** Where Claude Code saved a session id's transcript (default: looks in ~/.claude/projects). */
  claudeSessionFile?: (sessionId: string) => string | null;
  /** Runs a command with stdin and a time limit (default: runWithInput); tests stub Claude Code's print mode. */
  runAgent?: (
    cmd: Command,
    o: {
      cwd: string;
      input: string;
      timeoutMs: number;
      env?: Record<string, string>;
      signal?: AbortSignal;
    },
  ) => Promise<string>;
  /** Whether Claude Code saved any session for this folder (default: looks in ~/.claude/projects). */
  claudeHasSessionsIn?: (cwd: string) => boolean;
  /** Finds and joins other repos' worktrees of a task; handlers build one from these services when absent (tests). */
  workspaces?: WorkspaceDetector;
  /** The clock for Production bounds (default Date.now). */
  now?: () => number;
  /** Checks Production bounds every 30 s and on resume (main: setInterval, powerMonitor); absent: no expiry. */
  expiryTimers?: ExpiryTimers;
  /** Stops the task's `shellie run` processes (RunHub.stopForTask) when Production ends or at Finish; `reason` is what the agent reads. */
  stopRuns?: (taskId: string, reason?: string) => void;
  /** Marks the coming quit as an update restart (terminals are kept running, not stopped), or takes the mark back. */
  markUpdateRestart?: (on: boolean) => void;
  /** Windows auto-update: the downloaded update and how to apply it. Absent in dev, on macOS and in tests. */
  update?: {
    pending(): PendingUpdate | null;
    /** Quits and starts the update; false when none is downloaded. */
    install(): boolean;
    /** macOS packaged build outside /Applications (it cannot update from there). */
    needsMove(): boolean;
    /** Moves the app to /Applications; false on refusal or error. */
    moveToApplications(): boolean;
  };
  /** Home's What's new card after an update (#126). Absent in dev and in tests. */
  whatsNew?: { get(): Promise<WhatsNew | null> };
};

/**
 * The key of a task's work item: its own project is the place. Azure DevOps falls back to the connection's
 * project; a GitHub issue without a repository has no place to look in.
 */
export const itemKeyOf = (
  task: Task,
  connection: Pick<Connection, 'provider' | 'project'>,
): ItemKey => {
  const own = task.workItem!.project;
  if (connection.provider === 'github' && !own)
    throw new TrackerError(
      'http',
      "This task's issue has no repository. Pick the issue again.",
    );
  return { place: own ?? connection.project, id: Number(task.workItem!.id) };
};

/** `itemKeyOf`, or null for a task whose item has no place (a GitHub issue typed by hand). */
const closesKey = (
  task: Task,
  connection: Pick<Connection, 'provider' | 'project'>,
): ItemKey | null => {
  try {
    return itemKeyOf(task, connection);
  } catch (e) {
    if (e instanceof TrackerError) return null;
    throw e;
  }
};

/** The task's open periods with a new one starting now (reopen). A task from before time tracking keeps creation to finish as its first. */
function withOpenPeriod(task: Task): Task['openPeriods'] {
  const now = new Date().toISOString();
  const before =
    task.openPeriods.length === 0
      ? [{ start: task.createdAt, end: task.finishedAt ?? now }]
      : withPeriodClosed(task, now);
  return [...before, { start: now, end: null }];
}

/** The task's open periods with the last one ended at `end`, when it is still open. */
function withPeriodClosed(task: Task, end: string): Task['openPeriods'] {
  return task.openPeriods.map((p, i, all) =>
    i === all.length - 1 && p.end === null ? { ...p, end } : p,
  );
}

/** After a crash, tasks cannot still be mid-setup or mid-finish. Returns how many were changed. */
export async function recoverInterruptedTasks(
  store: TaskStore,
): Promise<number> {
  let changed = 0;
  await store.update((s) => {
    for (const t of s.tasks) {
      if (t.status === 'setting-up') {
        t.status = 'setup-failed';
        changed++;
      } else if (t.status === 'finishing') {
        t.status = 'ready';
        changed++;
      }
    }
  });
  return changed;
}

/** Finish refused a push: the branch adds a stored value. Names neither the value nor the secret. */
class LeakError extends Error {
  /** `found`: the branch adds a stored value; `unchecked`: Shellie could not look, so it does not push either. */
  constructor(readonly kind: 'found' | 'unchecked') {
    super(`${kind === 'found' ? LEAK_IN_BRANCH : LEAK_UNCHECKED}; not pushed`);
    this.name = 'LeakError';
  }
}

/** Base branch names that identify no one; scrubbing them would also blank words like `main` in stack traces. */
const COMMON_BASES = new Set(['main', 'master', 'develop', 'dev', 'trunk']);

/** Why Finish opens no PR when the task's base branch is gone from origin. */
const targetGone = (target: string) =>
  `target branch ${target} no longer exists on origin; pick another base branch`;

/** Azure DevOps's 400 for a PR whose source or target branch it cannot find. */
const isBranchGone = (e: unknown): e is AdoError =>
  e instanceof AdoError &&
  e.status === 400 &&
  /branch no longer exists/i.test(e.message);

/** The `pr.failed` properties: a tracker error's kind and HTTP status, and for Azure DevOps its TF code; else `git`. */
function prFailedProps(e: unknown): Record<string, string | number> {
  if (!(e instanceof TrackerError)) return { kind: 'git' };
  if (!(e instanceof AdoError))
    return {
      kind: e.kind,
      ...(e.status !== undefined ? { status: e.status } : {}),
    };
  // A rewritten message keeps Azure DevOps's own error as its cause.
  const raw = e.cause instanceof Error ? e.cause.message : e.message;
  const code = /\bTF\d+\b/.exec(raw)?.[0];
  return {
    kind: e.kind,
    ...(e.status !== undefined ? { status: e.status } : {}),
    ...(code ? { code } : {}),
  };
}

/** Keys (repo:branch, repo:worktree) of tasks being created right now, across handler bundles. */
const creating = new Set<string>();

/** What Settings › Cost server says when `hello` fails. */
const COST_SERVER_ERRORS: Record<CostServerError['kind'], string> = {
  network: "Can't reach the server.",
  auth: 'The server refused the key.',
  rejected: "That address isn't a Shellie cost server.",
  server: 'The server had a problem. Try again later.',
};

/** Clears connection links that point at connections which no longer exist. Returns how many were cleared. */
export async function pruneDanglingConnectionLinks(
  repos: RepoRegistry,
  connections: ConnectionStore,
): Promise<number> {
  const valid = new Set(connections.list().map((c) => c.id));
  let cleared = 0;
  for (const r of repos.list()) {
    if (r.connectionId !== null && !valid.has(r.connectionId)) {
      await repos.setConnection(r.id, null);
      cleared++;
    }
  }
  return cleared;
}

const NO_ORGANIZATION =
  'Azure DevOps has no organization with that name. Check the organization URL.';

export function createHandlers(s: Services): Handlers {
  const tel = s.telemetry ?? NoopTelemetry;
  const dreams = s.dreams ?? noDreams();
  /** The repositories of a GitHub project with their names on GitHub, read from their remotes. */
  const githubReposOf =
    s.githubReposOf ??
    createGithubReposOf({
      repos: () => s.repos.list(),
      connection: (id) => s.connections.find(id) ?? undefined,
      remoteUrl: (p) => s.git.remoteUrl(p, 'origin'),
    });
  let agentsCache: AgentsDetected | null = null;
  /** One detection for `agents:detect` and the setup check, so a setup install shows up for every reader. */
  const detectAgentsNow = async () => {
    const result = await detectAgents(s.platform, s.runProbe ?? runProbe);
    agentsCache = result;
    tel.event('agents.detected', {
      claude: result.agents.claude.found,
      copilot: result.agents.copilot.found,
      opencode: result.agents.opencode.found,
    });
    return result;
  };
  /** The detection that runs now: screens that ask meanwhile join it (three processes each, slow on Windows). */
  let agentsRun: Promise<AgentsDetected> | null = null;
  const detectAgentsCached = async (force: boolean) => {
    if (!force && agentsCache) return agentsCache;
    if (!force && agentsRun) return agentsRun;
    // A forced one never joins: the agent may have been installed after the running one looked.
    const run = detectAgentsNow().finally(() => {
      if (agentsRun === run) agentsRun = null;
    });
    agentsRun = run;
    return run;
  };
  /** The `opencode models` list, shared while it runs; dropped again when it gave none, so the next call retries. */
  let opencodeModelsRun: Promise<string[] | null> | null = null;
  const sessionExists = s.claudeSessionExists ?? claudeSessionExists;
  const hasSessionsIn = s.claudeHasSessionsIn ?? claudeHasSessionsIn;
  // Looked up on each call, not once: tests swap these services after the handlers are made.
  const sessionFile = (id: string) =>
    (s.claudeSessionFile ?? claudeSessionFile)(id);
  /** The saved transcripts of the task's Claude Code sessions, open and closed tabs. */
  const claudeSessionFilesOf = (task: Task): string[] =>
    claudeSessionIds(task).flatMap((id) => {
      const file = sessionFile(id);
      return file ? [file] : [];
    });
  const runAgent: NonNullable<Services['runAgent']> = (cmd, o) =>
    (s.runAgent ?? runWithInput)(cmd, o);
  const openPath = (absPath: string) =>
    s.openPath?.(absPath) ?? Promise.resolve('');
  const revealFile = (absPath: string) => s.revealFile?.(absPath);
  const grantView = (realFile: string) => {
    if (!s.grantView) throw new Error('HTML files cannot be shown here');
    return s.grantView(realFile);
  };
  /** Opens a folder in Explorer or Finder; what shell.openPath reports is thrown. */
  const openFolder = async (absPath: string) => {
    const error = await openPath(absPath);
    if (error) throw new Error(error);
  };
  const connectionsChanged = () =>
    s.broadcast('connections:changed', s.connections.list());
  const discovery = new DiscoveryHold();
  const statusRuns = new Map<string, Promise<SecretsStatus>>();
  /**
   * The repository's config with setup, run and apm as they may run on this computer (the commands gate): every
   * reader that runs them takes them from here, never from `loadConfig` alone.
   */
  const commandsFor = (repo: Repo, opts?: { lenient?: boolean }) =>
    gatedCommands(
      repo,
      {
        loadConfig: (p, o) => s.loadConfig(p, o),
        accept: (id, commands) => s.repos.acceptUnchanged(id, commands),
        autoAccepted: () => tel.event('commands.accepted', { source: 'auto' }),
      },
      opts,
    );
  /**
   * A repository's `copy:` list; rejects with a sentence when its settings in the project cannot be read and no
   * page list was stored before.
   */
  const copyOf = copyLists(
    (p, o) => s.loadConfig(p, o),
    () => s.repos.list(),
  );
  /** The same for what is only shown: none when they cannot be read (the settings themselves say why). */
  const shownCopyOf = (repoPath: string) =>
    copyOf(repoPath).catch(() => [] as string[]);
  /** Whether a repository's settings are in its project; `folder` for one that is not added yet. */
  const pageStateOf = async (
    of: { repo: Repo } | { folder: string; connectionId: string | null },
  ): Promise<PageState> => {
    const repo: Repo =
      'repo' in of
        ? of.repo
        : {
            id: `folder:${of.folder}`,
            name: path.basename(of.folder),
            path: of.folder,
            baseBranch: '',
            connectionId: of.connectionId,
            configFound: false,
            discovered: false,
            managed: false,
            overrides: {},
          };
    const read = (await s.pageSettings?.(repo)) ?? null;
    if (read === null) return { state: 'none' };
    return isPageUnread(read)
      ? { state: 'unreadable', reason: read.unreadable }
      : { state: 'settings', base: read.baseBranch ?? null };
  };
  /** `repos:pageStates` reads each repository's remote: a few at a time. */
  const pageStatesAtOnce = limiter(REMOTE_READS_AT_ONCE);
  /** Open (not done) tasks' worktrees of a repo that still exist, with the task id. */
  const openWorktrees = (repoId: string) =>
    s.store.state.tasks
      .filter((t) => t.status !== 'done')
      .flatMap((t) =>
        activeWorkspaces(t)
          .filter((w) => w.repoId === repoId && existsSync(w.worktreePath))
          .map((w) => ({ taskId: t.id, worktreePath: w.worktreePath })),
      );
  const now = s.now ?? Date.now;
  /** The environment a new task gets from its repo: Development or Test, whatever the secrets file says. */
  const repoDefaultOf = (repoId: string): Environment => {
    const env = s.secrets.repoDefault(repoId);
    return isGuarded(env) ? 'development' : env;
  };
  /** When Production started now ends (the productionMinutes setting). */
  const productionUntil = () =>
    new Date(
      now() + s.settings.get().secrets.productionMinutes * 60_000,
    ).toISOString();
  const reposChanged = () => s.broadcast('repos:changed', s.repos.list());
  /** What a repository's removal reads: its tasks, the open terminals' folders, git. */
  const removalDeps = (): RemovalDeps => ({
    root: s.dataRoot ?? '',
    git: s.git,
    tasks: () => s.store.state.tasks,
    terminalCwds: () => s.terminals.cwds(),
    busy: (repo) => s.repoBusy?.(repo) ?? null,
    copySources: copyOf,
  });
  /** What the removal questions showed, so a confirm is compared with the folder as it is then. */
  const shownRemovals = new ShownWork();

  const discoverDeps = {
    git: s.git,
    userSecretsDir: (id: string) => s.platform.userSecretsDir(id),
  };
  /** The secret files and values in a folder (a repo's main checkout or a worktree). */
  const discover = (folder: string) => discoverSecrets(folder, discoverDeps);
  /** Discovers a repo's secrets and holds them (names and values stay in main) for the import step. */
  const discoverAndHold = async (repoId: string) => {
    const r = await discover(s.repos.get(repoId).path);
    tel.event(
      'secrets.discovered',
      undefined,
      discoveredMeasurements(r.found, r.skipped),
    );
    return {
      held: discovery.hold(repoId, r.found, r.skipped),
      skipped: r.skipped,
    };
  };
  /** The values found in files git tracks in the repo's main checkout (leak watch does not alert on them). */
  const trackedValues = async (repoId: string) => {
    const r = await discover(s.repos.get(repoId).path);
    return new Set(r.found.filter((f) => f.tracked).map((f) => f.value));
  };
  const leakWatch = new LeakWatch({
    values: (repoIds) => s.secrets.allValues(repoIds),
    tracked: trackedValues,
    repoIdsOf: (taskId) => {
      const t = s.store.state.tasks.find((x) => x.id === taskId);
      return t ? taskRepoIds(t) : null;
    },
    onLeak: (id, state) => s.broadcast('terminal:leak', { id, ...state }),
    detected: (environment, paused) =>
      tel.event('secrets.leakDetected', {
        where: 'agent',
        environment,
        paused,
      }),
  });
  s.terminals.setOutputFilter((o, data, carry, final) =>
    leakWatch.filter(o, data, carry, final),
  );
  /** A `shellie run` tab's extra arguments (passed as arguments, never in its command line); not stored. */
  const runArgs = new Map<string, string[]>();
  /** Task and environment pairs whose leak in Changes was reported (telemetry), so a refresh does not repeat it. */
  const diffLeaksReported = new Set<string>();
  /** Matchers of every stored value per set of repos, for the Changes flags; dropped when secrets change. */
  const diffMatchers = new Map<string, LeakMatcher>();
  const diffMatcher = (task: Task) => {
    const ids = taskRepoIds(task);
    const key = ids.join('\0');
    let m = diffMatchers.get(key);
    if (!m) {
      m = LeakMatcher.from(s.secrets.allValues(ids));
      diffMatchers.set(key, m);
    }
    return m;
  };
  const secretsChanged = () => {
    leakWatch.invalidate();
    diffMatchers.clear();
    // A status being computed now may predate the change: the next call starts again.
    statusRuns.clear();
    s.broadcast('secrets:changed', null);
  };

  /**
   * Before a push: refuses when any commit it would send (`base..HEAD`) adds a stored value of any environment, and
   * when the branch cannot be checked (no base, git failing), unless Finish confirmed the push for this workspace.
   */
  const assertNoLeak = async (
    task: Task,
    w: { worktreePath: string; baseRef: string; baseSha: string | null },
    confirmed: boolean | undefined,
  ) => {
    if (confirmed) return;
    const values = s.secrets.allValues(taskRepoIds(task));
    if (values.length === 0) return;
    const matcher = LeakMatcher.from(values);
    if (matcher.empty) return;
    const base = await s.git.resolveBase(w.worktreePath, w).catch(() => null);
    if (!base) throw new LeakError('unchecked');
    let leak: Environment | null;
    try {
      leak = await branchLeaks(w.worktreePath, base, matcher);
    } catch {
      // Never with the error: git's output could hold the lines it was reading.
      throw new LeakError('unchecked');
    }
    if (leak !== null) {
      tel.event('secrets.leakDetected', { where: 'push', environment: leak });
      throw new LeakError('found');
    }
  };

  /** Work item types per connection, with icons, for the session. A failed load is not kept, so the next call retries. */
  const typesCache = new Map<string, Promise<WorkItemTypeMeta[]>>();
  /** The types already fetched, by connection: a new task's summary names the real In Progress state from them. */
  const typesKnown = new Map<string, WorkItemTypeMeta[]>();
  const dropTypes = (connectionId: string) => {
    typesCache.delete(connectionId);
    typesKnown.delete(connectionId);
  };

  /** A single sign-on refusal names the connection's owner and the page that authorises the token. */
  const hinted = (connectionId: string, e: TrackerError): TrackerError => {
    const owner = s.connections.find(connectionId)?.github?.owner;
    if (e.hint !== 'sso' || !owner) return e;
    const url =
      /https:\/\/github\.com\/\S+/.exec(e.message)?.[0] ??
      `https://github.com/orgs/${encodeURIComponent(owner)}/sso`;
    return new TrackerError(
      e.kind,
      `Authorise this token for ${owner}: ${url}`,
      e.status,
      e.hint,
    );
  };

  /** Runs an Azure DevOps call for a connection; a rejected token flips the status so Settings and the footer turn red. */
  const withConnection = async <T>(
    connectionId: string,
    run: () => Promise<T>,
  ): Promise<T> => {
    let result: T;
    try {
      result = await run();
    } catch (e) {
      // Single sign-on or a missing scope: the token is fine, the connection keeps its status.
      if (e instanceof TrackerError && e.hint) throw hinted(connectionId, e);
      const status =
        (e instanceof TrackerError && e.kind === 'unauthorized') ||
        e instanceof TokenUnavailableError
          ? 'unauthorized'
          : e instanceof TrackerError && e.kind === 'unreachable'
            ? 'unreachable'
            : null;
      if (status) {
        try {
          await s.connections.setStatus(connectionId, status);
          connectionsChanged();
        } catch {
          // The connection may be gone; keep the original error.
        }
      }
      throw e;
    }
    // A working call proves the token is fine again; heal a stale red status (of a connection still there).
    const current = s.connections.find(connectionId);
    if (current && current.status !== 'ok')
      try {
        await s.connections.setStatus(connectionId, 'ok');
        connectionsChanged();
      } catch {
        // Status bookkeeping must never fail a successful call.
      }
    return result;
  };

  const probes: ProbeDeps = {
    platform: s.platform,
    run: s.runProbe ?? runProbe,
    findGit: () => findGit(),
    readFile: (p) => fs.readFile(p, 'utf8').catch(() => null),
    home: os.homedir(),
  };
  const setupCheck = createSetupCheck({
    ...probes,
    detect: detectAgentsCached,
    connections: () =>
      s.connections.list().map((c) => ({
        id: c.id,
        name: c.name,
        project: c.project,
        provider: c.provider,
      })),
    // Read only, unlike verifyConnection: the check never writes connections.json or broadcasts a change.
    verify: async (id) => {
      try {
        await s.trackers.tracker(id).repos.whoAmI();
      } catch (e) {
        throw e instanceof TrackerError && e.hint ? hinted(id, e) : e;
      }
    },
    now: () => Date.now(),
    // The Azure CLI is listed only for someone with a brain that reads Azure.
    azure: () => anyAzureEnvironments(s.brain?.store.list() ?? []),
    onChanged: (r) => s.broadcast('setup:changed', r),
    event: (name, props) => tel.event(name, props),
  });
  s.setupReady?.({
    cached: () => setupCheck.cached(),
    recheck: (id) => setupCheck.recheck(id),
  });
  const setupFixes =
    s.setupFixes ??
    createSetupFixes({
      platform: s.platform,
      run: s.runProbe ?? runProbe,
      terminals: s.terminals,
      check: setupCheck,
      home: os.homedir(),
      git: (args) => s.git.run(os.homedir(), args),
      refreshPath: () => refreshPath(s.platform, s.runProbe ?? runProbe),
      fake: s.setupFake ?? null,
      now: () => Date.now(),
      onState: (state) => s.broadcast('setup:fixState', state),
      event: (name, props) => tel.event(name, props),
    });

  const home =
    s.home ??
    new HomeService({
      file: path.join(s.usageDir, 'home.json'),
      connections: () => s.connections.list(),
      tracker: (id) => s.trackers.tracker(id),
      withConnection,
      onBuilt: (snapshot, info) => {
        s.broadcast('home:updated', snapshot);
        tel.event(
          'home.refreshed',
          { connections: info.connections, failed: info.failed },
          { durationMs: info.durationMs },
        );
        for (const f of info.failures)
          tel.event('home.failed', { kind: f.kind });
      },
    });

  /**
   * A connection's sign-in was saved or proved good: the setup check's line for it is probed again (once the check has
   * run), so the setup list and the project reports that read it say so without a Check again.
   */
  const signInChanged = (connectionId: string) => {
    if (!setupCheck.cached()) return;
    void setupCheck.recheck(`ado:${connectionId}`).catch(() => undefined);
  };

  const verifyConnection = async (
    connectionId: string,
  ): Promise<Connection> => {
    const c = s.connections.get(connectionId);
    const { user, uniqueName } = await withConnection(connectionId, () =>
      s.trackers.tracker(connectionId).repos.probe(c.project),
    );
    const updated = await s.connections.setStatus(
      connectionId,
      'ok',
      user,
      uniqueName,
    );
    connectionsChanged();
    signInChanged(connectionId);
    return updated;
  };

  /** A GitHub connect call's client for its token; throws for a fine-grained or missing token. */
  const githubProbe = async (auth: GithubAuth) => {
    let token: string | null;
    if ('connectionId' in auth) {
      const c = s.connections.get(auth.connectionId);
      if (c.provider !== 'github')
        throw new TrackerError('http', 'This is not a GitHub project.');
      token = await s.connections.token(c.id);
    } else if ('pat' in auth) {
      token = auth.pat.trim();
      if (!token)
        throw new TrackerError('http', 'Enter a personal access token');
    } else {
      token = s.githubConnect?.token() ?? null;
      if (!token)
        throw new TrackerError('unauthorized', 'Sign in with GitHub first.');
    }
    return { token, probe: connectProbe(token, s.githubFetch ?? fetch) };
  };

  /** The account a new connection's token signs in as, checked with a throwaway client before anything is written. */
  const checkConnection = async (
    input: ConnectionInput,
  ): Promise<{ user: string; uniqueName: string | null }> => {
    if (input.provider === 'github') {
      // assertCanSave has made sure of the block.
      const gh = input.github!;
      const { client } = connectProbe(input.pat.trim(), s.githubFetch ?? fetch);
      return githubRepos(client, {
        ...gh,
        repos: async () => [],
      }).probe('');
    }
    const organizationUrl = s.connections.normalizeUrl(
      input.organizationUrl,
      input.provider,
    );
    const probe = new AdoClient(organizationUrl, async () => input.pat.trim());
    return probe.verify(input.project.trim()).catch((e: unknown) => {
      // A 404 says which of the two is not there by its route: say that in words, not the route.
      if (e instanceof AdoError && e.status === 404)
        throw new AdoError(
          e.kind,
          e.path,
          e.path.includes('/_apis/projects/')
            ? `Azure DevOps has no project named "${input.project.trim()}" in that organization. Check the name.`
            : NO_ORGANIZATION,
          404,
        );
      throw e;
    });
  };

  /** Everything a save refuses, writing nothing: the store's own refusals, then the token's account. */
  const checkBeforeSave = async (input: ConnectionInput) => {
    await s.connections.assertCanSave(input);
    return checkConnection(input);
  };

  /**
   * Removes a connection a join made a moment ago, when the join failed after, unless something uses it by now: a
   * repository, a task, a brain, its bots' settings or a fetch. True when it was removed.
   */
  const forgetMadeConnection = async (id: string): Promise<boolean> => {
    const fetchStates = s.projects?.['project:fetchStates'];
    const used = await connectionInUse(id, {
      repos: s.repos.list(),
      tasks: s.store.state.tasks,
      brains: brain.store.list(),
      botProjects: s.settings.get().bots.projects,
      fetchStates: fetchStates && ((c) => fetchStates(c)),
    });
    if (used) return false;
    await s.connections.remove(id);
    s.trackers.invalidate(id);
    dropTypes(id);
    connectionsChanged();
    s.projectGone?.(id, 'connection');
    return true;
  };

  /**
   * `way`: how a GitHub token was come by, for telemetry; absent when a saved token is kept. Also the save of a
   * connection made from a project page (`connectionForProject`, with `checkBeforeSave` for its dry run).
   */
  const saveConnection = async (
    input: ConnectionInput,
    way?: 'sign-in' | 'token',
  ): Promise<Connection> => {
    // Verify with a throwaway client before anything is written, so a bad token never lands on disk.
    const { user, uniqueName } = await checkBeforeSave(input);
    const saved = await s.connections.save(input);
    s.trackers.invalidate(saved.id);
    dropTypes(saved.id);
    // The unique name is what "assign to me" writes on start; without it a new connection never assigns.
    const verified = await s.connections.setStatus(
      saved.id,
      'ok',
      user,
      uniqueName,
    );
    connectionsChanged();
    signInChanged(saved.id);
    tel.event('connection.saved', {
      connections: s.connections.list().length,
      provider: saved.provider,
      ...(way && { way }),
    });
    // A tracker after all: the earlier No-tracker choice no longer holds.
    if (s.settings.get().onboarding.tracker === 'none')
      await s.settings.update((cur) =>
        cur.onboarding.tracker === 'none'
          ? { ...cur, onboarding: { ...cur.onboarding, tracker: null } }
          : cur,
      );
    return verified;
  };

  // Azure DevOps and github.com links: items, pull requests, sign-in and token pages, Shellie's own release pages (#132);
  // and exactly the install pages Shellie names itself (a repository's tools, the setup check's vendors).
  const allowedExternal = (url: string): boolean => {
    if (isInstallPage(url)) return true;
    try {
      const u = new URL(url);
      return (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        u.port === '' &&
        (u.hostname === 'dev.azure.com' ||
          u.hostname.endsWith('.visualstudio.com') ||
          u.hostname === 'github.com')
      );
    } catch {
      return false;
    }
  };

  const setupStates = new Map<string, SetupState>();
  const inFlight = new Set<string>();
  /** Tasks a `shellie use` is adding a repository to now; it holds no claim, so tabs and `shellie run` go on. */
  const usingRepository = new Set<string>();
  /** The claims (by action) refused while a `shellie use` runs: they change or remove the task's worktrees. */
  const WAITS_FOR_USE = new Set([
    'finish',
    'discard',
    'reopen',
    'retry the setup of',
    'cancel the setup of',
  ]);

  /** Synchronous guard: call before the first await of an operation that changes a task's status. */
  const claim = (taskId: string, allowed: TaskStatus[], action: string) => {
    if (usingRepository.has(taskId) && WAITS_FOR_USE.has(action))
      throw new Error(
        'A repository is being added to this task. Try again when it is done.',
      );
    const status = taskById(taskId).status;
    if (!allowed.includes(status))
      throw new Error(`Cannot ${action} a task that is ${status}`);
    if (inFlight.has(taskId)) throw new Error('Task is busy');
    inFlight.add(taskId);
  };
  const release = (taskId: string) => {
    inFlight.delete(taskId);
  };
  /** Runs `fn` holding the task's claim, released when it ends however it ends. */
  const withClaim = async <T>(
    taskId: string,
    allowed: TaskStatus[],
    action: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    claim(taskId, allowed, action);
    try {
      return await fn();
    } finally {
      release(taskId);
    }
  };

  const taskById = (id: string): Task => {
    const t = s.store.state.tasks.find((x) => x.id === id);
    if (!t) throw new Error(`Unknown task ${id}`);
    return t;
  };

  const listTasks = async (): Promise<TaskView[]> =>
    Promise.all(
      s.store.state.tasks.map(async (t) => ({
        ...t,
        worktreeMissing:
          t.status !== 'done' &&
          t.status !== 'setting-up' &&
          // The task's working folder: the home unless Finish dropped it, then the repo that took over.
          !(await pathExists(activeHome(t).worktreePath)),
      })),
    );

  const tasksChanged = async () =>
    s.broadcast('tasks:changed', await listTasks());

  /** Changes one stored task (if it is still there) in a single store write, then tells the windows. */
  const mutateTask = async (id: string, change: (t: Task) => void) => {
    await s.store.update((st) => {
      const t = st.tasks.find((x) => x.id === id);
      if (t) change(t);
    });
    await tasksChanged();
  };

  const patchTask = (id: string, patch: Partial<Task>) =>
    mutateTask(id, (t) => Object.assign(t, patch));

  const brain: NonNullable<Services['brain']> = s.brain ?? {
    store: new BrainStore(path.join(s.usageDir, 'brains.json')),
    home: new BrainHomeStore(
      path.join(s.usageDir, 'brain-home.json'),
      // Tests have no safeStorage: saving a home is refused there.
      {
        available: async () => false,
        encrypt: () => Promise.reject(new Error('No encryption here')),
        decrypt: () => Promise.reject(new Error('No encryption here')),
      },
    ),
    runner: {
      enqueue: () => {
        throw new Error('Brain jobs are not available here');
      },
      jobs: () => [],
      running: () => false,
      resume: () => undefined,
      dropQueued: () => 0,
      held: () => false,
      release: () => undefined,
      stopJob: () => false,
      markByHand: () => false,
    },
    ledgerToday: () => ({ tokens: 0, costEur: 0 }),
    userData: s.usageDir,
  };
  const reading = new ReadingService({
    brains: () => brain.store.list(),
    marks: (brainId) => s.reader?.knownMarks(brainId) ?? {},
    workItems: async () => {
      const out: ReadingWorkItem[] = [];
      // Open tasks first: their names add words to the item's own.
      const repos = s.repos.list();
      for (const t of s.store.state.tasks) {
        if (t.status === 'done' || !t.workItem) continue;
        const connectionId = taskConnectionId(t, repos);
        if (!connectionId) continue;
        // A GitHub item's place is its repository: its brain is the connection's project's (as taskBrainOf).
        const project =
          (!connectionIsGithub(s.connections, connectionId) &&
            t.workItem.project) ||
          s.connections.find(connectionId)?.project;
        if (project)
          out.push({
            connectionId,
            project,
            id: t.workItem.id,
            title: t.workItem.title,
            name: t.name,
          });
      }
      const snapshot = await home.get().catch(() => null);
      out.push(
        ...openSprintItems(
          snapshot,
          (id) => s.connections.find(id)?.provider ?? null,
        ),
      );
      return out;
    },
    timing: (t) => tel.event('reading.listed', undefined, t),
  });
  s.onReading?.(reading);

  const brainHandlers = createBrainHandlers({
    brains: brain.store,
    brainDeleted: (connectionId) => {
      if (connectionId) s.projectGone?.(connectionId, 'brain');
    },
    leftOutChanged: (brainId) => s.projectLeftOut?.(brainId),
    home: brain.home,
    signIn: 'signIn' in brain ? brain.signIn : undefined,
    github: 'github' in brain ? brain.github : undefined,
    githubConnect: s.githubConnect,
    rasterize: createRasterizer({ platform: s.platform, run: runWithInput }),
    git: s.git,
    runner: brain.runner,
    terminals: s.brainTerminals,
    mirrorAuth: mirrorAuthFor((id) => s.connections.token(id)),
    tracker: (id) => s.trackers.tracker(id),
    githubProject: (id) => s.trackers.github(id),
    connections: s.connections,
    task: taskById,
    claudeSessionFiles: (task) => claudeSessionFilesOf(task),
    repos: () => s.repos.list(),
    ledgerToday: brain.ledgerToday,
    broadcast: s.broadcast,
    pickFolder: s.pickFolder,
    openPath,
    userData: brain.userData,
    installId: brain.installId,
    remember: (values) => s.rememberSensitive?.(values),
    event: (n, p) => tel.event(n, p),
    sync: brain.sync,
    teams: brain.workDir &&
      brain.markers && {
        oneDrive: () => s.platform.oneDrive(),
        oneDriveRunning: () => s.platform.oneDriveRunning(),
        markers: brain.markers,
        openTeams: () => s.platform.openTeams(),
        openOneDrive: () => s.platform.openOneDrive(),
        probeGit: () => probeGit(probes),
        workDir: brain.workDir,
      },
    asks: brain.asks,
    askThreads: brain.askThreads,
    takePendingJoin: brain.takePendingJoin,
    azure: brain.azure,
    runs: brain.runs,
    runLog: brain.runLog,
    ontology: brain.ontology,
    remoteUrl: 'remoteUrl' in brain ? brain.remoteUrl : undefined,
    // A join reads the brain's project page: the connection made from it goes through the connect screens' own check
    // and save, and one it made is removed again when the join fails after.
    projectJoin:
      'projectFetch' in brain && brain.projectFetch
        ? {
            connection: {
              connections: s.connections,
              check: checkBeforeSave,
              save: saveConnection,
              githubFetch: s.githubFetch,
            },
            forget: forgetMadeConnection,
            fetch: brain.projectFetch,
          }
        : undefined,
    runLedger: s.ledgerRecords
      ? async () => {
          await s.ledgerReady?.();
          return {
            records: s.ledgerRecords?.() ?? [],
            sessionOf: s.ledgerLookup?.().sessionOf ?? (() => null),
          };
        }
      : undefined,
  });
  /**
   * The brain a new task's summary names: by the work item's project when it is known, else the connection's
   * (no network).
   */
  const projectOf = (id: string) => connectionProject(s.connections, id);
  const isGithub = (id: string) => connectionIsGithub(s.connections, id);
  const summaryBrain = (
    connectionId: string | null,
    workItem: WorkItemRef | null,
  ): string | null =>
    contextBrain(
      taskBrainOf(
        brain.store,
        connectionId,
        workItem?.project,
        projectOf,
        isGithub,
      ),
    )?.name ?? null;
  /**
   * The brain of a task's work item project (else its connection's: for refs from before the project was stored,
   * and for a task without a work item, #225 #359), from what is stored; no network.
   */
  const taskBrain = (task: Task): Brain | null =>
    taskBrainOf(
      brain.store,
      taskConnectionId(task, s.repos.list()),
      task.workItem?.project,
      projectOf,
      isGithub,
    );

  /** Finished tasks' worktree folders a process still held at Finish, retried until they are gone (#115). */
  const cleanup = new WorktreeCleanup({
    git: s.git,
    ...(s.dataRoot ? { root: s.dataRoot } : {}),
    tasks: () => s.store.state.tasks,
    claim: (id) => {
      if (inFlight.has(id)) return false;
      inFlight.add(id);
      return true;
    },
    release,
    mutate: mutateTask,
    notice: (message) => s.broadcast('notice', { level: 'warn', message }),
    event: (name, props, m) => tel.event(name, props, m),
    discarded: {
      list: () => s.store.state.discardedCleanup,
      mutate: async (change) => {
        await s.store.update((st) => {
          st.discardedCleanup = change(st.discardedCleanup);
        });
      },
    },
  });
  s.onCleanupRetry?.(() => cleanup.retryAll());

  /**
   * Removes a workspace's worktree folder and, when `deleteBranch`, its branch. A failure does not fail Finish:
   * what is left comes back to be stored on the task and retried in the background (#115).
   */
  const removeForFinish = async (
    w: { id: string; worktreePath: string; branch: string },
    repoPath: string,
    deleteBranch: boolean,
  ): Promise<PendingCleanup | null> => {
    const left = await removeWorkspace(
      s.git,
      {
        workspaceId: w.id,
        repoPath,
        worktreePath: w.worktreePath,
        branch: deleteBranch ? w.branch : null,
      },
      {
        now: Date.now,
        managed: (p) =>
          s.repos.list().some((r) => r.managed && samePath(r.path, p)),
        ...(s.dataRoot ? { root: s.dataRoot } : {}),
      },
    );
    if (left) tel.event('cleanup.deferred', { code: left.code });
    return left;
  };

  /** Where a task's task.md is: in its task folder, else in its worktree. */
  const taskFile = (task: Pick<Task, 'taskFolder' | 'worktreePath'>): string =>
    taskFileOf(task);

  /**
   * Deletes the folder of a task without a repository: its task folder (only below `<dataRoot>/workspaces`), or its
   * scratch folder for a task made before task folders. Throws what `fs.rm` throws.
   */
  const removeNoRepoFolder = async (task: Task): Promise<void> => {
    if (task.taskFolder === null)
      return fs.rm(task.worktreePath, { recursive: true, force: true });
    if (s.dataRoot && isInsideWorkspaces(s.dataRoot, task.taskFolder))
      await fs.rm(task.taskFolder, { recursive: true, force: true });
  };

  /** Where a repo's pull requests go: its connection and `origin` parsed as an Azure Repos or GitHub remote. */
  const prTargetOf = async (repoId: string) => {
    const repo = s.repos.get(repoId);
    const connection = repo.connectionId
      ? s.connections.get(repo.connectionId)
      : null;
    const remotes = await s.git.remotes(repo.path).catch(() => [] as string[]);
    const remoteUrl = remotes.includes('origin')
      ? await s.git.remoteUrl(repo.path, 'origin')
      : null;
    const availability = prAvailability({
      remoteUrl,
      connectionOrgUrl: connection?.organizationUrl ?? null,
      provider: connection?.provider,
    });
    // ADO 404 messages and git push errors name them; they may differ from the connection and folder names.
    if (availability.target)
      s.rememberSensitive?.([
        availability.target.project,
        availability.target.repo,
      ]);
    return { connection, remotes, availability };
  };

  /**
   * Sends a dream's branch (`dream:pr`): the secret check a task's push gets, the push, and a published pull request
   * to the repo's PR target, or only the push where Shellie can make none. Every failure is a fixed phrase: git's and
   * Azure DevOps' own errors may name branches, repos and paths.
   */
  const sendDream = async (
    repoId: string,
    ready: DreamToSend,
    pushAnyway: boolean,
  ): Promise<DreamSent> => {
    if (!pushAnyway) {
      const matcher = LeakMatcher.from(s.secrets.allValues([repoId]));
      if (!matcher.empty) {
        let leak: Environment | null;
        try {
          leak = await branchLeaks(ready.worktreePath, ready.baseSha, matcher);
        } catch {
          // Never with the error: git's output could hold the lines it was reading.
          throw dreamRefusal(`${LEAK_UNCHECKED}; not pushed`);
        }
        if (leak !== null) {
          tel.event('secrets.leakDetected', {
            where: 'push',
            environment: leak,
          });
          throw dreamRefusal(`${LEAK_IN_BRANCH}; not pushed`);
        }
      }
    }
    try {
      await s.git
        .push(ready.worktreePath, 'origin', ready.branch)
        // An earlier try pushed the branch and the kept proposals changed since: the rebuilt branch has new commits.
        // It is the dream's own branch, so it replaces what that try pushed (never what someone else pushed since).
        .catch(() =>
          s.git.push(ready.worktreePath, 'origin', ready.branch, {
            forceWithLease: true,
          }),
        );
    } catch (e) {
      console.error('[dreams] the dream branch was not pushed', e);
      throw dreamRefusal('Could not push the branch');
    }
    const { connection, remotes, availability } = await prTargetOf(repoId);
    if (!availability.available || !availability.target || !connection)
      return { as: 'pushed' };
    try {
      const { project, repo: repoName } = availability.target;
      const pulls = s.trackers.tracker(connection.id).pulls;
      const repo = { place: project, name: repoName };
      const existing = await pulls.findOpen(repo, ready.branch);
      const pr =
        existing ??
        (await pulls.create(repo, {
          source: ready.branch,
          // The repo's PR target, as a dream branches from it.
          target: targetBranch(
            await configBaseOf(s.loadConfig, ready.repoPath),
            remotes,
          ),
          title: dreamPrTitle(ready.kept.map((p) => p.title)),
          description: dreamPrDescription(ready.kept, PR_DESCRIPTION_MAX),
          item: null,
          // The owner reviewed the proposals in Shellie, and a dream has no Finish page to publish from.
          isDraft: false,
        }));
      tel.event(existing ? 'pr.linked' : 'pr.created');
      return { as: 'pr', pr: { id: pr.id, url: pr.url } };
    } catch (e) {
      if (e instanceof PageSettingsUnread) throw dreamRefusal(e.message);
      console.error('[dreams] the pull request was not created', e);
      throw dreamRefusal('Could not create the pull request');
    }
  };

  /**
   * Where a workspace's pull request would go (the home's by default), see `prTargetOf`. The PR links the
   * work item only when the repo's connection is in the work item's organization.
   */
  const prContext = async (
    task: Task,
    w: WorkspaceView = taskWorkspaces(task)[0],
  ) => {
    const { connection, remotes, availability } = await prTargetOf(w.repoId);
    const taskConn = s.connections.find(taskConnectionId(task, s.repos.list()));
    const taskOrg = taskConn ? orgKeyOf(taskConn) : null;
    return {
      connection,
      availability,
      target: targetBranch(w.baseRef, remotes),
      linksWorkItem:
        Boolean(task.workItem) &&
        connection !== null &&
        taskOrg !== null &&
        orgKeyOf(connection) === taskOrg,
    };
  };

  /** The tracker of a connection; null for one that is gone, so callers skip that entry and never guess Azure DevOps. */
  const providerOfConnectionOrNull = (id: string) =>
    s.connections.find(id)?.provider ?? null;

  /** The connection and project of the task's work item (its own, else its home repo's), null when there is none. */
  const adoTarget = (
    task: Task,
  ): { connectionId: string; project: string } | null => {
    const connectionId = taskConnectionId(task, s.repos.list());
    const project = s.connections.find(connectionId)?.project;
    return connectionId && project !== undefined
      ? { connectionId, project }
      : null;
  };

  /** The start settings for a task's work item: its repo's own, else those of the project the work item is in. */
  const startSettingsFor = (task: Task, repo: Repo) =>
    appliedStartSettings(
      repo,
      s.connections.find(taskConnectionId(task, [repo])),
    );
  /** Books the time chosen at Finish on a done task. Never throws. */
  const bookTime = async (taskId: string, bookedSeconds: number) => {
    try {
      // The open interval holds up to a minute of unflushed active time: write it before measuring.
      s.tracker?.flush();
      await s.time.settled();
      const task = taskById(taskId);
      const m = s.time.summarize(task, s.settings.get().workHours, Date.now());
      await patchTask(taskId, {
        time: {
          bookedSeconds,
          measuredSeconds: m.activeSeconds,
          realisticSeconds: m.realisticSeconds,
          wallClockSeconds: m.wallClockSeconds,
          agentSeconds: m.agentSeconds,
          bookedAt: new Date().toISOString(),
        },
      });
      tel.event('time.booked', {
        closest: closestMeasure(bookedSeconds, {
          measured: m.activeSeconds,
          realistic: m.realisticSeconds,
          wallClock: m.wallClockSeconds,
        }),
      });
    } catch (e) {
      console.error('[time] booking on finish failed', e);
    }
  };

  /**
   * The estimate baseline of a work item, from its live fields when a task starts on it. Never throws. A GitHub issue
   * has no hours fields, so a GitHub task has no baseline.
   */
  const recordBaseline = async (task: Task) => {
    const target = adoTarget(task);
    if (!task.workItem || !target) return;
    try {
      const connection = s.connections.get(target.connectionId);
      const provider = connection.provider;
      if (provider === 'github') return;
      const e = await withConnection(target.connectionId, () =>
        s.trackers
          .tracker(target.connectionId)
          .items.estimate(itemKeyOf(task, connection)),
      );
      if (e.originalEstimate === null && e.remainingWork !== null)
        await s.time.recordBaseline(
          baselineKey(
            target.connectionId,
            itemKey(provider, task.workItem.project, task.workItem.id),
          ),
          e.remainingWork + (e.completedWork ?? 0),
        );
    } catch {
      // A missing baseline falls back to the live fields.
    }
  };

  // At most one usage:changed per task per 250 ms, the first at once: a busy agent exports every 2 s per
  // terminal, and each event makes the renderer fetch that task's usage summaries again.
  s.usage.on(
    'changed',
    throttleByKey((taskId) => s.broadcast('usage:changed', { taskId }), 250),
  );
  const receiverStatus = () => ({
    ...s.receiver.status,
    copilot: s.copilot.stats,
  });
  const costServerStatus = (): CostServerStatus =>
    s.costServer?.sender.status() ?? {
      connected: false,
      url: null,
      email: null,
      lastSentAt: null,
      waiting: 0,
      error: null,
      budgets: null,
    };

  /** Applies a change to the stored terminal list of a task (never from a stale snapshot). */
  const updateTerminals = async (
    id: string,
    change: (list: TerminalDef[]) => TerminalDef[],
  ) =>
    mutateTask(id, (t) => {
      t.terminals = change(t.terminals);
    });

  /** The workspace a terminal runs in; a removed or dropped one falls back to the active home. */
  const terminalWorkspace = (task: Task, def: TerminalDef) => {
    const w = taskWorkspaces(task).find((x) => x.id === def.workspaceId);
    return w && !w.dropped ? w : activeHome(task);
  };

  /** The stored secrets a tab's repo has (its own and All); none for a task without a repo (#225). */
  const tabRepoSecrets = (task: Task, def: TerminalDef) =>
    hasNoRepo(task)
      ? []
      : s.secrets.list({ repoId: terminalWorkspace(task, def).repoId });

  /** The task's brain its agent tabs may read, when the brain gives tasks read access and the folder is there. */
  const brainToRead = (task: Task): Brain | undefined => {
    const b = taskBrain(task);
    return b?.options.addDirForClaude && existsSync(b.path) ? b : undefined;
  };

  /**
   * The registered repositories of a task folder's project and those its workspaces use (a managed clone of another
   * connection included).
   */
  const taskFolderRepos = (task: Task): Repo[] => {
    const connectionId =
      task.connectionId ??
      (task.repoId ? (s.repos.find(task.repoId)?.connectionId ?? null) : null);
    const workspaceRepos = new Set(activeWorkspaces(task).map((w) => w.repoId));
    return s.repos
      .list()
      .filter(
        (r) =>
          (connectionId && r.connectionId === connectionId) ||
          workspaceRepos.has(r.id),
      );
  };

  /** How long a tab's spawn waits for git to say which copy: entries a repository tracks. */
  const LS_FILES_LIMIT_MS = 10_000;
  /**
   * The `copy:` entries of a task folder's repositories (untracked local files, secrets among them), so an agent tab
   * is kept from them in a worktree `shellie use` makes after it started, and in a clone that has its own (`copyRoots`).
   * An entry any of those repositories tracks
   * is left out. Empty for a task made before task folders.
   */
  const taskFolderCopyEntries = async (task: Task): Promise<CopyEntry[]> => {
    if (!task.taskFolder) return [];
    /** The kinds an entry may have: both while nothing is there to tell. */
    const kindsOf = async (r: Repo, entry: string): Promise<boolean[]> => {
      if (/[\\/]$/.test(entry)) return [true];
      const at = path.join(await rootOf(r, entry), entry);
      return fs.stat(at).then(
        (st) => [st.isDirectory()],
        () => [false, true],
      );
    };
    const lists = await Promise.all(
      taskFolderRepos(task).map(async (r) =>
        Promise.all(
          (await copyOf(r.path)).map(async (entry) =>
            (await kindsOf(r, entry)).map((dir) => ({ path: entry, dir })),
          ),
        ),
      ),
    );
    const seen = new Set<string>();
    const entries = lists.flat(2).filter((e) => {
      const key = `${e.dir}:${e.path}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (entries.length === 0) return [];
    // The glob covers every worktree of the folder: an entry one repository tracks (a file, or one inside a folder
    // entry) would keep agents from that tracked file, so it is not denied. Read once per spawn, never kept, with a
    // time limit: a repository git cannot read in time keeps every entry denied.
    const tracked = await Promise.all(
      taskFolderRepos(task).map((r) =>
        s.git
          .run(
            r.path,
            [
              'ls-files',
              '-z',
              '--',
              ...entries.map((e) => `:(literal)${e.path}`),
            ],
            { timeoutMs: LS_FILES_LIMIT_MS },
          )
          .then((out) => out.split('\0').filter(Boolean))
          .catch(() => [] as string[]),
      ),
    );
    const files = tracked.flat();
    return entries.filter((e) => {
      const p = entryParts(e.path)?.join('/');
      return !files.some((f) => f === p || f.startsWith(`${p}/`));
    });
  };

  /** The project folders of a task folder: its own, and those of other projects' clones the task works in; real too. */
  const projectFoldersOf = (task: Task): string[] => [
    ...new Set(
      [
        path.dirname(path.dirname(task.taskFolder!)),
        ...taskFolderRepos(task).flatMap((r) => {
          const local = localFilesOf(r);
          return local ? [path.dirname(path.dirname(local))] : [];
        }),
      ].flatMap((p) => folderPaths(p)),
    ),
  ];

  /** The folders whose subfolders may hold copied files: the task folder's worktrees, and the projects' clones. */
  const copyRoots = (task: Task): string[] => [
    task.taskFolder!,
    ...projectFoldersOf(task).map((p) => path.join(p, 'repos')),
  ];

  /**
   * What the agents of a task in a task folder may read and edit; null for a task made before task folders. They
   * read the task folder (a worktree `shellie use` makes later is inside it), the project's `repos/` folder and
   * each repository's own folder of the project, and may not edit the last two. A worktree joined from outside the
   * task folder stays readable. A folder that holds the task folder is never denied (a data folder inside a checkout).
   * The local files Shellie keeps for its clones (`localFilesOf`) they may neither read nor edit, whether the folder is
   * there yet or not: of the project, and of another project's clone the task works in.
   */
  const taskFolderAccess = (
    task: Task,
  ): { read: string[]; denyEdit: string[]; denyRead: string[] } | null => {
    const folder = task.taskFolder;
    if (!folder) return null;
    const own = taskFolderRepos(task).map((r) => r.path);
    const unique = (list: string[]) =>
      list.filter((p, i) => list.findIndex((q) => samePath(p, q)) === i);
    const project = path.dirname(path.dirname(folder));
    const denyRead = projectFoldersOf(task).map((p) => path.join(p, 'local'));
    const readOnly = unique([path.join(project, 'repos'), ...own]).filter(
      (d) => !isInside(d, folder),
    );
    const outside = activeWorkspaces(task)
      .map((w) => w.worktreePath)
      .filter((p) => !isInside(folder, p) && existsSync(p));
    return {
      read: unique([folder, ...readOnly.filter(existsSync), ...outside]),
      denyEdit: [...readOnly, ...denyRead],
      denyRead,
    };
  };

  /**
   * Claude Code starts with the task in its system prompt and waits for the user. Resuming continues the tab's own
   * session, starts it again when the user never sent a message (nothing was saved), or continues the latest
   * session in the worktree for tabs from before session ids.
   */
  const terminalCommand = (
    task: Task,
    def: TerminalDef,
    resume = false,
    runNames?: string[],
    denyPaths: string[] = [],
    copyEntries: CopyEntry[] = [],
  ): Command => {
    // The repo's own start command (#191); a repo removed since falls back to the default.
    const own = s.repos.find(
      terminalWorkspace(task, def).repoId,
    )?.agentCommands;
    if (def.kind === 'claude') {
      const cwd = terminalWorkspace(task, def).worktreePath;
      // A task folder's folders go in the settings file instead of a flag per workspace.
      const folders = taskFolderAccess(task);
      const dirs = folders
        ? []
        : activeWorkspaces(task)
            // A folder removed by hand would make Claude refuse to start.
            .filter((w) => w.worktreePath !== cwd && existsSync(w.worktreePath))
            .flatMap((w) => ['--add-dir', w.worktreePath]);
      const b = brainToRead(task);
      if (b) dirs.push('--add-dir', b.path);
      // The brain agent: a question about the project is answered in a conversation of its own.
      // Not for a repo's own start command: what it runs may not be a Claude Code that knows the flag.
      const plugin =
        b && !own?.claude?.trim() ? (s.brainAgentPlugin?.(b) ?? null) : null;
      if (plugin) dirs.push('--plugin-dir', plugin);
      const deny = denyRulesFor(denyPaths);
      const themeFile =
        s.claudeThemeSettings?.(
          folders
            ? {
                deny: [
                  ...deny,
                  ...copyRoots(task).flatMap((f) =>
                    taskFolderCopyDenyRules(f, copyEntries),
                  ),
                  ...folders.denyRead.flatMap(folderDenyRules),
                  ...editDenyRulesFor(folders.denyEdit),
                ],
                additionalDirectories: folders.read,
              }
            : { deny },
        ) ?? null;
      const theme = themeFile ? ['--settings', themeFile] : [];
      if (resume && !def.sessionId)
        return s.platform.claudeCommand(
          null,
          ['--continue', ...dirs, ...theme],
          own?.claude,
        );
      if (resume && def.sessionId && sessionExists(def.sessionId))
        return s.platform.claudeCommand(
          null,
          ['--resume', def.sessionId, ...dirs, ...theme],
          own?.claude,
        );
      return s.platform.claudeCommand(
        // Only a brain Claude can read is named in its prompt.
        claudeContext(
          task,
          runNames,
          b && {
            name: b.name,
            path: b.path,
            ...(plugin ? { agent: CLAUDE_BRAIN_AGENT } : {}),
          },
        ),
        [
          ...(def.sessionId ? ['--session-id', def.sessionId] : []),
          ...dirs,
          ...theme,
        ],
        own?.claude,
      );
    }
    if (def.kind === 'run' && def.setupCommands)
      return s.platform.setupCommands(def.setupCommands);
    if (def.kind === 'run' && def.command)
      return s.platform.runCommand(def.command, runArgs.get(def.id));
    if (def.kind === 'copilot') return s.platform.copilotCommand();
    if (def.kind === 'opencode')
      return s.platform.opencodeCommand(own?.opencode);
    return s.platform.interactiveShell();
  };

  /**
   * A non-agent tab's secrets for the task environment, from its own repo's store, and a `dotnet run` command with
   * the environment's launch profile. Nothing while that repo has no stored secrets, so tabs start as before.
   */
  const tabSecrets = async (
    task: Task,
    def: TerminalDef,
  ): Promise<{ env: Record<string, string>; def: TerminalDef }> => {
    const ws = terminalWorkspace(task, def);
    if (
      givenToFor(def, null) === null ||
      tabRepoSecrets(task, def).length === 0
    )
      return { env: {}, def };
    const command =
      def.kind === 'run' && !def.setupCommands ? def.command : undefined;
    const repo = s.repos.find(ws.repoId);
    // An unreadable .shellie.yml only means the tab is not known as the tests tab.
    const testCommand = command
      ? await (
          repo
            ? commandsFor(repo).then((g) => g.config)
            : s.loadConfig(ws.worktreePath)
        )
          .then((c) => testCommandFor(ws.worktreePath, c))
          .catch(() => null)
      : null;
    return {
      env: secretsEnv(
        s.secrets.valuesFor(ws.repoId, task.environment),
        givenToFor(def, testCommand),
        task.environment,
      ),
      def: command
        ? {
            ...def,
            command: withLaunchProfile(
              command,
              launchProfileArgs(command, ws.worktreePath, task.environment),
            ),
          }
        : def,
    };
  };

  /**
   * `runNames`: what an agent tab is told it can `shellie run` (only when its repo has a stored secret).
   * `denyPaths`: the untracked secret files it must not read.
   */
  type TabSecrets = Awaited<ReturnType<typeof tabSecrets>> & {
    runNames?: string[];
    denyPaths?: string[];
    /** A task folder's `copy:` entries, denied in every worktree of the folder. */
    copyEntries?: CopyEntry[];
  };

  /** A worktree's deny targets, kept briefly so a task opening Claude and OpenCode walks each repo once. */
  const denyCache = new Map<
    string,
    { at: number; targets: Promise<string[]> }
  >();
  const DENY_CACHE_MS = 30_000;
  const worktreeDenyTargets = (worktreePath: string): Promise<string[]> => {
    const hit = denyCache.get(worktreePath);
    if (hit && now() - hit.at < DENY_CACHE_MS) return hit.targets;
    const targets = discover(worktreePath)
      .then((r) =>
        denyTargets(r).filter(
          // A file that is gone needs no rule; a user-secrets path is absolute already.
          (t) => t.endsWith('/**') || existsSync(path.resolve(worktreePath, t)),
        ),
      )
      // No rules rather than a failed tab, and not remembered: the next tab tries again. Nothing found is logged.
      .catch(() => {
        denyCache.delete(worktreePath);
        console.warn('[secrets] could not look for secret files to deny');
        return [] as string[];
      });
    denyCache.set(worktreePath, { at: now(), targets });
    return targets;
  };

  /**
   * The untracked secret files in the task's worktrees, for an agent tab: relative to the tab's own folder, absolute
   * for another repo's worktree (Claude's --add-dir) and for user secrets. Tracked config stays readable.
   */
  const agentDenyPaths = async (
    task: Task,
    def: TerminalDef,
  ): Promise<string[]> => {
    const own = terminalWorkspace(task, def);
    const lists = await Promise.all(
      activeWorkspaces(task).map(async (w) => {
        if (!existsSync(w.worktreePath)) return [];
        const targets = await worktreeDenyTargets(w.worktreePath);
        return w.id === own.id
          ? targets
          : targets.map((t) => inWorktree(w.worktreePath, t));
      }),
    );
    return [...new Set(lists.flat())];
  };

  /** The `shellie run` names for an agent tab, when its repo has a stored secret; undefined otherwise. */
  const agentRunNames = async (
    task: Task,
    def: TerminalDef,
  ): Promise<string[] | undefined> => {
    const ws = terminalWorkspace(task, def);
    if (!s.runs || tabRepoSecrets(task, def).length === 0) return undefined;
    // An unreadable .shellie.yml only means the agent is not told the names.
    return s.runs.names(task.id, ws.worktreePath).then(
      (r) => r.names,
      () => undefined,
    );
  };

  /** The tab's secrets; a failure to read them is the tab's start failure. */
  const prepareTab = async (
    task: Task,
    def: TerminalDef,
  ): Promise<TabSecrets> => {
    s.terminalFailures?.clear(def.id);
    // Leak watch knows which values git tracks before the agent's first output.
    if (isAgentKind(def.kind)) {
      await leakWatch.prepare(task.id).catch(() => undefined);
      const runNames = await agentRunNames(task, def);
      // Copied files that cannot be told: the tab does not start, rather than with fewer files kept from its agent.
      const [denyPaths, copyEntries] = await Promise.all([
        agentDenyPaths(task, def),
        taskFolderCopyEntries(task),
      ]).catch((e: unknown) => {
        s.terminalFailures?.spawnFailed(def.id, def.kind, e);
        throw e;
      });
      return {
        env: {},
        def,
        ...(runNames ? { runNames } : {}),
        ...(denyPaths.length > 0 ? { denyPaths } : {}),
        ...(copyEntries.length > 0 ? { copyEntries } : {}),
      };
    }
    try {
      return await tabSecrets(task, def);
    } catch (e) {
      s.terminalFailures?.spawnFailed(def.id, def.kind, e);
      throw e;
    }
  };

  const spawnTerminal = async (
    task: Task,
    def: TerminalDef,
    resume = false,
    extraEnv: Record<string, string> = {},
  ) => startTerminal(task, def, await prepareTab(task, def), resume, extraEnv);

  /** The environment each tab was last spawned with, so a Restart after a switch builds its env again. */
  const spawnedEnv = new Map<string, Environment>();
  /**
   * Tabs spawned with a stored secret in their env. A tab keeps the value it got until it restarts, so it stays
   * tracked (expiry, switch, Finish, Restart) even after the secret is deleted or no longer given to it.
   */
  const spawnedWithSecrets = new Set<string>();
  /** A tab's process is gone for good (killed, closed, its task discarded): nothing about its spawn is kept. */
  const forgetTab = (id: string) => {
    spawnedEnv.delete(id);
    spawnedWithSecrets.delete(id);
    runArgs.delete(id);
    leakWatch.forget(id);
  };

  /**
   * Spawns at once (no await), so a caller holding a task claim keeps it only for the spawn itself. The returned
   * promise rejects when the terminal host could not start the process; callers await it after the claim.
   */
  const startTerminal = (
    task: Task,
    def: TerminalDef,
    secrets: TabSecrets,
    resume = false,
    extraEnv: Record<string, string> = {},
  ): Promise<void> => {
    const spawnEnvironment = task.environment;
    let started: Promise<void>;
    try {
      const cmd = terminalCommand(
        task,
        secrets.def,
        resume,
        secrets.runNames,
        secrets.denyPaths,
        secrets.copyEntries,
      );
      // OpenCode's counterpart of Claude's --add-dir for the brain, given through its config.
      const brain = def.kind === 'opencode' ? brainToRead(task) : undefined;
      const brainDir = brain?.path;
      // OpenCode has no system prompt flag: Claude's start context goes in through its config's instructions.
      const context =
        def.kind === 'opencode'
          ? claudeContext(
              task,
              secrets.runNames,
              brain && {
                name: brain.name,
                path: brain.path,
                agent: BRAIN_AGENT,
              },
            )
          : undefined;
      const cwd = terminalWorkspace(task, def).worktreePath;
      const folders = def.kind === 'opencode' ? taskFolderAccess(task) : null;
      const denyPaths = [
        ...(secrets.denyPaths ?? []),
        ...(folders && secrets.copyEntries
          ? copyRoots(task).flatMap((f) =>
              taskFolderCopyTargets(f, secrets.copyEntries!),
            )
          : []),
      ];
      started = s.terminals.spawn({
        id: def.id,
        taskId: task.id,
        cwd,
        command: cmd.command,
        args: cmd.args,
        // Agent tabs' output goes through leak watch before it is kept or shown.
        filtered: isAgentKind(def.kind),
        // Values go in as environment variables, never through a shell line, so they arrive as stored.
        env: {
          ...secrets.env,
          ...telemetryEnv(task.id, s.settings.get().receiverPort, s.usageDir),
          ...(s.colorScheme ? { COLORFGBG: colorFgBg(s.colorScheme()) } : {}),
          ...s.terminalEnv?.(def, {
            taskId: task.id,
            ...(secrets.runNames ? { runNames: secrets.runNames } : {}),
            ...(denyPaths.length > 0 ? { denyPaths } : {}),
            // OpenCode also looks in the tab's folder for the developer's own agents, to deny the files to each.
            ...(brainDir ||
            folders ||
            (def.kind === 'opencode' && denyPaths.length > 0)
              ? { worktrees: folderPaths(cwd) }
              : {}),
            ...(extraEnv.OPENCODE_DISABLE_PROJECT_CONFIG
              ? { withoutProjectConfig: true }
              : {}),
            ...(brainDir ? { brainDir } : {}),
            ...(folders ? { folders } : {}),
            ...(brain
              ? {
                  brainAgent: {
                    description: brainAgentDescription(brain.name),
                    prompt: brainAgentPrompt(brain.path),
                    // The brain's own OpenCode model when it has one; else the tab's.
                    model:
                      brain.options.agent === 'opencode'
                        ? opencodeModelArg(brain.options.opencodeModel)
                        : null,
                  },
                }
              : {}),
            ...(context ? { context } : {}),
          }),
          ...cmd.env,
          ...extraEnv,
        },
      });
    } catch (e) {
      s.terminalFailures?.spawnFailed(def.id, def.kind, e);
      throw e;
    }
    spawnedEnv.set(def.id, spawnEnvironment);
    const stored = new Set(tabRepoSecrets(task, def).map((v) => v.name));
    if (Object.keys(secrets.env).some((k) => stored.has(k)))
      spawnedWithSecrets.add(def.id);
    else spawnedWithSecrets.delete(def.id);
    if (def.kind === 'claude') s.claudeSpawned?.(def.id);
    if (def.kind === 'claude' || def.kind === 'opencode')
      s.agentSpawned?.(def.id);
    return started.catch((e: unknown) => {
      s.terminalFailures?.spawnFailed(def.id, def.kind, e);
      throw e;
    });
  };

  /** The shared rule (inject.ts): a stored secret of the tab's repo is given to it. */
  const holdsSecrets = (task: Task, def: TerminalDef) =>
    holdsSecretsFor(def, tabRepoSecrets(task, def)) ||
    spawnedWithSecrets.has(def.id);

  /** Stops a tab and tells its view it ended (a kill alone sends no exit). */
  const stopTab = async (id: string) => {
    await s.terminals.kill(id);
    forgetTab(id);
    s.broadcast('terminal:exit', { id, exitCode: -1 });
  };

  /**
   * `shellie run`: the visible `agent · <name>` run tab, reused when it is there and stopped, spawned with the
   * task environment's secrets (tabSecrets picks Tests, Setup or Run from the command). Refused when the tab is
   * running, the task is busy or its environment is no longer the one the run was resolved (and approved) for.
   */
  const openRunTab = async (
    taskId: string,
    spec: RunSpec,
    attach: (terminalId: string) => boolean,
  ) => {
    const label = `agent · ${spec.name}`;
    const old = taskById(taskId).terminals.find(
      (d) =>
        d.kind === 'run' &&
        d.label === label &&
        (d.workspaceId ?? activeHome(taskById(taskId)).id) === spec.workspaceId,
    );
    if (old && s.terminals.isRunning(old.id))
      throw new Error(`${label} is already running`);
    const def: TerminalDef = {
      id: old?.id ?? randomUUID(),
      kind: 'run',
      label,
      workspaceId: spec.workspaceId,
      ...(spec.setupCommands
        ? { setupCommands: spec.setupCommands }
        : { command: spec.command ?? '' }),
    };
    if (old) {
      await s.terminals.kill(old.id);
      forgetTab(old.id);
    }
    const prepared = await prepareTab(taskById(taskId), def);
    // Not withClaim: the spawn is synchronous, so the claim is held for no tick at all (two opens at once both go through).
    claim(taskId, ['ready'], 'run a command in');
    let started: Promise<void>;
    try {
      if (taskById(taskId).environment !== spec.environment)
        throw new Error("The task's environment changed; run it again");
      // The agent went away (or the run was stopped) while the tab was prepared: nothing spawns with the secrets.
      if (!attach(def.id)) return;
      runArgs.set(def.id, spec.args);
      started = startTerminal(taskById(taskId), def, prepared);
    } finally {
      release(taskId);
    }
    await started;
    await updateTerminals(taskId, (list) =>
      old ? list.map((d) => (d.id === def.id ? def : d)) : [...list, def],
    );
    if (old) s.broadcast('terminal:reset', { id: def.id });
  };

  if (s.runs) {
    const runs = s.runs;
    runs.attach({
      task: (taskId) => {
        const t = s.store.state.tasks.find((x) => x.id === taskId);
        if (!t) return null;
        const home = activeHome(t);
        return {
          id: t.id,
          ready: t.status === 'ready',
          environment: t.environment,
          setupCommands: t.setup.commands,
          setupWaited: homeWaited(t),
          workspaces: [
            home,
            ...activeWorkspaces(t).filter((w) => w.id !== home.id),
          ].map((w) => ({
            id: w.id,
            worktreePath: w.worktreePath,
            repoPath: s.repos.find(w.repoId)?.path ?? w.worktreePath,
          })),
          agentTabs: t.terminals
            .filter((d) => isAgentKind(d.kind))
            .map((d) => d.id),
        };
      },
      config: async (repoPath) => {
        const repo = s.repos.list().find((r) => samePath(r.path, repoPath));
        if (!repo) return s.loadConfig(repoPath);
        // An agent asking by name never acts on commands a person has not accepted, old ones included.
        try {
          const { config, gate } = await commandsFor(repo);
          return refusesAgents(gate)
            ? { ...config, refusal: agentRefusalOf(repo.name, gate) }
            : config;
        } catch (e) {
          if (!(e instanceof PageSettingsUnread)) throw e;
          return {
            ...(await s.loadConfig(repoPath, { lenient: true })),
            refusal: e.message,
          };
        }
      },
      openTab: openRunTab,
      kill: (id) => void stopTab(id),
      // The agent reads what comes back masked: it never sees a value, so no notice and no Production pause.
      filter: (o, data, carry, final) => leakWatch.mask(o, data, carry, final),
      pending: (list) => s.broadcast('runs:pending', list),
      started: (spec) =>
        tel.event('secrets.runStarted', {
          kind: spec.given,
          environment: spec.environment,
        }),
      useRepository: (taskId, asked, out, signal) =>
        useRepository(taskId, asked, out, signal),
    });
    s.terminals.on('data', (id, data) => runs.data(id, data));
    s.terminals.on('exit', (id, code) => runs.exit(id, code));
  }

  /**
   * After an environment change: each running tab that holds secrets is killed and spawned again with the new
   * environment's values (a fresh env, never the old spawn options). Agent tabs are never touched. The Setup tab
   * never runs again by itself: it is only stopped, when it held UAT or Production values.
   */
  const respawnSecretTabs = async (
    task: Task,
    left: Environment,
    why = `The task switched to ${ENVIRONMENT_LABEL[task.environment]}`,
  ) => {
    for (const def of task.terminals) {
      if (!holdsSecrets(task, def) || !s.terminals.isRunning(def.id)) continue;
      // A `shellie run` tab ends with its run: the agent asked for a run with the old environment's values.
      if (runArgs.has(def.id)) {
        s.runs?.tabGone(def.id, why);
        await stopTab(def.id);
        continue;
      }
      if (def.setupCommands) {
        if (isGuarded(left)) await stopTab(def.id);
        continue;
      }
      await s.terminals.kill(def.id);
      try {
        await spawnTerminal(task, def);
        s.broadcast('terminal:reset', { id: def.id });
      } catch (e) {
        // The old process is gone either way; the tab shows why it did not start and offers Restart.
        console.error('[secrets] could not restart a tab', e);
        s.broadcast('terminal:exit', { id: def.id, exitCode: -1 });
      }
    }
  };

  /** A finished task goes back to Development; the Done page and the PR keep the one it finished on. */
  const endEnvironment = (task: Task): Partial<Task> => ({
    environment: 'development',
    environmentUntil: null,
    finishedEnvironment: task.environment,
  });

  const titleOf = (t: Task) =>
    t.workItem ? `${t.workItem.id} ${t.workItem.title}` : t.name;
  /** The ledger's records once it has loaded its stored ones; null where main has no ledger (tests). */
  const ledger = async (): Promise<Iterable<CostRecord> | null> => {
    if (!s.ledgerRecords) return null;
    await s.ledgerReady?.();
    return s.ledgerRecords();
  };
  /** Billable AI cost per task and day of a week, from the ledger: one walk per week asked. */
  const aiByTask = async (bounds: number[]): Promise<Map<string, number[]>> => {
    const byTask = new Map<string, number[]>();
    const lo = bounds[0];
    const hi = bounds[bounds.length - 1];
    for (const r of (await ledger()) ?? []) {
      const a = r.attribution;
      if (a.level !== 'task' || !r.billable || r.costEur === null) continue;
      const t = Date.parse(r.at);
      if (t < lo || t >= hi) continue;
      const day = bounds.findIndex((b, k) => t >= b && t < bounds[k + 1]);
      const days = byTask.get(a.taskId) ?? bounds.slice(0, -1).map(() => 0);
      days[day] += r.costEur;
      byTask.set(a.taskId, days);
    }
    return byTask;
  };
  /** The tasks that still exist with their time in a cost query's period: the report's and the Work items file's. */
  const costTasks = (q: CostReportQuery): WorkItemTask[] => {
    const repos = s.repos.list();
    return workItemTasks(s.store.state.tasks, {
      connectionOf: (t) =>
        s.connections.find(taskConnectionId(t, repos)) ?? null,
      repoName: (t) => {
        const home = repos.find((r) => r.id === t.repoId);
        return home ? repoNameOnGithub(home) : '';
      },
      active: (id) => s.time.activeIntervals(id),
      agent: (id) => s.time.agentIntervals(id),
      baseline: (key) => s.time.baseline(key),
      fromMs: Date.parse(q.from),
      toMs: Date.parse(q.to),
      now: Date.now(),
    });
  };
  /** The names the cost report shows for task, brain and dream ids, and each record's session and task. */
  const reportNames = (): ReportNames => ({
    tasks: Object.fromEntries(
      s.store.state.tasks.map((t) => [t.id, t.name || t.branch]),
    ),
    brains: Object.fromEntries(brain.store.list().map((b) => [b.id, b.name])),
    dreams: s.dreamNames?.() ?? {},
    ...s.ledgerLookup?.(),
  });
  /** Asks where to save a CSV and writes it; null when the dialog is cancelled. */
  const saveCsv = async (name: string, text: string) => {
    // The byte order mark: Excel on Windows reads the file as UTF-8 only with it (accents in titles and names).
    const path = await s.saveFile?.(name, `\ufeff${text}`);
    return path ? { path } : null;
  };

  /**
   * Production's bound passed: the task goes back to Development, its tabs that hold secrets start again with
   * Development values (the Setup tab stops), its `shellie run` processes stop, and the developer is told. A task
   * that is finishing is left to Finish, which ends it too.
   */
  const productionOver = (t: Task) =>
    t.environment === 'production' &&
    t.environmentUntil !== null &&
    Date.parse(t.environmentUntil) <= now();

  /** Puts the task back on Development, stops its `shellie run` processes and tells the developer. */
  const endProduction = async (task: Task) => {
    await patchTask(task.id, {
      environment: 'development',
      environmentUntil: null,
    });
    s.stopRuns?.(task.id, 'Production ended');
    tel.event('secrets.productionExpired');
    s.broadcast('notice', {
      level: 'info',
      message: `Production ended for ${titleOf(task)}`,
    });
  };

  const expireEnvironment = async (taskId: string) => {
    const task = s.store.state.tasks.find((t) => t.id === taskId);
    // A claimed task (setup, Finish, a switch) is left alone: the 30 s check comes back while it stays past its bound.
    if (!task || !productionOver(task) || inFlight.has(taskId)) return;
    inFlight.add(taskId);
    try {
      await endProduction(task);
      await respawnSecretTabs(taskById(taskId), 'production');
    } finally {
      release(taskId);
    }
  };

  /** Stops the running tabs that hold secrets (Finish on UAT or Production). */
  const stopSecretTabs = async (task: Task) => {
    for (const def of task.terminals)
      if (holdsSecrets(task, def) && s.terminals.isRunning(def.id))
        await stopTab(def.id);
  };

  /** A new tab of an agent; Claude's gets a session id of its own, so Restart resumes it. */
  const agentTerminal = (agent: AgentId): TerminalDef =>
    agent === 'claude'
      ? {
          id: randomUUID(),
          kind: 'claude',
          label: 'Claude Code',
          sessionId: randomUUID(),
        }
      : agent === 'copilot'
        ? { id: randomUUID(), kind: 'copilot', label: 'Copilot CLI' }
        : { id: randomUUID(), kind: 'opencode', label: 'OpenCode' };

  const initialTerminals = (task: Task): TerminalDef[] => {
    const defs: TerminalDef[] = [];
    if (task.setup.startClaude) defs.push(agentTerminal('claude'));
    if (task.setup.openCopilot) defs.push(agentTerminal('copilot'));
    if (task.setup.openOpencode) defs.push(agentTerminal('opencode'));
    if (task.setup.openShell)
      defs.push({
        id: randomUUID(),
        kind: 'shell',
        label: s.platform.shellLabel,
      });
    return defs;
  };

  /** The Setup tab, last in the row, running the task's setup commands. */
  const setupTerminal = (commands: string[]): TerminalDef => ({
    id: randomUUID(),
    kind: 'run',
    label: 'Setup',
    setupCommands: commands,
  });

  /**
   * The commands a Setup tab runs now when they are others than it was opened with: only for a repository whose
   * commands from the project waited for a yes when the task set it up. Null: run it as it is.
   */
  const acceptedSetupOf = async (
    task: Task,
    def: TerminalDef,
  ): Promise<string[] | null> => {
    if (!def.setupCommands || runArgs.has(def.id)) return null;
    const { repoId } = terminalWorkspace(task, def);
    const repo = s.repos.find(repoId);
    if (!repo || !(task.setup.waitedRepos ?? []).includes(repoId)) return null;
    const { config, gate } = await commandsFor(repo);
    if (!config.fromPage || refusesAgents(gate) || config.setup.length === 0)
      return null;
    return JSON.stringify(config.setup) === JSON.stringify(def.setupCommands)
      ? null
      : config.setup;
  };

  /** A task's tabs without its Setup tab: setup commands never run again by themselves. */
  const withoutSetupTab = (defs: TerminalDef[]) =>
    defs.filter((d) => !d.setupCommands);

  /** apm targets: the harness of each tab, in order, once. */
  const apmTargetsFor = (defs: TerminalDef[]): string[] => [
    ...new Set(defs.flatMap((d) => (isAgentKind(d.kind) ? [d.kind] : []))),
  ];

  /**
   * The tab targets narrowed to those the repo's apm.yml declares (#135): APM writes the packages' agent files
   * unchanged, so a target the package was not written for can leave files its harness refuses to start with.
   */
  const apmTargetsInApmYml = async (repoPath: string, targets: string[]) => {
    const declared = await readApmYmlTargets(repoPath);
    if (!declared) return targets;
    const kept = targets.filter((t) => declared.includes(t));
    const dropped = targets.filter((t) => !declared.includes(t));
    if (dropped.length > 0)
      console.info(
        kept.length > 0
          ? `[apm] skipping ${dropped.join(', ')}: apm.yml targets [${declared.join(', ')}]`
          : `[apm] apm.yml targets [${declared.join(', ')}] match no open tab`,
      );
    return kept;
  };

  /**
   * The tabs a reopened task gets back: those it had at Finish, or for tasks finished before that was kept, the
   * ones setup opens. A Claude tab without a session id continues the folder's latest session when there is one.
   * A Reopen that named an agent (`reopenAgent`) gets that agent in place of the agent tabs the task had.
   */
  const restoredTerminals = (task: Task): TerminalDef[] => {
    const had =
      task.closedTerminals.length > 0
        ? withoutSetupTab(task.closedTerminals)
        : initialTerminals(task).map((d): TerminalDef => {
            const { sessionId: _, ...rest } = d as TerminalDef;
            return rest;
          });
    const agent = task.reopenAgent;
    const defs = agent
      ? tabsWithAgent(had, agent, () => agentTerminal(agent))
      : had;
    return defs.map((d) =>
      d.kind === 'claude' &&
      !d.sessionId &&
      !hasSessionsIn(activeHome(task).worktreePath)
        ? { ...d, sessionId: randomUUID() }
        : d,
    );
  };

  /** Starts a reopened task's tabs: Claude resumes, the rest start as before; running ones are left alone. */
  const startRestored = async (task: Task, defs: TerminalDef[]) => {
    for (const def of defs) {
      if (s.terminals.isRunning(def.id)) continue;
      if (s.terminals.has(def.id)) void s.terminals.kill(def.id);
      await spawnTerminal({ ...task, terminals: defs }, def, true);
      tel.event('terminal.opened', { kind: def.kind, initial: true });
    }
  };

  const applySetupEvent = (state: SetupState, e: SetupEvent) => {
    if (e.type === 'log') state.log.push(e.line);
    else if (e.type === 'step') {
      const step = state.steps[e.index];
      if (step) {
        step.status = e.status;
        step.detail = e.detail ?? step.detail;
        step.ms = e.ms ?? step.ms;
        if (e.status === 'failed' && e.auth) step.auth = e.auth;
        else delete step.auth;
      }
    } else {
      state.finished = true;
      state.ok = e.ok;
      state.failedStep = e.failedStep ?? null;
    }
  };

  /** The other repos a reopen makes again, each with its own .shellie.yml copies and setup commands. */
  const extraRestores = async (
    task: Task,
    waits: string[],
    waitedRepos: string[],
  ): Promise<ExtraRestore[]> => {
    const out: ExtraRestore[] = [];
    for (const w of task.extraWorkspaces) {
      if (w.dropped || w.reopen === null) continue;
      const repo = s.repos.get(w.repoId);
      const { config, gate } = await commandsFor(repo);
      if (setupWaits(repo, gate)) {
        waits.push(setupWaitOf(repo.name));
        waitedRepos.push(repo.id);
      }
      out.push({
        workspaceId: w.id,
        repoId: repo.id,
        repoName: repo.name,
        repoPath: repo.path,
        worktreePath: w.worktreePath,
        branch: w.branch,
        from: w.reopen.from,
        copy: task.setup.copy ? config.copy : [],
        copyAgentConfig: task.setup.copy && config.copyAgentConfig !== false,
        localFiles: localFilesOf(repo),
        commands: config.setup,
      });
    }
    return out;
  };

  /** Clears every workspace's reopen mark, in the same store write as `patch`. */
  const endReopen = (taskId: string, patch: Partial<Task>) =>
    mutateTask(taskId, (t) => {
      Object.assign(t, patch, { reopen: null });
      delete t.reopenAgent;
      for (const w of t.extraWorkspaces) w.reopen = null;
    });

  /**
   * Where a reopened workspace's branch comes from: the local branch (null), else `origin/<branch>`, else the last
   * commit of its Finish summary, else its base: a branch that is gone for good starts again from there (#178).
   */
  const restoreSource = async (
    repoPath: string,
    ws: Pick<
      WorkspaceView,
      'id' | 'repoId' | 'branch' | 'summary' | 'baseSha' | 'baseRef'
    >,
  ): Promise<{
    from: string | null;
    via: 'branch' | 'origin' | 'commit' | 'base';
  }> => {
    if (await s.git.branchExists(repoPath, ws.branch))
      return { from: null, via: 'branch' };
    const remote = `origin/${ws.branch}`;
    await s.git.fetch(repoPath, remote).catch(() => false);
    const head = ws.summary?.commits[0]?.sha;
    if (await s.git.commitExists(repoPath, `refs/remotes/${remote}`))
      return { from: remote, via: 'origin' };
    if (head && (await s.git.commitExists(repoPath, head)))
      return { from: head, via: 'commit' };
    for (const base of [ws.baseSha, ws.baseRef])
      if (base && (await s.git.commitExists(repoPath, base)))
        return { from: base, via: 'base' };
    // The home keeps the message it had before #48; another repo's names that repo.
    const what =
      ws.id === HOME_ID
        ? `Branch ${ws.branch}`
        : `${s.repos.find(ws.repoId)?.name ?? path.basename(repoPath)}: branch ${ws.branch}`;
    throw new Error(
      `${what} cannot be restored: it was deleted, is not on origin, and its base is gone too`,
    );
  };

  /** The work item for task.md; undefined when there is none or Azure DevOps does not answer in time, so setup goes on. */
  const WORK_ITEM_DETAILS_TIMEOUT_MS = 8_000;
  /** The whole read behind the setup step's label (item and states); past it the step keeps its old wording. */
  const START_LABEL_TIMEOUT_MS = 3_000;
  /** How long the update step trusts the label's read; an older one is read again. */
  const START_READ_MAX_AGE_MS = 60_000;
  const workItemDetails = async (
    task: Task,
    repo: Repo,
  ): Promise<ItemDetails | undefined> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!task.workItem || !connectionId) return undefined;
    try {
      const connection = s.connections.get(connectionId);
      return await withTimeout(
        s.trackers
          .tracker(connection.id)
          .items.details(itemKeyOf(task, connection))
          .then((d) =>
            d.headline.length + d.texts.length + d.other.length > 0
              ? d
              : undefined,
          ),
        WORK_ITEM_DETAILS_TIMEOUT_MS,
        () => undefined,
      );
    } catch {
      return undefined;
    }
  };

  /**
   * The brain whose context task.md gets: of the work item's project (as Azure DevOps says, else as stored, else
   * the connection's). A project learned from Azure DevOps is stored on the task's work item. A task without a work
   * item gets its connection's project's (#359).
   */
  const setupBrain = async (
    task: Task,
    repo: Repo,
    details: ItemDetails | undefined,
  ): Promise<SetupPlan['brain']> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!connectionId) return undefined;
    const learned = task.workItem ? details?.place : undefined;
    if (
      typeof learned === 'string' &&
      learned &&
      task.workItem?.project !== learned
    )
      await mutateTask(task.id, (t) => {
        if (t.workItem) t.workItem.project = learned;
      });
    const b = contextBrain(
      taskBrainOf(
        brain.store,
        connectionId,
        (typeof learned === 'string' && learned) || task.workItem?.project,
        projectOf,
        isGithub,
      ),
    );
    return b ? { id: b.id, name: b.name, path: b.path } : undefined;
  };

  const opencodeSessionTurns = (task: Task) =>
    opencodeTaskTurns(
      task,
      s.opencodeSessionTexts,
      '[brain] OpenCode sessions not read for lessons',
    );
  const claudeSessionTurns = (task: Task) => claudeTaskTurns(task, sessionFile);

  /**
   * Adds `text` to the brain as a source called `name` (written to a temp file first: the source takes the file's
   * name) and queues `job` on it. A refused source is logged; an I/O failure throws.
   */
  const addTempSource = async (
    b: Brain,
    name: string,
    text: string,
    job: BrainJobKind,
  ) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-brain-'));
    try {
      const file = path.join(tmp, name);
      await fs.writeFile(file, text);
      const r = await addSource(s.git, b.path, { file }, 'task');
      if (r.ok) brain.runner.enqueue(b.id, job, r.path);
      else console.error(`[brain] ${name} not added at finish:`, r.message);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  };

  /** How long Finish waits for the count of the task's brain use. */
  const USE_COUNT_TIMEOUT_MS = 4_000;

  /**
   * Finish, before the worktrees go: the task's close line in its brain's log.md and, when asked, its task.md
   * added as a source and captured. A brain that fails is logged; it never fails the finish.
   */
  const brainAtFinish = async (
    task: Task,
    options: FinishOptions,
    link: string,
  ) => {
    const b = taskBrain(task);
    if (!b) return;
    // How much the task's agent used the brain: counts only, so it can be seen whether a brain helps tasks at all.
    try {
      // Long sessions are long files: Finish waits a few seconds for the count, not longer.
      const use = await withTimeout(
        claudeBrainUse(claudeSessionFilesOf(task), b.path),
        USE_COUNT_TIMEOUT_MS,
        () => null,
      );
      if (!use) throw new Error('the sessions took too long to read');
      tel.event(
        'task.brain.use',
        {
          used: use.reads + use.searches + use.asks > 0,
          canRead: Boolean(brainToRead(task)),
        },
        {
          asks: use.asks,
          files: use.fileCount,
          reads: use.reads,
          searches: use.searches,
          tokens: useTokens(use),
          sessions: use.sessions,
        },
      );
    } catch (e) {
      console.error('[brain] brain use not counted at finish', e);
    }
    const taskMd = taskFile(task);
    if (options.captureLessons) {
      // What the developer and the agents said in the task's sessions (Claude's first), as a source the /lessons skill reads.
      try {
        const digest = sessionDigest(task.workItem?.title ?? task.name, [
          ...(await claudeSessionTurns(task)),
          ...opencodeSessionTurns(task),
        ]);
        if (digest) {
          // The task's repositories, by the brain's repository page where it has one, for the lessons' livesInRepository.
          const repos = await Promise.all(
            taskWorkspaces(task).flatMap((w) => {
              const r = s.repos.find(w.repoId);
              return r
                ? [
                    s.git
                      .remoteUrl(r.path, 'origin')
                      .catch(() => null)
                      .then((remoteUrl) => ({
                        name: r.name,
                        remoteUrl: remoteUrl || null,
                      })),
                  ]
                : [];
            }),
          );
          const section = taskRepositoriesSection(
            repos,
            (await readShelliePages(b.path)).repositories,
          );
          await addTempSource(
            b,
            `${task.slug}-session.md`,
            section ? `${digest}\n${section}` : digest,
            'lessons',
          );
        }
      } catch (e) {
        console.error('[brain] lessons not captured at finish', e);
      }
    }
    if (options.captureTaskMd && (await pathExists(taskMd))) {
      // A copy named after the task, so the source's name says which task it was.
      try {
        await addTempSource(
          b,
          `${task.slug}-task.md`,
          withoutContext(await fs.readFile(taskMd, 'utf8')),
          'capture',
        );
      } catch (e) {
        console.error('[brain] task.md not captured at finish', e);
      }
    }
    try {
      await appendLog(
        s.git,
        b.path,
        closeLine(
          new Date(now()),
          task.workItem?.id ?? null,
          task.workItem?.title ?? task.name,
          link,
        ),
      );
    } catch (e) {
      console.error('[brain] close line not logged at finish', e);
    }
  };

  /** The brain's index appended to task.md, after refreshing its wiki mirror (a failed or slow refresh only warns). */
  const BRAIN_REFRESH_TIMEOUT_MS = 8_000;
  const brainContext = async (
    b: NonNullable<SetupPlan['brain']>,
    taskFilePath: string,
  ): Promise<{ detail: string; warn: boolean }> => {
    let detail: string | null = null;
    let warn = false;
    if (brain.store.get(b.id)?.wiki) {
      const r = await withTimeout<RefreshResult>(
        brainHandlers['brain:refresh'](b.id, true).catch((e: unknown) => ({
          ok: false,
          message: errorMessage(e),
        })),
        BRAIN_REFRESH_TIMEOUT_MS,
        () => ({ ok: false, message: 'timed out' }),
      );
      if (!r.ok) {
        detail = `brain not refreshed: ${r.message}`;
        warn = true;
      }
    }
    const indexMd = await fs.readFile(path.join(b.path, 'index.md'), 'utf8');
    detail = await appendBrainContext(b, taskFilePath, indexMd, detail);
    return { detail, warn };
  };

  /** A task without a repo (#225): its scratch folder, task.md with the project's brain, and its tabs. */
  const noRepoPlan = (
    task: Task,
    repositories?: BriefRepository[],
  ): SetupPlan => {
    const defs = initialTerminals(task);
    const b = taskBrain(task);
    return {
      taskId: task.id,
      repoPath: '',
      worktreePath: task.worktreePath,
      branch: '',
      baseRef: '',
      copy: [],
      commands: [],
      taskMd: renderTaskMd(task, {}, undefined, repositories),
      taskFilePath: taskFile(task),
      startTerminalsLabel:
        defs.length > 0 ? defs.map((d) => d.label).join(', ') : null,
      updateWorkItem: false,
      noRepo: true,
      ...(b?.options.contextInTaskMd
        ? { brain: { id: b.id, name: b.name, path: b.path } }
        : {}),
    };
  };

  type StartRead = {
    detail: string;
    current: Parameters<typeof planStartUpdate>[0];
    states: Parameters<typeof planStartUpdate>[1];
    at: number;
  };

  /**
   * The work item and its states as Start reads them, with what the work item step will do by the rule Start uses;
   * undefined when the item or its states are not known. The update step reuses the read (#565).
   */
  const startRead = async (
    task: Task,
    repo: Repo,
    startSettings: StartSettings,
  ): Promise<StartRead | undefined> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!task.workItem || !connectionId) return undefined;
    if (!startSettings.moveToInProgress && !startSettings.assignToMe)
      return undefined;
    try {
      const connection = s.connections.get(connectionId);
      const client = s.trackers.tracker(connection.id);
      const user = connection.userUniqueName;
      if (startSettings.assignToMe && !user) return undefined;
      // One budget for the whole read: a slow tracker never holds Start up for a label.
      return await withTimeout(
        (async () => {
          const current = await client.items.forStart(
            itemKeyOf(task, connection),
          );
          const states = await client.items.typeStates(
            connection.project,
            current.type,
          );
          const { detail } = planStartUpdate(
            current,
            states,
            startSettings,
            user,
            connection.provider,
          );
          return { detail, current, states, at: Date.now() };
        })(),
        START_LABEL_TIMEOUT_MS,
        () => undefined,
      );
    } catch {
      return undefined;
    }
  };

  /** The home's setup commands from the project waited for a yes when the task was set up. */
  const homeWaited = (task: Task): boolean =>
    task.repoId !== null &&
    (task.setup.waitedRepos ?? []).includes(task.repoId);

  /** Remembers that these repositories' setup waited for a yes in the task: a setup by hand then runs what is accepted. */
  const setupWaited = async (taskId: string, repoIds: string[]) => {
    const known = taskById(taskId).setup.waitedRepos ?? [];
    if (repoIds.every((id) => known.includes(id))) return;
    await mutateTask(taskId, (t) => {
      t.setup.waitedRepos = [
        ...new Set([...(t.setup.waitedRepos ?? []), ...repoIds]),
      ];
    });
  };

  /**
   * The setup plan, with the work item read behind its label for the update step to reuse. `first`: the task's first
   * setup, not a retry.
   */
  const buildPlan = async (
    task: Task,
    first: boolean,
  ): Promise<{ plan: SetupPlan; read?: StartRead }> => {
    // A task folder's brief lists the project's repositories; the commits seen for the first time are stored now.
    // Read beside the work item and the config: a slow remote must not hold Start up twice.
    const listing = briefListOf(task.id).catch(() => undefined);
    if (task.repoId === null) return { plan: noRepoPlan(task, await listing) };
    const repo = s.repos.get(task.repoId);
    const reopening = isReopening(task);
    const startSettings = startSettingsFor(task, repo);
    // Side by side, so Start waits for the slowest read and not for all of them.
    const [{ config, gate }, details, read, repositories] = await Promise.all([
      commandsFor(repo),
      workItemDetails(task, repo),
      reopening ? undefined : startRead(task, repo, startSettings),
      listing,
    ]);
    const brainOfTask = await setupBrain(task, repo, details);
    const defs = reopening ? restoredTerminals(task) : initialTerminals(task);
    const hasApm =
      config.apm !== false &&
      (await pathExists(path.join(repo.path, 'apm.yml')));
    const repoPaths = Object.fromEntries(
      taskWorkspaces(task).flatMap((w) => {
        try {
          return [[w.repoId, s.repos.get(w.repoId).path]];
        } catch {
          return [];
        }
      }),
    );
    const updateDetail = read?.detail;
    // The repositories whose page commands nobody accepted here: setup says so, and runs none of them.
    const homeRuns = !(reopening && task.reopen === null);
    const waitedRepos: string[] = [];
    if (homeRuns && setupWaits(repo, gate)) waitedRepos.push(repo.id);
    const commands = setupOf(config, task.setup.commands, homeWaited(task));
    // Only the home repository installs agent packages, so only its line names them.
    const homeLine = homeRuns ? setupWaitLineOf(repo, gate) : null;
    const waits = homeLine ? [homeLine] : [];
    // Once per task, when it first starts. Counts per state only: no repository, command or name.
    if (first && !reopening)
      tel.event('commands.gate', undefined, {
        file: gate.state === 'file' ? 1 : 0,
        accepted: gate.state === 'accepted' ? 1 : 0,
        waiting: gate.state === 'waiting' ? 1 : 0,
        never: gate.state === 'never' ? 1 : 0,
      });
    const restores = reopening
      ? await extraRestores(task, waits, waitedRepos)
      : undefined;
    await setupWaited(task.id, waitedRepos);
    const taskMdOf = (d: ItemDetails | undefined = details) =>
      renderTaskMd(task, repoPaths, d, repositories);
    const plan: SetupPlan = {
      taskId: task.id,
      repoId: repo.id,
      repoPath: repo.path,
      worktreePath: task.worktreePath,
      branch: task.branch,
      baseRef: task.baseRef,
      copy: task.setup.copy ? config.copy : [],
      copyAgentConfig: task.setup.copy && config.copyAgentConfig !== false,
      localFiles: localFilesOf(repo),
      commands,
      cloneNodeModules:
        Boolean(s.platform.cloneDir) &&
        commands.some((c) => c.trim() === 'npm ci'),
      apmTargets: hasApm
        ? config.apm
          ? apmTargetsOfList(config.apm, apmTargetsFor(defs))
          : await apmTargetsInApmYml(repo.path, apmTargetsFor(defs))
        : [],
      taskMd: taskMdOf(),
      taskFilePath: taskFile(task),
      taskMdMovedTo: (state) =>
        taskMdOf(details && withItemState(details, state)),
      startTerminalsLabel:
        defs.length > 0 ? defs.map((d) => d.label).join(', ') : null,
      ...(updateDetail ? { updateDetail } : {}),
      // A reopened task leaves its work item alone.
      updateWorkItem:
        !reopening &&
        Boolean(
          task.workItem &&
          taskConnectionId(task, [repo]) &&
          (startSettings.moveToInProgress || startSettings.assignToMe),
        ),
      ...(task.reopen
        ? { restore: { from: task.reopen.from } }
        : task.existingBranch
          ? { restore: { from: null } }
          : {}),
      ...(reopening
        ? {
            // Only workspaces Reopen marked are made again; the home's mark is absent when dropped or kept.
            skipHome: task.reopen === null,
            extraRestores: restores,
          }
        : {}),
      ...(waits.length > 0 ? { commandsWait: waits } : {}),
      ...(brainOfTask ? { brain: brainOfTask } : {}),
    };
    return read ? { plan, read } : { plan };
  };

  /** Runs the setup. The caller must hold the in-flight claim; it is released before the final 'finished' event. */
  const runSetup = async (
    taskId: string,
    finished?: SetupStepDef[],
  ): Promise<void> => {
    let state: SetupState | undefined;
    let finishedEvent: SetupEvent | null = null;
    const t0 = Date.now();
    let steps: ReturnType<typeof planSteps> = [];
    const report = (ok: boolean, failedStep: number | null) =>
      tel.event(
        'setup.finished',
        {
          ok,
          retry: finished !== undefined,
          failedStep:
            failedStep === null
              ? 'none'
              : (steps[failedStep]?.kind ?? 'unknown'),
        },
        { durationMs: Date.now() - t0, steps: steps.length },
      );
    try {
      const task = taskById(taskId);
      const built = await buildPlan(task, finished === undefined);
      const { plan } = built;
      // A retry reads the item again: its state may have changed since.
      let preread = finished === undefined ? built.read : undefined;
      steps = planSteps(plan);
      const resume = finished ? resumeSteps(steps, finished) : null;
      const current: SetupState = {
        // Done before stays done, also behind a step that fails again: the next retry does not run it twice.
        steps: steps.map((def, i) => ({
          def,
          status: resume?.done.has(i) ? 'done' : 'todo',
        })),
        log: [],
        finished: false,
        ok: null,
        failedStep: null,
      };
      state = current;
      setupStates.set(taskId, current);
      const result = await s.runner.run(plan, {
        ...resume,
        onEvent: (e) => {
          applySetupEvent(current, e);
          if (e.type === 'step' && e.ms !== undefined)
            tel.metric(
              `setup.step.${steps[e.index]?.kind ?? 'unknown'}`,
              e.ms,
              {
                status: e.status,
              },
            );
          if (e.type === 'step' && e.copied) {
            tel.metric('setup.copy.files', e.copied.files);
            tel.metric('setup.copy.bytes', e.copied.bytes);
          }
          // Hold back 'finished' until the task status is persisted, so listeners never see a stale status.
          if (e.type === 'finished') finishedEvent = e;
          else s.broadcast('setup', e);
        },
        onBaseSha: async (baseSha) => {
          await patchTask(taskId, { baseSha });
        },
        startTerminals: async (commands) => {
          // The environment as it is now, not as it was when setup began: Production may have ended meanwhile.
          if (productionOver(taskById(taskId)))
            await endProduction(taskById(taskId));
          const live = taskById(taskId);
          const cur: Task = {
            ...task,
            environment: live.environment,
            environmentUntil: live.environmentUntil,
            // With the project setup learned, for the brain's --add-dir.
            workItem: live.workItem,
          };
          const setupTab = commands.length > 0 ? [setupTerminal(commands)] : [];
          if (isReopening(cur)) {
            const restored = restoredTerminals(cur);
            await startRestored(cur, restored);
            for (const def of setupTab) {
              await spawnTerminal({ ...cur, terminals: restored }, def);
              tel.event('terminal.opened', { kind: def.kind, initial: true });
            }
            await updateTerminals(taskId, () => [...restored, ...setupTab]);
            return;
          }
          const defs = [...initialTerminals(cur), ...setupTab];
          for (const def of defs) {
            await spawnTerminal({ ...cur, terminals: defs }, def);
            tel.event('terminal.opened', { kind: def.kind, initial: true });
          }
          await updateTerminals(taskId, (list) => [...list, ...defs]);
        },
        updateWorkItem: async () => {
          // Never planned for a task without a repo: the repo's settings say how to update the work item.
          if (task.repoId === null) return { detail: 'Skipped', warn: false };
          try {
            const repo = s.repos.get(task.repoId);
            const connection = s.connections.get(
              taskConnectionId(task, [repo])!,
            );
            const startSettings = startSettingsFor(task, repo);
            const client = s.trackers.tracker(connection.id);
            const key = itemKeyOf(task, connection);
            // The label's read when it is fresh, used once; otherwise read again.
            const fresh =
              preread && Date.now() - preread.at < START_READ_MAX_AGE_MS
                ? preread
                : undefined;
            preread = undefined;
            const current =
              fresh?.current ?? (await client.items.forStart(key));
            const states =
              fresh?.states ??
              (await client.items.typeStates(connection.project, current.type));
            // Connections saved before the unique name was stored have none; look it up once.
            let user = connection.userUniqueName;
            if (!user && startSettings.assignToMe)
              user = await verifyConnection(connection.id)
                .then((c) => c.userUniqueName)
                .catch(() => null);
            const plan = planStartUpdate(
              current,
              states,
              startSettings,
              user,
              connection.provider,
            );
            if (plan.state || plan.assignTo)
              await client.items.update(key, {
                ...(plan.state ? { state: plan.state } : {}),
                ...(plan.assignTo ? { assignedTo: plan.assignTo } : {}),
              });
            tel.event('workitem.startUpdated', {
              moved: Boolean(plan.state),
              assigned: Boolean(plan.assignTo),
            });
            return {
              detail: plan.detail,
              warn: false,
              ...(plan.state ? { state: plan.state } : {}),
            };
          } catch (e) {
            tel.event('workitem.startUpdated', { failed: true });
            throw e;
          }
        },
        ...(plan.brain
          ? {
              brainContext: () => brainContext(plan.brain!, plan.taskFilePath),
            }
          : {}),
      });
      if (result.ok && isReopening(task))
        await endReopen(taskId, {
          status: 'ready',
          finishedAt: null,
          closedTerminals: [],
        });
      else
        await patchTask(taskId, {
          status: result.ok ? 'ready' : 'setup-failed',
        });
      report(result.ok, result.ok ? null : current.failedStep);
    } catch (e) {
      const message = errorMessage(e);
      report(false, null);
      tel.exception(e, { source: 'setup' });
      s.broadcast('notice', {
        level: 'error',
        message: `Setup failed: ${message}`,
        go: { kind: 'setup', taskId },
      });
      if (state) {
        state.finished = true;
        state.ok = false;
      }
      finishedEvent = { taskId, type: 'finished', ok: false };
      try {
        await patchTask(taskId, { status: 'setup-failed' });
      } catch {
        // the store itself is failing; nothing more we can persist
      }
    } finally {
      release(taskId);
    }
    if (finishedEvent) s.broadcast('setup', finishedEvent);
  };

  const startSetupInBackground = (
    taskId: string,
    finished?: SetupStepDef[],
  ) => {
    void runSetup(taskId, finished);
  };

  /** Where the project's repositories are read for `task`: its connection's folders and its brain's pages. */
  const projectReads = (task: Task | null) => ({
    repos: s.repos.list(),
    pagesDir: task ? (taskBrain(task)?.path ?? null) : null,
    remotes: {
      remoteUrl:
        s.brain && 'remoteUrl' in s.brain && s.brain.remoteUrl
          ? s.brain.remoteUrl
          : (p: string) => s.git.remoteUrl(p, 'origin'),
    },
  });

  /**
   * The project's repositories for a task folder's brief, with the commit each was first given; the commits seen for
   * the first time are stored in `repoCommits`. Undefined for a task made before task folders and a task with no
   * project. A failure to read them never stops a brief: it is written without the list.
   */
  const briefListOf = async (
    taskId: string,
  ): Promise<BriefRepository[] | undefined> => {
    const task = taskById(taskId);
    if (!task.taskFolder) return undefined;
    const connectionId = taskConnectionId(task, s.repos.list());
    if (!connectionId) return undefined;
    try {
      const listed = await briefRepositories(connectionId, task, {
        ...projectReads(task),
        head: async (dir) =>
          (await s.git.run(dir, ['rev-parse', 'HEAD'])).trim(),
      });
      // Read again: a use may have stored a commit meanwhile, and the first one stays.
      await mutateTask(taskId, (t) => {
        const next = newRepoCommits(t, listed);
        if (next) t.repoCommits = next;
      });
      const kept = taskById(taskId).repoCommits;
      return listed.map((r) => ({ ...r, commit: kept[r.repoId] ?? r.commit }));
    } catch (e) {
      console.warn('[brief] repositories not listed', errorMessage(e));
      return undefined;
    }
  };

  /**
   * Rewrites a task-folder task's task.md with today's head (its workspaces, the project's repositories, the
   * instructions), keeping what follows Shellie's note: the work item, the brain's Context, the dream and the person's
   * notes. Run after each `shellie use` and on Reopen. A task made before task folders, and a file whose note line was
   * edited away, are left as they are.
   */
  const writeBrief = async (taskId: string): Promise<void> => {
    if (!taskById(taskId).taskFolder) return;
    const repositories = await briefListOf(taskId);
    const task = taskById(taskId);
    const file = taskFile(task);
    const repoPaths = Object.fromEntries(
      taskWorkspaces(task).flatMap((w) => {
        const r = s.repos.find(w.repoId);
        return r ? [[w.repoId, r.path]] : [];
      }),
    );
    const head = renderTaskMd(
      { ...task, dreamBriefing: undefined },
      repoPaths,
      undefined,
      repositories,
    );
    const old = await fs.readFile(file, 'utf8').catch(() => null);
    const next =
      old === null
        ? renderTaskMd(task, repoPaths, undefined, repositories)
        : rewriteBriefHead(old, head, [TASK_MD_NOTE, NO_REPO_TASK_MD_NOTE]);
    if (next === null || next === old) return;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, next, 'utf8');
  };

  /** The project's repositories for `shellie use` in `task`: its connection's folders and its brain's pages. */
  const useTargetsOf = async (task: Task): Promise<ProjectRepositories> => {
    const connectionId = taskConnectionId(task, s.repos.list());
    if (!connectionId)
      return {
        targets: [],
        pageNames: new Map(),
        defaultBranch: new Map(),
        lines: new Map(),
        relations: new Map(),
      };
    return projectRepositories({
      ...projectReads(task),
      connectionId,
      prefer: new Set(activeWorkspaces(task).map((w) => w.repoId)),
    });
  };

  /** A repository of the project as the window sees it: no folder path, only whether it is here. */
  const windowRow = (t: UseTarget): ProjectRepository => ({
    repoId: t.repoId,
    name: t.name,
    role: t.role,
    here: t.path !== '',
  });

  /** Per task, the `shellie use` running now: uses of one task run one after another. */
  const useQueue = new Map<string, Promise<unknown>>();

  /**
   * `shellie use`: the task's worktree of the repository `pick` chooses from the project's, made in the task folder on
   * the task's branch when the task has none (fetch, worktree, copies, node_modules, its `setup:` commands in a run
   * tab `setup · <repo>`), then the brief is rewritten. A task without a repository gets it as its home. The task
   * stays ready and its claim is not held, so tabs and `shellie run` go on; Finish, Discard, Reopen and the setup's
   * retry and cancel are refused meanwhile (`usingRepository`). Uses of one task wait for each other, so a second use
   * of a repository answers `already`; a use that stopped after its worktree was made is finished by the next one.
   * A refusal rejects with `UseRefused`.
   */
  const useBy = (
    taskId: string,
    pick: (r: ProjectRepositories) => { repo: UseTarget } | { error: string },
    via: 'agent' | 'button',
    out: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<UseResult> => {
    const before = useQueue.get(taskId) ?? Promise.resolve();
    const run = before
      .catch(() => {})
      .then(() => useNow(taskId, pick, via, out, signal));
    const tail = run.catch(() => {});
    useQueue.set(taskId, tail);
    void tail.then(() => {
      if (useQueue.get(taskId) === tail) useQueue.delete(taskId);
    });
    return run;
  };

  type UseResult = { path: string; already: boolean; setupTab?: string };

  const useNow = async (
    taskId: string,
    pick: (r: ProjectRepositories) => { repo: UseTarget } | { error: string },
    via: 'agent' | 'button',
    out: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<UseResult> => {
    const outcome = (o: 'made' | 'already' | 'refused' | 'failed') =>
      tel.event('task.useRepository', { outcome: o, via });
    const refuse = (sentence: string): never => {
      outcome('refused');
      throw new UseRefused(sentence);
    };
    if (signal?.aborted) throw new Error('Cancelled');
    const asTask = useRefusal(taskById(taskId), null);
    if (asTask) refuse(asTask);
    const repos = await useTargetsOf(taskById(taskId));
    const picked = pick(repos);
    if ('error' in picked) return refuse(picked.error);
    const target = picked.repo;
    // Read again after the await: Finish or a switch may have started meanwhile.
    const task = taskById(taskId);
    const again = useRefusal(task, null);
    if (again) refuse(again);
    const have = activeWorkspaces(task).find((w) => w.repoId === target.repoId);
    const unfinished =
      have &&
      (have.id === HOME_ID
        ? task.homeUseIncomplete === true
        : task.extraWorkspaces.some(
            (w) => w.id === have.id && w.useIncomplete === true,
          ));
    if (have && !unfinished) {
      outcome('already');
      return { path: have.worktreePath, already: true };
    }
    if (!have) {
      const why = useRefusal(task, target);
      if (why) refuse(why);
    }
    const { gate: now } = await commandsFor(s.repos.get(target.repoId)).catch(
      (e: unknown) => {
        if (e instanceof PageSettingsUnread) return refuse(e.message);
        throw e;
      },
    );
    // An agent never sets up a repository whose commands wait for a person's yes, not even with the old ones.
    if (via === 'agent' && refusesAgents(now))
      refuse(agentRefusalOf(target.name, now));
    if (signal?.aborted) throw new Error('Cancelled');
    // Checked and marked with no await between: Finish, Discard, Reopen and setup claim synchronously too.
    if (inFlight.has(taskId))
      refuse('This task is busy. Try again when it is done.');
    usingRepository.add(taskId);
    try {
      const made = await makeUsed(taskId, target, repos, out, have ?? null);
      outcome('made');
      // The button has no setup page of its own to say it on.
      const repo = s.repos.get(target.repoId);
      const { gate } = await commandsFor(repo).catch(() => ({ gate: null }));
      if (via === 'button' && gate && setupWaits(repo, gate)) {
        await setupWaited(taskId, [repo.id]);
        s.broadcast('notice', {
          level: 'warn',
          message: setupWaitOf(target.name),
        });
      }
      return made;
    } catch (e) {
      outcome('failed');
      throw e;
    } finally {
      usingRepository.delete(taskId);
    }
  };

  /**
   * Makes the used repository's worktree through the setup runner, or finishes one an earlier use left (`resume`).
   * A task without a repository gets it as its home: its repository, a branch from the repository's branch pattern,
   * its base and its worktree.
   */
  const makeUsed = async (
    taskId: string,
    target: UseTarget,
    repos: ProjectRepositories,
    out: (line: string) => void,
    resume: {
      id: string;
      worktreePath: string;
      branch: string;
      baseRef: string;
    } | null,
  ): Promise<UseResult> => {
    const task = taskById(taskId);
    const taskFolder = task.taskFolder!;
    const repo = s.repos.get(target.repoId);
    const { config } = await commandsFor(repo);
    const promote = !resume && hasNoRepo(task);
    const isHome = promote || resume?.id === HOME_ID;
    let worktreePath: string;
    let baseRef: string;
    let branch: string;
    if (resume) {
      ({ worktreePath, baseRef, branch } = resume);
    } else {
      worktreePath = await usedFolder(task, taskFolder, target.name, repo.path);
      const defaultBranch = repos.defaultBranch.get(repo.id);
      baseRef = defaultBranch
        ? useBaseRef(
            defaultBranch,
            (await s.git.remoteUrl(repo.path, 'origin')) !== null,
          )
        : await s.git.defaultBaseRef(repo.path);
      branch = promote
        ? await freshBranch(repo.path, config.branch, task)
        : task.branch;
    }
    let workspaceId: string = resume && !isHome ? resume.id : randomUUID();
    const commands = config.setup;
    const copy = promote || task.setup.copy;
    const plan: SetupPlan = {
      taskId,
      repoPath: '',
      worktreePath: task.worktreePath,
      branch: task.branch,
      baseRef: task.baseRef,
      copy: [],
      commands: [],
      taskMd: '',
      taskFilePath: taskFile(task),
      startTerminalsLabel: null,
      updateWorkItem: false,
      skipHome: true,
      extraNew: [
        {
          workspaceId,
          repoId: repo.id,
          repoName: target.name,
          repoPath: repo.path,
          branch,
          baseRef,
          worktreePath,
          copy: copy ? config.copy : [],
          copyAgentConfig: copy && config.copyAgentConfig !== false,
          localFiles: localFilesOf(repo),
          cloneNodeModules:
            Boolean(s.platform.cloneDir) &&
            commands.some((c) => c.trim() === 'npm ci'),
          commands,
        },
      ],
    };
    const steps = planSteps(plan);
    let failed: { label: string; detail: string } | null = null;
    let made = resume !== null;
    let setupTab: string | undefined;
    const result = await s.runner.run(plan, {
      onEvent: (e) => {
        if (e.type === 'log') out(e.line);
        else if (e.type === 'step' && e.status === 'running')
          out(`${steps[e.index]?.label ?? 'Step'}...`);
        else if (e.type === 'step' && e.status === 'failed')
          failed = {
            label: steps[e.index]?.label ?? 'a step',
            detail: e.detail ?? 'it failed',
          };
      },
      startTerminals: async () => {},
      onNewWorktree: async (_id, baseSha) => {
        const sha =
          baseSha ??
          (await s.git
            .mergeBase(worktreePath, 'HEAD', baseRef)
            .catch(() => null));
        // Stored as soon as the worktree exists, marked unfinished until the use ends well, so a scan never joins
        // it as found and the next use finishes what this one could not; one a scan joined meanwhile becomes this one.
        await mutateTask(taskId, (t) => {
          t.detachedPaths = t.detachedPaths.filter(
            (p) => !samePath(p, worktreePath),
          );
          if (samePath(t.worktreePath, worktreePath) && t.repoId !== null)
            return;
          if (t.repoId === null) {
            t.repoId = repo.id;
            t.branch = branch;
            t.baseRef = baseRef;
            t.baseSha = sha;
            t.worktreePath = worktreePath;
            t.setup = { ...t.setup, copy: true, commands };
            t.homeUseIncomplete = true;
            return;
          }
          const joined = t.extraWorkspaces.find((w) =>
            samePath(w.worktreePath, worktreePath),
          );
          if (joined) {
            joined.source = 'use';
            joined.dropped = false;
            joined.useIncomplete ??= !resume;
            workspaceId = joined.id;
            return;
          }
          const w: Workspace = {
            id: workspaceId,
            repoId: repo.id,
            branch,
            worktreePath,
            baseRef,
            baseSha: sha,
            source: 'use',
            summary: null,
            pullRequest: null,
            reopen: null,
            dropped: false,
            useIncomplete: true,
          };
          t.extraWorkspaces.push(w);
        });
        made = true;
      },
      startWorkspaceSetup: async (_id, cmds) => {
        const label = `setup · ${target.name}`;
        const def: TerminalDef = {
          id: randomUUID(),
          kind: 'run',
          label,
          setupCommands: cmds,
          // The home's tab has no workspace: it runs in the task's home.
          ...(isHome ? {} : { workspaceId }),
        };
        const live = taskById(taskId);
        await spawnTerminal(
          { ...live, terminals: [...live.terminals, def] },
          def,
        );
        tel.event('terminal.opened', { kind: def.kind, initial: false });
        await updateTerminals(taskId, (list) => [...list, def]);
        setupTab = label;
      },
    });
    if (!result.ok) {
      const f = failed as { label: string; detail: string } | null;
      const what = f ? `${f.label} failed: ${f.detail}` : 'its setup failed';
      throw new UseFailed(
        made
          ? `The worktree of ${target.name} is at ${worktreePath}, but ${what}. Run shellie use ${target.name} again to finish it.`
          : `${target.name} could not be added to this task: ${what}`,
      );
    }
    await mutateTask(taskId, (t) => {
      if (isHome) delete t.homeUseIncomplete;
      else
        for (const w of t.extraWorkspaces)
          if (samePath(w.worktreePath, worktreePath)) delete w.useIncomplete;
    });
    try {
      await writeBrief(taskId);
    } catch (e) {
      out(`The brief was not rewritten: ${errorMessage(e)}`);
    }
    if (setupTab)
      out(
        `${target.name}'s setup runs in the tab ${setupTab}. Wait for it to end before you build or test there.`,
      );
    return {
      path: worktreePath,
      already: false,
      ...(setupTab ? { setupTab } : {}),
    };
  };

  /**
   * The folder a used repository's worktree gets in the task folder: its own name when this task once had it there
   * and it was removed from the task (made again when it is gone, finished when it is this repository's worktree
   * still), else a name not yet in the task folder.
   */
  const usedFolder = async (
    task: Task,
    taskFolder: string,
    name: string,
    repoPath: string,
  ): Promise<string> => {
    const own = path.join(
      taskFolder,
      taskRepositoryFolderName(name, new Set()),
    );
    if (task.detachedPaths.some((p) => samePath(p, own))) {
      if (!(await pathExists(own))) return own;
      const [theirs, ours] = await Promise.all([
        s.git.commonDir(own).catch(() => null),
        s.git.commonDir(repoPath).catch(() => null),
      ]);
      if (theirs && ours && samePath(theirs, ours)) return own;
    }
    const taken = new Set(await fs.readdir(taskFolder).catch(() => []));
    return path.join(taskFolder, taskRepositoryFolderName(name, taken));
  };

  /**
   * The branch a task without a repository gets when its first `shellie use` makes it the home: the repository's
   * branch pattern filled from the task's work item or name, with `-2`, `-3` … when the repository has that branch.
   */
  const freshBranch = async (
    repoPath: string,
    template: string,
    task: Task,
  ): Promise<string> => {
    const base = renderBranch(template, {
      workItem: task.workItem,
      name: task.name,
    });
    if (!(await s.git.validBranchName(repoPath, base)))
      throw new Error(`"${base}" is not a valid branch name`);
    let branch = base;
    for (let n = 2; await s.git.branchExists(repoPath, branch); n++)
      branch = `${base}-${n}`;
    return branch;
  };

  /** `shellie use <asked>` for the run backend: `asked` is a name, matched against the project's repositories only. */
  const useRepository = (
    taskId: string,
    asked: string,
    out: (line: string) => void,
    signal?: AbortSignal,
  ) =>
    useBy(
      taskId,
      (r) => matchRepository(asked, r.targets, r.pageNames),
      'agent',
      out,
      signal,
    );

  /**
   * The project a new task belongs to: the work item's connection (the one the task is made for), else its
   * repository's; null for neither, or one that is gone.
   */
  const taskConnectionFor = (
    input: Pick<CreateTaskInput, 'connectionId'>,
    repo: Repo | null,
  ): string | null =>
    [input.connectionId, repo?.connectionId].find(
      (id): id is string => !!id && !!s.connections.find(id),
    ) ?? null;

  /** The `creating` mark of a task folder being made. */
  const TASK_FOLDER_KEY = 'task-folder:';

  /**
   * A new task folder for a task of `connectionId`: `<root>/workspaces/<project>/tasks/<name>`, `<name>` from `slug`
   * and not one of the names already in `tasks/`, of stored tasks (done ones too: Reopen writes into theirs) or of
   * tasks being made. The name is reserved in
   * `creating` (`key`) before this returns, so a create running beside it picks another; the caller drops `key` when
   * it fails, or hands it to `registerTask`. Null when the task has no project (no connection, or main gave no
   * project folder): it keeps the layout from before task folders.
   */
  const newTaskFolder = async (
    connectionId: string | null,
    slug: string,
  ): Promise<{ folder: string; key: string } | null> => {
    const folder = await freeTaskFolder(connectionId, slug, s.projectFolder);
    if (!folder) return null;
    // No await since `freeTaskFolder` read what is taken: the reservation is seen by every create that reads it after.
    const key = `${TASK_FOLDER_KEY}${folder}`;
    creating.add(key);
    return { folder, key };
  };

  /**
   * The task folder a new task of `connectionId` would get now, reserving nothing; null for no project. `projectOf`
   * gives the project folder (made on disk for a create, only named for a preview).
   */
  const freeTaskFolder = async (
    connectionId: string | null,
    slug: string,
    projectOf: Services['projectFolder'],
  ): Promise<string | null> => {
    if (!connectionId || !projectOf) return null;
    const project = await projectOf(connectionId);
    if (!project) return null;
    const tasksDir = path.join(project, 'tasks');
    const onDisk = await fs.readdir(tasksDir).catch(() => [] as string[]);
    const inTasks = (folder: string) =>
      samePath(path.dirname(folder), tasksDir) ? [path.basename(folder)] : [];
    const taken = new Set([
      ...onDisk,
      ...s.store.state.tasks.flatMap((t) =>
        t.taskFolder ? inTasks(t.taskFolder) : [],
      ),
      ...[...creating].flatMap((k) =>
        k.startsWith(TASK_FOLDER_KEY)
          ? inTasks(k.slice(TASK_FOLDER_KEY.length))
          : [],
      ),
    ]);
    return taskFolderPath(
      path.dirname(path.dirname(project)),
      path.basename(project),
      taskFolderName(slug, taken),
    );
  };

  /**
   * A task without a repo (#225), to work with a project's brain: the bare task folder of its project, or for a task
   * of no project a scratch folder under userData, with task.md and the tabs. No branch, worktree, .shellie.yml,
   * copies, setup commands or secrets; always on Development.
   */
  const createWithoutRepo = async (input: CreateTaskInput): Promise<Task> => {
    assertTaskNamed(input);
    const connectionId = input.connectionId ?? null;
    if (connectionId && !s.connections.find(connectionId))
      throw new Error(`Unknown connection ${connectionId}`);
    const baseSlug = taskSlug(input.workItem, input.name);
    const reserved = await newTaskFolder(
      taskConnectionFor(input, null),
      baseSlug,
    );
    if (reserved) {
      const { folder: taskFolder, key } = reserved;
      if (await pathExists(taskFolder)) {
        creating.delete(key);
        throw new Error(`Folder ${taskFolder} already exists`);
      }
      return registerTask(
        newTask(input, {
          repoId: null,
          slug: baseSlug,
          branch: '',
          worktreePath: taskFolder,
          baseRef: '',
          copy: false,
          commands: [],
          summary: null,
          connectionId,
          environment: 'development',
          environmentUntil: null,
          taskFolder,
        }),
        [key],
      );
    }
    // A kept folder of an earlier task with the same name gets a short suffix instead of blocking the new one.
    let slug = baseSlug;
    let worktreePath = path.join(brain.userData, 'scratch', slug);
    while (
      (await pathExists(worktreePath)) ||
      creating.has(`scratch:${worktreePath}`)
    ) {
      slug = `${baseSlug}-${randomUUID().slice(0, 6)}`;
      worktreePath = path.join(brain.userData, 'scratch', slug);
    }
    const key = `scratch:${worktreePath}`;
    if (creating.has(key))
      throw new Error(`Task ${slug} is already being created`);
    creating.add(key);
    return registerTask(
      newTask(input, {
        repoId: null,
        slug,
        branch: '',
        worktreePath,
        baseRef: '',
        copy: false,
        commands: [],
        summary: null,
        connectionId,
        environment: 'development',
        environmentUntil: null,
      }),
      [key],
    );
  };

  const assertTaskNamed = (input: CreateTaskInput) => {
    if (!input.workItem && input.name.trim().length === 0)
      throw new Error('Give the task a name or a work item');
    if (input.workItem && input.workItem.title.trim().length === 0)
      throw new Error('Give the work item a title');
  };

  /** A task as it starts, from what every new task shares and `own`: its repo, branch, folder, setup and environment. */
  const newTask = (
    input: CreateTaskInput,
    {
      copy,
      commands,
      summary,
      ...own
    }: Pick<
      Task,
      | 'repoId'
      | 'slug'
      | 'branch'
      | 'worktreePath'
      | 'baseRef'
      | 'connectionId'
      | 'environment'
      | 'environmentUntil'
    > &
      Partial<Pick<Task, 'taskFolder'>> &
      Pick<Task['setup'], 'copy' | 'commands' | 'summary'>,
  ): Task => {
    const createdAt = new Date().toISOString();
    return {
      id: randomUUID(),
      name: input.name.trim(),
      workItem: input.workItem,
      baseSha: null,
      taskFolder: null,
      repoCommits: {},
      status: 'setting-up',
      setup: {
        copy,
        commands,
        startClaude: input.startClaude,
        openShell: input.openShell,
        openCopilot: input.openCopilot ?? false,
        openOpencode: input.openOpencode ?? false,
        summary,
      },
      terminals: [],
      createdAt,
      finishedAt: null,
      usageSyncedAt: null,
      usageSyncError: null,
      usageCommentId: null,
      summary: null,
      pullRequest: null,
      closedTerminals: [],
      reopen: null,
      extraWorkspaces: [],
      detachedPaths: [],
      homeDropped: false,
      mainCheckoutEdits: [],
      pendingCleanup: [],
      openPeriods: [{ start: createdAt, end: null }],
      time: null,
      ...own,
    };
  };

  /**
   * Stores a new task and starts its setup in the background, which holds the task's claim until it ends. `keys`:
   * the task's marks in `creating`, dropped once the store has (or refused) it.
   */
  const registerTask = async (task: Task, keys: string[]): Promise<Task> => {
    inFlight.add(task.id);
    try {
      await s.store.update((st) => {
        st.tasks.push(task);
      });
    } catch (e) {
      release(task.id);
      throw e;
    } finally {
      for (const k of keys) creating.delete(k);
    }
    startSetupInBackground(task.id);
    void recordBaseline(task);
    tel.event('task.created', {
      workItem: task.workItem !== null && task.workItem !== undefined,
      copy: task.setup.copy,
      startClaude: task.setup.startClaude,
      openShell: task.setup.openShell,
      openCopilot: task.setup.openCopilot ?? false,
      openOpencode: task.setup.openOpencode ?? false,
      commands: task.setup.commands.length,
    });
    await tasksChanged();
    return task;
  };

  const workspaces =
    s.workspaces ??
    new WorkspaceDetector({
      store: s.store,
      git: s.git,
      repos: s.repos,
      connections: () => s.connections.list(),
      projectsDir: () => claudeProjectsDir(),
      notice: (message) => s.broadcast('notice', { level: 'info', message }),
      event: (n, p) => tel.event(n, p),
    });

  const gitDirWatcher =
    s.gitDirWatcher ??
    new GitDirWatcher(
      (wt) => s.git.gitDir(wt),
      (target) => s.broadcast('review:changed', { taskId: target }),
      undefined,
      (target) => docsWatcher.stopTarget(target),
    );
  /** Where a worktree's watchers stand, both its files' and its git dir's; null when one of them is not running. */
  const watchedAt = (worktree: string): string | null => {
    const files = docsWatcher.seen(worktree);
    const git = gitDirWatcher.seen(worktree);
    return files === null || git === null ? null : `${files}|${git}`;
  };
  const sessionDocs = new SessionDocs({
    git: s.git,
    watchedAt: (worktree) => watchedAt(worktree),
    projectsDir: () => claudeProjectsDir(),
  });
  const docsWatcher =
    s.docsWatcher ??
    new DocsWatcher(
      (taskId, paths) => {
        sessionDocs.invalidate(parseDocsTarget(taskId).taskId);
        s.broadcast('docs:changed', { taskId, paths });
      },
      undefined,
      (taskId) => {
        gitDirWatcher.stopTarget(taskId);
        s.broadcast('docs:watchStopped', { taskId });
      },
    );
  const reviewStore = new ReviewStore(
    s.reviewDir ?? path.join(s.usageDir, 'review'),
    () =>
      s.broadcast('notice', {
        level: 'warn',
        message:
          'The review notes of a task could not be read and were started again',
      }),
  );
  const review = new ReviewService({
    git: s.git,
    store: reviewStore,
    repoName: (id) => s.repos.repoName(id),
    collapseOf: async (wt) => (await s.loadConfig(wt)).reviewCollapse ?? [],
    leakMatcher: diffMatcher,
    onLeak: (task, environment) => {
      // Changes is read again on every file change: once per task and environment per launch.
      const key = `${task.id}\0${environment}`;
      if (diffLeaksReported.has(key)) return;
      diffLeaksReported.add(key);
      tel.event('secrets.leakDetected', { where: 'diff', environment });
    },
  });
  const editors =
    s.editors ??
    new EditorService({
      platform: s.platform,
      detect: () => detectEditors(systemDetectDeps()),
      scan: scanProject,
      prefs: () => s.settings.get().editor,
      savePrefs: async (editor) => {
        await s.settings.update((cur) => ({ ...cur, editor }));
      },
      launch: s.launch,
      event: (n, p) => tel.event(n, p),
    });

  /** What was said in the task's Claude Code and OpenCode sessions, oldest session first, Shellie's own PR requests left out. */
  const taskTurns = async (task: Task): Promise<Turn[]> =>
    [...(await claudeSessionTurns(task)), ...opencodeSessionTurns(task)].flat();

  /** The PR heading the draft is written for: the work item, else the task name. */
  const prHeading = (task: Task) =>
    task.workItem
      ? `${task.workItem.type} ${task.workItem.id}: ${task.workItem.title}`
      : task.name;

  /**
   * The headless writer of a PR draft (#111): Claude Code in print mode, else OpenCode when Claude Code is not there,
   * from the work item (task.md), what was said in the task's sessions, the commits and the diff. Stored secret
   * values are sent as [NAME] and the agent may not read the worktree's secret files.
   */
  const prHeadless = async (
    taskId: string,
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<HeadlessResult> => {
    const task = taskById(taskId);
    const w = workspaceById(task, workspaceId);
    const [changes, style, workItem, turns, deny] = await Promise.all([
      s.git.branchChanges(w.worktreePath, w),
      fs
        .readFile(path.join(w.worktreePath, PR_STYLE_FILE), 'utf8')
        .catch(() => null),
      fs.readFile(taskFile(task), 'utf8').catch(() => null),
      taskTurns(task),
      existsSync(w.worktreePath)
        ? worktreeDenyTargets(w.worktreePath)
        : Promise.resolve([] as string[]),
    ]);
    if (!changes)
      return {
        error: 'Where the branch started is unknown',
        reason: 'no-base',
        agent: null,
      };
    const matcher = diffMatcher(task);
    const prompt = matcher.mask(
      prSummaryPrompt({
        heading: prHeading(task),
        ...changes,
        workItem,
        turns,
        style,
      }),
      '',
      true,
    ).text;
    const reasonOf = (error: string) =>
      /timed out/.test(error) ? 'timeout' : 'failed';
    if (signal.aborted)
      return { error: 'Skipped', reason: 'skipped', agent: null };
    // Claude Code unless detection already said it is missing; a run that finds no claude goes on to OpenCode.
    if (agentsCache?.agents.claude.found !== false) {
      try {
        const settings =
          deny.length > 0
            ? (s.claudeThemeSettings?.({ deny: denyRulesFor(deny) }) ?? null)
            : null;
        const out = await runAgent(
          s.platform.claudeCommand(null, [
            ...prSummaryFlags(s.settings.get().prSummaryModel ?? 'sonnet'),
            ...(settings ? ['--settings', settings] : []),
          ]),
          {
            cwd: w.worktreePath,
            input: prompt,
            timeoutMs: PR_SUMMARY_TIMEOUT_MS,
            signal,
            // The run's cost is the task's, like its Claude Code tabs.
            env: {
              ...telemetryEnv(
                task.id,
                s.settings.get().receiverPort,
                s.usageDir,
                'pr-summary',
              ),
              ...PR_SUMMARY_ENV,
            },
          },
        );
        return { text: claudeResult(out), agent: 'claude' };
      } catch (e) {
        if (!programMissing(e))
          return {
            error: errorMessage(e),
            reason: reasonOf(errorMessage(e)),
            agent: 'claude',
          };
      }
    }
    if (signal.aborted)
      return { error: 'Skipped', reason: 'skipped', agent: null };
    try {
      const out = await runAgent(
        s.platform.opencodeCommand(undefined, prOpencodeArgs()),
        {
          cwd: w.worktreePath,
          input: prompt,
          timeoutMs: PR_SUMMARY_TIMEOUT_MS,
          signal,
          env: prOpencodeEnv({}, deny),
        },
      );
      return { text: opencodeResultWithSession(out).result, agent: 'opencode' };
    } catch (e) {
      if (programMissing(e))
        return {
          error: 'Neither Claude Code nor OpenCode was found',
          reason: 'no-agent',
          agent: null,
        };
      return {
        error: errorMessage(e),
        reason: reasonOf(errorMessage(e)),
        agent: 'opencode',
      };
    }
  };

  let prRequestCount = 0;
  type AgentTab = TabCandidate & {
    cwd: string;
    transcript: string | null;
    opencodeSession: string | null;
  };
  /**
   * The task's Claude Code and OpenCode tabs that run and are not paused, each with its folder, its session and when
   * its agent last answered: what picking a tab to type into starts from (the PR draft, a brain's answer). None
   * without tab activity (tests).
   */
  const agentTabs = async (task: Task): Promise<AgentTab[]> => {
    const activity = s.tabActivity;
    if (!activity) return [];
    const since = Date.parse(task.createdAt) || 0;
    // The cheap checks first: only a tab that runs and is not paused has its session read, all at once.
    const tabs = task.terminals.filter(
      (def) =>
        (def.kind === 'claude' || def.kind === 'opencode') &&
        s.terminals.isRunning(def.id) &&
        !leakWatch.isPaused(def.id),
    );
    return Promise.all(
      tabs.map(async (def): Promise<AgentTab> => {
        const kind = def.kind as 'claude' | 'opencode';
        const cwd = workspaceById(
          task,
          def.workspaceId ?? HOME_ID,
        ).worktreePath;
        const base = {
          id: def.id,
          label: def.label,
          kind,
          running: true,
          paused: false,
          activity: activity.view(def.id),
          cwd,
        };
        if (kind === 'claude') {
          const transcript = def.sessionId ? sessionFile(def.sessionId) : null;
          return {
            ...base,
            transcript,
            opencodeSession: null,
            lastAgentTurnAt: transcript
              ? await lastClaudeTurnAt(transcript)
              : null,
          };
        }
        const latest =
          s.opencodeLatestSession?.(folderPaths(cwd), since) ?? null;
        return {
          ...base,
          transcript: null,
          opencodeSession: latest?.id ?? null,
          lastAgentTurnAt: latest?.updatedAt ?? null,
        };
      }),
    );
  };

  /** Hands a brain's answer to the task's agent tab (sendAnswer): only a tab that waits at an empty prompt is typed into. */
  const sendBrainAnswer = (taskId: string, question: string, answer: string) =>
    sendAnswer(
      {
        pick: async () =>
          pickSendTab(await agentTabs(taskById(taskId)), Date.now()),
        nextFile: async (cwd) => {
          for (let n = 1; ; n++) {
            const rel = `.shellie/brain-answer-${n}.md`;
            const taken = await fs.access(path.join(cwd, rel)).then(
              () => true,
              () => false,
            );
            if (!taken) return rel;
          }
        },
        write: async (abs, text) => {
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, text);
        },
        type: (id, data) => {
          s.terminals.write(id, data);
          // As if the person typed it: the prompt now holds unsent text, so nothing else is typed over it.
          s.onTerminalInput?.(id, data);
        },
      },
      question,
      answer,
    );

  /**
   * The task's agent tab to ask for a PR draft, and how to ask it; else why none. A tab qualifies when it runs, is
   * not paused, its session has an agent turn from the last hour, and it waits at an empty prompt (pickTab).
   */
  const prPick = async (
    taskId: string,
    workspaceId: string,
  ): Promise<PickResult> => {
    const task = taskById(taskId);
    const activity = s.tabActivity;
    if (!activity) return { reason: 'no-tab' };
    const prWs = workspaceById(task, workspaceId);
    const since = Date.parse(task.createdAt) || 0;
    type Found = AgentTab;
    const found = await agentTabs(task);
    const picked = pickTab(found, Date.now());
    if ('reason' in picked) return picked;
    const tab = picked.tab as Found;
    const n = ++prRequestCount;
    const rel = `.shellie/pr-request-${n}.md`;
    const abs = path.join(tab.cwd, rel);
    const style = await fs
      .readFile(path.join(prWs.worktreePath, PR_STYLE_FILE), 'utf8')
      .catch(() => null);
    const line = prRequestLine(rel);
    return {
      tab: { id: tab.id, label: tab.label },
      agent: tab.kind,
      ask: (signal, onBlocked) =>
        askTab(
          {
            line,
            writeRequest: async () => {
              await fs.mkdir(path.dirname(abs), { recursive: true });
              await fs.writeFile(
                abs,
                prRequestText({
                  repo: s.repos.repoName(prWs.repoId),
                  branch: prWs.branch,
                  base: prWs.baseRef ?? null,
                  worktree: prWs.worktreePath,
                  style,
                }),
              );
            },
            removeRequest: () =>
              fs.rm(abs, { force: true }).catch(() => undefined),
            begin: async () => {
              if (tab.kind === 'claude' && tab.transcript) {
                const file = tab.transcript;
                const size = await fs
                  .stat(file)
                  .then((st) => st.size)
                  .catch(() => 0);
                return async () =>
                  (await readClaudeTurns(file, { fromByte: size })).turns;
              }
              const from = Date.now() - 1000;
              const dirs = folderPaths(tab.cwd);
              // Looked up at each read: /new in the tab moves it to another session.
              return async () => {
                const session =
                  s.opencodeLatestSession?.(dirs, since)?.id ??
                  tab.opencodeSession;
                return session
                  ? (s.opencodeTurnsSince?.(session, from) ?? [])
                  : [];
              };
            },
            canType: () =>
              tabVerdict(
                {
                  ...tab,
                  running: s.terminals.isRunning(tab.id),
                  paused: leakWatch.isPaused(tab.id),
                  activity: activity.view(tab.id),
                },
                Date.now(),
              ) === 'ok',
            type: (data) => s.terminals.write(tab.id, data),
            mute: () => s.attention?.muteNextDone?.(tab.id),
            unmute: () => s.attention?.unmute?.(tab.id),
            onState: (listener) =>
              activity.onState((id, state) => {
                if (id === tab.id) listener(state);
              }),
            alive: () => s.terminals.isRunning(tab.id),
            onBlocked,
            setTimer: (fn, ms) => {
              const t = setTimeout(fn, ms);
              return () => clearTimeout(t);
            },
          },
          signal,
        ),
    };
  };

  const prDrafts = new PrDrafts({
    pick: prPick,
    headless: prHeadless,
    finish: (taskId, _ws, text) => {
      const tidied = tidySummary(text);
      return tidied
        ? diffMatcher(taskById(taskId)).mask(tidied, '', true).text
        : '';
    },
    changed: (taskId, workspaceId, draft) =>
      s.broadcast('prDrafts:changed', { taskId, workspaceId, draft }),
    event: (name, props, measures) => tel.event(name, props, measures),
    now: Date.now,
  });

  /** What a workspace's branch did since its base; a summary must never block Finish, so a failure is null. */
  const summaryOf = (
    w: Pick<WorkspaceView, 'worktreePath' | 'baseRef' | 'baseSha' | 'branch'>,
  ) =>
    s.git
      .finishSummary(w.worktreePath, {
        baseRef: w.baseRef,
        baseSha: w.baseSha,
        branch: w.branch,
      })
      .catch(() => null);

  /** What the Finish page shows for one workspace; a folder removed by hand is `missing`, never an error. */
  const workspaceCheck = async (
    task: Task,
    w: WorkspaceView,
  ): Promise<WorkspaceCheck> => {
    const repoName = s.repos.repoName(w.repoId);
    const [pr, exists] = await Promise.all([
      prContext(task, w).catch((e: unknown) => ({
        connection: null,
        availability: {
          available: false,
          reason: errorMessage(e),
          target: null,
        },
        target: null,
        linksWorkItem: false,
      })),
      // A folder an earlier failed cleanup left without its .git file counts as gone: git cannot read it (#115).
      pathExists(path.join(w.worktreePath, '.git')),
    ]);
    const base = {
      workspaceId: w.id,
      repoId: w.repoId,
      repoName,
      branch: w.branch,
      pr: {
        available: pr.availability.available,
        reason: pr.availability.reason,
        target: pr.availability.available ? pr.target : null,
        linksWorkItem: pr.linksWorkItem,
      },
    };
    if (!exists)
      return {
        ...base,
        baseKnown: true,
        missing: true,
        uncommitted: [],
        unpushed: 0,
        commits: 0,
      };
    const [summary, since] = await Promise.all([
      s.git.summary(w.worktreePath, w.baseRef),
      summaryOf(w),
    ]);
    const baseKnown = since?.baseKnown ?? false;
    return {
      ...base,
      missing: false,
      uncommitted: summary.files,
      unpushed: summary.ahead,
      commits: since && baseKnown ? since.commitCount : summary.ahead,
      baseKnown,
    };
  };

  /** Whether Finish may clean up a workspace: only one on the task's own branch. */
  const ownBranch = (task: Task, w: WorkspaceView) => w.branch === task.branch;

  /**
   * What Discard would lose in one workspace (#124). Git is asked in the repo, so a folder removed by hand still
   * counts its branch; a git failure counts nothing rather than blocking Discard.
   */
  const discardCheck = async (
    task: Task,
    w: WorkspaceView,
  ): Promise<DiscardWorkspaceCheck> => {
    const repo = s.repos.find(w.repoId);
    const kept = !ownBranch(task, w);
    const missing = !(await pathExists(path.join(w.worktreePath, '.git')));
    const base: DiscardWorkspaceCheck = {
      workspaceId: w.id,
      repoName: repo?.name ?? w.repoId,
      worktreePath: w.worktreePath,
      branch: w.branch,
      kept,
      missing,
      commits: 0,
      unpushed: 0,
      uncommitted: 0,
    };
    if (kept || !repo) return base;
    const start =
      w.baseSha && (await s.git.commitExists(repo.path, w.baseSha))
        ? w.baseSha
        : await s.git.mergeBase(repo.path, w.baseRef, `refs/heads/${w.branch}`);
    const [commits, uncommitted] = await Promise.all([
      s.git
        .branchCommits(repo.path, w.branch, start)
        .catch(() => ({ commits: 0, unpushed: 0 })),
      missing
        ? 0
        : s.git
            .summary(w.worktreePath, w.baseRef)
            .then((x) => x.files.length)
            .catch(() => 0),
    ]);
    return { ...base, ...commits, uncommitted };
  };

  const discardChecks = async (task: Task): Promise<DiscardChecks> => {
    const workspaces = await Promise.all(
      activeWorkspaces(task).map((w) => discardCheck(task, w)),
    );
    const gone = workspaces.filter((w) => !w.kept);
    const sum = (f: (w: DiscardWorkspaceCheck) => number) =>
      gone.reduce((n, w) => n + f(w), 0);
    return {
      workspaces,
      runningTerminals: s.terminals.runningCount(task.id),
      commitsLost: sum((w) => w.unpushed),
      uncommitted: sum((w) => w.uncommitted),
      blank: sum((w) => w.commits + w.uncommitted) === 0,
    };
  };

  /**
   * Why a cleanup must not run without the developer's confirm (#244), null when it loses nothing: the uncommitted
   * files of a folder it removes, the commits no remote has on a branch it deletes. Without a remote that is every
   * commit since the base. A workspace on another branch is never cleaned up, so it counts nothing.
   */
  const lostWork = (
    removals: {
      check: DiscardWorkspaceCheck;
      folder: boolean;
      branch: boolean;
    }[],
    named: boolean,
  ): string | null => {
    const lost = removals.flatMap(({ check: c, folder, branch }) => {
      const what = [
        folder &&
          c.uncommitted > 0 &&
          plural(c.uncommitted, 'uncommitted file'),
        branch &&
          c.unpushed > 0 &&
          `${plural(c.unpushed, 'commit')} on no remote`,
      ].filter((x): x is string => Boolean(x));
      if (c.kept || what.length === 0) return [];
      return [`${named ? `${c.repoName}: ` : ''}${what.join(' and ')}`];
    });
    return lost.length > 0 ? `${UNSAVED_WORK} ${lost.join('; ')}.` : null;
  };

  /** Each row's outcome of the last Finish with workspaces, so the page can show them after a failure. */
  const finishResults = new Map<string, FinishRowResult[]>();

  /** A summary taken before the push would say "local only" on the Done page. */
  const markPushed = (
    summary: TaskSummary | null,
    branch: string,
  ): TaskSummary | null =>
    summary ? { ...summary, pushed: true, upstream: `origin/${branch}` } : null;

  /** True when `origin/<branch>` already contains HEAD, so a retry does not push again. */
  const onOrigin = (summary: TaskSummary | null, branch: string) =>
    Boolean(summary?.pushed && summary.upstream === `origin/${branch}`);

  /** Pushes a workspace's branch unless `origin` already has it; returns the summary as it is after the push. */
  const pushIfNeeded = async (
    task: Task,
    w: WorkspaceView,
    summary: TaskSummary | null,
    confirmLeak: boolean | undefined,
  ) => {
    if (onOrigin(summary, w.branch)) return summary;
    await assertNoLeak(task, w, confirmLeak);
    await s.git.push(w.worktreePath, 'origin', w.branch);
    return markPushed(summary, w.branch);
  };

  /** Pushes a workspace's branch (unless already there) and finds its active PR, else creates a draft one. */
  const openPullRequest = async (
    task: Task,
    w: WorkspaceView,
    summary: TaskSummary | null,
    /** The "what changed and why" from the Finish page, put above the commits. */
    prSummary: string | undefined,
    confirmLeak: boolean | undefined,
  ): Promise<{
    ref: PullRequestRef;
    existed: boolean;
    summary: TaskSummary | null;
    /** Rewrites this pull request's description with the task's other pull requests listed. */
    relink: (also: { repo: string; url: string }[]) => Promise<void>;
  }> => {
    const c = await prContext(task, w);
    if (!c.availability.available || !c.availability.target || !c.connection)
      throw new Error(
        c.availability.reason ?? 'pull requests are not available',
      );
    const connection = c.connection;
    const { project, repo: repoName } = c.availability.target;
    summary = await pushIfNeeded(task, w, summary, confirmLeak);
    const pulls = s.trackers.tracker(connection.id).pulls;
    const repo = { place: project, name: repoName };
    const existing = await pulls.findOpen(repo, w.branch);
    // baseRef is stored when the task starts; the branch may have been deleted or renamed on origin since.
    const onRemote = (branch: string) =>
      s.git.remoteBranchExists(w.worktreePath, 'origin', branch);
    // The errors below name it; a base like release/customer-x must not leave the machine.
    if (!COMMON_BASES.has(c.target)) s.rememberSensitive?.([c.target]);
    if (!existing && (await onRemote(c.target)) === false)
      throw new Error(targetGone(c.target));
    const describe = (also?: { repo: string; url: string }[]) =>
      prDescription({
        heading: prHeading(task),
        commits: summary?.commits ?? [],
        commitCount: summary?.commitCount ?? 0,
        workItemUrl: c.linksWorkItem ? null : (task.workItem?.url ?? null),
        summary: prSummary,
        environment: task.environment,
        alsoInThisTask: also,
      });
    const create = () =>
      pulls.create(repo, {
        source: w.branch,
        target: c.target,
        title: prTitle(task),
        description: describe(),
        // The item's place is its own (its repository on GitHub), not the pull request target's.
        // An issue typed by hand has no repository: the pull request is made without its Closes line.
        item:
          task.workItem && c.linksWorkItem ? closesKey(task, connection) : null,
      });
    const pr =
      existing ??
      (await create().catch(async (e: unknown) => {
        if (!isBranchGone(e)) throw e;
        const [source, target] = await Promise.all([
          onRemote(w.branch),
          onRemote(c.target),
        ]);
        const named = new AdoError(
          e.kind,
          e.path,
          target === false
            ? targetGone(c.target)
            : source === false
              ? `source branch ${w.branch} no longer exists on origin; push it again`
              : `Azure DevOps says source branch ${w.branch} or target branch ${c.target} no longer exists (${e.message})`,
          e.status,
        );
        named.cause = e;
        throw named;
      }));
    tel.event(existing ? 'pr.linked' : 'pr.created');
    return {
      existed: existing !== null,
      summary,
      relink: (also) => pulls.updateDescription(repo, pr.id, describe(also)),
      ref: {
        id: pr.id,
        url: pr.url,
        repositoryId: pr.repositoryId,
        project,
        repo: repoName,
        status: pr.status,
        isDraft: pr.isDraft,
      },
    };
  };

  /** Sets a workspace's own fields: the task's flat ones for the home, else its entry in extraWorkspaces. */
  const setWorkspace = (
    t: Task,
    id: string,
    patch: {
      summary?: TaskSummary | null;
      pullRequest?: PullRequestRef;
      dropped?: boolean;
    },
  ) => {
    if (id === HOME_ID) {
      if (patch.summary !== undefined) t.summary = patch.summary;
      if (patch.pullRequest !== undefined) t.pullRequest = patch.pullRequest;
      if (patch.dropped !== undefined) t.homeDropped = patch.dropped;
      return;
    }
    const w = t.extraWorkspaces.find((x) => x.id === id);
    if (w) Object.assign(w, patch);
  };

  const patchWorkspace = (
    taskId: string,
    id: string,
    patch: Parameters<typeof setWorkspace>[2],
  ) => mutateTask(taskId, (t) => setWorkspace(t, id, patch));

  const pulse =
    s.pulse ??
    new TaskPulseService({
      file: path.join(s.usageDir, 'pulse.json'),
      workspaces: () =>
        s.store.state.tasks
          .filter((t) => t.status !== 'done')
          .flatMap((t) =>
            activeWorkspaces(t)
              .filter((w) => w.branch)
              .map((w) => ({
                taskId: t.id,
                workspaceId: w.id,
                repoId: w.repoId,
                branch: w.branch,
                openedAt: t.openPeriods.at(-1)?.start ?? null,
                stored: w.pullRequest,
              })),
          ),
      target: async (repoId) => {
        const { connection, availability } = await prTargetOf(repoId);
        if (!connection || !availability.target) return null;
        return {
          connectionId: connection.id,
          project: availability.target.project,
          repo: availability.target.repo,
        };
      },
      pulls: (id) => s.trackers.tracker(id).pulls,
      link: async (taskId, workspaceId, ref) => {
        await patchWorkspace(taskId, workspaceId, { pullRequest: ref });
      },
      onChanged: (snapshot) => {
        s.broadcast('pulse:changed', snapshot);
        s.pulseChanged?.();
      },
      onRefreshed: (info) =>
        tel.event(
          'pulse.refreshed',
          { tasks: info.tasks, errors: info.errors.length },
          { durationMs: info.durationMs },
        ),
    });
  s.pulseReady?.(
    () => pulse.lastRefreshAt(),
    () => pulse.get(),
  );

  /**
   * Stops what runs in the task's folders: its Docs and git watchers and every terminal. Before a folder goes:
   * Windows will not remove a folder that a running process has as its cwd.
   */
  const stopTaskProcesses = async (taskId: string) => {
    docsWatcher.stopTask(taskId);
    gitDirWatcher.stopTask(taskId);
    await s.terminals.killAllForTask(taskId);
  };

  /** Closes the task's terminals (and its Docs watcher), keeping the tabs so Reopen can bring them back. */
  const closeTaskTerminals = async (taskId: string) => {
    await stopTaskProcesses(taskId);
    for (const d of taskById(taskId).terminals) forgetTab(d.id);
    await patchTask(taskId, {
      closedTerminals: taskById(taskId).terminals,
      terminals: [],
    });
  };

  /**
   * Finish for a task without a repo (#225): the brain's close line (and task.md when asked), the tabs stop, and the
   * scratch folder goes when `removeWorktree`. The caller holds the claim. A folder that cannot be removed now stays.
   */
  const finishWithoutRepo = async (task: Task, options: FinishOptions) => {
    const taskId = task.id;
    await patchTask(taskId, { status: 'finishing' });
    await brainAtFinish(task, options, 'no repo');
    const killTerminals = options.closeTerminals || options.removeWorktree;
    try {
      if (killTerminals) await closeTaskTerminals(taskId);
      if (options.removeWorktree)
        await removeNoRepoFolder(task).catch((e: unknown) => {
          console.warn('[finish] scratch folder not removed', e);
          s.broadcast('notice', {
            level: 'warn',
            message: `${task.worktreePath} could not be deleted; delete it by hand`,
          });
        });
    } catch (e) {
      await patchTask(taskId, { status: 'ready' });
      throw e;
    }
    await markDone(task, options, { workspaces: 0, prs: 0, dropped: 0 });
  };

  /** The `task.finished` event of a Finish, single repo or per workspace. */
  const reportFinished = (
    task: Task,
    options: FinishOptions,
    counts: { workspaces: number; prs: number; dropped: number },
  ) =>
    tel.event(
      'task.finished',
      {
        removeWorktree: options.removeWorktree,
        deleteBranch: options.deleteBranch,
        closeTerminals: options.closeTerminals,
        workItem: task.workItem !== null && task.workItem !== undefined,
      },
      {
        ageHours: (Date.now() - Date.parse(task.createdAt)) / 3_600_000,
        ...counts,
      },
    );

  /**
   * What follows a successful Finish, single repo or per workspace, once per Finish: the time chosen on the Time
   * spent step is booked.
   */
  const afterFinish = async (taskId: string, options: FinishOptions) => {
    const booked = options.bookedSeconds;
    if (typeof booked === 'number' && Number.isFinite(booked) && booked >= 0)
      await bookTime(taskId, booked);
  };

  /**
   * The end of a successful Finish: the task is done (its open period closed, back on Development) with `extra`
   * stored along, its `shellie run` processes stop, leak watch forgets it, and what follows a Finish runs.
   */
  const markDone = async (
    task: Task,
    options: FinishOptions,
    counts: Parameters<typeof reportFinished>[2],
    extra: Partial<Task> = {},
  ) => {
    const finishedAt = new Date().toISOString();
    await patchTask(task.id, {
      status: 'done',
      finishedAt,
      openPeriods: withPeriodClosed(taskById(task.id), finishedAt),
      ...endEnvironment(task),
      ...extra,
    });
    s.stopRuns?.(task.id, 'The task was finished in Shellie');
    leakWatch.dropTask(task.id);
    prDrafts.forget(task.id);
    reportFinished(task, options, counts);
    await afterFinish(task.id, options);
  };

  /**
   * Finish for a task with several repos: per workspace (home first) the summary, then its push or PR. Any
   * failure leaves the task ready with every worktree in place, and a retry skips what already succeeded
   * (pushed branches are not pushed again, an existing PR is linked). Then cleanup per workspace, with
   * dropped ones always removed. Workspaces whose folder is gone, or that the request does not name, are
   * left alone.
   */
  const finishWorkspaces = async (
    taskId: string,
    options: FinishOptions,
    wanted: NonNullable<FinishOptions['workspaces']>,
  ): Promise<{ warnings: string[] }> =>
    withClaim(taskId, ['ready'], 'finish', async () => {
      const warnings: string[] = [];
      // The pull requests of this Finish: the new ones can be rewritten to list the others.
      const made: {
        repoName: string;
        url: string;
        relink:
          | ((also: { repo: string; url: string }[]) => Promise<void>)
          | null;
      }[] = [];
      // PRs the previous attempt of this Finish made or linked; a retry keeps those instead of looking again.
      const madeBefore = new Map(
        (finishResults.get(taskId) ?? [])
          .filter((r) => r.ok && r.pullRequest)
          .map((r) => [r.workspaceId, r.pullRequest!.id]),
      );
      finishResults.delete(taskId);
      const task = taskById(taskId);
      // A worktree on another branch (a long-lived `dev` joined by hand) is not the task's to remove.
      for (const r of wanted) {
        if (r.action !== 'drop') continue;
        const w = taskWorkspaces(task).find((x) => x.id === r.workspaceId);
        if (w && !ownBranch(task, w))
          throw new Error(
            `${s.repos.repoName(w.repoId)} is not on this task's branch (${w.branch}): it is kept as is`,
          );
      }
      // Before any push, so a refusal leaves everything as it was (#244). A pushed branch keeps its commits on
      // the remote; a dropped workspace is checked for changes of its own below.
      if (
        !options.confirmDiscardUnsaved &&
        (options.removeWorktree || options.deleteBranch)
      ) {
        const actionOf = new Map(wanted.map((r) => [r.workspaceId, r.action]));
        const removals = [];
        for (const w of activeWorkspaces(task)) {
          const action = actionOf.get(w.id);
          if (!action || action === 'drop' || !ownBranch(task, w)) continue;
          if (!(await pathExists(w.worktreePath))) continue;
          removals.push({
            check: await discardCheck(task, w),
            folder: options.removeWorktree,
            branch: options.deleteBranch && action === 'keep',
          });
        }
        const lost = lostWork(removals, true);
        if (lost) throw new Error(lost);
      }
      await patchTask(taskId, { status: 'finishing' });
      type Row = {
        w: WorkspaceView;
        action: WorkspaceAction;
        repoName: string;
        repoPath: string;
        summary: TaskSummary | null;
        /** The developer confirmed pushing this workspace although its branch holds (or may hold) a secret. */
        confirmLeak: boolean;
      };
      const rows: Row[] = [];
      try {
        const actionOf = new Map(wanted.map((r) => [r.workspaceId, r.action]));
        const confirmed = new Set(
          wanted.filter((r) => r.confirmLeak).map((r) => r.workspaceId),
        );
        for (const w of activeWorkspaces(task)) {
          const action = actionOf.get(w.id);
          if (!action || !(await pathExists(w.worktreePath))) continue;
          const repo = s.repos.get(w.repoId);
          const summary = await summaryOf(w);
          rows.push({
            w,
            action,
            repoName: repo.name,
            repoPath: repo.path,
            summary,
            confirmLeak: confirmed.has(w.id),
          });
        }
        const failures: string[] = [];
        const results: FinishRowResult[] = [];
        for (const r of rows) {
          const result: FinishRowResult = {
            workspaceId: r.w.id,
            action: r.action,
            ok: true,
            pushed: false,
            pullRequest: null,
            error: null,
          };
          results.push(result);
          const fail = (error: string, text: string) => {
            result.ok = false;
            result.error = error;
            failures.push(text);
          };
          if (r.action === 'drop') {
            // The page judged "no changes" when it loaded; Claude may have worked since. Never force-remove work.
            const files = await s.git
              .summary(r.w.worktreePath, r.w.baseRef)
              .then((x) => x.files)
              .catch(() => null);
            const changed =
              !r.summary ||
              !r.summary.baseKnown ||
              r.summary.commitCount > 0 ||
              files === null ||
              files.length > 0;
            if (changed) {
              const error = `${r.repoName} has changes now; reload Finish`;
              fail(error, `Not removed: ${error}`);
            }
          } else if (r.action === 'push') {
            try {
              r.summary = await pushIfNeeded(
                task,
                r.w,
                r.summary,
                r.confirmLeak,
              );
              result.pushed = true;
            } catch (e) {
              const message = errorMessage(e);
              if (e instanceof LeakError) result.leak = e.kind;
              else tel.event('pr.failed', { kind: 'git' });
              if (e instanceof GitAuthError) result.auth = e.hint;
              fail(message, `Branch not pushed for ${r.repoName}: ${message}`);
            }
          } else if (r.action === 'pr') {
            try {
              const stored = r.w.pullRequest;
              if (stored && madeBefore.get(r.w.id) === stored.id) {
                // The attempt just before this retry made or linked it: keep it, even if completed or abandoned since.
                r.summary = await pushIfNeeded(
                  task,
                  r.w,
                  r.summary,
                  r.confirmLeak,
                );
                result.pullRequest = {
                  id: stored.id,
                  url: stored.url,
                  linked: true,
                };
                made.push({
                  repoName: r.repoName,
                  url: stored.url,
                  relink: null,
                });
              } else {
                const pr = await openPullRequest(
                  task,
                  r.w,
                  r.summary,
                  options.prSummaries?.[r.w.id],
                  r.confirmLeak,
                );
                r.summary = pr.summary;
                await patchWorkspace(taskId, r.w.id, { pullRequest: pr.ref });
                void s.openExternal(pr.ref.url).catch(() => undefined);
                result.pullRequest = {
                  id: pr.ref.id,
                  url: pr.ref.url,
                  linked: pr.existed,
                };
                made.push({
                  repoName: r.repoName,
                  url: pr.ref.url,
                  relink: pr.existed ? null : pr.relink,
                });
              }
              result.pushed = true;
            } catch (e) {
              const message = errorMessage(e);
              if (e instanceof LeakError) result.leak = e.kind;
              else tel.event('pr.failed', prFailedProps(e));
              if (e instanceof GitAuthError) result.auth = e.hint;
              fail(
                message,
                `Pull request not created for ${r.repoName}: ${message}`,
              );
            }
          }
        }
        finishResults.set(taskId, results);
        // One task, several pull requests: each new one lists the others. A failure here is a warning only.
        if (made.length >= 2) {
          for (const [i, m] of made.entries()) {
            if (!m.relink) continue;
            const others = made
              .filter((_, j) => j !== i)
              .map((o) => ({ repo: o.repoName, url: o.url }));
            try {
              await m.relink(others);
            } catch (e) {
              warnings.push(
                `The pull request descriptions could not be linked: ${m.repoName}: ${errorMessage(e)}`,
              );
            }
          }
        }
        // The link warnings go with the failures: a failed Finish returns no warnings.
        if (failures.length > 0)
          throw new Error([...failures, ...warnings].join('; '));
        const prUrl =
          results.find((r) => r.workspaceId === HOME_ID)?.pullRequest?.url ??
          results.find((r) => r.pullRequest)?.pullRequest?.url ??
          taskById(taskId).pullRequest?.url;
        await brainAtFinish(task, options, prUrl ?? task.branch);

        // Summaries first: a cleanup that fails midway must not lose what the branches did.
        await s.store.update((st) => {
          const t = st.tasks.find((x) => x.id === taskId);
          if (!t) return;
          for (const r of rows)
            if (r.action !== 'drop')
              setWorkspace(t, r.w.id, { summary: r.summary });
        });

        const dropping = rows.some((r) => r.action === 'drop');
        // As for a single repo: removing a worktree closes the terminals, which would block it on Windows.
        const killTerminals =
          options.closeTerminals || options.removeWorktree || dropping;
        if (isGuarded(task.environment) && !killTerminals)
          await stopSecretTabs(taskById(taskId));
        if (killTerminals) await closeTaskTerminals(taskId);
        const pendingCleanup: PendingCleanup[] = [];
        for (const r of rows) {
          // Never cleaned up: neither its worktree nor its branch belongs to this task.
          if (!ownBranch(task, r.w)) continue;
          const drop = r.action === 'drop';
          if (options.removeWorktree || drop) {
            const left = await removeForFinish(
              r.w,
              r.repoPath,
              options.deleteBranch || drop,
            );
            if (left) pendingCleanup.push(left);
          } else if (options.deleteBranch) {
            // The folder stays, so git refuses: that refusal protects uncommitted work.
            await s.git.worktreePrune(r.repoPath);
            await s.git.deleteBranch(r.repoPath, r.w.branch);
          }
          if (drop) await patchWorkspace(taskId, r.w.id, { dropped: true });
        }
        await markDone(
          task,
          options,
          {
            workspaces: rows.length,
            prs: rows.filter((r) => r.action === 'pr').length,
            dropped: rows.filter((r) => r.action === 'drop').length,
          },
          { pendingCleanup },
        );
        // A later Finish (after Reopen) is a new one, not a retry of this.
        finishResults.delete(taskId);
        void pulse.refresh().catch(() => undefined);
        return { warnings };
      } catch (e) {
        if (taskById(taskId).status === 'finishing')
          await patchTask(taskId, { status: 'ready' });
        throw e;
      }
    });

  if (s.expiryTimers)
    scheduleExpiry(
      () => s.store.state.tasks,
      now,
      expireEnvironment,
      s.expiryTimers,
    );

  return {
    ...brainHandlers,
    ...dreams.handlers,
    ...(s.bots ?? noBotHandlers()),
    ...(s.projects ?? noProjectHandlers()),
    'dream:prTarget': async (repoId) => {
      const { availability } = await prTargetOf(repoId);
      return {
        available: availability.available,
        reason: availability.reason,
      };
    },
    'dream:pr': async (repoId, pushAnyway) => {
      const sent = await dreams.publish(repoId, (ready) =>
        sendDream(repoId, ready, pushAnyway === true),
      );
      return sent.as === 'pr'
        ? { kind: 'pr', id: sent.pr.id, url: sent.pr.url }
        : { kind: 'pushed', branch: sent.branch };
    },
    ...createReaderHandlers(s.reader),
    ...createDocsHandlers({
      taskById,
      git: s.git,
      openFile: (ws, abs, line, col) =>
        editors.openFile(ws.repoId, ws.worktreePath, abs, line, col),
      openExternal: s.openExternal,
      openPath,
      grantView,
      revealFile,
      watcher: docsWatcher,
      session: sessionDocs,
      event: (n, p) => tel.event(n, p),
    }),
    ...createEditorHandlers({
      taskById,
      editors,
      showFolder: async (p) => {
        const error = await openPath(p);
        if (error) throw new Error(`Could not open the folder: ${error}`);
      },
    }),
    ...createReviewHandlers({ taskById, review, docsWatcher, gitDirWatcher }),
    'attention:view': async (view) => s.attention?.setView(view),
    'attention:get': async () => s.attention?.snapshot() ?? {},
    'activity:working': async () => s.working?.() ?? [],
    ...createTimeHandlers({
      aiByTask,
      time: s.time,
      tasks: () => s.store.state.tasks,
      task: taskById,
      settings: () => s.settings.get(),
      connectionOf: (task) => taskConnectionId(task, s.repos.list()),
      providerOf: providerOfConnectionOrNull,
      projectOf: (task) => {
        const repos = s.repos.list();
        const id = taskConnectionId(task, repos);
        return (
          s.connections.list().find((c) => c.id === id)?.project ??
          repos.find((r) => r.id === task.repoId)?.name ??
          null
        );
      },
      tracker: s.tracker,
    }),
    'repos:list': async () => s.repos.list(),
    'repos:githubNames': async (connectionId) =>
      s.connections.find(connectionId)?.provider === 'github'
        ? githubReposOf(connectionId)
        : [],
    'repos:inspect': async (folder) => {
      const r = await inspectRepo(folder, {
        git: s.git,
        connections: s.connections.list(),
      });
      // One discovery: the count only (names and values stay here); a failure just shows nothing.
      const secretsFound = await discover(folder)
        .then(
          (d) =>
            new Set(d.found.filter((f) => f.secretLike).map((f) => f.name))
              .size,
        )
        .catch(() => 0);
      tel.event('repo.inspected', {
        remote: r.remote?.provider ?? 'none',
        linked: r.remote?.connectionId != null,
        lockfile: r.facts.lockfile ?? 'none',
        dotnet: r.facts.dotnet.length > 0,
        devScript: r.facts.devScript !== null,
        apm: r.facts.apm,
        existingConfig: r.facts.existing !== null,
        secrets: secretsFound > 0,
      });
      return { ...r, secretsFound };
    },
    'repos:pageState': (folder, connectionId) =>
      pageStateOf({ folder, connectionId }),
    'repos:pageStates': async () => {
      const states = await Promise.all(
        s.repos
          .list()
          .map(
            async (r) =>
              [
                r.id,
                await pageStatesAtOnce(() => pageStateOf({ repo: r })),
              ] as const,
          ),
      );
      return Object.fromEntries(
        states.filter(([, now]) => now.state !== 'none'),
      );
    },
    'repos:add': async (folder, options) => {
      // Shellie does not read the file of a repository whose settings are in the project: it writes none either.
      if (options?.writeConfig !== undefined) {
        const now = await pageStateOf({
          folder,
          connectionId: options.connectionId ?? null,
        });
        if (now.state === 'unreadable') throw new Error(now.reason);
        if (now.state === 'settings')
          throw new Error(
            `${path.basename(folder)}'s settings come from the project. Shellie does not write a .shellie.yml for it.`,
          );
      }
      // A new repo inherits its project's on-start options until it gets its own.
      const repo = await s.repos.add(folder, options);
      reposChanged();
      tel.event('repo.added', {
        repos: s.repos.list().length,
        wroteConfig: options?.writeConfig !== undefined,
      });
      return repo;
    },
    'repos:removeCheck': async (id) =>
      removalCheck(removalDeps(), s.repos.get(id), shownRemovals),
    'repos:remove': async (id, options) => {
      const repo = s.repos.find(id);
      const root = s.dataRoot;
      const deletes = !!repo && !!root && deletesFolder(root, repo);
      if (repo && root && deletes) {
        // Shellie's copy goes only when the person confirmed what it loses, and nothing works in it now.
        if (options?.deleteFolder !== true)
          throw new Error(
            `Removing ${repo.name} deletes Shellie’s copy of it. Confirm it first.`,
          );
        const d = removalDeps();
        const refusal = removalRefusal(d, repo);
        if (refusal) throw new Error(refusal);
        // What the folder holds now against what the person saw; a removal that stopped half way was confirmed then.
        if (!repo.removing) {
          const seen = await removalSeenRefusal(
            d,
            repo,
            shownRemovals,
            options.seen,
          );
          if (seen) throw new Error(seen);
        }
        // A running dream works in the clone's git: it ends before anything is deleted.
        if (!(await dreams.stopFor(repo.id).catch(() => false)))
          throw new Error(
            `A dream running on ${repo.name} did not stop. Try again in a moment.`,
          );
        await s.repos.remove(id, {
          deleteFolder: true,
          root,
          alsoDelete: async () => {
            await removeWorktreeFolder(root, repo);
            await removeLocalFiles(root, repo);
          },
        });
      } else await s.repos.remove(id);
      reposChanged();
      tel.event('repo.removed', { deletedCopy: deletes });
      // Its dreams go with it: a running dream, an open result, its dream settings and state. Never fails the removal.
      if (repo)
        await dreams
          .repoRemoved(repo)
          .catch((e: unknown) =>
            console.error(
              '[dreams] a removed repo’s dreams were not cleared',
              e,
            ),
          );
    },
    'repos:dismissKept': async (id) => {
      await s.repos.dismissKept(id);
      reposChanged();
    },
    'repos:acceptRemote': async (id, identity) => {
      const repoId = z.string().min(1).max(200).parse(id);
      const accepted = z.string().min(1).max(500).nullable().parse(identity);
      if (accepted !== null) {
        const r = s.repos.list().find((x) => x.id === repoId);
        if (!r) throw new Error('That repository is no longer in Shellie.');
        // Only the address the folder has now, read through main's shared remote cache: a stale screen confirms nothing.
        const now = await readRemote(
          {
            remoteUrl:
              s.brain && 'remoteUrl' in s.brain && s.brain.remoteUrl
                ? s.brain.remoteUrl
                : (p) => s.git.remoteUrl(p, 'origin'),
          },
          r.path,
        );
        if (!now.ok || now.identity !== accepted)
          throw new Error(
            `The folder of ${r.name} no longer has that address. Check again, then answer for the address it has now.`,
          );
      }
      const repo = await s.repos.setAcceptedRemote(repoId, accepted);
      reposChanged();
      return repo;
    },
    'repos:usePath': async (id, folder, o) => {
      const repoId = z.string().min(1).max(200).parse(id);
      const picked = z.string().min(1).max(4000).parse(folder);
      const acceptFork = z
        .string()
        .min(1)
        .max(500)
        .optional()
        .parse(o?.acceptFork);
      const before = s.repos.find(repoId);
      const result = await repointRepo(
        {
          repo: (x) => s.repos.find(x),
          tasks: () => s.store.state.tasks,
          remote: (f) =>
            readRemote(
              {
                remoteUrl:
                  s.brain && 'remoteUrl' in s.brain && s.brain.remoteUrl
                    ? s.brain.remoteUrl
                    : (p) => s.git.remoteUrl(p, 'origin'),
              },
              f,
            ),
          pageIdentity: async (r) => (await s.repoPageIdentity?.(r)) ?? null,
          repoint: (x, f) => s.repos.repoint(x, f),
          accept: (x, i) => s.repos.setAcceptedRemote(x, i),
        },
        repoId,
        picked,
        { acceptFork },
      );
      if (result.ok) reposChanged();
      // What Shellie kept for its own copy stays where it is: said, never deleted unasked.
      const keptIn = result.ok && before ? localFilesOf(before) : null;
      const files = keptIn ? await removalFiles(before!) : [];
      tel.event('repo.usePath', { ok: result.ok });
      return keptIn && files.length > 0
        ? { ok: true, kept: { folder: keptIn, files } }
        : result;
    },
    'repos:pickFolder': () => s.pickFolder(),
    'agents:detect': (force) => detectAgentsCached(!!force),
    'setup:check': (force) => {
      // A forced check (Check again) also finds an installer added meanwhile.
      if (force) setupFixes.forgetInstallers();
      return setupCheck.check(force);
    },
    'setup:cached': async () => setupCheck.cached(),
    'setup:fixes': () => setupFixes.fixes(),
    'setup:run': (steps) => setupFixes.run(steps),
    'setup:stop': () => setupFixes.stop(),
    'setup:fixStatus': async () => setupFixes.status(),
    'setup:fixClear': async () => setupFixes.clear(),
    'setup:identity': (name, email) => setupFixes.identity(name, email),
    'agents:opencodeModels': () => {
      if (opencodeModelsRun) return opencodeModelsRun;
      const run = opencodeModels(s.platform, s.runProbe ?? runProbe);
      opencodeModelsRun = run;
      void run.then((models) => {
        if (!models && opencodeModelsRun === run) opencodeModelsRun = null;
        s.opencodeModelsRead?.(models);
      });
      return run;
    },
    'repos:config': async (repoId) => {
      // A repo kept in Shellie only (no file) starts from the base branch it was added with when that still exists,
      // else the detected default; refresh corrects a stale stored value (#120) before the merge uses it.
      const repo = s.repos.get(repoId).configFound
        ? s.repos.get(repoId)
        : await s.repos.refresh(repoId);
      // New task, quick start, the run tabs and the palette offer only the commands that may run here.
      const {
        config: gated,
        gate,
        defaults,
      } = await commandsFor(repo, {
        lenient: true,
      });
      const {
        sources,
        file,
        fileError,
        pageUnread,
        fromPage,
        pageCommands,
        ...config
      } = gated;
      return {
        config,
        worktreeRoot: worktreeRoot(repo.path),
        sources,
        file,
        fileError,
        ...(pageUnread && { pageUnread }),
        ...(fromPage &&
          pageCommands &&
          defaults && {
            page: {
              commands: pageCommands,
              defaults,
              waits: fieldsWaiting(gate, repo.overrides),
            },
          }),
      };
    },

    'tasks:folderPreview': async (repoId, connectionId, slug) => {
      const repo = repoId ? s.repos.get(repoId) : null;
      const folder = await freeTaskFolder(
        taskConnectionFor({ connectionId }, repo),
        slug,
        s.projectFolderPath,
      );
      if (folder)
        return repo
          ? path.join(folder, taskRepositoryFolderName(repo.name, new Set()))
          : folder;
      return repo
        ? path.join(worktreeRoot(repo.path), slug)
        : path.join(brain.userData, 'scratch', slug);
    },
    'tasks:list': listTasks,
    'tasks:create': async (input) => {
      if (input.repoId === null) return createWithoutRepo(input);
      const repo = s.repos.get(input.repoId);
      if (repo.removing)
        throw new Error(
          `${repo.name} is being removed. Remove it again to finish.`,
        );
      if (
        input.environment !== undefined &&
        !EnvironmentSchema.safeParse(input.environment).success
      )
        throw new Error(`Unknown environment "${String(input.environment)}"`);
      if (
        input.environment &&
        isGuarded(input.environment) &&
        input.environmentConfirmed !== true
      )
        throw new Error(
          `Starting a task on ${ENVIRONMENT_LABEL[input.environment]} needs your confirm`,
        );
      const environment = input.environment ?? repoDefaultOf(repo.id);
      const branch = input.branch.trim();
      if (!(await s.git.validBranchName(repo.path, branch)))
        throw new Error(`"${branch}" is not a valid branch name`);
      // A dream's branch exists by design, but only the one `dream:openAsTask` just returned for that dream.
      const fromDream =
        input.fromDream !== undefined &&
        dreams.taskLink.opened(input.fromDream, repo.id, branch);
      if (!fromDream && (await s.git.branchExists(repo.path, branch)))
        throw new Error(`Branch ${branch} already exists in ${repo.name}`);
      assertTaskNamed(input);
      const slug = taskSlug(input.workItem, input.name);
      const connectionId = taskConnectionFor(input, repo);
      // A task of a project is made in its task folder, the home worktree inside it; else beside the repository.
      const reserved = await newTaskFolder(connectionId, slug);
      const taskFolder = reserved?.folder ?? null;
      const worktreePath = taskFolder
        ? path.join(taskFolder, taskRepositoryFolderName(repo.name, new Set()))
        : path.join(worktreeRoot(repo.path), slug);
      const keys = [`${repo.id}:${branch}`, `${repo.id}:${worktreePath}`];
      try {
        if (await pathExists(worktreePath))
          throw new Error(`Folder ${worktreePath} already exists`);
        if (
          keys.some((k) => creating.has(k)) ||
          s.store.state.tasks.some(
            (t) =>
              t.repoId === repo.id &&
              t.status !== 'done' &&
              (t.branch === branch || t.worktreePath === worktreePath),
          )
        )
          throw new Error(`Branch ${branch} is already being created`);
      } catch (e) {
        if (reserved) creating.delete(reserved.key);
        throw e;
      }
      if (reserved) keys.push(reserved.key);
      for (const k of keys) creating.add(k);
      let summary: SetupSummary | null = null;
      let unread: string | null = null;
      // None when the config cannot be read: nothing says they may run here.
      let commands: string[] = [];
      try {
        const { config } = await commandsFor(repo, { lenient: true });
        if (config.pageUnread) unread = config.fileError;
        commands = runnableOf(config, input.commands);
        summary = buildSetupSummary({
          repoId: repo.id,
          branch,
          base: input.baseRef,
          config,
          copy: input.copy,
          commands,
          tabs: setupTabLabels(input, s.platform.shellLabel),
          agents: setupAgents(input),
          workItem: input.workItem,
          current: input.workItemNow ?? null,
          ...startOf(repo, s.connections.find(repo.connectionId)),
          types: repo.connectionId
            ? (typesKnown.get(repo.connectionId) ?? null)
            : null,
          editor: s.settings.get().editor,
          brain: summaryBrain(repo.connectionId, input.workItem),
        });
      } catch {
        // The summary is for display; a config that cannot be read now shows up in setup itself.
      }
      if (unread !== null) {
        for (const k of keys) creating.delete(k);
        throw new Error(unread);
      }
      const task = newTask(input, {
        repoId: repo.id,
        slug,
        branch,
        worktreePath,
        baseRef: input.baseRef,
        copy: input.copy,
        commands,
        summary,
        connectionId: taskFolder ? connectionId : repo.connectionId,
        environment,
        environmentUntil:
          environment === 'production' ? productionUntil() : null,
        taskFolder,
      });
      if (!fromDream) return registerTask(task, keys);
      // The agents of a dream's task are told what the dream proposed (the Dream section of `.shellie/task.md`).
      const briefing = dreams.taskLink.briefing(input.fromDream!, repo.id);
      const created = await registerTask(
        {
          ...task,
          existingBranch: true,
          ...(briefing ? { dreamBriefing: briefing } : {}),
        },
        keys,
      );
      await dreams.taskLink
        .taskCreated(
          input.fromDream!,
          repo.id,
          created.workItem
            ? `${created.workItem.id} ${created.workItem.title}`
            : created.name,
        )
        .catch((e: unknown) =>
          console.error('[dreams] the journal could not name the task', e),
        );
      return created;
    },
    'tasks:setupState': async (taskId) => setupStates.get(taskId) ?? null,
    'tasks:retrySetup': async (taskId) => {
      claim(taskId, ['setup-failed'], 'retry the setup of');
      const before = setupStates.get(taskId);
      // Every step that is done, also after the one that failed: a retry before this one may have left it out.
      const finished = (before?.steps ?? [])
        .filter(
          (x, i) =>
            x.status === 'done' ||
            (x.status === 'warn' && i < (before?.failedStep ?? 0)),
        )
        .map((x) => x.def);
      try {
        await patchTask(taskId, { status: 'setting-up' });
      } catch (e) {
        release(taskId);
        throw e;
      }
      startSetupInBackground(taskId, finished);
      tel.event('setup.retried');
    },
    'tasks:cancelSetup': (taskId) =>
      withClaim(taskId, ['setup-failed'], 'cancel the setup of', async () => {
        const task = taskById(taskId);
        await stopTaskProcesses(taskId);
        if (task.repoId === null) {
          // A task without a repo has only its folder to remove.
          await removeNoRepoFolder(task);
          setupStates.delete(taskId);
          await s.store.update((st) => {
            st.tasks = st.tasks.filter((t) => t.id !== taskId);
          });
          await tasksChanged();
          tel.event('setup.cancelled');
          return;
        }
        const repo = s.repos.get(task.repoId);
        if (isReopening(task)) {
          // A failed reopen goes back to Done; the task, its branches and its history stay. Only the worktrees
          // this reopen made are removed: a kept one stays as it was.
          const remade = [
            ...(task.reopen
              ? [{ repoPath: repo.path, worktreePath: task.worktreePath }]
              : []),
            ...task.extraWorkspaces
              .filter((w) => !w.dropped && w.reopen !== null)
              .map((w) => ({
                repoPath: s.repos.get(w.repoId).path,
                worktreePath: w.worktreePath,
              })),
          ];
          for (const r of remade) {
            if (await pathExists(r.worktreePath))
              await s.git.worktreeRemove(r.repoPath, r.worktreePath, true);
            await s.git.worktreePrune(r.repoPath);
          }
          setupStates.delete(taskId);
          await endReopen(taskId, {
            status: 'done',
            terminals: [],
            openPeriods: withPeriodClosed(task, new Date().toISOString()),
          });
          tel.event('task.reopenCancelled');
          return;
        }
        if (await pathExists(task.worktreePath))
          await s.git.worktreeRemove(repo.path, task.worktreePath, true);
        await s.git.worktreePrune(repo.path);
        // A failed setup made the home worktree only: its task folder goes with it.
        if (task.taskFolder && s.dataRoot)
          await removeTaskFolder(s.dataRoot, task.taskFolder);
        // A branch the task did not make (a dream's kept proposals) is never deleted here.
        if (
          !task.existingBranch &&
          (await s.git.branchExists(repo.path, task.branch))
        )
          await s.git.deleteBranch(repo.path, task.branch);
        setupStates.delete(taskId);
        await s.store.update((st) => {
          st.tasks = st.tasks.filter((t) => t.id !== taskId);
        });
        await tasksChanged();
        tel.event('setup.cancelled');
      }),
    'tasks:gitSummary': async (taskId, workspaceId) => {
      const w = workspaceById(taskById(taskId), workspaceId);
      // A missing folder keeps failing, so the renderer hides the git state.
      // Fail before git runs: a spawn in a missing cwd counts as a failed git.ms status every poll (#332).
      if (!(await pathExists(w.worktreePath)))
        throw new Error(`Worktree folder is missing: ${w.worktreePath}`);
      return s.git
        .summary(w.worktreePath, w.baseRef, watchedAt(w.worktreePath))
        .catch(async (e: unknown) => {
          // A folder that lost its .git has nothing to show; failing here would log every poll (#184).
          if (
            (await pathExists(w.worktreePath)) &&
            !(await pathExists(path.join(w.worktreePath, '.git')))
          )
            return {
              branch: '',
              ahead: 0,
              behind: 0,
              hasUpstream: false,
              files: [],
            };
          throw e;
        });
    },
    'tasks:finishChecks': async (taskId) => {
      // A scan error must never keep the user from finishing.
      await workspaces.scan(taskId).catch(() => undefined);
      const task = taskById(taskId);
      const homeSummary = s.git
        .summary(task.worktreePath, task.baseRef)
        .catch(async (e: unknown) => {
          // What an earlier failed cleanup left (no .git file) has nothing git can lose; Finish deletes it (#115).
          if (!(await pathExists(path.join(task.worktreePath, '.git'))))
            return { files: [], ahead: 0 };
          throw e;
        });
      const [checks, home] = await Promise.all([
        Promise.all(activeWorkspaces(task).map((w) => workspaceCheck(task, w))),
        // The home's own fields, as before #48; with other repos in the task a missing home must not fail the page.
        task.extraWorkspaces.length === 0
          ? homeSummary
          : homeSummary.catch(() => ({ files: [], ahead: 0 })),
      ]);
      return {
        uncommitted: home.files,
        unpushed: home.ahead,
        runningTerminals: s.terminals.runningCount(taskId),
        workspaces: checks,
      };
    },
    'tasks:pushBranch': async (taskId, workspaceId, confirmLeak) => {
      const task = taskById(taskId);
      const w = taskWorkspaces(task).find(
        (x) => x.id === (workspaceId ?? HOME_ID),
      );
      if (!w) throw new Error('This repo is not part of the task');
      try {
        // The same push as the pull request path: the project's token goes to git through its environment.
        await pushIfNeeded(task, w, null, confirmLeak === true);
        return { error: null };
      } catch (e) {
        return {
          error: errorMessage(e),
          ...(e instanceof LeakError ? { leak: e.kind } : {}),
          ...(e instanceof GitAuthError ? { auth: e.hint } : {}),
        };
      }
    },
    'tasks:finishResults': async (taskId) => finishResults.get(taskId) ?? null,
    'tasks:retryCleanup': async (taskId) => {
      taskById(taskId);
      return cleanup.retryTask(taskId);
    },
    'brain:sendAnswer': async (taskId, question, answer) =>
      sendBrainAnswer(taskId, question, answer),
    'prDrafts:get': async (taskId) => prDrafts.get(taskId),
    'prDrafts:write': (taskId, workspaceId) =>
      prDrafts.write(taskId, workspaceId),
    'prDrafts:skip': async (taskId, workspaceId) =>
      prDrafts.skip(taskId, workspaceId),
    'prDrafts:edit': async (taskId, workspaceId, text) =>
      prDrafts.edit(taskId, workspaceId, text),
    'tasks:reopen': async (taskId, agent) => {
      if (agent !== undefined && !AGENT_IDS.includes(agent))
        throw new Error(`Unknown agent: ${String(agent)}`);
      claim(taskId, ['done'], 'reopen');
      let setup = false;
      try {
        const task = taskById(taskId);
        if (hasNoRepo(task))
          throw new Error('A task without a repo cannot be reopened');
        // A store from before done tasks kept their folder name may have handed it to another task.
        if (
          task.taskFolder &&
          s.store.state.tasks.some(
            (t) =>
              t.id !== task.id &&
              t.status !== 'done' &&
              !!t.taskFolder &&
              samePath(t.taskFolder, task.taskFolder!),
          )
        )
          throw new Error(
            "Another task uses this task's folder now. Finish that task first, then reopen this one.",
          );
        const active = activeWorkspaces(task);
        if (active.length === 0)
          throw new Error(
            'Nothing to reopen: every repo of this task was removed without changes',
          );
        // Per workspace still in the task: kept (folder there) or to be made again, and from where.
        const restores = new Map<string, { from: string | null }>();
        // Folders an earlier cleanup could not finish (#87): no .git any more, so not a worktree.
        const leftovers: { repoPath: string; path: string }[] = [];
        let via: string | null = null;
        for (const w of active) {
          // Asked only when the folder must be made again: a kept worktree reopens without its repo.
          const repoPath = () => {
            const repo = s.repos.find(w.repoId);
            if (!repo)
              throw new Error(
                'The repo of this task was removed from Shellie; add it again to reopen the task',
              );
            return repo.path;
          };
          if (
            (await pathExists(w.worktreePath)) &&
            !(await pathExists(path.join(w.worktreePath, '.git')))
          )
            leftovers.push({ repoPath: repoPath(), path: w.worktreePath });
          else if (await pathExists(w.worktreePath)) {
            // A kept worktree is used as it is; the home's branch must still be there, as before #48.
            if (
              w.id === HOME_ID &&
              !(await s.git.branchExists(repoPath(), w.branch))
            )
              throw new Error(
                `${w.worktreePath} exists but branch ${w.branch} is gone`,
              );
            continue;
          }
          const source = await restoreSource(repoPath(), w);
          restores.set(w.id, { from: source.from });
          via ??= source.via;
        }
        // Only once every branch can be restored: the leftovers go, so the worktrees can be made again.
        for (const l of leftovers)
          await s.git.worktreeRemove(l.repoPath, l.path, true).catch((e) => {
            throw new Error(
              `${l.path} is left over from an earlier cleanup and could not be deleted (${errorMessage(e)}). Delete it and reopen again.`,
            );
          });
        // The task takes its folders back (#115): the background cleanup must never remove them now.
        if (task.pendingCleanup.length > 0)
          await patchTask(taskId, { pendingCleanup: [] });
        if (restores.size === 0) {
          // Every worktree was kept: back to ready with the tabs it had.
          const had =
            task.terminals.length > 0
              ? withoutSetupTab(task.terminals)
              : restoredTerminals(task);
          const defs = agent
            ? tabsWithAgent(had, agent, () => agentTerminal(agent))
            : had;
          await patchTask(taskId, {
            status: 'ready',
            finishedAt: null,
            terminals: defs,
            closedTerminals: [],
            openPeriods: withOpenPeriod(task),
          });
          // A task folder's brief lists the repositories as they are now; a setup writes it when one runs. The
          // terminals do not wait for it: its list reads every repository's remote.
          const brief = writeBrief(taskId).catch((e: unknown) =>
            console.warn('[reopen] brief not rewritten', errorMessage(e)),
          );
          await startRestored(taskById(taskId), defs);
          await brief;
          tel.event('task.reopened', { from: 'folder' });
          return { setup: false };
        }
        await mutateTask(taskId, (t) => {
          t.status = 'setting-up';
          t.terminals = [];
          t.openPeriods = withOpenPeriod(task);
          if (agent) t.reopenAgent = agent;
          else delete t.reopenAgent;
          t.reopen = restores.get(HOME_ID) ?? null;
          for (const w of t.extraWorkspaces)
            w.reopen = restores.get(w.id) ?? null;
        });
        setup = true;
        startSetupInBackground(taskId);
        tel.event('task.reopened', { from: via ?? 'branch' });
        return { setup: true };
      } finally {
        // The setup releases the task when it ends.
        if (!setup) release(taskId);
      }
    },
    'tasks:finish': async (taskId, options) => {
      if (options.workspaces)
        return finishWorkspaces(taskId, options, options.workspaces);
      return withClaim(taskId, ['ready'], 'finish', async () => {
        const task = taskById(taskId);
        if (task.repoId === null) return await finishWithoutRepo(task, options);
        const repo = s.repos.get(task.repoId);
        // Before anything happens, so a refusal leaves the task as it was (#244). The PR pushes the branch.
        if (
          !options.confirmDiscardUnsaved &&
          (options.removeWorktree || options.deleteBranch)
        ) {
          const lost = lostWork(
            [
              {
                check: await discardCheck(task, taskWorkspaces(task)[0]),
                folder: options.removeWorktree,
                branch: options.deleteBranch && !options.createPullRequest,
              },
            ],
            false,
          );
          if (lost) throw new Error(lost);
        }
        await patchTask(taskId, { status: 'finishing' });
        // Record what the branch did while the worktree still exists; a summary must never block Finish.
        let summary: TaskSummary | null = null;
        if (await pathExists(task.worktreePath))
          summary = await summaryOf(task);
        // Push and open the PR before any cleanup: a failure leaves the task ready with its worktree.
        if (options.createPullRequest) {
          let pr: Awaited<ReturnType<typeof openPullRequest>>;
          try {
            pr = await openPullRequest(
              task,
              taskWorkspaces(task)[0],
              summary,
              options.prSummaries?.[HOME_ID],
              options.confirmLeak,
            );
          } catch (e) {
            await patchTask(taskId, { status: 'ready' });
            if (!(e instanceof LeakError))
              tel.event('pr.failed', prFailedProps(e));
            throw new Error(`Pull request not created: ${errorMessage(e)}`);
          }
          summary = pr.summary;
          await patchTask(taskId, { pullRequest: pr.ref });
          void s.openExternal(pr.ref.url).catch(() => undefined);
        }
        await brainAtFinish(
          task,
          options,
          taskById(taskId).pullRequest?.url ?? task.branch,
        );
        // A terminal running in the folder blocks its removal on Windows (and a terminal without its
        // folder is useless), so removing the worktree closes the terminals even when that was unticked.
        const killTerminals = options.closeTerminals || options.removeWorktree;
        const pendingCleanup: PendingCleanup[] = [];
        try {
          // UAT and Production end at Finish: tabs holding those values stop even when terminals are kept.
          if (isGuarded(task.environment) && !killTerminals)
            await stopSecretTabs(taskById(taskId));
          if (killTerminals) await closeTaskTerminals(taskId);
          if (options.removeWorktree) {
            // A folder a process still holds is retried in the background; the task is done anyway (#115).
            const left = await removeForFinish(
              {
                id: HOME_ID,
                worktreePath: task.worktreePath,
                branch: task.branch,
              },
              repo.path,
              options.deleteBranch,
            );
            if (left) pendingCleanup.push(left);
          } else if (options.deleteBranch) {
            // A deleted folder leaves a stale registration that blocks branch deletion.
            // A folder that still exists keeps the refusal, which protects uncommitted work.
            await s.git.worktreePrune(repo.path);
            await s.git.deleteBranch(repo.path, task.branch);
          }
        } catch (e) {
          await patchTask(taskId, { status: 'ready' });
          throw e;
        }
        await markDone(
          task,
          options,
          { workspaces: 1, prs: options.createPullRequest ? 1 : 0, dropped: 0 },
          { summary, pendingCleanup },
        );
        void pulse.refresh().catch(() => undefined);
      });
    },
    'tasks:setEnvironment': async (taskId, env, confirmed) => {
      if (!EnvironmentSchema.safeParse(env).success)
        throw new Error(`Unknown environment "${String(env)}"`);
      if (isGuarded(env) && confirmed !== true)
        throw new Error(
          `Switching to ${ENVIRONMENT_LABEL[env]} needs your confirm`,
        );
      return withClaim(
        taskId,
        ['ready'],
        'switch the environment of',
        async () => {
          const left = taskById(taskId).environment;
          await patchTask(taskId, {
            environment: env,
            environmentUntil: env === 'production' ? productionUntil() : null,
          });
          if (left !== env) {
            tel.event('secrets.environmentSwitched', {
              from: left,
              to: env,
              confirmed: confirmed === true,
            });
            await respawnSecretTabs(taskById(taskId), left);
            // `shellie run` processes hold the values they started with.
            if (isGuarded(left))
              s.stopRuns?.(taskId, `${ENVIRONMENT_LABEL[left]} ended`);
          }
          return taskById(taskId);
        },
      );
    },
    'tasks:discardChecks': async (taskId) => discardChecks(taskById(taskId)),
    'tasks:discard': (taskId, confirmDiscardUnsaved) =>
      withClaim(taskId, ['ready'], 'discard', async () => {
        const task = taskById(taskId);
        // Checks that cannot run never keep the task from going; work they find does, unless confirmed (#244).
        const checks = await discardChecks(task).catch(() => null);
        if (checks && !confirmDiscardUnsaved) {
          const lost = lostWork(
            checks.workspaces.map((check) => ({
              check,
              folder: true,
              branch: true,
            })),
            checks.workspaces.length > 1,
          );
          if (lost) throw new Error(lost);
        }
        await stopTaskProcesses(taskId);
        // Secrets: `shellie run` processes end, and nothing about the task's tabs (or its plaintext matcher) is kept.
        s.stopRuns?.(taskId, 'The task was discarded');
        for (const d of task.terminals) forgetTab(d.id);
        leakWatch.dropTask(taskId);
        // Every workspace on the task's branch goes, folder and branch, as at Finish; a held folder is
        // retried in the background (#115). One on another branch was joined by hand and stays.
        const left: DiscardedCleanup[] = [];
        const removed = activeWorkspaces(task).filter((w) =>
          ownBranch(task, w),
        );
        for (const w of removed) {
          const l = await removeForFinish(w, s.repos.get(w.repoId).path, true);
          if (l) left.push({ ...l, taskId });
        }
        // A task without a repo has only its folder (#225).
        if (hasNoRepo(task))
          await removeNoRepoFolder(task).catch(() =>
            console.warn('[discard] scratch folder not removed'),
          );
        await s.store.update((st) => {
          st.tasks = st.tasks.filter((t) => t.id !== taskId);
          st.discardedCleanup.push(...left);
        });
        setupStates.delete(taskId);
        finishResults.delete(taskId);
        prDrafts.forget(taskId);
        // The AI usage stays: it was spent. The review notes have nothing left to point at.
        await reviewStore.remove(taskId).catch(() => undefined);
        await tasksChanged();
        tel.event(
          'task.discarded',
          { blank: checks?.blank ?? false },
          {
            commitsLost: checks?.commitsLost ?? 0,
            workspaces: removed.length,
            deferred: left.length,
            ageHours: (Date.now() - Date.parse(task.createdAt)) / 3_600_000,
          },
        );
      }),
    'tasks:environmentInfo': async (taskId) => {
      const task = taskById(taskId);
      const repoIds = [...new Set(activeWorkspaces(task).map((w) => w.repoId))];
      // A repo's own secret wins over an All repositories one of the same name.
      const byName = new Map<string, SecretView>();
      for (const repoId of repoIds)
        for (const v of s.secrets.list({ repoId }))
          if (!byName.has(v.name) || v.scope !== 'all') byName.set(v.name, v);
      const secrets = [...byName.values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      const tabs = task.terminals.filter(
        (d) =>
          holdsSecrets(task, d) &&
          !d.setupCommands &&
          s.terminals.isRunning(d.id),
      );
      const given = new Set(
        tabs.map((d) => givenToFor(d, null)).filter((g) => g !== null),
      );
      // Tests tabs are run tabs here; a secret given to Tests goes into a run tab of the test command.
      if (given.has('run')) given.add('tests');
      const per = <T>(f: (env: Environment) => T) =>
        Object.fromEntries(ENVIRONMENTS.map((e) => [e, f(e)])) as Record<
          Environment,
          T
        >;
      const keys = per((env) =>
        secrets
          .filter((v) => v.values[env] && v.givenTo.some((g) => given.has(g)))
          .map((v) => v.name),
      );
      return {
        values: per((env) => ({
          have: secrets.filter((v) => v.values[env]).length,
          of: secrets.length,
        })),
        tabs: tabs.map((d) => ({
          id: d.id,
          label: d.label,
          kind: d.kind === 'shell' ? ('shell' as const) : ('run' as const),
        })),
        keys,
        overrides: per((env) =>
          tabs.flatMap((d) => {
            if (d.kind !== 'run' || !d.command) return [];
            const profile = launchProfileFor(
              d.command,
              terminalWorkspace(task, d).worktreePath,
              env,
            );
            const names = profile
              ? keys[env].filter((n) => n in profile.vars)
              : [];
            return profile && names.length > 0
              ? [{ profile: profile.name, names }]
              : [];
          }),
        ),
        productionMinutes: s.settings.get().secrets.productionMinutes,
      } satisfies EnvironmentInfo;
    },
    'tasks:openInEditor': async (taskId, workspaceId) => {
      const ws = workspaceById(taskById(taskId), workspaceId);
      await editors.openFolder(ws.repoId, ws.worktreePath);
    },

    'terminals:open': async (taskId, def) => {
      // Claimed first, as before secrets: a task that is not ready (finishing, discarded) refuses at once.
      claim(taskId, ['ready'], 'open a terminal in');
      release(taskId);
      const full: TerminalDef = {
        id: randomUUID(),
        ...def,
        // A shell tab is named after the platform's shell (PowerShell, zsh), like the one setup opens.
        ...(def.kind === 'shell' ? { label: s.platform.shellLabel } : {}),
        ...(def.kind === 'claude' ? { sessionId: randomUUID() } : {}),
      };
      // The secrets env is prepared outside the claim (two opens at once both go through); it is spawned under a
      // second claim, and prepared again when the environment changed meanwhile (a switch, an expiry).
      let started: Promise<void>;
      for (let attempt = 0; ; attempt++) {
        const env = taskById(taskId).environment;
        const secrets = await prepareTab(taskById(taskId), full);
        // Not withClaim: a synchronous spawn holds the claim for no tick, so the other open's claim never sees it.
        claim(taskId, ['ready'], 'open a terminal in');
        try {
          if (taskById(taskId).environment === env) {
            started = startTerminal(taskById(taskId), full, secrets);
            break;
          }
          if (attempt >= 2) throw new Error('Task is busy');
        } finally {
          release(taskId);
        }
      }
      await started;
      await updateTerminals(taskId, (list) => [...list, full]);
      // A switch, an expiry or Finish in the gap before the tab was listed missed it: it still holds the old
      // environment's values, so it starts again with the current ones (or stops when the task is no longer ready).
      if (
        spawnedWithSecrets.has(full.id) &&
        spawnedEnv.get(full.id) !== taskById(taskId).environment
      ) {
        let claimed = false;
        try {
          claim(taskId, ['ready'], 'open a terminal in');
          claimed = true;
        } catch {
          // Busy or no longer ready: the tab must not keep the old values.
        }
        try {
          if (claimed) {
            await s.terminals.kill(full.id);
            await spawnTerminal(taskById(taskId), full);
          } else await stopTab(full.id);
        } finally {
          if (claimed) release(taskId);
        }
      }
      tel.event('terminal.opened', { kind: full.kind, initial: false });
      return full;
    },
    'terminals:write': async (id, data) => {
      // Paused after a Production value showed up: nothing reaches the agent until Resume.
      if (leakWatch.isPaused(id)) return;
      // A tab can outlive its terminal (after a relaunch or exit): nothing to type into (#269).
      if (!s.terminals.has(id)) return;
      s.terminals.write(id, data);
      s.onTerminalInput?.(id, data);
    },
    'terminals:resize': async (id, cols, rows) => {
      if (s.terminals.has(id)) s.terminals.resize(id, cols, rows);
    },
    'terminals:kill': async (id) => {
      // The setup terminal belongs to the fix runner: closing it stops the run, so the runner is never left waiting.
      if (await setupFixes.kill(id)) return;
      if (await s.brainTerminals?.kill(id)) {
        leakWatch.forget(id);
        return;
      }
      s.terminals.kill(id);
      s.runs?.tabGone(id);
      forgetTab(id);
      const owner = s.store.state.tasks.find((t) =>
        t.terminals.some((x) => x.id === id),
      );
      const def = owner?.terminals.find((x) => x.id === id);
      if (owner)
        await updateTerminals(owner.id, (list) =>
          list.filter((x) => x.id !== id),
        );
      if (def) tel.event('terminal.closed', { kind: def.kind });
    },
    'terminals:restart': async (id, options = {}) => {
      // A fix runs again only through the runner (setup:run), never as a bare respawn of its last command.
      if (isSetupTerminal(id))
        throw new Error('Use Try again on the setup page');
      if (await s.brainTerminals?.restart(id)) {
        leakWatch.forget(id);
        s.terminalFailures?.clear(id);
        return;
      }
      // A new process: what showed up in the old one, and its pause, go.
      leakWatch.forget(id);
      // A `shellie run` it served ends: the agent is not told about a process it did not start.
      s.runs?.tabGone(id);
      const owner = s.store.state.tasks.find((t) =>
        t.terminals.some((x) => x.id === id),
      );
      const listed = owner?.terminals.find((x) => x.id === id);
      // A Setup tab of a repository whose commands waited for a yes runs what is accepted by now.
      const accepted =
        owner && listed ? await acceptedSetupOf(owner, listed) : null;
      const def =
        listed && accepted ? { ...listed, setupCommands: accepted } : listed;
      const known = s.terminals.has(id);
      // Claude Code resumes its conversation instead of starting a new one. OpenCode gets its env built again, so
      // a start without the project config (#109) lasts until the next Restart only.
      // A tab that holds secrets always starts with a fresh env (an edited value, another environment), never the
      // old spawn options.
      const stale =
        def !== undefined && owner !== undefined && holdsSecrets(owner, def);
      if (
        known &&
        !stale &&
        !accepted &&
        def?.kind !== 'claude' &&
        def?.kind !== 'opencode'
      ) {
        s.terminalFailures?.clear(id);
        await s.terminals.restart(id);
        return;
      }
      if (!owner || !def) throw new Error(`Unknown terminal ${id}`);
      if (accepted)
        await updateTerminals(owner.id, (list) =>
          list.map((x) => (x.id === id ? def : x)),
        );
      // After an app relaunch the manager is empty while the task still lists its terminals.
      if (!known && owner.status !== 'ready')
        throw new Error(
          `Cannot restart a terminal of a task that is ${owner.status}`,
        );
      await s.terminals.kill(id);
      const skipConfig =
        def.kind === 'opencode' && options.withoutProjectConfig === true;
      await spawnTerminal(
        owner,
        def,
        def.kind === 'claude',
        skipConfig ? { OPENCODE_DISABLE_PROJECT_CONFIG: '1' } : {},
      );
      tel.event('terminal.restarted', {
        kind: def.kind,
        afterRelaunch: !known,
        ...(skipConfig ? { withoutProjectConfig: true } : {}),
      });
    },
    'terminals:stop': async (id) => {
      if (await setupFixes.kill(id)) return;
      s.runs?.tabGone(id);
      await stopTab(id);
    },
    'runs:pending': async () => s.runs?.pendingRuns() ?? [],
    'runs:approve': async (id, ok) => s.runs?.approve(id, ok === true),
    'terminals:leak': async (id) => leakWatch.state(id),
    'terminals:resume': async (id) => leakWatch.resume(id),
    'terminals:failure': async (id) => s.terminalFailures?.get(id) ?? null,
    'terminals:buffer': async (id) => s.terminals.buffer(id),
    'terminals:isRunning': async (id) => s.terminals.isRunning(id),
    'terminals:exitCode': async (id) => s.terminals.exitCode(id),
    'terminals:reportScheme': async (id, scheme) =>
      s.terminals.reportScheme(id, scheme === 'dark' ? 'dark' : 'light'),
    'secrets:list': async (scope) =>
      s.secrets.list(
        scope === 'all' ? 'all' : ({ repoId: scope } as SecretScope),
      ),
    'secrets:save': async (input) => {
      const saved = await s.secrets.save(input);
      secretsChanged();
      return saved;
    },
    'secrets:delete': async (id) => {
      await s.secrets.delete(id);
      secretsChanged();
    },
    'secrets:reveal': async (id, env) => s.secrets.reveal(id, env),
    'secrets:importPlan': async (repoId) => {
      const { skipped } = await discoverAndHold(repoId);
      const held = discovery.entries(repoId);
      return {
        rows: buildImportPlan(held, s.secrets.plainValues(repoId)),
        sources: importSources(held),
        skipped,
      };
    },
    'secrets:forget': async (repoId) => discovery.drop(repoId),
    'secrets:import': async (request) => {
      const repo = s.repos.get(request.repoId);
      // Broadcast even after a failure part-way: some secrets may have been saved.
      try {
        const result = await importSecrets(request, {
          hold: discovery,
          store: s.secrets,
          git: s.git,
          repoPath: repo.path,
          worktrees: async () => {
            const copy = await shownCopyOf(repo.path);
            return s.store.state.tasks
              .filter((t) => t.status !== 'done')
              .flatMap((t) => activeWorkspaces(t))
              .filter((w) => w.repoId === repo.id && existsSync(w.worktreePath))
              .map((w) => ({ worktreePath: w.worktreePath, copy }));
          },
        });
        tel.event(
          'secrets.imported',
          {
            environments: ENVIRONMENTS.filter((e) =>
              request.picks.some((p) => p.env === e),
            ).join(','),
            rewriteWorktreeCopies: request.rewriteWorktreeCopies === true,
          },
          {
            values: result.values,
            worktreesRewritten: result.worktreesRewritten,
            filesChanged: result.filesChanged.length,
          },
        );
        return result;
      } finally {
        secretsChanged();
      }
    },
    'secrets:status': (repoId) => {
      // Several screens ask at once (the manager, a task bar per task): one computation answers them all.
      const running = statusRuns.get(repoId);
      if (running) return running;
      const run = (async (): Promise<SecretsStatus> => {
        // A removed repo's id can still be on a screen (tasks keep it): nothing to show, and no error notice.
        const repo = s.repos.find(repoId);
        if (!repo)
          return { state: 'empty', reasons: [], given: [], secrets: 0 };
        return computeStatus({
          repoId,
          repoPath: repo.path,
          rootOf: (entry) => rootOf(repo, entry),
          copy: await shownCopyOf(repo.path),
          store: s.secrets,
          git: s.git,
          userSecretsDir: discoverDeps.userSecretsDir,
          worktrees: openWorktrees(repoId),
        });
      })().finally(() => {
        if (statusRuns.get(repoId) === run) statusRuns.delete(repoId);
      });
      statusRuns.set(repoId, run);
      return run;
    },
    'secrets:cleanWorktrees': async (repoId, taskId) => {
      const repo = s.repos.get(repoId);
      const copy = await copyOf(repo.path);
      const names = storedNames(s.secrets, repoId);
      const cleaned = await cleanAll(
        openWorktrees(repoId).filter(
          (w) => taskId === undefined || w.taskId === taskId,
        ),
        (p) => cleanWorktree(p, copy, names, s.git),
      );
      try {
        // Only the cleaned tasks' secret tabs start again, now without the old file next to them.
        for (const id of cleaned) {
          const task = s.store.state.tasks.find((t) => t.id === id);
          if (!task) continue;
          try {
            await respawnSecretTabs(
              task,
              'development',
              'The worktree was cleaned',
            );
          } catch (e) {
            console.error('[secrets] could not restart a cleaned task', e);
          }
        }
      } finally {
        tel.event(
          'secrets.worktreesCleaned',
          { from: taskId === undefined ? 'secrets' : 'task' },
          { count: cleaned.length },
        );
        secretsChanged();
      }
      return cleaned;
    },
    'secrets:repoDefault': async (repoId) => repoDefaultOf(repoId),
    'secrets:setRepoDefault': async (repoId, env) => {
      await s.secrets.setRepoDefault(repoId, env);
      secretsChanged();
    },
    'connections:list': async () => s.connections.list(),
    'connections:save': (input) =>
      saveConnection(input, input.provider === 'github' ? 'token' : undefined),
    'connections:update': async (id, patch) => {
      const updated = await s.connections.patch(id, patch);
      connectionsChanged();
      return updated;
    },
    'connections:probe': async (input) => {
      const stored = input.connectionId
        ? s.connections.get(input.connectionId)
        : null;
      // A GitHub project has no project list to pick from: its own probe says who the token is.
      if (stored?.provider === 'github') {
        // A refused token marks the project, as verifying it does.
        const who = await withConnection(stored.id, () =>
          s.trackers.tracker(stored.id).repos.probe(''),
        );
        return { ...who, projects: [], canListProjects: false };
      }
      // A stored token only ever goes to its own organization, whatever URL came with it.
      const organizationUrl = input.connectionId
        ? s.connections.get(input.connectionId).organizationUrl
        : s.connections.normalizeUrl(input.organizationUrl);
      const pat = input.connectionId
        ? await s.connections.token(input.connectionId)
        : (input.pat ?? '').trim();
      if (!pat) throw new Error('Enter a personal access token');
      const client = new AdoClient(organizationUrl, async () => pat);
      try {
        // A 404 on the sign-in call means the organization itself is not there: say that, not the API route.
        const who = await client.whoAmI().catch((e: unknown) => {
          if (e instanceof AdoError && e.status === 404)
            throw new AdoError(e.kind, e.path, NO_ORGANIZATION, 404);
          throw e;
        });
        let projects: { id: string; name: string }[] = [];
        let canListProjects = true;
        try {
          projects = await client.projects();
        } catch (e) {
          if (!(
            e instanceof AdoError &&
            (e.status === 401 || e.status === 403)
          ))
            throw e;
          canListProjects = false;
        }
        return { ...who, projects, canListProjects };
      } catch (e) {
        tel.event('connection.probeFailed', {
          status: e instanceof AdoError ? (e.status ?? 0) : 0,
        });
        throw e;
      }
    },
    'connections:saveMany': async (input) => {
      const organizationUrl = input.connectionId
        ? s.connections.get(input.connectionId).organizationUrl
        : s.connections.normalizeUrl(input.organizationUrl, input.provider);
      const pat = input.connectionId
        ? await s.connections.token(input.connectionId)
        : (input.pat ?? '');
      const known = new Set(
        s.connections
          .list()
          .filter((c) => c.organizationUrl === organizationUrl)
          .map((c) => c.project.toLowerCase()),
      );
      const saved: Connection[] = [];
      for (const raw of input.projects) {
        const project = raw.trim();
        if (!project || known.has(project.toLowerCase())) continue;
        known.add(project.toLowerCase());
        saved.push(
          await saveConnection({
            organizationUrl,
            project,
            pat,
            provider: input.provider,
            workItemOnStart: input.workItemOnStart,
          }),
        );
      }
      return saved;
    },
    'connections:remove': async (id) => {
      s.connections.get(id);
      for (const r of s.repos.list())
        if (r.connectionId === id) await s.repos.setConnection(r.id, null);
      const archived = await brain.store.archiveByConnection(id);
      await s.connections.remove(id);
      s.projectGone?.(id, 'connection');
      s.trackers.invalidate(id);
      dropTypes(id);
      connectionsChanged();
      reposChanged();
      // The project's dream setup goes with it.
      await dreams.projectsChanged();
      for (const brainId of archived) s.broadcast('brain:changed', { brainId });
      tel.event('connection.removed');
    },
    'connections:verify': async (id) => verifyConnection(id),
    'github:connect:start': async () => {
      if (!s.githubConnect)
        throw new Error(
          "Shellie's GitHub sign-in is not set up in this build. Paste a token instead.",
        );
      return s.githubConnect.start();
    },
    'github:connect:cancel': async () => s.githubConnect?.cancel(),
    'github:connect:openPage': async () => s.githubConnect?.openPage(),
    'github:connect:probe': async (auth) =>
      (await githubProbe(auth)).probe.owners(),
    'github:connect:boards': async (auth, owner) =>
      (await githubProbe(auth)).probe.boards(owner),
    'github:connect:save': async (input) => {
      const { auth, board, ownerKind, workItemOnStart } = input;
      const owner = input.owner.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner))
        throw new Error('Choose the GitHub owner from the list.');
      const { token, probe } = await githubProbe(auth);
      const ofOwner = (c: Connection) =>
        c.provider === 'github' &&
        c.github?.owner.toLowerCase() === owner.toLowerCase();
      const ofBoard = (c: Connection) =>
        ofOwner(c) &&
        (c.github?.board?.number ?? null) === (board?.number ?? null);
      // Changing the board keeps the stored token; Update token replaces it. Either way the owner stays.
      const ownId = 'connectionId' in auth ? auth.connectionId : input.tokenFor;
      const own = ownId === undefined ? null : s.connections.get(ownId);
      if (own && !ofOwner(own))
        throw new Error(
          'A project keeps its owner. Connect a new project for another owner.',
        );
      const id = own?.id;
      // One project per owner and board: another would silently take over its token and on-start settings.
      if (s.connections.list().some((c) => c.id !== id && ofBoard(c)))
        throw new Error('This board is already connected.');
      // Another account's token would save, then fail on every call: it must reach the project's owner.
      if (input.tokenFor !== undefined && !('connectionId' in auth)) {
        const { owners } = await probe.owners();
        if (!owners.some((o) => o.login.toLowerCase() === owner.toLowerCase()))
          throw new TrackerError(
            'unauthorized',
            `This token cannot reach ${owner}. Sign in as an account that can.`,
          );
      }
      const saved = await saveConnection(
        {
          id,
          provider: 'github',
          organizationUrl: `https://github.com/${owner}`,
          project: board?.title ?? owner,
          pat: token,
          github: { owner, ownerKind, board },
          workItemOnStart,
        },
        'signIn' in auth ? 'sign-in' : 'pat' in auth ? 'token' : undefined,
      );
      // A project is saved: the sign-in lets go of any token it holds.
      s.githubConnect?.forget();
      return saved;
    },
    'repos:setConnection': async (repoId, connectionId) => {
      if (connectionId !== null) s.connections.get(connectionId);
      const repo = await s.repos.setConnection(repoId, connectionId);
      reposChanged();
      // A repo dreams for its own project only.
      await dreams.projectsChanged();
      tel.event('repo.connectionLinked', { linked: connectionId !== null });
      return repo;
    },
    'repos:setWorkItemOnStart': async (repoId, settings) => {
      const repo = await s.repos.setWorkItemOnStart(repoId, settings);
      reposChanged();
      return repo;
    },
    'repos:clearWorkItemOnStart': async (repoId) => {
      const repo = await s.repos.clearWorkItemOnStart(repoId);
      reposChanged();
      return repo;
    },
    'repos:setAgentCommands': async (repoId, commands) => {
      const repo = await s.repos.setAgentCommands(repoId, commands);
      reposChanged();
      return repo;
    },
    'repos:setOverride': async (repoId, key, value) => {
      const repo = await s.repos.setOverride(
        repoId,
        key,
        value as RepoOverrides[typeof key] | null,
      );
      reposChanged();
      tel.event('settings.repoOverride', { key, reset: value === null });
      return repo;
    },
    'repos:copyEntries': async (repoId) => {
      // Read-only, like secrets:status: a removed repo answers empty.
      const repo = s.repos.find(repoId);
      if (!repo) return { entries: [], suggestions: [] };
      const copy = await shownCopyOf(repo.path);
      const result = await inspectCopyEntries(repo.path, copy, {
        git: s.git,
        rootOf: (entry) => rootOf(repo, entry),
        secretFiles: async (repoPath) => {
          const tracked = await trackedIn(s.git, repoPath);
          if (!tracked) return [];
          return (
            await holdingSources(
              repoPath,
              (entry) => rootOf(repo, entry),
              copy,
              storedNames(s.secrets, repoId),
              tracked,
            )
          ).files;
        },
      });
      const counts: Record<string, number> = {};
      for (const e of result.entries)
        counts[e.state] = (counts[e.state] ?? 0) + 1;
      tel.event('settings.copyEntries', undefined, {
        ...counts,
        suggestions: result.suggestions.length,
      });
      return result;
    },
    'repos:reveal': async (repoId, rel) => {
      const repo = s.repos.get(repoId);
      // A copied file of a clone Shellie keeps may be in its local folder.
      const target =
        rel === null ? repo.path : insideDir(await rootOf(repo, rel), rel);
      if (target === null) throw new Error('That path is outside the repo');
      if (rel === null && s.openPath) {
        await openFolder(target);
        return;
      }
      revealFile(target);
    },
    'repos:pickFile': async (repoId) => {
      const repo = s.repos.get(repoId);
      const picked = await s.pickFile(repo.path);
      if (picked === null) return null;
      // Both resolved, so a repo reached through a symlink still matches what the dialog returns.
      const real = (p: string) => fs.realpath(p).catch(() => p);
      const root = await real(repo.path);
      const rel = toRel(root, await real(picked));
      if (!rel || insideDir(root, rel) === null)
        throw new Error('Pick a file inside the repo');
      return rel;
    },
    'repos:openConfigFile': async (repoId) => {
      const repo = s.repos.get(repoId);
      const file = await configFileFor(repo.path);
      if (!file) throw new Error(`${repo.name}: no .shellie.yml to open`);
      try {
        await editors.openFile(repo.id, repo.path, file);
      } catch {
        await openFolder(file);
      }
    },
    'repos:createConfigFile': async (repoId) => {
      const repo = await s.repos.refresh(repoId);
      const effective = await s.loadConfig(repo.path, { lenient: true });
      if (effective.pageUnread) throw new Error(effective.fileError ?? '');
      // Written to the file, the page's commands would count as this computer's own and be accepted unseen.
      if (effective.fromPage)
        throw new Error(
          `${repo.name}'s settings are in the project. Shellie does not read .shellie.yml for it.`,
        );
      const text = configDiffYaml(
        effective,
        await shellieDefaults(repo.path, false, s.git),
      );
      try {
        await fs.writeFile(path.join(repo.path, '.shellie.yml'), text, {
          flag: 'wx',
        });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST')
          throw new Error(`${repo.name}: .shellie.yml already exists`);
        throw e;
      }
      await s.repos.clearOverrides(repoId);
      const saved = await s.repos.refresh(repoId);
      reposChanged();
      tel.event('settings.repoOverride', { key: 'all', reset: true });
      return saved;
    },
    'repos:setDiscovered': async (repoId, discovered) => {
      const repo = await s.repos.setDiscovered(repoId, discovered);
      reposChanged();
      return repo;
    },
    'tasks:scanWorkspaces': async (taskId) => {
      // Finish, setup and Reopen work from the task's workspace list; it must not change under them.
      if (taskById(taskId).status !== 'ready') return [];
      const before = JSON.stringify(taskById(taskId).mainCheckoutEdits);
      const { added } = await workspaces.scan(taskId);
      if (added.length > 0) reposChanged();
      if (
        added.length > 0 ||
        JSON.stringify(taskById(taskId).mainCheckoutEdits) !== before
      )
        await tasksChanged();
      return added;
    },
    'tasks:addWorkspace': async (taskId, folder) => {
      if (usingRepository.has(taskId))
        throw new Error(
          'A repository is being added to this task. Try again when it is done.',
        );
      const added = await workspaces.add(taskId, folder);
      reposChanged();
      await tasksChanged();
      return added;
    },
    'tasks:useRepository': (taskId, repoId) => {
      const id = z.string().min(1).max(200).parse(repoId);
      return useBy(
        z.string().min(1).max(200).parse(taskId),
        (r) => {
          const repo = r.targets.find((t) => t.repoId === id);
          return repo
            ? { repo }
            : {
                error: notInProject(
                  s.repos.find(id)?.name ?? 'That repository',
                  r.targets,
                ),
              };
        },
        'button',
        () => {},
      );
    },
    'tasks:projectRepositories': async (taskId) => {
      const task = taskById(z.string().min(1).max(200).parse(taskId));
      const inTask = new Set(activeWorkspaces(task).map((w) => w.repoId));
      const { targets } = await useTargetsOf(task);
      return targets.map((t) => ({
        ...windowRow(t),
        inTask: inTask.has(t.repoId),
      }));
    },
    'project:repositories': async (connectionId) => {
      const id = z.string().min(1).max(200).parse(connectionId);
      if (!s.connections.find(id)) return [];
      const { targets } = await projectRepositories({
        ...projectReads(null),
        pagesDir: taskBrainOf(brain.store, id, null, projectOf)?.path ?? null,
        connectionId: id,
      });
      return targets.map(windowRow);
    },
    'tasks:removeWorkspace': async (taskId, workspaceId) => {
      if (usingRepository.has(taskId))
        throw new Error(
          'A repository is being added to this task. Try again when it is done.',
        );
      await workspaces.remove(taskId, workspaceId);
      await tasksChanged();
    },
    'tasks:prAvailability': async (taskId, workspaceId) => {
      const task = taskById(taskId);
      const c = await prContext(
        task,
        workspaceId === undefined
          ? undefined
          : workspaceById(task, workspaceId),
      );
      return {
        available: c.availability.available,
        reason: c.availability.reason,
        target: c.availability.available ? c.target : null,
      };
    },
    'tasks:prStatus': async (taskId, workspaceId) => {
      const task = taskById(taskId);
      const w = workspaceById(task, workspaceId);
      const pr = w.pullRequest;
      if (!pr) return null;
      // The PR was created through the workspace's own repo connection (maybe another org than the task's).
      const connectionId =
        s.repos.find(w.repoId)?.connectionId ??
        taskConnectionId(task, s.repos.list());
      if (!connectionId) return pr;
      try {
        const raw = await s.trackers
          .tracker(connectionId)
          .pulls.state({ place: pr.project, name: pr.repo }, pr);
        const next = { ...pr, status: raw.status, isDraft: raw.isDraft };
        await patchWorkspace(taskId, w.id, { pullRequest: next });
        return next;
      } catch {
        return pr;
      }
    },
    'workItems:currentIteration': async (connectionId) => {
      const c = s.connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = s.trackers.tracker(connectionId).sprints;
        return sprints ? sprints.current(c.project) : null;
      });
    },
    'workItems:search': async (connectionId, search) => {
      const c = s.connections.get(connectionId);
      tel.event('workItems.search', {
        scope: search.scope,
        hasText: search.text.trim().length > 0,
        screen: search.screen,
      });
      return withConnection(connectionId, async () => {
        const client = s.trackers.tracker(connectionId);
        const iteration =
          search.scope === 'sprint' && client.sprints
            ? await client.sprints.current(c.project)
            : null;
        if (search.scope === 'sprint' && !iteration) return [];
        return client.items.search({
          place: c.project,
          scope: search.scope,
          text: search.text,
          iterationPath: iteration?.path ?? null,
        });
      });
    },
    'workItems:sprint': async (connectionId, iterationId, team) => {
      const c = s.connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = s.trackers.tracker(connectionId).sprints;
        return sprints
          ? sprints.sprint(c.project, iterationId, team)
          : { iteration: null, rows: [] };
      });
    },
    'workItems:iterations': async (connectionId) => {
      const c = s.connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = s.trackers.tracker(connectionId).sprints;
        return sprints ? sprints.list(c.project) : [];
      });
    },
    'workItems:types': async (connectionId) => {
      const c = s.connections.get(connectionId);
      let hit = typesCache.get(connectionId);
      if (!hit) {
        const client = s.trackers.tracker(connectionId);
        hit = withConnection(connectionId, () =>
          client.items.types(c.project),
        ).then((types) =>
          Promise.all(
            types.map(async ({ iconUrl, ...t }) => ({
              ...t,
              icon: iconUrl ? await client.items.icon(iconUrl) : null,
            })),
          ),
        );
        typesCache.set(connectionId, hit);
        const fetched = hit;
        hit.then(
          (types) => {
            if (typesCache.get(connectionId) === fetched)
              typesKnown.set(connectionId, types);
          },
          () => {},
        );
        hit.catch(() => {
          if (typesCache.get(connectionId) === hit) dropTypes(connectionId);
        });
      }
      return hit;
    },
    'workItems:get': async (connectionId, id, project) => {
      const c = s.connections.get(connectionId);
      const n = Number(id);
      if (!Number.isInteger(n) || n < 1) return null;
      const [item] = await withConnection(connectionId, () =>
        s.trackers.tracker(connectionId).items.list(project ?? c.project, [n]),
      );
      return item ?? null;
    },
    'shell:openExternal': async (url) => {
      if (!allowedExternal(url))
        throw new Error(`Opening ${url} is not allowed`);
      await s.openExternal(url);
    },

    'budget:get': async (vendor, monthOffset) => {
      if (!s.budget) throw new Error('Budget is not available');
      return s.budget.view(vendor, monthOffset);
    },
    'costServer:status': async () => costServerStatus(),
    'costServer:connect': async (c) => {
      const cs = s.costServer;
      if (!cs) throw new Error('The cost server is not available');
      const conn = {
        url: c.url.trim(),
        email: c.email.trim(),
        key: c.key.trim(),
      };
      // An empty key keeps the saved one (it never goes to the renderer), but only for the same server.
      const saved = conn.key ? null : cs.store.get();
      if (saved && saved.url === conn.url) conn.key = saved.key;
      // The error is the attempt's: the old connection (still saved) is not shown as fine next to it.
      const failed = (error: string): CostServerStatus => ({
        ...cs.sender.status(),
        connected: false,
        error,
      });
      // The client does not check the address, and the key must never go to plain http elsewhere.
      if (!validServerUrl(conn.url)) return failed('Use an https:// address.');
      if (!conn.email) return failed('Enter your email.');
      if (!conn.key) return failed('Enter the company key.');
      let answer: Awaited<ReturnType<typeof costServerHello>>;
      try {
        answer = await (cs.hello ?? costServerHello)(conn);
      } catch (err) {
        const kind = err instanceof CostServerError ? err.kind : 'network';
        tel.event('costServer.connectFailed', { kind });
        return failed(COST_SERVER_ERRORS[kind]);
      }
      try {
        await cs.store.set(conn);
      } catch (err) {
        return failed(errorMessage(err));
      }
      await cs.store.setBudgets(answer.budgets);
      await cs.ledgerPass?.();
      await cs.sender.onConnected();
      tel.event('costServer.connected');
      const st = costServerStatus();
      s.broadcast('costServer:changed', st);
      return st;
    },
    'costServer:disconnect': async () => {
      const cs = s.costServer;
      if (!cs) throw new Error('The cost server is not available');
      await cs.store.clear();
      cs.sender.onDisconnected();
      tel.event('costServer.disconnected');
      const st = costServerStatus();
      s.broadcast('costServer:changed', st);
      return st;
    },
    'reading:get': () => reading.list(),
    'pulse:get': () => pulse.get(),
    'pulse:refresh': () => pulse.refresh(),
    'home:get': () => home.get(),
    'home:refresh': () => home.refresh(),
    'home:stats': async (period) => {
      const records = await ledger();
      return homeStats({
        period,
        now: new Date(),
        tasks: s.store.state.tasks,
        repos: s.repos.list(),
        usage: s.usage,
        time: s.time,
        ...(records ? { ledger: records } : {}),
        providerOf: providerOfConnectionOrNull,
        connectionOf: costConnectionOf(s.connections.list(), s.repos.list()),
      });
    },
    'usage:task': async (taskId) => s.usage.summarize(taskId),
    // From the ledger, as the report and the cost server count it; the usage store where main has no ledger (tests).
    'usage:costs': async (taskIds, range) => {
      const records = await ledger();
      if (!records) return billableEurByTask(s.usage, taskIds);
      return ledgerEurByTask(records, taskIds, range);
    },
    'usage:setBillable': async (taskId, sessionId, billable) => {
      await s.usage.setBillable(taskId, sessionId, billable);
      return s.usage.summarize(taskId);
    },
    'usage:exportCsv': async (taskId) => {
      tel.event('usage.exportCsv');
      return usageCsv(
        s.usage.records(taskId),
        (sessionId) => s.usage.isBillable(taskId, sessionId),
        priceBook.usdToEur(),
      );
    },
    'usage:receiverStatus': async () => receiverStatus(),
    'cost:report': async (q) => {
      return costReport((await ledger()) ?? [], q, reportNames(), costTasks(q));
    },
    'cost:saveCsv': async (q, kind) => {
      const records = (await ledger()) ?? [];
      tel.event('cost.export', { kind });
      const names = reportNames();
      const text =
        kind === 'summary'
          ? reportCsv(costReport(records, q, names, costTasks(q)))
          : kind === 'requests'
            ? requestsCsv(records, q, names)
            : workItemsCsv(records, q, names, costTasks(q));
      const day = dayKey(new Date(q.from));
      const file = kind === 'workItems' ? 'work-items' : kind;
      return saveCsv(`shellie-cost-${day}-${file}.csv`, text);
    },
    'file:saveCsv': (name, text) => saveCsv(name, text),
    'shell:showInFolder': async (path) => {
      s.showInFolder?.(path);
    },
    'prices:unpriced': async () => {
      return unpricedModels((await ledger()) ?? []).map((m) => ({
        ...m,
        like: nearestOfficial(m.model),
      }));
    },
    'rates:list': async () => ({
      rates: priceBook.rates(),
      officialAsOf: OFFICIAL_RATES_AS_OF,
    }),
    'update:status': async () => s.update?.pending() ?? null,
    'update:needsMove': async () => s.update?.needsMove() ?? false,
    'update:moveToApplications': async () =>
      s.update?.moveToApplications() ?? false,
    'update:install': async () => {
      if (!s.update?.pending())
        throw new Error('No update is ready to install');
      // The quit flushes telemetry (will-quit) while Squirrel's Update.exe waits to start the new version.
      tel.event('update.restart');
      // Marked before: the quit can begin inside install().
      s.markUpdateRestart?.(true);
      if (!s.update.install()) {
        s.markUpdateRestart?.(false);
        throw new Error('No update is ready to install');
      }
    },
    'app:whatsNew': async () => (await s.whatsNew?.get()) ?? null,
    'app:info': async () => ({
      version: s.appVersion,
      windowsBuild: s.windowsBuild ?? null,
    }),
    'settings:get': async () => s.settings.get(),
    'settings:save': async (next) => {
      const before = s.settings.get();
      // `dreaming` stays as stored (SettingsStore): only `dream:*` change it.
      const saved = await s.settings.save(next);
      const changed = changedKeys(before, saved);
      if (saved.theme !== before.theme) s.applyTheme?.(saved.theme);
      // Turning telemetry off is the one change that is not reported.
      if (changed.length > 0 && saved.sendTelemetry)
        tel.event('settings.changed', { keys: changed.join(',') });
      if (
        saved.receiverPort !== before.receiverPort ||
        !s.receiver.status.listening
      ) {
        const st = await s.receiver.start(saved.receiverPort);
        s.broadcast('usage:receiverStatus', receiverStatus());
        if (!st.listening)
          s.broadcast('notice', {
            level: 'warn',
            message: `AI usage capture is off: ${st.error}. Pick another port in Settings.`,
            go: { kind: 'settings', section: 'cost' },
          });
        else if (saved.receiverPort !== before.receiverPort)
          s.broadcast('notice', {
            level: 'info',
            message: `AI usage is now received on port ${saved.receiverPort}. Terminals started before this change keep using the old port until you restart them.`,
          });
      }
      s.broadcast('usage:changed', { taskId: '*' });
      void s.budget?.pass().catch(() => undefined);
      s.broadcast('budget:changed', {});
      return saved;
    },
  };
}
