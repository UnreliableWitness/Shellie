import {
  CODEX_ACCESS,
  codexCommandSays,
  type CodexRuns,
  codexRunsWith,
} from '../../shared/codexAccess';
import { codexModels } from '../services/codexModels';
import { captureOffText, USAGE_PORT_SECTION } from '../../shared/usage';
import { codexHome } from '../budget/codexSessions';
import type { LimitRow } from '../../shared/limitsView';
import { agentRoom } from '../budget/agentRoom';
import { z } from 'zod';
import type { Connection } from '../../shared/types';
import type { WorksOn } from '../services/azureRepos';
import { createRepoHandlers } from '../projects/repoHandlers';
import { livePages, repositoriesListed } from '../projects/projectRepositories';
import { isInstallPage } from '../setup/installPages';
import {
  AGENTS_SECTION,
  newAgents,
  type SetupCheckId,
  type SetupReport,
} from '../../shared/setup';
import { noBotHandlers, type BotHandlers } from '../bots/botHandlers';
import {
  noProjectHandlers,
  type ProjectHandlers,
} from '../projects/projectHandlers';
import {
  isInsideWorkspaces,
  taskRepositoryFolderName,
} from '../projects/projectFolder';
import { taskFileOf } from '../docs/worktreeFiles';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ENVIRONMENT_LABEL,
  ENVIRONMENTS,
  type Environment,
  type EnvironmentInfo,
  isGuarded,
  type SecretView,
} from '../../shared/secrets';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { LeakWatch } from '../secrets/LeakWatch';
import type { RunHub, RunSpec } from '../secrets/RunHub';
import { type ExpiryTimers, scheduleExpiry } from '../secrets/expiry';
import { discoverSecrets } from '../secrets/discover';
import { createSecretHandlers } from '../secrets/secretHandlers';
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
import { isAgentKind } from '../../shared/terminalFailure';
import type {
  Events,
  Handlers,
  PendingUpdate,
  WhatsNew,
} from '../../shared/ipc';
import { renderBranch } from '../../shared/naming';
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
  UseFailed,
  UseRefused,
  useBaseRef,
  useRefusal,
  type ProjectRepositories,
  type UseTarget,
} from '../workspaces/useRepository';
import type {
  DiscardChecks,
  DiscardedCleanup,
  DiscardWorkspaceCheck,
  FinishOptions,
  FinishRowResult,
  PendingCleanup,
  Repo,
  NewTerminal,
  Task,
  TaskSummary,
  TerminalDef,
  Workspace,
  WorkspaceAction,
  WorkspaceCheck,
} from '../../shared/types';
import { EnvironmentSchema } from '../../shared/types';
import type { ProjectRepository } from '../../shared/proposedRepository';
import type { PageSettingsRead } from '../projects/pageSettings';
import {
  copyLists,
  PageSettingsUnread,
  type EffectiveConfig,
} from '../services/effectiveConfig';
import {
  agentRefusalOf,
  commandsFor as gatedCommands,
  refusesAgents,
  setupWaitOf,
  setupWaits,
} from '../services/commandsFor';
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
  pullConnectionId,
  UNSAVED_WORK,
} from '../../shared/workspaces';
import { plural } from '../../shared/text';
import { pathExists } from '../fsRetry';
import { localFilesOf } from '../projects/localFiles';
import { samePath } from '../paths';
import type { BudgetService } from '../budget/BudgetService';
import { BUDGETS, VENDORS, type Vendor } from '../../shared/budget';
import type { UnattendedView } from '../../shared/unattended';
import {
  createCostServerHandlers,
  type CostServerDeps,
} from '../costServer/costServerHandlers';
import {
  createReaderHandlers,
  type ReaderHandlerDeps,
} from '../reader/readerHandlers';
import { HomeService } from '../home/HomeService';
import { TaskPulseService } from '../pulse/TaskPulseService';
import type { PulseSnapshot } from '../../shared/pulse';
import {
  openSprintItems,
  ReadingService,
  type ReadingWorkItem,
} from '../reading/ReadingService';
import {
  billableEurByTask,
  costConnectionOf,
  ledgerEurByTask,
  ledgerEurByTool,
  homeStats,
} from '../home/homeStats';
import { DocsWatcher } from '../docs/DocsWatcher';
import { GitDirWatcher } from '../review/GitDirWatcher';
import {
  AGENT_IDS,
  AGENT_LABELS,
  type AgentId,
  AGENTS,
  type AgentsDetected,
  isBriefedKind,
} from '../../shared/agents';
import { TaskModelSchema } from '../../shared/taskOrder';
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
import { addShellPath } from '../setup/shellPath';
import { probeGit, type ProbeDeps } from '../setup/probes';
import { createSetupCheck } from '../setup/SetupCheck';
import { createSetupFixes, isSetupTerminal } from '../setup/SetupFixes';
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
import { baselineKeyOf, createTimeHandlers } from '../time/timeHandlers';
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
import type { LineHere } from '../line/line';
import { createLineHandlers } from '../line/lineHandlers';
import { createLive } from '../live/live';
import type { Running } from '../live/running';
import type { LiveDesigns } from '../live/design';
import { remoteRepoName } from '../bots/startBots';
import type { CostReportQuery } from '../../shared/costReport';
import { homeRepoName } from '../ledger/attribute';
import { workItemTasks } from '../ledger/workItemTasks';
import { runWork } from '../ledger/runHours';
import type { BuildOf } from '../budget/buildSessions';
import { withoutBuilds, type AgentRun } from '../time/AgentRuns';
import { createConnectionHandlers } from '../trackers/connectionHandlers';
import {
  createAddProjectHandlers,
  type AddProjectDeps,
} from '../projects/addProject';
import { TrackerError } from '../trackers/TrackerError';
import { createGithubReposOf } from '../trackers/github/reposOf';
import type { ConnectSignIn } from '../github/connectSignIn';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';
import type { ConnectionStore } from '../services/ConnectionStore';
import { GitAuthError, type GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import {
  planSteps,
  type SetupPlan,
  type SetupRunner,
} from '../services/SetupRunner';
import type { TaskStore } from '../services/TaskStore';
import {
  UNKNOWN_EXIT,
  type TerminalManager,
} from '../services/TerminalManager';
import type { CopilotFileTailer } from '../usage/CopilotFileTailer';
import { usageCsv } from '../usage/csv';
import type { SettingsStore } from '../usage/SettingsStore';
import { NoopTelemetry, type Telemetry } from '../telemetry/AppInsightsClient';
import { changedKeys } from '../telemetry/helpers';
import { tidySummary } from '../services/prSummary';
import { runWithInput } from '../agents/run';
import type { UsageReceiver } from '../usage/UsageReceiver';
import type { UsageStore } from '../usage/UsageStore';
import type { ColorScheme, ThemeChoice } from '../../shared/theme';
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
  appendLog,
  connectionProject,
  taskBrainOf,
  connectionIsGithub,
  withoutContext,
  closeLine,
} from '../brain/context';
import type { Turn } from '../sessions/sessionDigest';
import {
  claudeSessionTurns as claudeTaskTurns,
  opencodeSessionTurns as opencodeTaskTurns,
} from '../sessions/taskSessions';
import { claudeSessionIds, hasTab, opencodeDirs } from '../sessions/taskTabs';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import { taskWork } from '../brain/ways/taskWork';
import type { WorkToLearn } from '../brain/ways/WaysQueue';
import { claudeBrainUse } from '../brain/taskUse';
import { useTokens } from '../../shared/brainUse';
import { pickSendTab } from '../prDraft/pickTab';
import { createTaskWriter } from '../prDraft/taskWriter';
import { sendAnswer } from '../brain/sendAnswer';
import { absPath } from '../brain/paths';
import { PrDrafts } from '../prDraft/PrDrafts';
import { createInvoiceLanguage } from '../invoice/language';
import { createInvoiceTexts } from '../invoice/InvoiceTexts';
import { unreadTexts } from '../invoice/unread';
import type { TabActivity } from '../attention/TabActivity';
import { addSource } from '../brain/sources';
import {
  type Brain,
  type BrainJobKind,
  projectReady,
  waysReady,
} from '../../shared/brain';
import { serialByKey, withTimeout } from '../async';
import { noDreams, type DreamApi } from '../dreams/dreamHandlers';
import { createDreamPullHandlers } from '../dreams/sendDream';
import {
  type AgentLaunchDeps,
  createAgentLaunch,
  type LaunchContext,
  type LaunchDef,
  type PreparedTab,
  terminalWorkspace,
} from '../tasks/agentLaunch';
import { hasIgnoredWork } from '../tasks/ignoredWork';
import { createAgentTabs } from '../tasks/agentTabs';
import { itemKeyOf } from '../tasks/itemKeyOf';
import {
  agentTerminal,
  packageTargets,
  withoutSetupTab,
} from '../tasks/setupPlan';
import { installedFor } from '../services/packageFiles';
import { createTaskOps, setWorkspace } from '../tasks/taskOps';
import {
  createTaskPulls,
  LeakError,
  type OpenedPull,
  prFailedProps,
} from '../tasks/taskPulls';
import { type TaskBuilds, type TaskServices } from '../tasks/taskServices';
import { createTaskItem } from '../tasks/taskItem';
import { createTaskSetup } from '../tasks/taskSetup';
import { throttleByKey } from './throttleByKey';

export { itemKeyOf };

export type Services = {
  /** Given what works on tasks, once: main's bots build with the same ones. */
  onTaskServices?: (services: TaskServices) => void;
  /** The tasks a bot builds in (main); absent: none. */
  builds?: TaskBuilds;
  /** The computer's language as a tag, such as `nl-BE`; absent: English. */
  locale?: () => string;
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
  /** Queues a finished task's sessions to learn ways of working from (main); absent in most tests. */
  learnWays?: (work: WorkToLearn) => Promise<void>;
  /** A person left learning from a finished task's work unticked (main); absent in most tests. */
  dontLearn?: (task: Task, brainId: string) => Promise<void>;
  /** Watches the work of a task that was given ways for its end (main); absent in most tests. */
  gaveWays?: (task: Task, brainId: string) => Promise<void>;
  /** The sessions of the Implementer's builds in a task, never learned from; absent: none. */
  buildSessions?: (taskId: string) => string[];
  /** OpenCode's session ids in these folders since a time, Shellie's own runs left out; absent in most tests. */
  opencodeSessionIds?: OpenCodeAsk['sessionIds'];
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
    ledgerToday: (
      brainId: string,
    ) =>
      | { tokens: number; costEur: number }
      | Promise<{ tokens: number; costEur: number }>;
    userData: string;
    installId?: string;
    sync?: BrainHandlerDeps['sync'];
    /** A brain's scratch folder, the same one the syncer gets; absent: sharing through a Teams folder is not set up. */
    workDir?: (brainId: string) => string;
    /** The syncer's reader of Teams folders' markers; with `workDir`. */
    markers?: MarkerReads;
    testModel?: BrainHandlerDeps['testModel'];
    modelPriced?: BrainHandlerDeps['modelPriced'];
    asks?: BrainHandlerDeps['asks'];
    askThreads?: BrainHandlerDeps['askThreads'];
    takePendingJoin?: BrainHandlerDeps['takePendingJoin'];
    azure?: BrainHandlerDeps['azure'];
    confluence?: BrainHandlerDeps['confluence'];
    runs?: BrainHandlerDeps['runs'];
    runLog?: BrainHandlerDeps['runLog'];
    ontology?: BrainHandlerDeps['ontology'];
    ways?: BrainHandlerDeps['ways'];
    lessons?: BrainHandlerDeps['lessons'];
    /** Hands a joined project's repositories to the fetch queue (`FetchQueue.fetch`); absent: a join sets up no project. */
    projectFetch?: NonNullable<BrainHandlerDeps['projectJoin']>['fetch'];
    /** Main's cached remote reads of registered folders (`RemoteCache`); absent: each read runs git. */
    remoteUrl?: BrainHandlerDeps['remoteUrl'];
    ownPages?: BrainHandlerDeps['ownPages'];
    /** A project's brain and its pages, for repositories added to it; absent: no brain. */
    projectPages?: Pick<AddProjectDeps, 'brainOf' | 'addPages'>;
  };
  /** What needs the developer's attention (main); absent in tests. */
  attention?: Pick<AttentionHub, 'setView' | 'snapshot'> &
    Partial<Pick<AttentionHub, 'muteNextDone' | 'unmute'>>;
  /** Terminal ids whose agent last said it is working (main); absent in tests. */
  working?: () => string[];
  /**
   * Extra env per terminal (main: the attention URL and token, OpenCode's plugin, and for agent tabs the task's
   * `shellie run` link).
   */
  terminalEnv?: (def: LaunchDef, ctx: LaunchContext) => Record<string, string>;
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
  /** One short question to an agent's model, for the agent of a task; resolves to why not, or null. */
  testTaskModel?: (
    agent: AgentId,
    model: string,
  ) => Promise<{ message: string } | null>;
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
  /** Settles once the launch setup check is done (main); editor detection waits for it. Absent: no wait (tests). */
  editorsQuiet?: () => Promise<void>;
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
    env?: Record<string, string>;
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
  /** Gives the window the colours of the look in the settings (main); absent in tests that don't care. */
  applyLook?: () => void;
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
  unattended?: {
    view: () => Promise<UnattendedView>;
    goOn: (vendor: Vendor, on: boolean) => Promise<void>;
    /** The settings changed: what waited for a budget may go now. */
    roomChanged?: () => void;
    limits: () => Promise<LimitRow[]>;
  };
  /** The ledger's records, for the prices it lacks; absent in tests that don't care. */
  ledgerRecords?: () => Iterable<CostRecord>;
  /** When Codex sessions that cannot be counted were last used (`LedgerService.codexUncounted`). */
  codexUncounted?: () => string[];
  /** A record's session and task for the cost report (`LedgerService.lookup`), a new one per report. */
  ledgerLookup?: () => RecordLookup;
  /** Which records were a build's, for the cost report; a new one per report. */
  buildOf?: () => BuildOf;
  /** Which records were made in a build that costs nothing yet (`practisedRecords`), as `buildOf`. */
  practised?: () => NonNullable<ReportNames['practised']>;
  /** What the project's bots did here, for its line; absent: nothing. */
  lineBots?: (
    connectionId: string,
  ) => Promise<Pick<LineHere, 'builds' | 'runs' | 'triage'>>;
  /** What runs in the project's environments, for the live view; absent: nothing is known. */
  running?: Running;
  /** The steps above it, designed once by an agent; absent: there are none. */
  liveDesign?: Omit<LiveDesigns, 'hooks' | 'wanted'>;
  /** The runs of agents without a tab, with their hours. */
  agentRuns?: () => readonly AgentRun[];
  /** A dream (`dreamKey`: its repo's name and its id) → the name of the task made from it, for the cost report; a dream without one shows its id alone. */
  dreamNames?: () => Record<string, string>;
  /** Runs a ledger pass that sees what was stored just now. */
  ledgerPass?: () => Promise<void>;
  /** Resolves once the ledger has loaded its stored records (readers wait for it after a launch). */
  ledgerReady?: () => Promise<void>;
  /** Settings › Cost server: the saved connection and the background sender; absent in tests that don't care. */
  costServer?: CostServerDeps;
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
  /** App telemetry (usage, errors, timings); see docs/telemetry.md. Defaults to sending nothing. */
  telemetry?: Telemetry;
  /** Adds values telemetry must scrub from now on, such as the project and repo of a remote. */
  rememberSensitive?: (values: string[]) => void;
  /** Whether Claude Code saved a session with this id (default: looks in ~/.claude/projects). */
  claudeSessionExists?: (sessionId: string) => boolean;
  /** Whether OpenCode has a session with this id (main); null, or absent, when that is not known. */
  opencodeSessionExists?: (sessionId: string) => boolean | null;
  codexSession?: AgentLaunchDeps['codexSession'];
  codexProfile?: AgentLaunchDeps['codexProfile'];
  /** What was said in the top-level OpenCode sessions in `dirs` since `since` (epoch ms), oldest first (main); none when absent. */
  opencodeSessionTexts?: OpenCodeAsk['sessionTexts'];
  /** The OpenCode session in `dirs` updated last, created since `since` (main); none when absent. */
  opencodeLatestSession?: OpenCodeAsk['latestSession'];
  /** One OpenCode session's turns from `since` (epoch ms) on (main); none when absent. */
  opencodeTurnsSince?: OpenCodeAsk['turnsSince'];
  /** What OpenCode wrote in these folders (main); absent in tests, where the database is read here. */
  opencodeWrittenPaths?: OpenCodeAsk['writtenPaths'];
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
  const detectAgentsNow = async (run?: ProbeRunner) => {
    const result = await detectAgents(
      s.platform,
      run ?? s.runProbe ?? runProbe,
    );
    agentsCache = result;
    tel.event('agents.detected', {
      claude: result.agents.claude.found,
      copilot: result.agents.copilot.found,
      opencode: result.agents.opencode.found,
      codex: result.agents.codex.found,
    });
    return result;
  };
  /** The detection that runs now: screens that ask meanwhile join it (three processes each, slow on Windows). */
  let agentsRun: Promise<AgentsDetected> | null = null;
  const detectAgentsCached = async (force: boolean, probeRun?: ProbeRunner) => {
    if (!force && agentsCache) return agentsCache;
    if (!force && agentsRun) return agentsRun;
    // A forced one never joins: the agent may have been installed after the running one looked.
    const run = detectAgentsNow(probeRun).finally(() => {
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

  const discoverDeps = {
    git: s.git,
    userSecretsDir: (id: string) => s.platform.userSecretsDir(id),
  };
  /** The secret files and values in a folder (a repo's main checkout or a worktree). */
  const discover = (folder: string) => discoverSecrets(folder, discoverDeps);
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
  const {
    handlers: connectionHandlers,
    withConnection,
    hinted,
    verifyConnection,
    checkBeforeSave,
    saveConnection,
    githubProbe,
    forgetMadeConnection,
    typesKnown,
  } = createConnectionHandlers({
    connections: s.connections,
    trackers: () => s.trackers,
    repos: s.repos,
    tasks: () => s.store.state.tasks,
    brains: () => brain.store,
    setupCheck: () => setupCheck,
    settings: s.settings,
    dreams,
    builds: s.builds,
    projects: s.projects,
    projectGone: s.projectGone,
    githubConnect: s.githubConnect,
    githubFetch: s.githubFetch,
    telemetry: tel,
    broadcast: (event, payload) => s.broadcast(event, payload),
    reposChanged,
  });
  const brainPagesOf = livePages(() => s.brain?.store.list() ?? []);
  const listed = (c: Connection) =>
    repositoriesListed({ pages: brainPagesOf }, c);
  const worksOn = async (): Promise<WorksOn> =>
    new Map(
      await Promise.all(
        s.connections
          .list()
          .filter((c) => c.github)
          .map(async (c) => [c.id, await listed(c)] as const),
      ),
    );
  const addProjectHandlers = createAddProjectHandlers({
    connections: s.connections,
    worksOn,
    probe: async (auth) => {
      const p = await githubProbe(auth);
      // A stored sign-in GitHub refuses marks its project, as every call with it does.
      return 'connectionId' in auth
        ? {
            token: p.token,
            probe: {
              owners: () =>
                withConnection(auth.connectionId, () => p.probe.owners()),
              repositories: () => p.probe.repositories(),
              blocked: (orgs) => p.probe.blocked(orgs),
              person: () => p.probe.person(),
              repository: (owner, name) => p.probe.repository(owner, name),
              brains: (owner, kind) => p.probe.brains(owner, kind),
            },
          }
        : p;
    },
    saveConnection,
    repos: s.repos,
    remoteUrl:
      s.brain?.remoteUrl ?? ((p: string) => s.git.remoteUrl(p, 'origin')),
    fetch:
      s.brain?.projectFetch ??
      (() =>
        Promise.reject(new Error('Fetching repositories is not available'))),
    reposChanged,
    brainOf: (id) =>
      s.brain?.projectPages?.brainOf(id) ?? Promise.resolve('none'),
    addPages: (id, repositories) =>
      s.brain?.projectPages?.addPages(id, repositories) ?? Promise.resolve(),
    forgetSignIn: () => s.githubConnect?.forget(),
    event: (name, props) => tel.event(name, props),
  });

  const probes: ProbeDeps = {
    platform: s.platform,
    run: s.runProbe ?? runProbe,
    findGit: () => findGit(),
    readFile: (p) => fs.readFile(p, 'utf8').catch(() => null),
    home: os.homedir(),
  };
  /** An agent that appeared on this computer is said once: until a person says what it does, it does nothing. */
  const sayNewAgents = async (r: SetupReport) => {
    // The stand-ins of a test run are not on this computer.
    if (s.setupFake) return;
    const before = s.settings.get().agentsKnown;
    if (before && newAgents(r, before).fresh.length === 0) return;
    let fresh: AgentId[] = [];
    try {
      // Read inside the save: two looks at once must not both say it.
      await s.settings.update((cur) => {
        const seen = newAgents(r, cur.agentsKnown ?? null);
        fresh = seen.fresh;
        return { ...cur, agentsKnown: seen.known };
      });
    } catch (e) {
      console.error('[setup] the agents seen here could not be kept', e);
      return;
    }
    for (const id of fresh)
      s.broadcast('notice', {
        level: 'info',
        message: `${AGENT_LABELS[id]} is on this computer now. Choose what it does.`,
        go: { kind: 'settings', section: AGENTS_SECTION },
      });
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
    onChanged: (r) => {
      s.broadcast('setup:changed', r);
      void sayNewAgents(r);
    },
    event: (name, props, measurements) => tel.event(name, props, measurements),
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
      refreshPath: () =>
        Promise.all([
          refreshPath(s.platform, s.runProbe ?? runProbe),
          addShellPath(s.platform),
        ]),
      fake: s.setupFake ?? null,
      now: () => Date.now(),
      onState: (state) => {
        // Another provider brings other models.
        if (state.checkId === 'opencode' && !state.running)
          opencodeModelsRun = null;
        s.broadcast('setup:fixState', state);
      },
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
          u.hostname === 'github.com' ||
          // A page of a Confluence wiki, and where its API tokens are made.
          u.hostname.endsWith('.atlassian.net') ||
          u.hostname === 'id.atlassian.com')
      );
    } catch {
      return false;
    }
  };

  const ops = createTaskOps({
    store: s.store,
    broadcast: (e, p) => s.broadcast(e, p),
  });
  const {
    taskById,
    claim,
    release,
    withClaim,
    listTasks,
    tasksChanged,
    mutateTask,
    patchTask,
    patchWorkspace,
  } = ops;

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
      roomChanged: () => undefined,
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
    rasterize: createRasterizer({ platform: s.platform, run: runAgent }),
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
    event: (...e) => tel.event(...e),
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
    confluence: brain.confluence,
    runs: brain.runs,
    runLog: brain.runLog,
    ontology: brain.ontology,
    ways: brain.ways,
    lessons: brain.lessons,
    remoteUrl: 'remoteUrl' in brain ? brain.remoteUrl : undefined,
    ownPages: 'ownPages' in brain ? brain.ownPages : undefined,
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
            rename: async (id, project) => {
              await s.connections.rename(id, project);
              s.broadcast('connections:changed', s.connections.list());
            },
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
  const projectOf = (id: string) => connectionProject(s.connections, id);
  const isGithub = (id: string) => connectionIsGithub(s.connections, id);
  /** The brain of a project of a connection (the connection's own when none is named); no network. */
  const brainFor = (
    connectionId: string | null,
    project: string | null | undefined,
  ): Brain | null =>
    taskBrainOf(brain.store, connectionId, project, projectOf, isGithub);
  /**
   * The brain of a task's work item project (else its connection's: for refs from before the project was stored,
   * and for a task without a work item, #225 #359), from what is stored; no network.
   */
  const taskBrain = (task: Task): Brain | null =>
    brainFor(taskConnectionId(task, s.repos.list()), task.workItem?.project);

  /** Finished tasks' worktree folders a process still held at Finish, retried until they are gone (#115). */
  const cleanup = new WorktreeCleanup({
    git: s.git,
    ...(s.dataRoot ? { root: s.dataRoot } : {}),
    tasks: () => s.store.state.tasks,
    claim: ops.tryClaim,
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

  const pulls = createTaskPulls({
    ops,
    git: s.git,
    repos: s.repos,
    connections: s.connections,
    trackers: s.trackers,
    secrets: s.secrets,
    telemetry: tel,
    rememberSensitive: (values) => s.rememberSensitive?.(values),
  });
  const { targetOf: prTargetOf, contextOf: prContext } = pulls;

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
      const key = baselineKeyOf(task, target.connectionId, provider);
      if (
        key !== null &&
        e.originalEstimate === null &&
        e.remainingWork !== null
      )
        await s.time.recordBaseline(
          key,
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

  /** Applies a change to the stored terminal list of a task (never from a stale snapshot). */
  /** What each Codex tab was started with in this run of Shellie, so that every list of tabs written has it. */
  const codexStarted = new Map<string, CodexRuns>();
  const updateTerminals = async (
    id: string,
    change: (list: TerminalDef[]) => TerminalDef[],
  ) =>
    mutateTask(id, (t) => {
      t.terminals = change(t.terminals).map((d) => {
        const codexRuns = codexStarted.get(d.id);
        return codexRuns ? { ...d, codexRuns } : d;
      });
    });

  /** The stored secrets a tab's repo has (its own and All); none for a task without a repo (#225). */
  const tabRepoSecrets = (task: Task, def: LaunchDef) =>
    hasNoRepo(task)
      ? []
      : s.secrets.list({ repoId: terminalWorkspace(task, def).repoId });

  const launch = createAgentLaunch({
    platform: s.platform,
    repos: s.repos,
    git: s.git,
    brainOf: taskBrain,
    copyOf,
    discover,
    hasSecrets: (task, def) => tabRepoSecrets(task, def).length > 0,
    runs: s.runs,
    sessionExists,
    opencodeSessionExists: (id) => s.opencodeSessionExists?.(id) ?? null,
    codexSession: async (folders, since) =>
      (await s.codexSession?.(folders, since)) ?? null,
    codexProfile: (taskId, t) => s.codexProfile?.(taskId, t) ?? null,
    claudeSettings: (o) => s.claudeThemeSettings?.(o) ?? null,
    brainAgentPlugin: (b) => s.brainAgentPlugin?.(b) ?? null,
    terminalEnv: (def, ctx) => s.terminalEnv?.(def, ctx),
    colorScheme: () => s.colorScheme?.() ?? null,
    receiverPort: () => s.settings.get().receiverPort,
    usageDir: s.usageDir,
    now,
  });

  /**
   * A non-agent tab's secrets for the task environment, from its own repo's store, and a `dotnet run` command with
   * the environment's launch profile. Nothing while that repo has no stored secrets, so tabs start as before.
   */
  const tabSecrets = async (
    task: Task,
    def: TerminalDef,
  ): Promise<PreparedTab> => {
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
   * What the tab is started with: an agent's folders and rules, another tab's secrets. A failure to read them is the
   * tab's start failure.
   */
  const prepareTab = async (
    task: Task,
    def: TerminalDef,
  ): Promise<PreparedTab> => {
    s.terminalFailures?.clear(def.id);
    const agent = isAgentKind(def.kind);
    // Leak watch knows which values git tracks before the agent's first output.
    if (agent) await leakWatch.prepare(task.id).catch(() => undefined);
    try {
      return await (agent ? launch.prepare(task, def) : tabSecrets(task, def));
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
    codexStarted.delete(id);
    spawnedWithSecrets.delete(id);
    runArgs.delete(id);
    leakWatch.forget(id);
  };

  const conversations = createAgentTabs({
    terminals: s.terminals,
    activity: s.tabActivity,
    tabsOf: (taskId) =>
      s.store.state.tasks.find((t) => t.id === taskId)?.terminals ?? null,
    tabGone: async (id) => {
      s.runs?.tabGone(id);
      await stopTab(id);
    },
    remove: (taskId, ids) =>
      updateTerminals(taskId, (list) =>
        list.filter((t) => !ids.includes(t.id)),
      ),
    claudeFile: (session) => sessionFile(session),
    opencodeExists: (session) => s.opencodeSessionExists?.(session) ?? null,
    opencodeTurns: (session, since) =>
      s.opencodeTurnsSince?.(session, since) ?? null,
    activeIntervals: (taskId) => s.time.activeIntervals(taskId),
  });

  /**
   * Spawns at once (no await), so a caller holding a task claim keeps it only for the spawn itself. The returned
   * promise rejects when the terminal host could not start the process; callers await it after the claim.
   */
  const startTerminal = (
    task: Task,
    def: TerminalDef,
    prepared: PreparedTab,
    resume = false,
    extraEnv: Record<string, string> = {},
    opencodeModel?: string,
  ): Promise<void> => {
    if (conversations.isClosed(def.id)) throw new Error('This tab was closed');
    conversations.note(task.id, def);
    const spawnEnvironment = task.environment;
    let started: Promise<void>;
    try {
      // As it is now: `task` may be from before a switch that came between.
      const codexAccess = accessNow(task);
      if (def.kind === 'codex')
        codexStarted.set(
          def.id,
          codexRunsWith(codexAccess, codexOwn(task, def)),
        );
      const now = { ...task, codexAccess };
      const { command, args, cwd, env } = launch.build(now, def, prepared, {
        resume,
        extraEnv,
        runArgs: runArgs.get(def.id),
        ...(opencodeModel ? { opencodeModel } : {}),
      });
      started = s.terminals.spawn({
        id: def.id,
        taskId: task.id,
        cwd,
        command,
        args,
        // Agent tabs' output goes through leak watch before it is kept or shown.
        filtered: isAgentKind(def.kind),
        env,
      });
    } catch (e) {
      s.terminalFailures?.spawnFailed(def.id, def.kind, e);
      throw e;
    }
    spawnedEnv.set(def.id, spawnEnvironment);
    const stored = new Set(tabRepoSecrets(task, def).map((v) => v.name));
    if (Object.keys(prepared.env).some((k) => stored.has(k)))
      spawnedWithSecrets.add(def.id);
    else spawnedWithSecrets.delete(def.id);
    if (def.kind === 'claude') s.claudeSpawned?.(def.id);
    if (isBriefedKind(def.kind)) s.agentSpawned?.(def.id);
    return started.then(
      async () => {
        if (def.kind === 'codex' && tabListed(task.id, def.id))
          await updateTerminals(task.id, (list) => list);
      },
      (e: unknown) => {
        s.terminalFailures?.spawnFailed(def.id, def.kind, e);
        throw e;
      },
    );
  };

  const tabListed = (taskId: string, tabId: string) =>
    s.store.state.tasks
      .find((t) => t.id === taskId)
      ?.terminals.some((t) => t.id === tabId) === true;
  const accessNow = (task: Task) =>
    (s.store.state.tasks.find((t) => t.id === task.id) ?? task).codexAccess;
  /** The repository's own Codex command, for a tab. */
  const codexOwn = (task: Task, def: TerminalDef) =>
    s.repos.find(terminalWorkspace(task, def).repoId)?.agentCommands?.codex;

  /** Forgets what stopped Codex tabs had: they start with what counts then. */
  const withoutStopped = (list: TerminalDef[]) =>
    list.map((t) =>
      t.codexRuns && !s.terminals.isRunning(t.id)
        ? { ...t, codexRuns: undefined }
        : t,
    );

  /** A running Codex keeps what it was started with. A tab from before Shellie kept that is told here. */
  const codexCommandChanged = async (repoId: string, before?: string) => {
    for (const task of s.store.state.tasks) {
      const isOf = (t: TerminalDef) =>
        t.kind === 'codex' && terminalWorkspace(task, t).repoId === repoId;
      if (!task.terminals.some(isOf)) continue;
      const codexRuns = codexRunsWith(task.codexAccess, before);
      await updateTerminals(task.id, (list) =>
        withoutStopped(list.map((t) => (isOf(t) ? { codexRuns, ...t } : t))),
      );
    }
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
    taskSetup.tabStopped(id);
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

  /** Starts the task's running Codex tabs again on their conversation, with the access the task has now. */
  const respawnCodexTabs = async (taskId: string) => {
    for (const def of taskById(taskId).terminals) {
      if (def.kind !== 'codex' || !s.terminals.isRunning(def.id)) continue;
      if (codexCommandSays(codexOwn(taskById(taskId), def))) continue;
      // First, so that a tab that cannot start again keeps running, and its button says with what.
      const prepared = await prepareTab(taskById(taskId), def);
      s.runs?.tabGone(def.id);
      await s.terminals.kill(def.id);
      // Closed, or started by Restart, in between: that one went by the new access too.
      if (!tabListed(taskId, def.id) || s.terminals.isRunning(def.id)) continue;
      try {
        await startTerminal(taskById(taskId), def, prepared, true);
        s.broadcast('terminal:reset', { id: def.id });
      } catch (e) {
        // The old process is gone; the tab shows why it did not start and offers Restart.
        console.error('[codex] could not restart a tab', e);
        if (!s.terminals.isRunning(def.id))
          s.broadcast('terminal:exit', { id: def.id, exitCode: -1 });
      }
    }
  };

  /** Stops the Codex tabs that were given more than normal: that ends with the task, also when its tabs are kept. */
  const stopOpenedCodex = async (task: Task) => {
    for (const def of task.terminals) {
      if (def.kind !== 'codex' || !s.terminals.isRunning(def.id)) continue;
      const runs = def.codexRuns ?? 'normal';
      if (runs === 'normal' || runs === 'own') continue;
      // The person's own command gives this to every task.
      if (codexRunsWith(undefined, codexOwn(task, def)) === runs) continue;
      await stopTab(def.id);
    }
  };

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
      repoName: (t) => homeRepoName(t, repos),
      active: (id) => s.time.activeIntervals(id),
      agent: (id) =>
        withoutBuilds(s.time.agentIntervals(id), id, s.agentRuns?.() ?? []),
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
    ...(s.buildOf && { buildOf: s.buildOf() }),
    ...(s.practised && { practised: s.practised() }),
  });
  /** The hours of the agents Shellie started without a tab, in the query's period. */
  const costRuns = async (q: CostReportQuery) =>
    runWork((await ledger()) ?? [], {
      runs: s.agentRuns?.() ?? [],
      sessionOf: s.ledgerLookup?.().sessionOf ?? (() => null),
      fromMs: Date.parse(q.from),
      toMs: Date.parse(q.to),
    });
  const live = createLive({
    git: s.git,
    place: (id) => {
      const c = s.connections.find(id);
      if (!c) throw new Error('This project is no longer connected.');
      return {
        id,
        project: c.project,
        repos: s.repos.list().filter((r) => r.connectionId === id),
      };
    },
    trackerName: async (repo) =>
      remoteRepoName((await s.git.remoteUrl(repo.path, 'origin')) ?? ''),
    tracker: (id) => s.trackers.tracker(id),
    tasks: (id) => {
      const repos = s.repos.list();
      return s.store.state.tasks.filter(
        (t) => taskConnectionId(t, repos) === id,
      );
    },
    builds: async (id) => (await s.lineBots?.(id))?.builds ?? [],
    now,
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
    if (!task || !productionOver(task) || !ops.tryClaim(taskId)) return;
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

  /** Starts a reopened task's tabs: Claude resumes, the rest start as before; running ones are left alone. */
  const startRestored = async (task: Task, defs: TerminalDef[]) => {
    for (const def of defs) {
      if (s.terminals.isRunning(def.id)) continue;
      if (s.terminals.has(def.id)) void s.terminals.kill(def.id);
      await spawnTerminal({ ...task, terminals: defs }, def, true);
      tel.event('terminal.opened', { kind: def.kind, initial: true });
    }
  };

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
   * The task's own sessions, queued for the brain to learn ways of working from: those of its tabs, not the bots'.
   * Only their ids are looked up here; the job reads them later.
   */
  const learnAtFinish = async (task: Task, b: Brain) => {
    if (!s.learnWays) return;
    const bots = new Set([
      ...(task.botSessions ?? []),
      ...(s.buildSessions?.(task.id) ?? []),
    ]);
    let opencode: string[] = [];
    if (s.opencodeSessionIds && hasTab(task, 'opencode'))
      try {
        opencode = await s.opencodeSessionIds(
          opencodeDirs(task),
          Date.parse(task.createdAt) || 0,
        );
      } catch (e) {
        // OpenCode may be writing its database: the other sessions are still learned from.
        console.error(
          '[brain] OpenCode sessions not read for ways of working:',
          e instanceof Error ? e.message : e,
        );
      }
    const sessions = [
      ...claudeSessionIds(task).map((id) => ({
        agent: 'claude' as const,
        id,
      })),
      ...opencode.map((id) => ({ agent: 'opencode' as const, id })),
    ].filter(({ id }) => !bots.has(id));
    if (!sessions.length) return;
    await s.learnWays(taskWork(task, { brainId: b.id, sessions }));
  };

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
          canRead: Boolean(launch.brainToRead(task)),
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
    if (options.learnWays && waysReady(b)) {
      try {
        await learnAtFinish(task, b);
      } catch (e) {
        // The reason only: nothing of what was said in the sessions.
        console.error(
          '[brain] ways of working not queued at finish:',
          errorMessage(e),
        );
      }
    }
    if (options.learnWays === false)
      await s.dontLearn?.(task, b.id).catch((e: unknown) => {
        console.error(
          '[brain] that a task is not learned from was not kept at finish:',
          errorMessage(e),
        );
      });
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

  const taskSetup = createTaskSetup({
    ops,
    store: s.store,
    repos: s.repos,
    connections: s.connections,
    tracker: (id) => s.trackers.tracker(id),
    git: s.git,
    remoteUrl:
      s.brain?.remoteUrl ?? ((p: string) => s.git.remoteUrl(p, 'origin')),
    platform: s.platform,
    runner: s.runner,
    terminals: s.terminals,
    telemetry: tel,
    broadcast: (event, payload) => s.broadcast(event, payload),
    commandsFor,
    brainFor,
    brainOf: taskBrain,
    hasWiki: (id) => Boolean(brain.store.get(id)?.wiki),
    ...(s.gaveWays ? { gaveWays: s.gaveWays } : {}),
    refreshBrain: (id) => brainHandlers['brain:refresh'](id, true),
    hasSessionsIn,
    verifyConnection,
    spawnTerminal,
    startRestored,
    productionOver,
    endProduction,
    productionUntil,
    repoDefaultOf,
    recordBaseline,
    typesKnown,
    editor: () => s.settings.get().editor,
    dreams: dreams.taskLink,
    projectFolder: async (id) => (await s.projectFolder?.(id)) ?? null,
    projectFolderPath: async (id) => (await s.projectFolderPath?.(id)) ?? null,
    userData: brain.userData,
  });
  const {
    restoredTerminals,
    homeWaited,
    setupWaited,
    projectReads,
    writeBrief,
    endReopen,
  } = taskSetup;

  const taskItem = createTaskItem({
    ops,
    store: s.store,
    repos: s.repos,
    connections: s.connections,
    tracker: (id) => s.trackers.tracker(id),
    startsItem: taskSetup.startsItem,
    startWorkItem: taskSetup.startWorkItem,
    recordBaseline,
    records: ledger,
    moveCost: () =>
      void s
        .ledgerPass?.()
        .catch((e: unknown) => console.warn('[ledger] not moved yet', e)),
    namesRead: (id) => githubReposOf(id),
    me: async (conn) =>
      conn.userUniqueName ?? (await verifyConnection(conn.id)).userUniqueName,
    draft: (taskId, signal) => taskWriter.draftItem(taskId, signal),
    telemetry: tel,
    now: () => Date.now(),
  });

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

  /** Uses of one task run one after another. */
  const useInTurn = serialByKey();

  /**
   * `shellie use`: the task's worktree of the repository `pick` chooses from the project's, made in the task folder on
   * the task's branch when the task has none (fetch, worktree, copies, node_modules, its `setup:` commands in a run
   * tab `setup · <repo>`), then the brief is rewritten. A task without a repository gets it as its home. The task
   * stays ready and its claim is not held, so tabs and `shellie run` go on; Finish, Discard, Reopen and the setup's
   * retry and cancel are refused meanwhile (`TaskOps.startUsing`). Uses of one task wait for each other, so a second use
   * of a repository answers `already`; a use that stopped after its worktree was made is finished by the next one.
   * A refusal rejects with `UseRefused`.
   */
  const useBy = (
    taskId: string,
    pick: (r: ProjectRepositories) => { repo: UseTarget } | { error: string },
    via: 'agent' | 'button',
    out: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<UseResult> =>
    useInTurn(taskId, () => useNow(taskId, pick, via, out, signal));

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
    if (!ops.startUsing(taskId))
      refuse('This task is busy. Try again when it is done.');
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
      ops.endUsing(taskId);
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

  const workspaces =
    s.workspaces ??
    new WorkspaceDetector({
      store: s.store,
      git: s.git,
      repos: s.repos,
      connections: () => s.connections.list(),
      worksOn,
      projectsDir: () => claudeProjectsDir(),
      ...(s.opencodeWrittenPaths
        ? { openCodeReader: { writtenPaths: s.opencodeWrittenPaths } }
        : {}),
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
    watcher: docsWatcher,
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
      detect: () =>
        detectEditors(systemDetectDeps((n, p, m) => tel.event(n, p, m))),
      scan: scanProject,
      prefs: () => s.settings.get().editor,
      savePrefs: async (editor) => {
        await s.settings.update((cur) => ({ ...cur, editor }));
      },
      launch: s.launch,
      event: (n, p) => tel.event(n, p),
      whenQuiet: s.editorsQuiet,
    });

  /** What was said in the task's Claude Code and OpenCode sessions, oldest session first, Shellie's own PR requests left out. */
  const taskTurns = async (task: Task): Promise<Turn[]> =>
    [
      ...(await claudeSessionTurns(task)),
      ...(await opencodeSessionTurns(task)),
    ].flat();

  const taskWriter = createTaskWriter({
    git: s.git,
    platform: s.platform,
    repos: s.repos,
    settings: s.settings,
    terminals: s.terminals,
    usageDir: s.usageDir,
    attention: s.attention,
    tabActivity: () => s.tabActivity,
    opencodeLatestSession: s.opencodeLatestSession,
    opencodeTurnsSince: s.opencodeTurnsSince,
    claudeFound: () => agentsCache?.agents.claude.found,
    runAgent,
    taskById,
    taskFile,
    taskTurns,
    diffMatcher,
    paused: (id) => leakWatch.isPaused(id),
    worktreeDenyTargets: (p) => launch.worktreeDenyTargets(p),
    sessionFile,
    buildReport: (taskId) => s.builds?.reportOf(taskId) ?? null,
    ran: async (taskId, _tool, sessionId) => {
      await mutateTask(taskId, (t) => {
        t.draftSessions = [...new Set([...(t.draftSessions ?? []), sessionId])];
      });
      await s.usage.settleDrafts(taskId);
    },
  });

  /** Hands a brain's answer to the task's agent tab (sendAnswer): only a tab that waits at an empty prompt is typed into. */
  const sendBrainAnswer = (taskId: string, question: string, answer: string) =>
    sendAnswer(
      {
        pick: async () =>
          pickSendTab(await taskWriter.agentTabs(taskById(taskId)), Date.now()),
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

  const invoiceLanguage = createInvoiceLanguage({
    brainOf: (task) => {
      const b = taskBrain(task);
      return b && projectReady(b) ? b : null;
    },
    page: async (brainId, rel) => {
      const b = brain.store.get(brainId);
      return b
        ? fs.readFile(absPath(b.path, rel), 'utf8').catch(() => null)
        : null;
    },
    savePages: (brainId, save) =>
      brainHandlers['brain:project:save'](brainId, save),
    connectionOf: (task) =>
      s.connections.find(taskConnectionId(task, s.repos.list())) ?? null,
    patchConnection: (id, patch) => s.connections.patch(id, patch),
    locale: () => s.locale?.() ?? 'en',
  });
  /** What a customer reads about each task on an invoice. */
  const invoice = createInvoiceTexts({
    task: taskById,
    save: mutateTask,
    isAsked: (task) => taskConnectionId(task, s.repos.list()) !== null,
    material: taskWriter.invoiceMaterial,
    write: taskWriter.writeInvoice,
    languageOf: invoiceLanguage.of,
    setLanguage: invoiceLanguage.set,
    drafts: () => s.settings.get().invoiceDrafts !== false,
    notRead: (task) =>
      (['codex', 'copilot'] as const)
        .filter((kind) => hasTab(task, kind))
        .map((kind) => (kind === 'codex' ? 'Codex' : 'Copilot')),
    changed: (taskId, view) => s.broadcast('invoice:changed', { taskId, view }),
    event: (name, props, measures) => tel.event(name, props, measures),
    now: Date.now,
  });

  const prDrafts = new PrDrafts({
    pick: taskWriter.pick,
    headless: taskWriter.headless,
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

  /**
   * The agent packages for a tab that opens after the setup, when apm did not run for its agent in this worktree yet.
   * Setup installs for the tabs it opens. The tab opens whatever comes of it.
   */
  const packagesFor = async (task: Task, def: TerminalDef) => {
    const home = activeHome(task);
    if (
      !isAgentKind(def.kind) ||
      task.repoId === null ||
      (def.workspaceId !== undefined && def.workspaceId !== home.id)
    )
      return;
    const name = AGENTS[def.kind].tab;
    try {
      const repo = s.repos.get(task.repoId);
      const had =
        (await installedFor(home.worktreePath)) ??
        // A task from before that was kept: setup did it for its tabs.
        task.terminals.map((t) => t.kind);
      if (had.includes(def.kind)) return;
      if (!(await pathExists(path.join(home.worktreePath, 'apm.yml')))) return;
      const { config } = await commandsFor(repo);
      const apmTargets = await packageTargets(repo.path, config.apm, [
        def.kind,
      ]);
      if (apmTargets.length === 0) return;
      s.broadcast('notice', {
        level: 'info',
        message: `Installing the agent packages for ${name}. Its tab opens after that.`,
      });
      const r = await s.runner.installPackages({
        repoPath: repo.path,
        worktreePath: home.worktreePath,
        apmTargets,
      });
      if (r.warn) s.broadcast('notice', { level: 'warn', message: r.detail });
    } catch (e) {
      s.broadcast('notice', {
        level: 'warn',
        message: `${name} opens without its agent packages: ${errorMessage(e)}`,
      });
    }
  };

  /** Opens a tab in the task. `session`: Claude Code goes on in it instead of starting a conversation. */
  const openTab = async (
    taskId: string,
    def: NewTerminal,
    session: string | null = null,
    opencodeModel?: string,
  ): Promise<TerminalDef> => {
    // Claimed first, as before secrets: a task that is not ready (finishing, discarded) refuses at once.
    claim(taskId, ['ready'], 'open a terminal in');
    release(taskId);
    const full: TerminalDef = {
      id: randomUUID(),
      ...def,
      // A shell tab is named after the platform's shell (PowerShell, zsh), like the one setup opens.
      ...(def.kind === 'shell' ? { label: s.platform.shellLabel } : {}),
      ...(def.kind === 'claude' ? { sessionId: session ?? randomUUID() } : {}),
      // OpenCode makes the id of a new one itself.
      ...(def.kind === 'opencode' && session ? { sessionId: session } : {}),
    };
    await packagesFor(taskById(taskId), full);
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
          started = startTerminal(
            taskById(taskId),
            full,
            secrets,
            session !== null,
            {},
            opencodeModel,
          );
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
          await spawnTerminal(taskById(taskId), full, session !== null);
        } else await stopTab(full.id);
      } finally {
        if (claimed) release(taskId);
      }
    }
    tel.event('terminal.opened', { kind: full.kind, initial: false });
    return full;
  };

  /** The task's tab that has this conversation already. */
  const tabOf = (taskId: string, session: string | null) =>
    session === null
      ? undefined
      : taskById(taskId).terminals.find((t) => t.sessionId === session);
  s.onTaskServices?.({
    ops,
    setup: taskSetup,
    pulls,
    launch,
    openClaude: async (taskId, session) =>
      tabOf(taskId, session) ??
      openTab(taskId, { kind: 'claude', label: AGENTS.claude.tab }, session),
    openOpencode: async (taskId, session, model) =>
      tabOf(taskId, session) ??
      openTab(
        taskId,
        {
          kind: 'opencode',
          label: AGENTS.opencode.tab,
          // Kept with the tab, so a new conversation that nobody has written in yet has it after a restart too.
          ...(session === null ? { model } : {}),
        },
        session,
        session === null ? undefined : model,
      ),
    closeAgentTab: conversations.closeAgentTab,
    wroteSince: conversations.wroteSince,
    activeAt: conversations.activeAt,
    commandsFor,
    testsEnv: (repo) =>
      secretsEnv(
        s.secrets.valuesFor(repo.id, 'development'),
        'tests',
        'development',
      ),
    summaryOf,
    removeEmpty: (taskId) => removeEmpty(taskId),
    addHours: (taskId, worked) =>
      s.time.addAgent(taskId, 'claude-code', [worked]),
    leaks: leakWatch,
  });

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
    // A killed tab gives no exit, and the task may stay (a Discard that fails after this).
    const task = s.store.state.tasks.find((t) => t.id === taskId);
    for (const d of task?.terminals ?? []) taskSetup.tabStopped(d.id);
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
    await stopOpenedCodex(taskById(task.id));
    const finishedAt = new Date().toISOString();
    await patchTask(task.id, {
      status: 'done',
      finishedAt,
      openPeriods: withPeriodClosed(taskById(task.id), finishedAt),
      ...endEnvironment(task),
      codexAccess: undefined,
      ...extra,
    });
    s.stopRuns?.(task.id, 'The task was finished in Shellie');
    leakWatch.dropTask(task.id);
    prDrafts.forget(task.id);
    // A later Finish (after Reopen) is a new one, not a retry of this.
    finishResults.delete(task.id);
    reportFinished(task, options, counts);
    await afterFinish(task.id, options);
    // The task is done whatever comes of its text.
    await invoice
      .finished(task.id, options.invoiceText)
      .catch((e: unknown) => console.warn('[invoice] not kept', e));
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
      // PRs the previous attempt of this Finish made or linked; a retry keeps those instead of looking again.
      const keep = new Map(
        (finishResults.get(taskId) ?? []).flatMap((r) =>
          r.ok && r.pullRequest ? [[r.workspaceId, r.pullRequest.id]] : [],
        ),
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
        const opened = new Map(
          (
            await pulls.openAll(
              taskId,
              rows.flatMap((r) =>
                r.action === 'pr' || r.action === 'push'
                  ? [
                      {
                        workspace: r.w,
                        action: r.action,
                        summary: r.summary,
                        text: options.prSummaries?.[r.w.id] ?? null,
                        confirmLeak: r.confirmLeak,
                      },
                    ]
                  : [],
              ),
              {
                keep,
                opened: (ref) =>
                  void s.openExternal(ref.url).catch(() => undefined),
              },
            )
          ).map((p) => [p.result.workspaceId, p]),
        );
        // In the page's order, whatever ran first.
        const failures: string[] = [];
        const results: FinishRowResult[] = [];
        for (const r of rows) {
          const pulled = opened.get(r.w.id);
          if (pulled) {
            r.summary = pulled.summary;
            results.push(pulled.result);
            if (!pulled.result.ok)
              failures.push(
                `${r.action === 'pr' ? 'Pull request not created' : 'Branch not pushed'} for ${r.repoName}: ${pulled.result.error}`,
              );
            if (pulled.linkError !== null)
              warnings.push(
                `The pull request descriptions could not be linked: ${r.repoName}: ${pulled.linkError}`,
              );
            continue;
          }
          const result: FinishRowResult = {
            workspaceId: r.w.id,
            action: r.action,
            ok: true,
            pushed: false,
            pullRequest: null,
            error: null,
          };
          results.push(result);
          if (r.action === 'drop') {
            // The page judged "no changes" when it loaded; Claude may have worked since. Never force-remove work.
            // The commits are read again, and after the files: `r.summary` is from before the pushes, and a file
            // committed meanwhile shows in neither that old count nor the clean status.
            const files = await s.git
              .summary(r.w.worktreePath, r.w.baseRef)
              .then((x) => x.files)
              .catch(() => null);
            const latest = await summaryOf(r.w);
            const changed =
              !latest ||
              !latest.baseKnown ||
              latest.commitCount > 0 ||
              files === null ||
              files.length > 0;
            if (changed) {
              result.ok = false;
              result.error = `${r.repoName} has changes now; reload Finish`;
              failures.push(`Not removed: ${result.error}`);
            }
          }
        }
        finishResults.set(taskId, results);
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

  /** Whether a path is there. It throws when that cannot be told (`pathExists` says no then). */
  const isThere = (p: string): Promise<boolean> =>
    fs.lstat(p).then(
      () => true,
      (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return false;
        throw e;
      },
    );

  /**
   * Whether it is proven that a task holds nothing of anybody: what Shellie may take away without being asked. Whatever
   * cannot be told makes it a no. The checks of Discard are not enough: they count nothing where git fails. `setupEnd`:
   * `taskSetup.endedAt`, asked before the task's terminals are stopped.
   */
  const isEmpty = async (
    task: Task,
    setupEnd: number | null,
  ): Promise<boolean> => {
    if (hasNoRepo(task) || isReopening(task) || task.existingBranch)
      return false;
    if (s.terminals.runningCount(task.id) > 0) return false;
    try {
      for (const w of activeWorkspaces(task)) {
        const repo = s.repos.find(w.repoId);
        if (!repo || !ownBranch(task, w)) return false;
        if (await isThere(w.worktreePath)) {
          if (
            !w.baseSha ||
            !(await s.git.untouched(w.worktreePath, {
              branch: w.branch,
              baseSha: w.baseSha,
            })) ||
            (await hasIgnoredWork(s.git, w.worktreePath, setupEnd))
          )
            return false;
        } else if (await s.git.hasBranch(repo.path, w.branch)) return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  /** Whether each terminal of a task is known to have ended: one of another start of Shellie may still run. */
  const isQuiet = (task: Task): boolean =>
    task.terminals.every(
      (d) =>
        taskSetup.isStopped(d.id) ||
        (s.terminals.exitCode(d.id) ?? UNKNOWN_EXIT) !== UNKNOWN_EXIT,
    );

  /** Takes a task whose setup failed away; false when it had to be empty and is not, so it stays. */
  const cancelSetup = (taskId: string, onlyEmpty = false): Promise<boolean> =>
    withClaim(taskId, ['setup-failed'], 'cancel the setup of', async () => {
      const task = taskById(taskId);
      const setupEnd = taskSetup.endedAt(taskId);
      const mayGo = async () => !onlyEmpty || isEmpty(task, setupEnd);
      if (onlyEmpty && !isQuiet(task)) return false;
      if (!(await mayGo())) return false;
      await stopTaskProcesses(taskId);
      if (!(await mayGo())) return false;
      if (task.repoId === null) {
        // A task without a repo has only its folder to remove.
        await removeNoRepoFolder(task);
        taskSetup.forget(taskId);
        await s.store.update((st) => {
          st.tasks = st.tasks.filter((t) => t.id !== taskId);
        });
        await tasksChanged();
        tel.event('setup.cancelled');
        return true;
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
        taskSetup.forget(taskId);
        await endReopen(taskId, {
          status: 'done',
          terminals: [],
          openPeriods: withPeriodClosed(task, new Date().toISOString()),
        });
        tel.event('task.reopenCancelled');
        return true;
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
      taskSetup.forget(taskId);
      await s.store.update((st) => {
        st.tasks = st.tasks.filter((t) => t.id !== taskId);
      });
      await tasksChanged();
      tel.event('setup.cancelled');
      return true;
    });

  /** Takes a task away with its folders and branches; false when it had to be empty and is not, so it stays. */
  const discard = (
    taskId: string,
    o: { confirmed?: boolean; onlyEmpty?: boolean },
  ): Promise<boolean> =>
    withClaim(taskId, ['ready'], 'discard', async () => {
      const task = taskById(taskId);
      const setupEnd = taskSetup.endedAt(taskId);
      const mayGo = async () => !o.onlyEmpty || isEmpty(task, setupEnd);
      if (o.onlyEmpty && !isQuiet(task)) return false;
      if (!(await mayGo())) return false;
      // Checks that cannot run never keep the task from going; work they find does, unless confirmed (#244).
      const checks = await discardChecks(task).catch(() => null);
      if (checks && !o.confirmed) {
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
      // A bot that builds here stops first, and does not go on while the folders go.
      const discarded = await s.builds?.discarding(taskId);
      let gone = false;
      try {
        await stopTaskProcesses(taskId);
        // As late as can be: a person may have begun in it since.
        if (!(await mayGo())) return false;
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
        gone = true;
        taskSetup.forget(taskId);
        finishResults.delete(taskId);
        prDrafts.forget(taskId);
        invoice.forget(taskId);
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
        return true;
      } finally {
        discarded?.(gone);
      }
    });

  /** `TaskServices.removeEmpty`. */
  const removeEmpty = async (
    taskId: string,
  ): Promise<'removed' | 'stays' | 'later'> => {
    const task = s.store.state.tasks.find((t) => t.id === taskId);
    if (!task) return 'removed';
    const inSetup = task.terminals.some(
      (d) => d.setupCommands && s.terminals.isRunning(d.id),
    );
    if (task.status === 'setting-up' || inSetup || !ops.tryClaim(taskId))
      return 'later';
    // The removal takes it itself, before anything else can.
    ops.release(taskId);
    if (task.status !== 'setup-failed' && task.status !== 'ready')
      return 'stays';
    const removed = await (task.status === 'setup-failed'
      ? cancelSetup(taskId, true)
      : discard(taskId, { onlyEmpty: true }));
    return removed ? 'removed' : 'stays';
  };

  return {
    ...brainHandlers,
    ...dreams.handlers,
    ...(s.bots ?? noBotHandlers()),
    ...(s.projects ?? noProjectHandlers()),
    ...createDreamPullHandlers({
      publish: dreams.publish,
      git: s.git,
      secrets: s.secrets,
      tracker: (id) => s.trackers.tracker(id),
      prTargetOf: pulls.targetOf,
      loadConfig: (p, o) => s.loadConfig(p, o),
      telemetry: tel,
    }),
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
        return (
          s.connections.find(taskConnectionId(task, repos))?.project ??
          repos.find((r) => r.id === task.repoId)?.name ??
          null
        );
      },
      tracker: s.tracker,
    }),
    ...createRepoHandlers({
      codexCommandChanged,
      repos: s.repos,
      connections: s.connections,
      git: s.git,
      secrets: s.secrets,
      tasks: () => s.store.state.tasks,
      terminalCwds: () => s.terminals.cwds(),
      editors,
      dreams,
      dataRoot: s.dataRoot,
      repoBusy: s.repoBusy,
      worksOn,
      repoPageIdentity: s.repoPageIdentity,
      pageSettings: s.pageSettings,
      remoteUrl:
        s.brain?.remoteUrl ?? ((p: string) => s.git.remoteUrl(p, 'origin')),
      githubReposOf,
      loadConfig: (p, o) => s.loadConfig(p, o),
      commandsFor,
      copyOf,
      shownCopyOf,
      discover,
      pickFolder: s.pickFolder,
      pickFile: s.pickFile,
      opensFolders: !!s.openPath,
      openFolder,
      revealFile,
      telemetry: tel,
      reposChanged,
    }),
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
    'agents:codexModels': () =>
      codexModels(codexHome(process.env, os.homedir())),
    'agents:testModel': async (agent, model) => {
      if (
        !(AGENT_IDS as string[]).includes(agent) ||
        !TaskModelSchema.safeParse(model).success
      )
        throw new Error('That model is not known');
      const failure = s.testTaskModel
        ? await s.testTaskModel(agent, model)
        : { message: 'A model cannot be tested now' };
      return failure ? { ok: false, message: failure.message } : { ok: true };
    },

    'tasks:proposeName': (repoId) => taskSetup.proposeName(repoId),
    'tasks:setWorkItem': (taskId, item) => taskItem.setWorkItem(taskId, item),
    'tasks:itemForm': (taskId) => taskItem.itemForm(taskId),
    'tasks:itemFields': (taskId, type) => taskItem.itemFields(taskId, type),
    'tasks:makeWorkItem': (taskId, asked) =>
      taskItem.makeWorkItem(taskId, asked),
    'tasks:draftItem': (taskId) => taskItem.draftItem(taskId),
    'tasks:stopItemDraft': async (taskId) => taskItem.stopDraft(taskId),
    'tasks:workItemFacts': (taskId, item) =>
      taskItem.workItemFacts(taskId, item),
    'tasks:folderPreview': (repoId, connectionId, slug) =>
      taskSetup.folderPreview(repoId, connectionId, slug),
    'tasks:list': listTasks,
    'tasks:create': (input) => taskSetup.create(input),
    'tasks:setupState': async (taskId) => taskSetup.stateOf(taskId),
    'tasks:retrySetup': (taskId) => taskSetup.retry(taskId),
    'tasks:cancelSetup': async (taskId) => {
      await cancelSetup(taskId);
    },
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
        await pulls.push(task, w, null, confirmLeak === true);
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
    'invoice:get': (taskId) => invoice.get(taskId),
    'invoice:open': (taskId) => invoice.open(taskId),
    'invoice:write': (taskId, replace) => invoice.write(taskId, replace),
    'invoice:type': (taskId, text) => invoice.type(taskId, text),
    'invoice:read': (taskId) => invoice.read(taskId),
    'invoice:none': (taskId) => invoice.none(taskId),
    'invoice:unread': async (q) => {
      const repos = s.repos.list();
      return unreadTexts(
        (await ledger()) ?? [],
        q,
        s.store.state.tasks,
        // As in the export: a project that is still connected.
        (t) => s.connections.find(taskConnectionId(t, repos)) !== null,
        reportNames().practised,
      );
    },
    'invoice:language': (taskId, language) =>
      invoice.language(taskId, language),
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
        // With another agent, why it was on the first one is no longer true of it.
        const moved = task.setup.agentMoved;
        if (agent && moved && moved.to !== agent)
          await mutateTask(taskId, (t) => {
            delete t.setup.agentMoved;
          });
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
        taskSetup.start(taskId);
        tel.event('task.reopened', { from: via ?? 'branch' });
        return { setup: true };
      } finally {
        // The setup releases the task when it ends.
        if (!setup) release(taskId);
      }
    },
    'tasks:finish': async (taskId, options) => {
      const bot = s.builds?.whyNotFinish(taskId) ?? null;
      if (bot !== null) throw new Error(bot);
      // Its agent stands in the folder that Finish removes.
      await taskItem.stopDraft(taskId);
      await invoice.gathered(taskId);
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
          let pr: OpenedPull;
          try {
            pr = await pulls.open(task, taskWorkspaces(task)[0], summary, {
              text: options.prSummaries?.[HOME_ID] ?? null,
              confirmLeak: options.confirmLeak === true,
            });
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
    'tasks:setCodexAccess': async (taskId, access) => {
      if (!CODEX_ACCESS.includes(access))
        throw new Error(`Unknown access "${String(access)}"`);
      return withClaim(
        taskId,
        ['ready'],
        'change what Codex may do in',
        async () => {
          const task = taskById(taskId);
          const from = task.codexAccess ?? 'normal';
          if (
            from === access &&
            task.terminals.every((t) => (t.codexRuns ?? access) === access)
          )
            return task;
          await updateTerminals(taskId, withoutStopped);
          await patchTask(taskId, {
            codexAccess: access === 'normal' ? undefined : access,
          });
          tel.event('codex.accessChanged', { from, to: access });
          await respawnCodexTabs(taskId);
          return taskById(taskId);
        },
      );
    },
    'tasks:discardChecks': async (taskId) => discardChecks(taskById(taskId)),
    'tasks:discard': async (taskId, confirmDiscardUnsaved) => {
      await taskItem.stopDraft(taskId);
      await discard(taskId, { confirmed: confirmDiscardUnsaved });
    },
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

    'terminals:open': (taskId, def) => openTab(taskId, def),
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
      if (owner && def) conversations.note(owner.id, def);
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
        // A briefed agent is started again with what is true now.
        !(def && isBriefedKind(def.kind))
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
        def.kind === 'claude' || def.kind === 'codex',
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
    ...createSecretHandlers({
      secrets: s.secrets,
      repos: s.repos,
      git: s.git,
      tasks: () => s.store.state.tasks,
      userSecretsDir: discoverDeps.userSecretsDir,
      discover,
      copyOf,
      shownCopyOf,
      repoDefaultOf,
      respawnSecretTabs,
      valuesChanged: () => {
        leakWatch.invalidate();
        diffMatchers.clear();
      },
      telemetry: tel,
      broadcast: (event, payload) => s.broadcast(event, payload),
    }),
    ...connectionHandlers,
    ...addProjectHandlers,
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
      ops.refuseWhileUsing(taskId);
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
      ops.refuseWhileUsing(taskId);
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
      const connectionId = pullConnectionId(task, w.repoId, s.repos.list());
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
    'shell:openExternal': async (url) => {
      if (!allowedExternal(url))
        throw new Error(`Opening ${url} is not allowed`);
      await s.openExternal(url);
    },

    'budget:get': async (vendor, monthOffset) => {
      if (!s.budget) throw new Error('Budget is not available');
      return s.budget.view(vendor, monthOffset);
    },
    'budget:today': async () => {
      if (!s.budget) throw new Error('Budget is not available');
      return s.budget.today();
    },
    'agents:room': async () => {
      if (!s.budget) throw new Error('Budget is not available');
      return agentRoom({
        detected: await detectAgentsCached(false),
        budgets: s.budget.today(),
        paid: s.budget.paidLately(),
        share: s.settings.get().shareTasks,
        order: s.settings.get().taskOrder,
        limits: s.budget.limits(),
      });
    },
    'budget:unattended': async () => {
      if (!s.unattended) throw new Error('Budget is not available');
      return s.unattended.view();
    },
    'limits:get': async () => {
      if (!s.unattended) throw new Error('The limits are not available');
      return s.unattended.limits();
    },
    'budget:goOn': async (vendor, on) => {
      if (!VENDORS.includes(vendor) || typeof on !== 'boolean')
        throw new Error('That budget is not known');
      await s.unattended?.goOn(vendor, on);
    },
    ...createCostServerHandlers({
      costServer: s.costServer,
      telemetry: tel,
      broadcast: (event, payload) => s.broadcast(event, payload),
    }),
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
    'usage:costByTool': async (taskId) => {
      const records = await ledger();
      return records ? ledgerEurByTool(records, taskId) : null;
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
    ...createLineHandlers({
      connections: s.connections,
      repos: () => s.repos.list(),
      tasks: () => s.store.state.tasks,
      brains: () => brain.store.list(),
      installId: s.brain?.installId,
      tracker: (id) => s.trackers.tracker(id),
      lineBots: s.lineBots,
      ledger,
      reportNames,
      costTasks,
      costRuns,
      now,
    }),
    'live:facts': (connectionId, fresh, have) =>
      live.newer(connectionId, fresh === true, have ?? null),
    'live:running': async (connectionId, slug) =>
      (await s.running?.running(connectionId, slug)) ?? null,
    'live:pulse': async (connectionId, slug) =>
      (await s.running?.pulse(connectionId, slug)) ?? null,
    'live:design': async (connectionId) =>
      (await s.liveDesign?.view(connectionId)) ?? null,
    'live:design:start': async (connectionId, wish) =>
      s.liveDesign?.start(connectionId, wish),
    'live:design:stop': async (connectionId) =>
      s.liveDesign?.stop(connectionId),
    'live:design:keep': async (connectionId, at) =>
      s.liveDesign?.keep(connectionId, at),
    'live:design:drop': async (connectionId) =>
      s.liveDesign?.drop(connectionId),
    'live:design:off': async (connectionId) => s.liveDesign?.off(connectionId),
    'live:branches': (connectionId) => live.branches(connectionId),
    'live:text': (connectionId, repoId, path, branch) =>
      live.text(connectionId, repoId, path, branch),
    'cost:report': async (q) => {
      const report = costReport(
        (await ledger()) ?? [],
        q,
        reportNames(),
        costTasks(q),
        await costRuns(q),
      );
      const [from, to] = [Date.parse(q.from), Date.parse(q.to)];
      const uncounted = (s.codexUncounted?.() ?? []).filter((at) => {
        const t = Date.parse(at);
        return t >= from && t < to;
      }).length;
      return uncounted > 0 ? { ...report, codexUncounted: uncounted } : report;
    },
    'cost:saveCsv': async (q, kind) => {
      const records = (await ledger()) ?? [];
      tel.event('cost.export', { kind });
      const names = reportNames();
      const work = await costRuns(q);
      const text =
        kind === 'summary'
          ? reportCsv(costReport(records, q, names, costTasks(q), work))
          : kind === 'requests'
            ? requestsCsv(records, q, names)
            : workItemsCsv(records, q, names, costTasks(q), work);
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
      if (saved.look !== before.look) s.applyLook?.();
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
            message: captureOffText(st.error),
            go: { kind: 'settings', section: USAGE_PORT_SECTION },
          });
        else if (saved.receiverPort !== before.receiverPort)
          s.broadcast('notice', {
            level: 'info',
            message: `AI usage is now received on port ${saved.receiverPort}. Terminals started before this change keep using the old port until you restart them.`,
          });
      }
      if (VENDORS.some((v) => changed.includes(BUDGETS[v].settingsKey)))
        s.unattended?.roomChanged?.();
      s.broadcast('usage:changed', { taskId: '*' });
      void s.budget?.pass().catch(() => undefined);
      s.broadcast('budget:changed', {});
      return saved;
    },
  };
}
