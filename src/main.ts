import { agentClock, AgentRunStore } from './main/time/AgentRuns';
import { buildOfRecords, practisedRecords } from './main/budget/buildSessions';
import {
  brainModels,
  claudeWorkModel,
  opencodeWorkModel,
  workModel,
} from './shared/brainWork';
import { limitRows } from './main/budget/limits';
import { usedOf } from './shared/dayLimit';
import { siteName } from './shared/brainWiki';
import { dreamKey } from './shared/ledger';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, promises as fs, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  app,
  autoUpdater,
  BrowserWindow,
  crashReporter,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  shell,
} from 'electron';
import started from 'electron-squirrel-startup';
import iconUrl from '../assets/icon/png/256.png?inline';
import {
  BOOT_READY_CHANNEL,
  EVENT_PREFIX,
  type Events,
  type PendingUpdate,
} from './shared/ipc';
import {
  BRAIN_HOME_CONNECTION_ID,
  isFolderHome,
  isJoinLink,
} from './shared/brainShare';
import {
  captureOffText,
  type TerminalsOnQuit,
  type UsageEvent,
} from './shared/usage';
import type { PullRequestRef, Repo, Task } from './shared/types';
import type { PulseSnapshot } from './shared/pulse';
import {
  connectionIsGithub,
  connectionProject,
  taskBrainOf,
} from './main/brain/context';
import { brainAgentPlugin } from './main/brain/taskAgent';
import { brainAskKey, brainJobKey, dreamAskKey } from './shared/askProgress';
import { AskThreadStore } from './main/brain/askThreads';
import {
  agentReady,
  brainTaskId,
  findingsReady,
  rulesReady,
  projectReady,
  type Brain,
  lessonsReady,
  momentsReady,
  ownReady,
  usesReady,
  waysReady,
  brainLimitOf,
} from './shared/brain';
import { createBrainTerminals } from './main/brain/brainTerminal';
import { capturedSessionIds } from './main/brain/state';
import { SiteStore } from './main/brain/confluence/SiteStore';
import { BrainStore } from './main/brain/BrainStore';
import { BrainJobRunner, brainJobEnv } from './main/brain/jobs';
import { BrainAsks, type BrainRunDeps } from './main/brain/ask';
import { brainCostSince, ledgerToday, ownFindings } from './main/brain/health';
import { jobTelemetry, ontologyJobProps } from './main/brain/brainTelemetry';
import { broadcastEvent, jobEvents } from './main/brain/brainEvents';
import { createRasterizer } from './main/brain/convert/raster';
import { createBookHooks } from './main/brain/bookPass';
import { createReadsHooks } from './main/brain/readsHooks';
import { saveConflicts } from './main/brain/conflicts';
import { createSettleHooks } from './main/brain/settleHooks';
import { createTidyHooks } from './main/brain/tidyHooks';
import { createOntologyHooks } from './main/brain/ontology/hooks';
import { neededLocalFiles } from './main/projects/localFiles';
import { gitRemoteUrl, RemoteCache } from './main/projects/remotes';
import {
  KnownRemotes,
  PagesShare,
  pageSettingsOf,
  type ReadPages,
} from './main/projects/pageSettings';
import { connectionTracker } from './main/projects/projectTracker';
import { botsHere } from './main/projects/botsHere';
import { pageIdentityOf } from './main/projects/repoint';
import {
  readShelliePages,
  type ShelliePages,
} from './main/brain/project/pages';
import {
  createProjectReports,
  reportsHear,
  type ProjectReports,
} from './main/projects/projectReport';
import { createRelateHooks } from './main/brain/project/relate';
import { createLinkHooks } from './main/brain/links/linkHooks';
import {
  claudeKeepsDays,
  gitTopOf,
  type WaysDeps,
} from './main/brain/ways/training';
import {
  createEndsPass,
  createGivenWatch,
  createUseEnds,
  startEndsPass,
  workComments,
} from './main/brain/ways/ends';
import { createWaysDigestHook } from './main/brain/ways/digest';
import { createFigures } from './main/brain/ways/figures';
import { maskFor } from './main/sessions/workDigest';
import { repoIdsOf, titleOf } from './main/brain/ways/taskWork';
import { LessonStore } from './main/brain/lessons/LessonStore';
import { lessonsAsk } from './main/brain/lessons/lessonPages';
import { readWayPages } from './main/brain/ways/store';
import { findingsOf } from './main/brain/ways/findings';
import { rulesOfAll } from './main/brain/ways/ruleFiles';
import { createWaysHooks } from './main/brain/ways/waysHooks';
import { WaysQueue } from './main/brain/ways/WaysQueue';
import { taskFileOf } from './main/docs/worktreeFiles';
import { itemPartOf } from './shared/naming';
import { workTurnsOf } from './main/brain/ways/workTurns';
import { createMailDecisionsHooks } from './main/brain/mailDecisions';
import { createOntologyPass } from './main/brain/ontology/pass';
import { RunLog } from './main/brain/runLog';
import { createRunRecorder } from './main/brain/runRecorder';
import { saveTidy } from './main/brain/tidy';
import { createPictureHooks } from './main/brain/pictures';
import { BrainHomeStore } from './main/brain/share/BrainHomeStore';
import { createBrainSyncing } from './main/brain/share/brainSyncing';
import { MarkerReads } from './main/brain/share/folder/markers';
import { syncedBy } from './main/brain/share/folder/teams';
import {
  isAutomatic,
  newerShellieWords,
  patchFacts,
  shellieOutdated,
} from './main/brain/share/keeper';
import {
  putBackSuggestions,
  refuseShellieEdits,
} from './main/brain/projectGuard';
import { getInstallId } from './main/installId';
import { brainPasses, startBrainScheduler } from './main/brain/scheduler';
import { createBrainAzure } from './main/brain/azure/service';
import { azRunner } from './main/brain/azure/az';
import { readAzureConfig } from './main/brain/azure/config';
import { createRunning } from './main/live/running';
import { BotStore } from './main/bots/BotStore';
import { BuildStore } from './main/bots/implement/BuildStore';
import { createBuildLookBack } from './main/bots/implement/lookBack';
import { sessionsOf } from './main/bots/implement/steps';
import {
  listClaudeSessions,
  ownRunsOf,
  type SessionCache,
} from './main/sessions/allSessions';
import type { TaskServices } from './main/tasks/taskServices';
import { BOT_REFUSALS } from './shared/botView';
import { testClaudeBot } from './main/bots/claudeBot';
import { testCodexModel } from './main/services/codexTest';
import type { AgentId } from './shared/agents';
import {
  BUILDS_ON,
  botRunsFor,
  botsDirOf,
  buildsDirOf,
  repoBusyFor,
  startBots,
  type Bots,
  remoteRepoName,
} from './main/bots/startBots';
import { createBotHandlers } from './main/bots/botHandlers';
import { memberCache } from './main/bots/fix/team';
import { createDraftStore } from './main/bots/ask/draftStore';
import { botLimit, botModelPriced } from './main/bots/limit';
import { brainModelString } from './shared/agentModel';
import { secondOf } from './main/brain/second';
import {
  botsOf,
  claudeModelOf,
  computerLimitOf,
  withComputerLimit,
} from './shared/bots';
import type { SetupCheckId, SetupReport } from './shared/setup';
import { DreamStore } from './main/dreams/DreamStore';
import type { DreamScheduler } from './main/dreams/scheduler';
import {
  changedTaskRepos,
  startDreams,
  taskAgentWorking,
} from './main/dreams/startDreams';
import { createDreamHandlers } from './main/dreams/dreamHandlers';
import type { DreamCallDeps } from './main/dreams/dreamRun';
import { limitChecks } from './main/dreams/limit';
import { pinnedWays } from './main/dreams/ruleWays';
import type { DreamsWith } from './shared/dreams';
import { opencodeModelList } from './main/dreams/models';
import {
  commitJobOutput,
  discardJobOutput,
  OUTSIDE_EDIT_MESSAGE,
} from './main/brain/brainHandlers';
import { telemetryEnv } from './main/usage/telemetryEnv';
import { colorFgBg } from './main/services/claudeTheme';
import {
  claudeConfigDir,
  claudeProjectsDir,
  claudeSessionExists,
} from './main/services/claudeSessions';
import {
  createHandlers,
  pruneDanglingConnectionLinks,
  recoverInterruptedTasks,
} from './main/ipc/handlers';
import { AttentionHub } from './main/attention/AttentionHub';
import { TabActivity } from './main/attention/TabActivity';
import {
  lostConfig,
  OPENCODE_PLUGIN_SOURCE,
  opencodeConfigContent,
} from './main/attention/opencodePlugin';
import {
  opencodeAgents,
  projectConfigDisabled,
} from './main/attention/opencodeAgents';
import { LeakMatcher } from './main/secrets/LeakMatcher';
import { RunHub } from './main/secrets/RunHub';
import { agentRunEnv, writeShims } from './main/secrets/shim';
import { DocsWatcher } from './main/docs/DocsWatcher';
import { GitDirWatcher } from './main/review/GitDirWatcher';
import { registerIpc } from './main/ipc/register';
import { FetchQueue } from './main/projects/FetchQueue';
import { fetchRepository } from './main/projects/fetchRepository';
import { createProjectHandlers } from './main/projects/projectHandlers';
import { migrateDataFolder } from './main/migrate/dataFolder';
import {
  migrateTokens,
  readMiacKeychainPassword,
  readMiacWindowsKey,
  type TokenMigration,
} from './main/migrate/tokens';
import {
  budgetMonth,
  BUDGETS,
  dayKey,
  VENDORS,
  type Vendor,
} from './shared/budget';
import { sleep, withTimeout } from './main/async';
import { BudgetService, inShellieFor } from './main/budget/BudgetService';
import { effectiveBudget } from './main/budget/serverBudgets';
import { planLimitOfModel } from './shared/unattended';
import { createBrake } from './main/budget/brake';
import { createUnattended, dailyLimits } from './main/budget/unattended';
import { vendorOfModel } from './shared/unattended';
import { readBotPages } from './main/bots/pages';
import { BudgetStore } from './main/budget/BudgetStore';
import { budgetRecordsFromUsage } from './main/budget/usageRecords';
import { ClaudeTranscriptReader } from './main/budget/claudeTranscripts';
import {
  codexHome,
  CodexSessionReader,
  latestCodexSession,
} from './main/budget/codexSessions';
import { CodexProfiles, endedTasks } from './main/services/codexProfile';
import { OpenCodeReader, openCodeDbPath } from './main/budget/openCode';
import { OpenCodeRemote, type WorkerLike } from './main/budget/openCodeRemote';
import { CostSender } from './main/costServer/CostSender';
import { CostServerStore } from './main/costServer/CostServerStore';
import {
  attributionContext,
  homeRepoName,
  ledgerItem,
  workItemNumber,
} from './main/ledger/attribute';
import { LedgerService } from './main/ledger/LedgerService';
import { LedgerStore } from './main/ledger/LedgerStore';
import { createPlatform } from './main/platform';
import { TrackerRegistry } from './main/trackers/TrackerRegistry';
import { createGithubReposOf } from './main/trackers/github/reposOf';
import {
  claudeThemeFor,
  fixedScheme,
  claudeSettingsFile,
  readClaudeTheme,
} from './main/services/claudeTheme';
import { ConnectionStore } from './main/services/ConnectionStore';
import { safeCrypto } from './main/services/safeCrypto';
import { SecretStore, secretsLoadNotice } from './main/secrets/SecretStore';
import { GitClient } from './main/services/GitClient';
import {
  connectionIdForBrain,
  connectionIdForPath,
  createGitAuth,
} from './main/services/gitAuth';
import {
  ghCli,
  createBrainGitAuth,
  RepoTokenStore,
  type RepoSignInDeps,
} from './main/brain/share/repoSignIn';
import { GithubDeviceFlow } from './main/github/deviceFlow';
import { createConnectSignIn } from './main/github/connectSignIn';
import {
  createGithubSignIn,
  githubApi,
  signInEnded,
  GithubSignInStore,
} from './main/brain/share/githubSignIn';
import { GITHUB_CLIENT_ID } from './shared/githubApp';
import type { Commands } from './shared/commandsGate';
import { commandsFor, shownGateOf } from './main/services/commandsFor';
import {
  configBaseOf,
  copyLists,
  loadEffectiveConfig,
  type EffectiveConfig,
} from './main/services/effectiveConfig';
import {
  claudeSessionFile,
  findClaudeSessionFile,
} from './main/services/claudeSessions';
import {
  opencodeModels,
  probeAgent,
  runProbe,
} from './main/services/agentDetector';
import { RETRY_EVERY_MS as CLEANUP_RETRY_EVERY_MS } from './main/services/worktreeCleanup';
import { RepoRegistry } from './main/services/RepoRegistry';
import {
  pullConnectionId,
  taskConnectionId,
  taskWorkspaces,
} from './shared/workspaces';
import { workKey } from './shared/ways';
import { migrateTaskFolders } from './main/migrate/taskFolders';
import { SetupRunner, ensureExcluded } from './main/services/SetupRunner';
import { TaskStore } from './main/services/TaskStore';
import { ClaudeRetheme } from './main/services/ClaudeRetheme';
import { TerminalManager } from './main/services/TerminalManager';
import { PtyHostClient } from './main/ptyHost/client';
import { utilityPtyHost } from './main/ptyHost/utility';
import { setProgramRun } from './main/platform/program';
import { programHost } from './main/programHost/programs';
import { GitHostClient } from './main/gitHost/client';
import { utilityGitHost } from './main/gitHost/utility';
import { setGitRun } from './main/services/gitRun';
import { TerminalHostClient } from './main/terminalHost/client';
import { terminalHostLocation } from './main/terminalHost/endpoint';
import {
  hostLauncher,
  pruneHostCopies,
  removeStaleFiles,
} from './main/terminalHost/launch';
import { processAlive } from './main/terminalHost/pidFile';
import {
  createQuitFlow,
  questionParent,
  quitAction,
  quitQuestion,
  stopHostForUninstall,
  stopHostWhenIdle,
} from './main/terminalHost/quit';
import { reattach } from './main/terminalHost/reattach';
import { setupFake } from './main/setup/fake';
import { isSetupTerminal, SETUP_TERMINAL_ID } from './main/setup/SetupFixes';
import {
  takeBackUsagePort,
  takeBackUsagePortOnConnect,
} from './main/terminalHost/usagePort';
import { TerminalFailures } from './main/services/TerminalFailures';
import { CopilotFileTailer } from './main/usage/CopilotFileTailer';
import { ActivityTracker } from './main/time/ActivityTracker';
import { AgentStateTimer } from './main/time/AgentStateTimer';
import { TerminalAgentTimer } from './main/time/TerminalAgentTimer';
import { TimeStore } from './main/time/TimeStore';
import { SettingsStore } from './main/usage/SettingsStore';
import { UsageReceiver } from './main/usage/UsageReceiver';
import { priceBook } from './main/pricing/priceBook';
import { UsageStore } from './main/usage/UsageStore';
import { runSmoke } from './main/smoke';
import { createSplashWindow, SplashReporter } from './main/splash';
import { appMenu } from './main/appMenu';
import {
  AppInsightsClient,
  NoopTelemetry,
  type Telemetry,
} from './main/telemetry/AppInsightsClient';
import {
  forwardRendererTelemetry,
  installId,
  pathOperation,
  sensitiveValues,
  telemetryOptedOut,
  timedFetch,
  trackHandlerFailures,
} from './main/telemetry/helpers';
import {
  inspectorProfiler,
  StallWatchdog,
} from './main/diagnostics/stallWatchdog';
import { PowerTimes, stallState } from './main/diagnostics/stallState';
import { startLocalCrashDumps } from './main/diagnostics/crashDumps';
import { gitOperation, perf } from './main/telemetry/perf';
import { rendererMemoryMb, startHealthReports } from './main/telemetry/health';
import { RecentCount } from './main/telemetry/recent';
import { reportLoggedErrors } from './main/telemetry/loggedErrors';
import { hello, sendRecords } from './main/costServer/client';
import { phoneFiles, type PhoneFiles } from './main/reader/build';
import { ReaderStore } from './main/reader/ReaderStore';
import { ReaderSync } from './main/reader/ReaderSync';
import { TELEMETRY_CHANNEL } from './shared/telemetry';
import { DROP_LOG_ARG, DROP_LOG_CHANNEL } from './shared/dropLog';
import { appendDropLog, dropLogEnabled } from './main/dropLog';
import {
  type AutoUpdate,
  fetchFeedState,
  needsMoveToApplications,
  startAutoUpdate,
} from './main/autoUpdate';
import { appUrlMatcher, guardWindow, trustedSender } from './main/windowGuards';
import {
  chromeColors,
  titleBarOptions,
  windowBackground,
} from './main/windowChrome';
import { schemeOf } from './shared/theme';
import { TITLE_BAR_HEIGHT, titleBarKind } from './shared/titleBar';
import { errorMessage } from './shared/errors';
import { visibleText } from './shared/visibleText';
import { HtmlViews, serveView, VIEW_SCHEME } from './main/htmlView';
import { applyProjectScopeMigration } from './main/migrate/projectScope';
import { migrateOnboarding } from './main/onboardingMigration';
import { createWhatsNew, seenAtBoot } from './main/releaseNotes';
import { folderPaths, samePath, userDataOverride } from './main/paths';

/** Process start to here (ms): Electron has started and the main bundle is loaded and evaluated. For `app.started`. */
const entryMs = process.uptime() * 1000;
/** Process start to Electron's `ready` (ms). */
let appReadyMs = 0;

/** Windows uninstall: the terminal host is stopped and its folder removed before Shellie quits (before-quit waits). */
let uninstalling: Promise<void> | null = null;
if (
  started &&
  process.platform === 'win32' &&
  process.argv.includes('--squirrel-uninstall')
) {
  uninstalling = stopHostForUninstall({
    files: terminalHostLocation({
      userData: app.getPath('userData'),
      packaged: app.isPackaged,
      platform: process.platform,
      env: process.env,
    }).files,
  }).finally(() => {
    uninstalling = null;
    app.quit();
  });
} else if (started) app.quit();

// Dev only (ignored when packaged): SHELLIE_USER_DATA points the app at a separate data folder (a fresh profile);
// set before anything reads it.
const userDataDir = userDataOverride(process.env, app.isPackaged);
if (userDataDir) app.setPath('userData', userDataDir);
startLocalCrashDumps(crashReporter, (e) =>
  console.warn('[crash] could not start the crash reporter', e),
);

// HTML files opened in a tab load from shellie-view: (registered before ready, as Electron requires).
// Not CORS-enabled and no CSP bypass: the pages run in a sandboxed iframe with an opaque origin.
protocol.registerSchemesAsPrivileged([
  { scheme: VIEW_SCHEME, privileges: { standard: true, secure: true } },
]);
const htmlViews = new HtmlViews();

/** Replaced by the real client in boot when the build has a connection string (CI release builds). */
let telemetry: Telemetry = NoopTelemetry;
const sessionStart = Date.now();
// What main logs as an error or warning is a failure it recovered from: report it too.
reportLoggedErrors(() => telemetry);
/** Timing summaries and the `app.health` snapshot, every 10 minutes from the end of boot and on quit. */
let health: ReturnType<typeof startHealthReports> | null = null;
/** The renderer's JS heap in bytes, read once a minute; a hung renderer keeps the last value. */
let rendererHeap: number | undefined;
let rendererHeapPending = false;
function sampleRendererHeap(): void {
  const win = mainWindow;
  // A read still pending means the renderer has not answered: no second one behind it.
  if (!win || win.isDestroyed() || rendererHeapPending) return;
  rendererHeapPending = true;
  win.webContents
    .executeJavaScript('performance.memory?.usedJSHeapSize')
    .then((v: unknown) => {
      rendererHeap = typeof v === 'number' ? v : undefined;
    })
    .catch(() => undefined)
    .finally(() => {
      rendererHeapPending = false;
    });
}
/** What led up to a hang: the window's resizes and scale changes and the terminals' output, over the last 30 seconds. */
const RECENT_MS = 30_000;
const windowResizes = new RecentCount(RECENT_MS);
const windowMoves = new RecentCount(RECENT_MS);
const scaleChanges = new RecentCount(RECENT_MS);
const terminalOutput = new RecentCount(RECENT_MS);
/** What was open, how large the renderer was and what led up to it, for `window.unresponsive`, `window.responsive` and `main.stall`. */
function hangMeasurements(): Record<string, number> {
  try {
    return {
      rendererMemoryMb: rendererMemoryMb(app.getAppMetrics()),
      terminals: terminals.ids().length,
      windowResizes30s: windowResizes.total(),
      windowMoves30s: windowMoves.total(),
      scaleChanges30s: scaleChanges.total(),
      terminalOutputKb30s: Math.round(terminalOutput.total() / 1024),
      ...(rendererHeap === undefined
        ? {}
        : { rendererHeapMb: Math.round(rendererHeap / 1024 / 1024) }),
    };
  } catch {
    // A failed read never holds back the event itself.
    return {};
  }
}
let stallWatchdog: StallWatchdog | null = null;
const openCodeRemote = new OpenCodeRemote(
  () => new Worker(path.join(__dirname, 'openCodeWorker.cjs')) as WorkerLike,
);

// Monitor only: Electron's own handling of an uncaught exception (the error dialog) stays as it is.
process.on('uncaughtExceptionMonitor', (error, origin) => {
  telemetry.exception(error, { source: 'main', origin }, 'critical');
  void telemetry.flush();
});
process.on('unhandledRejection', (reason) => {
  // Reported before it is logged, so the logged copy is not sent again.
  telemetry.exception(reason, { source: 'main', origin: 'unhandledRejection' });
  console.error('Unhandled rejection in main:', reason);
});
app.on('render-process-gone', (_e, _wc, details) => {
  if (details.reason === 'clean-exit') return;
  telemetry.event('process.gone', {
    process: 'renderer',
    reason: details.reason,
    exitCode: details.exitCode,
  });
  void telemetry.flush();
});
app.on('child-process-gone', (_e, details) => {
  if (details.reason === 'clean-exit') return;
  telemetry.event('process.gone', {
    process: details.type,
    reason: details.reason,
    exitCode: details.exitCode,
  });
});

const icon = nativeImage.createFromDataURL(iconUrl);
// macOS takes the icon from the app bundle; only Windows and Linux windows need it passed in.
const windowIcon = process.platform === 'darwin' ? undefined : icon;

let mainWindow: BrowserWindow | null = null;
let splashWin: BrowserWindow | null = null;
/** How long after the window shows the launch setup check starts. */
const SETUP_CHECK_DELAY_MS = 20_000;
/** From start, the longest editor detection waits for the launch setup check. */
const LAUNCH_QUIET_CAP_MS = 45_000;
let settleLaunchQuiet: () => void = () => undefined;
/**
 * Settles once the launch setup check is done, or at the cap: editor detection waits for it, so its spawns
 * (vswhere, reg) do not start with the check's, which together stalled main for seconds on Windows (#650).
 */
const launchQuiet = new Promise<void>((resolve) => {
  settleLaunchQuiet = resolve;
  setTimeout(resolve, LAUNCH_QUIET_CAP_MS).unref();
});
/** True until the main window is revealed (stays true after a boot failure). */
let booting = true;
/**
 * A `shellie://join?…` link opened before the main window loaded: sent once it has, and handed to the renderer's
 * `brain:pendingJoin` on mount (whichever comes first takes it).
 */
let pendingJoin: string | null = null;

/** The `shellie://join?…` link among a launch's arguments (Windows hands the link to the app that way). */
const joinLinkIn = (argv: string[]): string | null =>
  argv.find((a) => isJoinLink(a)) ?? null;

/**
 * Makes Shellie the handler of shellie:// links. On Windows the registry points at Squirrel's stub one folder up,
 * which starts the newest version, so an update does not leave the link on a removed app-<version> folder.
 */
function registerJoinScheme(): void {
  const stub = path.resolve(
    path.dirname(process.execPath),
    '..',
    path.basename(process.execPath),
  );
  if (process.platform === 'win32' && existsSync(stub))
    app.setAsDefaultProtocolClient('shellie', stub);
  else app.setAsDefaultProtocolClient('shellie');
}

/** Shows the join screen for a link now, or once the main window has loaded. */
function openJoinLink(link: string): void {
  if (!isJoinLink(link)) return;
  const w = mainWindow;
  if (!w || w.isDestroyed() || w.webContents.isLoading()) {
    pendingJoin = link;
    return;
  }
  send('brain:openJoin', { link });
  if (booting) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}
const helper = utilityPtyHost(path.join(__dirname, 'ptyHost.cjs'));
/** Runs headless brain jobs in a utility process, so a slow Windows spawn never blocks main (#271). */
const ptyHost = new PtyHostClient(helper.pty);
/** Starts every other program but git in the same process, for the same reason. */
const programs = programHost({
  start: helper.programs,
  onSlowStart: (command, ms) =>
    telemetry.event(
      'program.slowStart',
      { binary: path.basename(command).toLowerCase() },
      { ms },
    ),
});
setProgramRun(programs.run);
/** Starts git in a utility process: Windows can hold a process start for seconds, and in main that froze the window. */
const gitHost = new GitHostClient({
  start: utilityGitHost(path.join(__dirname, 'gitHost.cjs')),
  onSlowStart: (args, ms) =>
    telemetry.event('git.slowStart', { op: gitOperation(args) }, { ms }),
  stats: perf,
});
setGitRun(gitHost.run);
/**
 * The terminal host's folder (runtime copies, token, pid, spool and log; local app data on a packaged Windows app) and
 * its socket, token and pid files; a dev app has its own host, apart from the installed app's.
 */
const { root: terminalHostDir, files: terminalHostFiles } =
  terminalHostLocation({
    userData: app.getPath('userData'),
    packaged: app.isPackaged,
    platform: process.platform,
    env: process.env,
  });
let terminalHostLauncher: ReturnType<typeof hostLauncher> | null = null;
const launchTerminalHost = () =>
  (terminalHostLauncher ??= hostLauncher({
    platform: createPlatform(),
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appDir: app.getAppPath(),
    userData: app.getPath('userData'),
    hostDir: terminalHostDir,
  }));
/**
 * Terminals run in the terminal host, a detached process that outlives the app, so they keep running over an update
 * or restart and are picked up again at launch. It is started on the first spawn.
 */
const terminalHost = new TerminalHostClient({
  files: terminalHostFiles,
  launch: async () => {
    try {
      await launchTerminalHost()();
    } catch (e) {
      telemetry.event('terminalHost.connectFailed', {
        reason: (e as { code?: string }).code ?? 'spawnFailed',
      });
      throw e;
    }
    telemetry.event('terminalHost.started');
  },
  onStartTimeout: () =>
    telemetry.event('terminalHost.connectFailed', { reason: 'timeout' }),
});
const terminals = new TerminalManager(terminalHost);
/** How long the launch waits for the terminal host before the window opens without its terminals. */
const REATTACH_TIMEOUT_MS = 5000;
/** How long the launch keeps trying the usage port while the terminal host lets go of it. */
const RECEIVER_RETRY_MS = 3000;
/** How long after a terminal's exit its output is read for a diagnosis (late ConPTY output, #109). */
const EXIT_SETTLE_MS = 150;
const DOT = String.fromCharCode(0xb7);
let stopUsage: () => void = () => {};
/** Set when Restart to update quits: the terminals keep running, nothing is asked. */
let updateRestart = false;
/** The terminals' end on quit (killed, or handed to the terminal host); will-quit waits for it, at most 3 s. */
let terminalsQuit: Promise<unknown> | null = null;
/** Set in boot: the quit setting, storing the question's answer, and handing the terminals to the terminal host. */
let quitHooks: {
  setting(): TerminalsOnQuit;
  remember(choice: 'keep' | 'stop'): Promise<void>;
  handOver(): Promise<void>;
} | null = null;
/** Ends the time tracking timers and closes the open intervals (on quit). */
let stopTime: () => void = () => {};
let stopBudget: () => void = () => {};
let stopLedger: () => void = () => {};
/** Stops the brains' scheduler and job queue (on quit). */
let stopBrains: () => void = () => {};
/** The dream scheduler, once started; null before (or when it could not start). */
let dreams: DreamScheduler | null = null;
/** Set on quit: the running dream's bounded wait (at most 3 s); the next launch's sweep removes what is left. */
let dreamsQuit: Promise<void> | null = null;
/** The bots of this computer, once started; null before (or when they could not start). */
let bots: Bots | null = null;
/** Set on quit while a bot runs: its stop and the release of its claim, waited for at most 3 s; the next launch releases what is left. */
let botsQuit: Promise<void> | null = null;
/** The fetch queue of projects' repositories, once made; null before. */
let fetchQueue: FetchQueue | null = null;
/** The registered folders' remotes, read once for the Project view, the fetch queue, the join and keep. */
let remoteCache: RemoteCache | null = null;
/** The project reports, kept per connection; rebuilt when an event they read passes `broadcast`. */
let projectReports: ProjectReports | null = null;
/** Which brain's report a screen asks for (`project:report`); set where the reports are made. */
let reportBrainOf: (
  connectionId: string,
  brainId?: string,
) => string | null = () => null;
/** Set on quit while repositories are fetched: their stop (temporary folders removed), waited for at most 3 s. */
let fetchesQuit: Promise<void> | null = null;
/** When the pulse last refreshed (set where the handlers are made). */
let pulseLastRefreshAt: () => number | null = () => null;
/** The pull requests of the tasks as the pulse last saw them (set where the handlers are made). */
let pulseSnapshot: () => Promise<PulseSnapshot> = async () => ({
  tasks: {},
  error: null,
  checkedAt: null,
});
/** The phone reader's push: asked for whenever a brain changes, stopped on quit. */
let readerBrainChanged: () => void = () => {};
let stopReader: () => void = () => {};
/** The reading list (set where the handlers are made): told when a brain's files change, asked by the phone's push. */
let readingBrainChanged: (brainId: string) => void = () => {};
let readingFiles: (brain: Brain) => Promise<PhoneFiles> = (brain) =>
  phoneFiles(brain.path);
/** The brain's own Claude terminal; set where the brains are wired. Its terminal counts as a Claude tab. */
let brainTerminals: ReturnType<typeof createBrainTerminals> | undefined =
  undefined;
/** Time writes still in flight; the quit waits for them. */
const timeWrites = new Set<Promise<void>>();
let closeAgentRuns: () => void = () => {};
/** Window focus, for active time (set once the tracker exists). */
let onWindowFocus: (focused: boolean) => void = () => {};
let updates: AutoUpdate | null = null;
const inApplicationsFolder = () =>
  process.platform === 'darwin' && app.isInApplicationsFolder();
/** Set when an update has downloaded; the renderer offers Restart and update. */
let pendingUpdate: PendingUpdate | null = null;

const gitDirWatcher = new GitDirWatcher(
  (wt) => new GitClient().gitDir(wt),
  (target) => broadcast('review:changed', { taskId: target }),
  undefined,
  (target) => docsWatcher.stopTarget(target),
);
const docsWatcher = new DocsWatcher(
  (taskId, paths) => broadcast('docs:changed', { taskId, paths }),
  undefined,
  (taskId) => {
    gitDirWatcher.stopTarget(taskId);
    broadcast('docs:watchStopped', { taskId });
  },
);

// The app's own pages, from the same values the windows are loaded with (dev server or renderer folder).
const isMainPage = appUrlMatcher({
  devServerUrl: MAIN_WINDOW_VITE_DEV_SERVER_URL,
  dir: path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`),
});
const isSplashPage = appUrlMatcher({
  devServerUrl: SPLASH_WINDOW_VITE_DEV_SERVER_URL,
  dir: path.join(__dirname, `../renderer/${SPLASH_WINDOW_VITE_NAME}`),
});
const openLink = (url: string) => shell.openExternal(url);

function send<K extends keyof Events>(event: K, payload: Events[K]): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(`${EVENT_PREFIX}${event}`, payload);
}

/** A brain's files, options or existence may have changed: the reading list reads it again, the phone a little later. */
function brainFilesChanged(brainId: string): void {
  readingBrainChanged(brainId);
  readerBrainChanged();
}

/** The brains' pages as the repository cards ask for them, one read for the asks of one moment. */
const shownPages = new PagesShare();

function broadcast<K extends keyof Events>(
  event: K,
  payload: Events[K],
  /** `remotesKept`: a `repos:changed` that changed no folder (a setting saved or accepted), so no remote changed. */
  o: { remotesKept?: boolean } = {},
): void {
  // The registered folders changed (added, switched to Shellie's copy, removed): their remotes are read again.
  if (event === 'repos:changed' && !o.remotesKept) remoteCache?.clear();
  if (event === 'brain:changed') shownPages.clear();
  // After the cache is cleared: a report built again reads the remotes anew.
  if (projectReports) reportsHear(projectReports, event, payload);
  // Edits, options, archive and removal pass here; the job runner's status changes use `jobEvents` and only send.
  broadcastEvent({ send, filesChanged: brainFilesChanged }, event, payload);
}

const scheme = () => schemeOf(nativeTheme.shouldUseDarkColors);

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: windowBackground(scheme()),
    // The title stays for the taskbar, Alt+Tab and the Window menu; the header shows the app instead of a title bar.
    title: 'Shellie',
    ...titleBarOptions(process.platform, scheme()),
    ...(windowIcon ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: dropLogEnabled(process.env) ? [DROP_LOG_ARG] : [],
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  guardWindow(win.webContents, isMainPage, openLink);
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    win.webContents.openDevTools({ mode: 'detach' });
    // Surface renderer errors in the Forge terminal (dev only).
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error') {
        console.error(`[renderer] ${event.message}`);
      }
    });
  } else {
    win.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }
  // Full screen hides the traffic lights, so the header drops the room it keeps for them (macOS).
  const sendFullScreen = () => {
    const payload: Events['window:fullScreen'] = win.isFullScreen();
    win.webContents.send(`${EVENT_PREFIX}window:fullScreen`, payload);
  };
  win.on('enter-full-screen', sendFullScreen);
  win.on('leave-full-screen', sendFullScreen);
  win.webContents.on('did-finish-load', sendFullScreen);
  win.webContents.on('did-finish-load', () => {
    if (!pendingJoin || mainWindow !== win) return;
    const link = pendingJoin;
    pendingJoin = null;
    send('brain:openJoin', { link });
  });
  win.on('focus', () => onWindowFocus(true));
  win.on('blur', () => onWindowFocus(false));
  win.on('minimize', () => onWindowFocus(false));
  win.on('closed', () => {
    onWindowFocus(false);
    if (mainWindow === win) mainWindow = null;
  });
  // Counted for `window.unresponsive`: a hang while the window is moved between screens says what the window did.
  let scale = 0;
  const noteScale = () => {
    try {
      const now = screen.getDisplayMatching(win.getBounds()).scaleFactor;
      if (scale && now !== scale) scaleChanges.add();
      scale = now;
    } catch {
      // Counting never gets in the way of the window.
    }
  };
  win.on('resize', () => {
    windowResizes.add();
    noteScale();
  });
  win.on('move', () => {
    windowMoves.add();
    noteScale();
  });
  // A hung renderer (or a main process too busy to answer it): sent at once, in case the user kills the app.
  let hungAt: number | null = null;
  win.on('unresponsive', () => {
    hungAt = performance.now();
    telemetry.event('window.unresponsive', undefined, hangMeasurements());
    void telemetry.flush();
  });
  win.on('responsive', () => {
    if (hungAt === null) return;
    telemetry.event('window.responsive', undefined, {
      ms: performance.now() - hungAt,
      ...hangMeasurements(),
    });
    hungAt = null;
  });
  return win;
}

/** Fades the main window in over 200 ms where window opacity is supported; Linux gets a plain show. */
function revealMain(win: BrowserWindow): void {
  if (process.platform === 'linux') {
    win.show();
    return;
  }
  win.setOpacity(0);
  win.show();
  const t0 = Date.now();
  const timer = setInterval(() => {
    const p = Math.min(1, (Date.now() - t0) / 200);
    if (win.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    win.setOpacity(p);
    if (p === 1) clearInterval(timer);
  }, 16);
}

async function boot(): Promise<void> {
  const bootStart = performance.now();
  const userData = app.getPath('userData');
  // First on purpose: before settings load and before any window, copy MIAC's data folder.
  const migrationStart = performance.now();
  // A SHELLIE_USER_DATA profile stays fresh: no copy of MIAC's data into it.
  const migration = userDataDir
    ? null
    : await migrateDataFolder({
        from: path.join(app.getPath('appData'), 'miac'),
        to: userData,
        platform: process.platform,
      }).catch((err) => {
        console.error(
          'Data migration from MIAC failed; it runs again on the next start.',
          err,
        );
        return null;
      });
  const migrationMs = performance.now() - migrationStart;
  // Boot step timings (ms), measured around the real work, not the splash pacing.
  const timings: Record<string, number> = {};
  const settings = new SettingsStore(path.join(userData, 'settings.json'));
  const settingsLoaded = await settings.load();
  // Before any window: the splash, the first frame and prefers-color-scheme all follow it.
  nativeTheme.themeSource = settings.get().theme;
  splashWin = settings.get().showSplash
    ? createSplashWindow(windowIcon, scheme())
    : null;
  if (splashWin) guardWindow(splashWin.webContents, isSplashPage, openLink);
  splashWin?.once('ready-to-show', () => {
    timings.splashMs = performance.now() - bootStart;
  });
  const reporter = new SplashReporter(splashWin);
  ipcMain.on('splash:skip', (e) => {
    if (trustedSender(e, isSplashPage)) reporter.skip();
  });
  ipcMain.on('splash:quit', (e) => {
    if (trustedSender(e, isSplashPage)) app.quit();
  });
  // Right after the copy, once, before ConnectionStore.load: the copied tokens are under MIAC's key (Local State is not copied); move them to Shellie's.
  // After the splash exists, as its own step, so the Keychain prompt does not appear with no window.
  let tokenResult: TokenMigration = 'none';
  const readOldKey =
    process.platform === 'darwin'
      ? () => readMiacKeychainPassword()
      : process.platform === 'win32'
        ? () =>
            readMiacWindowsKey(
              path.join(app.getPath('appData'), 'miac', 'Local State'),
            )
        : null;
  if (migration?.connections && !migration.failed && readOldKey) {
    reporter.step('Moving connection tokens');
    // Without encryption the tokens cannot be re-encrypted: keep the connections, marked unauthorized ('refused').
    const tokenCrypto = safeCrypto(safeStorage);
    const canEncrypt = await tokenCrypto.available().catch(() => false);
    tokenResult = await migrateTokens({
      file: path.join(userData, 'connections.json'),
      readOldKey: canEncrypt
        ? readOldKey
        : () => Promise.reject(new Error('safeStorage unavailable')),
      encrypt: (plain) => tokenCrypto.encrypt(plain),
    }).catch((): TokenMigration => {
      console.error('Moving MIAC connection tokens failed; enter them again.');
      return 'refused';
    });
  }
  timings.settingsMs = performance.now() - bootStart;
  let mark = performance.now();
  const lap = (key: string) => {
    const now = performance.now();
    timings[key] = now - mark;
    mark = now;
  };
  let sensitive: () => string[] = () => [];
  if (__APPINSIGHTS_CONNECTION_STRING__ && !telemetryOptedOut(process.env)) {
    try {
      telemetry = new AppInsightsClient({
        connectionString: __APPINSIGHTS_CONNECTION_STRING__,
        enabled: () => settings.get().sendTelemetry,
        home: app.getPath('home'),
        sensitive: () => sensitive(),
        context: {
          appVersion: app.getVersion(),
          os: process.platform,
          osVersion: os.release(),
          arch: process.arch,
          electronVersion: process.versions.electron,
          packaged: app.isPackaged,
          installId: await installId(userData),
          sessionId: randomUUID(),
        },
      });
    } catch (e) {
      console.error('[telemetry] disabled:', e);
    }
  }
  // Debug aid: one line per drop on Brain › Add, only when started with SHELLIE_DROP_LOG=1.
  ipcMain.on(DROP_LOG_CHANNEL, (e, payload: unknown) => {
    if (trustedSender(e, isMainPage))
      appendDropLog(userData, process.env, payload);
  });
  ipcMain.on(TELEMETRY_CHANNEL, (e, payload: unknown) => {
    if (trustedSender(e, isMainPage))
      forwardRendererTelemetry(payload, telemetry);
  });
  if (migration)
    telemetry.event(
      'migration.miac',
      { tokens: tokenResult, result: migration.failed ? 'failed' : 'ok' },
      { copied: migration.copied.length, ms: migrationMs },
    );
  lap('telemetryMs');
  // The main window starts loading here, hidden, while the stores load below: starting its process and loading its
  // page is the slowest part of a launch (1.7 s of a 2.1 s boot on Windows, median over two weeks of `app.started`),
  // and boot used to begin it last. The page's calls wait in the preload for `boot:ready`; it gets no events and is
  // not `mainWindow` until boot is ready for it.
  let bootIsReady!: () => void;
  const bootReady = new Promise<void>((resolve) => {
    bootIsReady = resolve;
  });
  ipcMain.handle(BOOT_READY_CHANNEL, (e) => {
    if (!trustedSender(e, isMainPage))
      throw new Error('IPC from an untrusted page was rejected');
    return bootReady;
  });
  const windowStart = performance.now();
  const win = createWindow();
  const pageLoaded = new Promise<void>((resolve) =>
    win.webContents.once('did-finish-load', () => {
      timings.loadMs = performance.now() - windowStart;
      resolve();
    }),
  );
  const pagePainted = new Promise<void>((resolve) =>
    win.once('ready-to-show', () => {
      timings.windowMs = performance.now() - windowStart;
      resolve();
    }),
  );
  try {
    reporter.step('Loading tasks');
    const store = new TaskStore(path.join(userData, 'state.json'));
    /** Every dream's worktree, data and hooks: the runner makes them here and the ledger knows them by it. */
    const dreamsDir = path.join(userData, 'dreams');
    const dreamStore = new DreamStore(userData);
    /** What bots did on this computer; loaded when they start, read by the ledger to put a bot's cost on its work item. */
    const botStore = new BotStore(userData);
    /** What the Implementer builds; null while the app builds nothing (`BUILDS_ON`). */
    const buildStore = BUILDS_ON ? new BuildStore(userData) : null;
    let taskServices: TaskServices | null = null;
    /** Secrets at rest (tokens, the cost server key) go through Electron's safeStorage. */
    const secretCrypto = safeCrypto(safeStorage);
    const connections = new ConnectionStore(
      path.join(userData, 'connections.json'),
      secretCrypto,
    );
    const secrets = new SecretStore(
      path.join(userData, 'secrets.json'),
      secretCrypto,
    );
    // The brains load before the ledger's first pass, so their records are attributed to them.
    const brains = new BrainStore(path.join(userData, 'brains.json'));
    const brainHome = new BrainHomeStore(
      path.join(userData, 'brain-home.json'),
      secretCrypto,
    );
    const repoTokens = new RepoTokenStore(
      path.join(userData, 'brain-repo-tokens.json'),
      secretCrypto,
    );
    const githubStore = new GithubSignInStore(
      path.join(userData, 'github-sign-in.json'),
      secretCrypto,
    );
    const confluenceSites = new SiteStore(
      path.join(userData, 'confluence-sites.json'),
      secretCrypto,
    );
    const [loaded, connectionsLoaded, secretsLoaded] = await Promise.all([
      store.load(),
      connections.load(),
      secrets.load(),
      brains.load(),
      brainHome.load(),
      repoTokens.load(),
      githubStore.load(),
      confluenceSites.load(),
    ]);
    // Once per install: installs that already have repositories skip the first-run page and keep their tabs.
    const migrated = migrateOnboarding(
      settings.get(),
      store.state.repos.length,
      new Date().toISOString(),
    );
    if (migrated)
      await settings
        .update(
          (cur) =>
            migrateOnboarding(
              cur,
              store.state.repos.length,
              new Date().toISOString(),
            ) ?? cur,
        )
        .catch((err) => console.error('Onboarding migration failed', err));
    // Once: the global write-time flag moves onto every project, and repo copies of a project's start options go.
    await applyProjectScopeMigration({
      settings,
      connections,
      store,
      log: (msg, err) => console.error(msg, err),
    });
    // A fresh install has seen the version it was installed with: What's new shows only after an update.
    const seen = seenAtBoot(settings.get(), app.getVersion());
    if (seen)
      await settings
        .update((cur) => ({ ...cur, whatsNewSeen: seen }))
        .catch((err) => console.error('Saving whatsNewSeen failed', err));
    const recovered = await recoverInterruptedTasks(store);
    const platform = createPlatform();
    // A brain in a repo on GitHub or another host signs in as found when it was shared or joined.
    // Shellie's own sign-in to GitHub, for a machine with no other; not offered in a build without the app's id.
    const githubClientId =
      process.env.SHELLIE_GITHUB_CLIENT_ID ?? GITHUB_CLIENT_ID;
    const githubCalls = githubApi();
    const githubSignIn = githubClientId
      ? createGithubSignIn({
          flow: new GithubDeviceFlow({
            clientId: githubClientId,
            fetch: (...a) => fetch(...a),
            now: Date.now,
            sleep,
          }),
          store: githubStore,
          api: githubCalls,
          openExternal: openLink,
          broadcast: (state) => broadcast('brain:githubSignIn', state),
          event: (n, p) => telemetry.event(n, p),
        })
      : undefined;
    // Connecting a GitHub project: the same app's device flow with the project scopes; its token is held in
    // memory until the project is saved, and never stored on its own.
    const githubConnect = githubClientId
      ? createConnectSignIn({
          flow: new GithubDeviceFlow({
            clientId: githubClientId,
            fetch: (...a) => fetch(...a),
            now: Date.now,
            sleep,
          }),
          login: (token) => githubCalls.login(token),
          openExternal: openLink,
          broadcast: (state) => broadcast('github:connect:state', state),
        })
      : undefined;
    const repoSignIn: RepoSignInDeps = {
      gh: ghCli(platform),
      tokens: repoTokens,
      ...(githubSignIn ? { github: githubStore } : {}),
    };
    // Fetch and push to Azure Repos sign in with the connection's token, not a credential helper that may not start.
    const authConnections = () => {
      const home = brainHome.get();
      return [
        ...connections.list(),
        ...(home
          ? [
              {
                id: BRAIN_HOME_CONNECTION_ID,
                organizationUrl: home.organizationUrl,
                project: home.project,
              },
            ]
          : []),
      ];
    };
    const authToken = (id: string) =>
      id === BRAIN_HOME_CONNECTION_ID
        ? brainHome.token()
        : connections.token(id);
    const adoAuth = createGitAuth({
      connections: authConnections,
      token: authToken,
      connectionIdFor: (cwd) =>
        connectionIdForBrain(brains.list(), cwd) ??
        connectionIdForPath(store.state, cwd),
    });
    const git = new GitClient(undefined, {
      auth: createBrainGitAuth(repoSignIn, () => brains.list(), adoAuth),
    });
    const repos = new RepoRegistry(store, git);
    // Worktrees made before the rename keep their task file in .miac/; move it in the background.
    void (async () => {
      const pending: { worktreePath: string; repoPath: string }[] = [];
      for (const task of store.state.tasks) {
        for (const w of taskWorkspaces(task)) {
          const repo = store.state.repos.find((r) => r.id === w.repoId);
          if (w.worktreePath && repo)
            pending.push({ worktreePath: w.worktreePath, repoPath: repo.path });
        }
      }
      await migrateTaskFolders(pending, (repoPath) =>
        ensureExcluded(git, repoPath, '.shellie/'),
      );
    })().catch(() => {});
    await pruneDanglingConnectionLinks(repos, connections);
    const username = (() => {
      try {
        return os.userInfo().username;
      } catch {
        return undefined;
      }
    })();
    // Learned at run time: an Azure Repos remote's project and repo can differ from anything stored.
    const learned = new Set<string>();
    sensitive = () =>
      sensitiveValues({
        repos: repos.list(),
        brains: brains.list(),
        tasks: store.state.tasks,
        connections: connections.list(),
        username,
        extra: [
          ...learned,
          ...confluenceSites
            .list()
            .flatMap((c) => [siteName(c.siteUrl), c.email]),
        ],
      });
    lap('tasksMs');
    const usageDir = path.join(userData, 'usage');
    const copilotDirMade = fs.mkdir(path.join(usageDir, 'copilot'), {
      recursive: true,
    });
    // Per-run secret for the attention route, so other local programs cannot raise notifications.
    const attentionToken = randomBytes(24).toString('hex');
    const opencodePlugin = path.join(
      userData,
      'opencode',
      'shellie-attention.js',
    );
    let opencodePluginReady = false;
    const opencodePluginWritten = fs
      .mkdir(path.dirname(opencodePlugin), { recursive: true })
      .then(() => fs.writeFile(opencodePlugin, OPENCODE_PLUGIN_SOURCE))
      .then(() => {
        opencodePluginReady = true;
      })
      .catch((err) =>
        console.error('[attention] could not write the OpenCode plugin', err),
      );
    // `shellie run` for agents: a token per task per launch, and the shim first on agent tabs' PATH.
    // An agent that outlived a restart in an adopted terminal still holds its old token.
    const runs = new RunHub({ held: () => terminals.heldTokens().run });
    const shimDir = path.join(userData, 'bin');
    let shimsReady = false;
    const shimsWritten = writeShims(shimDir)
      .then(() => {
        shimsReady = true;
      })
      .catch((err) =>
        console.error('[secrets] could not write the shellie run shim', err),
      );
    /**
     * OpenCode reads instructions from a file: per task, the start context Claude gets as its system prompt (the
     * task and its `.shellie/task.md`, the `shellie run` line, the brain).
     */
    const opencodeTaskInstructions = (taskId: string, context: string) => {
      try {
        const dir = path.join(userData, 'opencode');
        mkdirSync(dir, { recursive: true });
        const file = path.join(
          dir,
          `shellie-task-${taskId.replace(/[^\w-]/g, '_')}.md`,
        );
        writeFileSync(file, `${context}\n`);
        return file;
      } catch (err) {
        console.error(
          '[terminals] could not write the OpenCode instructions',
          err,
        );
        return undefined;
      }
    };
    const usage = new UsageStore(usageDir, () => priceBook.rates());
    const time = new TimeStore(path.join(usageDir, 'time.json'));
    // usageMs covers both stores and the folders and shims above, none of which needs another: loaded together.
    const [usageLoaded, timeLoaded] = await Promise.all([
      usage.load(),
      time.load(),
      copilotDirMade,
      opencodePluginWritten,
      shimsWritten,
    ]);
    lap('usageMs');
    const ingest = (events: UsageEvent[]) => {
      usage
        .addMany(events)
        .catch((err) => console.error('[usage] could not store records', err));
    };
    const keep = (write: Promise<void>) => {
      const p = write.catch((err: unknown) =>
        console.error('[time] could not store an interval', err),
      );
      timeWrites.add(p);
      void p.finally(() => timeWrites.delete(p));
    };
    // The hours of the agents that run without a tab: bots, builds, dreams and the brain.
    const agentRuns = new AgentRunStore(path.join(usageDir, 'runs'), () =>
      broadcast('ledger:changed', {}),
    );
    void agentRuns
      .load()
      .catch((e: unknown) =>
        console.error('[time] the hours of runs could not be read', e),
      );
    const agents = agentClock({
      run: (cmd, o) => ptyHost.run(cmd, o),
      add: (run) => keep(agentRuns.add(run)),
    });
    closeAgentRuns = agents.close;
    const tracker = new ActivityTracker({
      now: Date.now,
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
      idleLimitSeconds: () => settings.get().idleMinutes * 60,
      onInterval: (taskId, iv) => keep(time.addActive(taskId, iv)),
    });
    // OpenCode has no telemetry: its agent time is estimated from the terminal (output after Enter).
    const agentTimer = new TerminalAgentTimer({
      now: Date.now,
      watch: (terminalId) => {
        for (const t of store.state.tasks)
          if (
            t.terminals.some(
              (d) => d.id === terminalId && d.kind === 'opencode',
            )
          )
            return { taskId: t.id };
        return null;
      },
      onInterval: (taskId, iv) => keep(time.addAgent(taskId, 'opencode', iv)),
    });
    // Codex says itself when it works, waits and is done.
    const codexTimer = new AgentStateTimer({
      now: Date.now,
      watch: (terminalId) => {
        const t = store.state.tasks.find((x) =>
          x.terminals.some((d) => d.id === terminalId && d.kind === 'codex'),
        );
        return t && terminals.isRunning(terminalId) ? { taskId: t.id } : null;
      },
      onInterval: (taskId, iv) => keep(time.addAgent(taskId, 'codex', iv)),
    });
    time.on('changed', (taskId) => broadcast('time:changed', { taskId }));
    /** Brings the main window to the front for a notification click; false when there is no window to show. */
    const focusMain = (): boolean => {
      const w = mainWindow;
      if (!w || w.isDestroyed()) return false;
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
      return true;
    };
    const taskTitle = (t: Task) =>
      t.workItem ? `${t.workItem.id} ${t.workItem.title}` : t.name;
    // Claude Code tabs with a colour-blind or ANSI-only theme start again in the new variant after a scheme change.
    const retheme = new ClaudeRetheme({
      now: Date.now,
      scheme,
      alive: (id) => terminals.isRunning(id),
      // Told once the new process exists (its output comes in a later tick), so the view clears and sizes it.
      restart: (id) =>
        void handlers['terminals:restart'](id).then(
          () => broadcast('terminal:reset', { id }),
          (err) =>
            console.error('[terminals] could not resume Claude Code', err),
        ),
    });
    const tabActivity = new TabActivity(Date.now);
    const attention = new AttentionHub({
      now: Date.now,
      observed: (id, state) => tabActivity.status(id, state),
      write: (id, data) => terminals.write(id, data),
      terminal: (id) => {
        for (const t of store.state.tasks) {
          const def = t.terminals.find((d) => d.id === id);
          if (def)
            return {
              taskId: t.id,
              taskTitle: taskTitle(t),
              label: def.label,
              kind: def.kind,
            };
        }
        const brain = brainTerminals?.ownerOf(id);
        if (brain)
          return {
            taskId: brainTaskId(brain.id),
            taskTitle: brain.name,
            label: brain.terminal?.label ?? brain.name,
            kind: brain.terminal?.kind ?? 'claude',
          };
        return null;
      },
      notifyOnDone: () => settings.get().notifyOnDone,
      show: ({ title, body, onClick }) => {
        try {
          const n = new Notification({ title, body });
          n.on('click', onClick);
          n.show();
          return n;
        } catch (err) {
          console.error('[attention] could not show a notification', err);
          return { close: () => undefined };
        }
      },
      setBadgeCount: (n) => app.setBadgeCount(n),
      changed: (snapshot) => broadcast('attention:changed', snapshot),
      status: (id, state) => {
        retheme.status(id, state);
        codexTimer.status(id, state);
      },
      open: (taskId, terminalId) => {
        if (focusMain()) broadcast('attention:open', { taskId, terminalId });
      },
    });
    const receiver = new UsageReceiver(
      ingest,
      (points) => {
        for (const p of points) keep(time.addClaudeActive(p));
      },
      {
        // Agents in terminals adopted after a restart still hold an earlier launch's token.
        tokens: () =>
          new Set([attentionToken, ...terminals.heldTokens().attention]),
        onSignal: (id, s) => attention.signal(id, s),
      },
      runs,
    );
    const copilot = new CopilotFileTailer(
      path.join(usageDir, 'copilot'),
      ingest,
      (taskId, ivs) => {
        for (const iv of ivs) keep(time.addAgent(taskId, 'copilot-cli', iv));
      },
    );
    const budgetStore = new BudgetStore(
      path.join(usageDir, 'budget.json'),
      () => priceBook.rates(),
    );
    // The cost server's address, key and last `hello` answer; a changed answer moves the budgets.
    const costServer = new CostServerStore(
      path.join(userData, 'cost-server.json'),
      secretCrypto,
      () => {
        void budget.pass().catch(() => undefined);
        broadcast('budget:changed', {});
      },
    );
    await Promise.all([budgetStore.load(), costServer.load()]);
    // With a cost server, its tier for the developer sets each budget's amount and start day.
    const budgetSettings = (v: Vendor) =>
      effectiveBudget(
        settings.get()[BUDGETS[v].settingsKey],
        costServer.budgets?.[v] ?? null,
      );
    // First reads go back to the start of the earliest of the budgets' previous months.
    const budgetSince = Math.min(
      ...VENDORS.map((v) =>
        budgetMonth(
          new Date(),
          budgetSettings(v).monthStartDay,
          -1,
        ).start.getTime(),
      ),
    );
    const companyBudget = (v: Vendor) => Boolean(costServer.budgets?.[v]);
    const codexDir = codexHome(process.env, os.homedir());
    /** What waits for a plan's limit looks again; set once the brains run. */
    let planChanged = () => undefined as void;
    const budget = new BudgetService({
      store: budgetStore,
      claude: new ClaudeTranscriptReader(claudeProjectsDir(), {
        since: budgetSince,
      }),
      openCode: openCodeRemote.reader(openCodeDbPath(), { since: budgetSince }),
      codex: new CodexSessionReader(codexDir, { since: budgetSince }),
      settings: budgetSettings,
      extra: () => budgetRecordsFromUsage(usage.allRecords()),
      inShellie: inShellieFor(
        () => store.state.tasks,
        () =>
          new Set(
            store.state.tasks.flatMap((t) =>
              usage.records(t.id).map((r) => r.sessionId),
            ),
          ),
      ),
      changed: () => broadcast('budget:changed', {}),
      planChanged: (limits) => {
        planChanged();
        telemetry.event('plan.limit', {
          claude: limits.some((l) => l.agent === 'claude'),
          codex: limits.some((l) => l.agent === 'codex'),
        });
      },
      notify: ({ title, body }) => {
        try {
          const n = new Notification({ title, body });
          n.on('click', () => {
            if (focusMain()) broadcast('budget:open', {});
          });
          n.show();
        } catch (err) {
          console.error('[budget] could not show a notification', err);
        }
      },
      telemetry: (vendor, kind) =>
        telemetry.event('budget.alert', { vendor, kind }),
    });
    stopBudget = () => {
      budget.stop();
      // will-quit holds the quit for this write.
      const p = budgetStore.flush().catch((err) => {
        console.warn('[budget] could not save on quit', err);
      });
      timeWrites.add(p);
      void p.finally(() => timeWrites.delete(p));
    };
    // The cost ledger: every AI request priced and attributed to a task, a repo or nothing. Its readers
    // have no `since`, so the first run backfills all the transcripts and OpenCode still have.
    const ledgerStore = new LedgerStore(path.join(usageDir, 'ledger'));
    // Sends the ledger's dirty records to the cost server in the background (nothing without a connection).
    // Its requests are dependencies named by path only: the server's address is the company's.
    const costServerFetch = timedFetch(
      telemetry,
      fetch,
      pathOperation('cost-server'),
    );
    const sender = new CostSender({
      ledger: ledgerStore,
      server: costServer,
      status: (st) => broadcast('costServer:changed', st),
      notice: (message) => broadcast('notice', { level: 'warn', message }),
      telemetry: (event, props) => telemetry.event(event, props),
      send: (c, records) => sendRecords(c, records, costServerFetch),
      hello: (c) => hello(c, costServerFetch),
    });
    // One reader of the GitHub remotes for the app (each read once a run): the trackers, the handlers, the ledger.
    const githubReposOf = createGithubReposOf({
      repos: () => store.state.repos,
      connection: (id) => connections.list().find((c) => c.id === id),
      remoteUrl: (p) => git.remoteUrl(p, 'origin'),
    });
    // A task's record is attributed once, when it is written: the ledger's first pass waits for the GitHub names,
    // so a record names its repository as GitHub does, not by Shellie's folder name.
    const githubNamesRead = Promise.all(
      connections
        .list()
        .filter((c) => c.provider === 'github')
        .map((c) => githubReposOf(c.id).catch(() => [])),
    );
    const ledger = new LedgerService({
      contextReady: () => githubNamesRead,
      store: ledgerStore,
      claude: new ClaudeTranscriptReader(claudeProjectsDir()),
      openCode: openCodeRemote.reader(openCodeDbPath()),
      codex: new CodexSessionReader(codexDir),
      usageRecords: () => usage.allRecords(),
      context: () =>
        attributionContext(
          store.state.tasks,
          store.state.repos,
          connections.list(),
          (id) =>
            usage
              .records(id)
              .filter((r) => r.tool === 'claude-code')
              .map((r) => r.sessionId),
          brains.list().map((b) => ({
            id: b.id,
            organization:
              connections.list().find((c) => c.id === b.connectionId)
                ?.organizationUrl ?? '',
            project: b.project,
            path: b.path,
          })),
          // Dream worktrees: their usage is a dream's, never a task's or a brain's.
          dreamsDir,
          // A bot's run folder: its usage is the bot's, on its work item, and stays on this computer.
          botRunsFor(botStore, userData),
        ),
      isBillable: (taskId, sessionId) => usage.isBillable(taskId, sessionId),
      billableVersion: () => usage.billableVersion(),
      // The email saved in Settings › Cost server; null when not connected.
      developer: () => costServer.get()?.email ?? null,
      version: app.getVersion(),
      toUsage: ingest,
      changed: () => {
        sender.kick();
        broadcast('ledger:changed', {});
      },
      telemetry: (event, props) => telemetry.event(event, props),
    });
    stopLedger = () => {
      ledger.stop();
      sender.stop();
      // will-quit holds the quit for this write.
      const p = ledgerStore.flushSent().catch((err) => {
        console.warn('[ledger] could not save sent marks on quit', err);
      });
      timeWrites.add(p);
      void p.finally(() => timeWrites.delete(p));
    };
    // Brains: headless skill runs per brain, the brain's Claude terminal, and the daily refresh and weekly digest.
    const brainEnv = (id: string) =>
      telemetryEnv(
        brainTaskId(id),
        settings.get().receiverPort,
        usageDir,
        'brain',
      );
    // OpenCode's sessions: a brain terminal's, a task's, a dream's and a bot's.
    const openCodeSessions = new OpenCodeReader(openCodeDbPath());
    // The same, read in the worker: whoever can wait asks here.
    const openCodeLater = openCodeRemote.reader(
      openCodeDbPath(),
      {},
      openCodeSessions,
    );
    /** The project's brain on this computer that a dream may use; an archived or newer one is none. */
    const projectBrain = (connectionId: string | null) => {
      const b = taskBrainOf(brains, connectionId, null, (id) =>
        connectionProject(connections, id),
      );
      // An archived brain is no project's; a newer shared brain waits for an update of Shellie.
      return b && !shellieOutdated(b) ? b : null;
    };
    /** What a project dreams with: its brain's agent, model and daily limit. */
    const dreamsWith = (connectionId: string): DreamsWith | null => {
      const b = projectBrain(connectionId);
      return (
        b && {
          brainId: b.id,
          brainName: b.name,
          model: brainModelString(b.options),
          limit: brainLimitOf(b.options),
        }
      );
    };
    // A used-up monthly budget, or today's share of it, stops what nobody asked for.
    const brake = createBrake({
      view: (v) => budget.view(v, 0),
      company: companyBudget,
      settings: {
        get: () => settings.get(),
        save: (budgetGoOn) => settings.update((c) => ({ ...c, budgetGoOn })),
      },
    });
    const budgetStops = (model: string | null) => {
      const stop = brake.stops(vendorOfModel(model));
      // A plan's own limit holds whatever the budget has left, and whatever a person let go on.
      return stop !== 'month' && planLimitOfModel(budget.limits(), model)
        ? 'plan'
        : stop;
    };
    // The brain's day with its projects' dreams in it, one for `dream:get`, the scheduler and the runner.
    const dreamLimit = limitChecks({
      reader: openCodeLater,
      readerNow: openCodeSessions,
      dreamsWith,
      projectsOf: (id) =>
        connections
          .list()
          .map((c) => c.id)
          .filter((c) => projectBrain(c)?.id === id),
      brainUsed: (id, at) => {
        const used = ledgerToday(ledgerStore.values(), id, new Date(at));
        return {
          tokens: used.tokens,
          eur: used.unpriced ? null : used.costEur,
        };
      },
      reported: (project, day) => dreamStore.reportedOn(project, day),
      now: Date.now,
    });
    // What a Claude Code run of a dream used: counted while it runs, and kept once it ended.
    const dreamUsed: DreamCallDeps['onUsed'] = (project, used, done) => {
      dreamLimit.using(project, done ? null : used);
      if (done)
        void dreamStore
          .addReported(project, dayKey(new Date()), used)
          .catch((e: unknown) =>
            console.error('[dreams] what a run used was not kept', e),
          );
    };
    // What the brain used today: its own runs, and the dreams of the projects it is the brain of. One limit holds both.
    const brainToday = (id: string, dreamt = dreamLimit.dreamsToday(id)) => {
      const own = ledgerToday(ledgerStore.values(), id);
      own.tokens += dreamt.tokens;
      own.costEur += dreamt.eur ?? 0;
      if (dreamt.eur === null) own.unpriced = true;
      return own;
    };
    /** The same in the unit of the brain's daily limit. */
    const brainUsedToday = (id: string) => {
      const { tokens, costEur, unpriced } = brainToday(id);
      return usedOf(brainLimitOf(brainOf(id).options), {
        tokens,
        eur: unpriced ? null : costEur,
      });
    };
    const brainOf = (id: string): Brain => {
      const b = brains.get(id);
      if (!b) throw new Error(`Unknown brain ${id}`);
      return b;
    };
    const brainJobEvents = jobTelemetry((name, props) =>
      telemetry.event(name, props),
    );
    const runnerEvents = jobEvents({ send, filesChanged: brainFilesChanged });
    // Pictures jobs' prompts, the job after a capture, and the one-time pass over earlier sources.
    const pictureHooks = createPictureHooks({
      brains,
      runner: () => brainRunner,
      git,
      rasterize: createRasterizer({
        platform,
        run: (cmd, o) => ptyHost.run(cmd, o),
      }),
    });
    // The first arrangement of the book: a background sync with the `book` argument, counted when it ends.
    const bookHooks = createBookHooks({ brains, runner: () => brainRunner });
    // Settles: the decision as the job's prompt, its record marked when the job ends, lost ones queued at launch.
    const settleHooks = createSettleHooks({
      brainDir: (id) => brains.get(id)?.path ?? null,
      brains: () => brains.list(),
      update: (dir, change, message) =>
        saveConflicts(git, dir, change, message),
      runner: () => brainRunner,
      changed: (brainId) => broadcast('brain:changed', { brainId }),
      installId: () => getInstallId(userData),
    });
    // Tidies: the fixable findings as the job's prompt, a run counted for those it left, and the pass that queues one.
    const tidyHooks = createTidyHooks({
      brains,
      runner: () => brainRunner,
      findings: (b) => ownFindings(b.path),
      update: (dir, change) => saveTidy(git, dir, change),
      changed: (brainId) => broadcast('brain:changed', { brainId }),
    });
    // Long reads: the write job's prompt and record, and the automatic write when the brain has it on.
    const readsHooks = createReadsHooks({
      brains,
      runner: () => brainRunner,
      git,
      usedToday: brainUsedToday,
      readUsed: dreamLimit.dreamsTodayLater,
    });
    // The brain's run log, in Shellie's data folder (never the brain's, so it makes no commit).
    const runLog = new RunLog({ dir: path.join(userData, 'brain-runs') });
    // A run of a brain no longer in the store is dropped: a deleted brain's log does not come back.
    const brainRuns = createRunRecorder({
      log: runLog,
      known: (id) => brains.get(id) !== undefined,
    });
    // Whose machine this is: a shared brain's automatic work runs on its keeper's.
    const installIdHere = await getInstallId(userData);
    // Ontology jobs: the tree noted before a run, the checks and the commit after it, and the pass that queues
    // a proposal or the next back-fill batch.
    const ontologyHooks = createOntologyHooks({
      git,
      brainDir: (id) => brainOf(id).path,
    });
    // "Work out how these repositories relate": its one file checked and committed, anything else put back.
    const relateHooks = createRelateHooks({
      git,
      brainDir: (id) => brainOf(id).path,
    });
    // Connecting pages to the parts: each batch's answer checked, its links written and committed by Shellie.
    const linkHooks = createLinkHooks({
      git,
      brainDir: (id) => brainOf(id).path,
      runner: () => brainRunner,
      changed: (brainId) => broadcast('brain:changed', { brainId }),
    });
    // Ways of working: a piece of work's sessions read, the answer checked, its ways kept or put aside for a look.
    const waysQueue = new WaysQueue(path.join(userData, 'ways.json'));
    // What that same read says the work taught, until a person says yes or no.
    const lessonStore = new LessonStore(path.join(userData, 'lessons.json'));
    const workTurns = workTurnsOf({
      claudeFile: (id) => findClaudeSessionFile(id),
      opencode: (ids) =>
        openCodeRemote.reader(openCodeDbPath()).sessionWork(ids),
    });
    const buildOf = (id: string) => buildStore?.get(id) ?? undefined;
    const taskOf = (id: string) => store.state.tasks.find((t) => t.id === id);
    /** The id of the connection a task's pull request is asked through; null when it is no longer there. */
    const pullConnection = (task: Task, pull: PullRequestRef) => {
      // One that only the build knows is asked through the task's connection.
      const at = taskWorkspaces(task).find(
        ({ pullRequest: p }) =>
          p?.id === pull.id && p.repositoryId === pull.repositoryId,
      );
      return pullConnectionId(task, at?.repoId, repos.list()) ?? null;
    };
    /** The pull requests of the tracker a task's pull request is in, and its repository there. */
    const pullsAt = (task: Task, pull: PullRequestRef) => {
      const id = pullConnection(task, pull);
      if (!id) throw new Error('its project is no longer connected');
      return {
        pulls: trackers.tracker(id).pulls,
        repo: { place: pull.project, name: pull.repo },
      };
    };
    /** The stored secrets of these repositories; null when there are none. */
    const matcherOf = (repoIds: string[]) => {
      const stored = LeakMatcher.from(secrets.allValues(repoIds));
      return stored.empty ? null : stored;
    };
    /** The connection of the task's work item, and the item's number; null without either. */
    const itemOf = (task: Task) => {
      const id = workItemNumber(task.workItem?.id);
      const conn = connections.find(taskConnectionId(task, repos.list()));
      return conn && id !== null ? { conn, id } : null;
    };
    /** What the work of a task cost, once it ended (`createEndsPass`). */
    const workFigures = () =>
      createFigures({
        records: async () => {
          // The last requests of the work may not be in yet; a pass reads only what is new.
          await ledger.pass();
          await ledger.ready();
          return ledgerStore.values();
        },
        item: (task) => {
          const item = itemOf(task);
          if (!item) return null;
          const repoName = homeRepoName(task, repos.list());
          return {
            ...ledgerItem(item.conn, task, repoName),
            workItemId: item.id,
          };
        },
        tags: async (task) => {
          const item = itemOf(task);
          if (!item) return null;
          const { conn, id } = item;
          const place = task.workItem?.project || conn.project;
          const { items } = trackers.tracker(conn.id);
          const repo = conn.provider === 'github' ? place : null;
          return (await items.forBot(place, id, repo))?.tags ?? null;
        },
      });
    const wayEnds = createUseEnds({
      git,
      brain: (id) => brains.get(id),
      installId: async () => installIdHere,
      now: () => new Date(),
      changed: (brainId) => broadcast('brain:changed', { brainId }),
      event: (name, props) => telemetry.event(name, props),
    });
    /** Puts in what was learned about ways and needs no yes; what cannot go in now has its turn after the next pass. */
    const settleWays = (id: string): void => {
      handlers['brain:ways:settle'](id).catch((e: unknown) =>
        console.error('[brain] ways did not go in', errorMessage(e)),
      );
    };
    const waysHooks = createWaysHooks({
      git,
      brainDir: (id) => brainOf(id).path,
      runner: () => brainRunner,
      queue: waysQueue,
      turns: (w) => workTurns(w.sessions),
      itemText: async (w) => {
        const task = w.taskId === undefined ? undefined : taskOf(w.taskId);
        if (!task) return null;
        if (!task.workItem) return '';
        // It goes with its worktree.
        const brief = await fs
          .readFile(taskFileOf(task), 'utf8')
          .catch(() => '');
        return itemPartOf(brief) || null;
      },
      matcher: matcherOf,
      usesReady: (id) => {
        const b = brains.get(id);
        return !!b && usesReady(b);
      },
      signalsReady: wayEnds.isSignals,
      ownReady: (id) => {
        const b = brains.get(id);
        return !!b && ownReady(b);
      },
      momentsReady: (id) => {
        const b = brains.get(id);
        return !!b && momentsReady(b);
      },
      findings: (id) => {
        const b = brains.get(id);
        if (!b || !findingsReady(b)) return { findings: [], repoIds: [] };
        const isIts = (connectionId: string) =>
          projectBrain(connectionId)?.id === id;
        return {
          findings: findingsOf(
            buildStore?.ofAllProjects() ?? [],
            (build) => {
              if (!isIts(build.project)) return null;
              const task =
                build.taskId === null ? undefined : taskOf(build.taskId);
              if (task) return workKey(task);
              const { repo, itemId, type, title, url } = build.item;
              return workKey({
                workItem: {
                  id: String(itemId),
                  type,
                  title,
                  url,
                  project:
                    repo ?? connectionProject(connections, build.project),
                },
                branch: '',
                slug: '',
              });
            },
            new Date(),
          ),
          repoIds: repos
            .list()
            .flatMap((r) =>
              r.connectionId && isIts(r.connectionId) ? r.id : [],
            ),
        };
      },
      rules: async (id, repoIds) => {
        const b = brains.get(id);
        if (!b || !rulesReady(b)) return [];
        return rulesOfAll(
          git,
          repos
            .list()
            .filter((r) =>
              repoIds
                ? repoIds.includes(r.id)
                : r.connectionId && projectBrain(r.connectionId)?.id === id,
            ),
          (r) => configBase(r.path),
        );
      },
      lessons: {
        store: lessonStore,
        ask: async (w) => {
          const b = brains.get(w.brainId);
          if (!b || !lessonsReady(b)) return null;
          const worked = store.state.repos.filter((r) =>
            w.repoIds.includes(r.id),
          );
          return lessonsAsk(
            b.path,
            await Promise.all(
              worked.map(async (r) => ({
                name: r.name,
                remoteUrl: await git
                  .remoteUrl(r.path, 'origin')
                  .catch(() => null),
              })),
            ),
          );
        },
      },
      comments: workComments({
        task: taskOf,
        build: buildOf,
        reviewed: async (task, pull, opts) => {
          const { pulls, repo } = pullsAt(task, pull);
          return pulls.reviewed(repo, pull, opts);
        },
      }),
      canReview: wayEnds.canReview,
      knows: (id) => brains.get(id) !== undefined,
      reflectedAt: (id, at) =>
        brains.patch(id, { lastReflectAt: at.toISOString() }),
      event: (...e) => telemetry.event(...e),
      installId: async () => installIdHere,
      changed: (brainId) => {
        broadcast('brain:changed', { brainId });
        settleWays(brainId);
      },
      byItself: (id) => brains.get(id)?.options.waysByItself ?? false,
      canRun: (id) => {
        const b = brains.get(id);
        return !!b && !b.archived && waysReady(b);
      },
    });
    // What changed about the ways this week, in the weekly digest.
    const waysDigestHook = createWaysDigestHook({
      brain: (id) => brains.get(id),
      now: () => new Date(),
    });
    // Who decided, from a mail: a done capture of a mail has its closing line kept in brain/mail-decisions.json.
    const mailDecisionsHooks = createMailDecisionsHooks({
      git,
      brainDir: (id) => brains.get(id)?.path ?? null,
      changed: (brainId) => broadcast('brain:changed', { brainId }),
    });
    const ontologyPass = createOntologyPass({
      brains,
      runner: () => brainRunner,
      git,
      automatic: (id) => {
        const b = brains.get(id);
        return !!b && isAutomatic(b, installIdHere);
      },
    });
    /** Commits what a job or a person changed; in a Teams folder the index goes with changed pages only. */
    const commitOutput = async (id: string, message: string) => {
      const b = brainOf(id);
      await commitJobOutput(git, b.path, message, b.name, {
        onlyForPages: isFolderHome(b.sharing),
      });
    };
    // A folder brain's scratch files, outside the brain and the Teams folder: the syncer, share and join use the same.
    const brainWorkDir = (id: string) => path.join(userData, 'brain-work', id);
    // One for the app: it knows which reads of a Teams folder's marker still wait for OneDrive.
    const brainMarkers = new MarkerReads();
    // Shared brains, through git or a Teams folder: synced before each job, every few minutes and after each commit.
    const brainSyncing = createBrainSyncing({
      brains,
      git,
      runner: () => brainRunner,
      changed: (brainId) => broadcast('brain:changed', { brainId }),
      commitOutsideEdits: (id) => commitOutput(id, OUTSIDE_EDIT_MESSAGE),
      installId: installIdHere,
      signInEnded: (brain) =>
        signInEnded({ store: githubStore, api: githubCalls }, brain),
      event: (name, props) => telemetry.event(name, props),
      runs: brainRuns,
      oneDrive: async () => ({ running: await platform.oneDriveRunning() }),
      synced: syncedBy(() => platform.oneDrive()),
      markers: brainMarkers,
      workDir: brainWorkDir,
      // The name a share or join gave its commits.
      personName: (id) =>
        connections.list().find((c) => c.id === brains.get(id)?.connectionId)
          ?.user ?? 'Shellie',
    });
    // What a job and a question from a task share: how the brain's agent is run, and when it may not be.
    const brainRunDeps = {
      platform,
      run: agents.run,
      env: (id) => brainJobEnv(id, brainEnv(id)),
      usedToday: brainUsedToday,
      readUsed: dreamLimit.dreamsTodayLater,
      cap: (id) => brainLimitOf(brainOf(id).options).perDay,
      brainDir: (id) => brainOf(id).path,
      model: (id, work) => {
        const b = brains.get(id);
        return b ? claudeWorkModel(b.options, work) : 'sonnet';
      },
      agent: (id) => brains.get(id)?.options.agent ?? 'claude',
      opencodeModel: (id, work) => {
        const b = brains.get(id);
        return b ? opencodeWorkModel(b.options, work) : null;
      },
      // A brain that is gone is ready: its job fails on the folder, as before. Skills newer than this Shellie (a
      // colleague's update, or an older Shellie installed again) stop the jobs.
      ready: (id) => {
        const b = brains.get(id);
        return !b || (!shellieOutdated(b) && agentReady(b));
      },
    } satisfies BrainRunDeps;
    // The phone reading site: this install's account on a reader server, and the push that keeps it up to date.
    // Its file is read while the kept questions are (awaited below, where it was needed).
    const readerStore = new ReaderStore(
      path.join(userData, 'reader.json'),
      secretCrypto,
    );
    const readerLoaded = readerStore.load();
    // Handled where it is awaited; this only stops a failure meanwhile counting as unhandled.
    readerLoaded.catch(() => undefined);
    // What was asked of the brains, kept over a restart; a file that cannot be read starts empty (kept aside).
    const askThreads = new AskThreadStore(
      path.join(userData, 'brain-asks.json'),
      () => brains.list().map((b) => b.id),
    );
    await askThreads
      .load()
      .catch((e: unknown) =>
        console.error('[brain] the kept questions could not be read', e),
      );
    const brainAsks = new BrainAsks({
      ...brainRunDeps,
      progress: (owner, p) =>
        broadcast('ask:progress', { key: brainAskKey(owner), ...p }),
      now: () => Date.now(),
      heldReason: (id) => {
        const b = brains.get(id);
        return b && shellieOutdated(b)
          ? newerShellieWords(b)
          : "The brain's skills are out of date. Update them on the brain's page first.";
      },
      costOf: (id, _sessionId, since) =>
        brainCostSince(ledgerStore.values(), id, since),
      snapshot: async (dir) =>
        `${await git.run(dir, ['rev-parse', 'HEAD'])}\n${await git.run(dir, ['status', '--porcelain'])}`,
      runs: brainRuns,
    });
    const brainRunner = new BrainJobRunner({
      ...brainRunDeps,
      asleep: (id) => brains.get(id)?.archived ?? true,
      budgetStops: (id, work) => {
        const b = brains.get(id);
        return b ? budgetStops(workModel(b.options, work)) : null;
      },
      outOfUsage: () => budget.passNow(),
      second: (id, work) => {
        const b = brains.get(id);
        return b ? secondOf(b, work, budgetStops, botModelPriced) : null;
      },
      discard: async (id) => {
        await ontologyHooks.discard(id);
        await relateHooks.discard(id);
        await linkHooks.discard(id);
        await discardJobOutput(git, brainOf(id).path);
      },
      progress: (_brainId, jobId, p) =>
        broadcast('ask:progress', { key: brainJobKey(jobId), ...p }),
      commit: async (id, message, job) => {
        // A mail capture's decisions line is Shellie's, never shown: out of the result before it is first sent.
        mailDecisionsHooks.take(job);
        // Its own checks and its own files: never the runner's output paths.
        if (job.kind === 'relate') return relateHooks.commit(job, message);
        if (job.kind === 'link') return linkHooks.commit(job, message);
        if (job.kind === 'ways') return waysHooks.commit(job);
        // Only a relate pass's answer becomes the suggestions file: any other job's change to it is put back.
        if (job.kind === 'ontology') {
          await putBackSuggestions(git, brainOf(id).path);
          return ontologyHooks.commit(job, message);
        }
        // Shellie's own pages and module and the ways of working are a person's: a run that touched one is refused,
        // what it wrote put back.
        await refuseShellieEdits(git, brainOf(id).path);
        // Before the commit, so what a long read was written from is part of it.
        await readsHooks.stamp(job);
        await commitOutput(id, message);
      },
      beforeJob: async (id) => {
        await commitOutput(id, OUTSIDE_EDIT_MESSAGE);
        // After the outside edits are committed, so the merge runs on a clean tree; the job runs on the server's latest.
        await brainSyncing.beforeJob(id);
      },
      // Each hook answers for its own kind only (undefined for the others): the first answer is the job's.
      promptFor: async (j) => {
        for (const h of [
          settleHooks,
          readsHooks,
          tidyHooks,
          ontologyHooks,
          relateHooks,
          linkHooks,
          waysHooks,
          waysDigestHook,
          pictureHooks,
        ]) {
          const p = await h.promptFor(j);
          if (p !== undefined) return p;
        }
        return undefined;
      },
      // A relate job runs with its own rights (reading only), a link or a ways job with its own (no tools at all).
      rights: (j) =>
        relateHooks.rights(j) ?? linkHooks.rights(j) ?? waysHooks.rights(j),
      // A tidy, an ontology, a relate or a link job runs unattended, and what it changes can be taken back.
      unattended: (j) =>
        j.kind === 'tidy' ||
        j.kind === 'ontology' ||
        j.kind === 'relate' ||
        j.kind === 'link',
      afterJob: (j) => {
        // First, whatever the other hooks do.
        brainSyncing.jobEnded(j);
        brainRuns.job(j);
        pictureHooks.afterJob(j);
        bookHooks.afterJob(j);
        readsHooks.afterJob(j);
        void settleHooks
          .afterJob(j)
          .catch((err) => console.error('[brain] settle record', err));
        void tidyHooks
          .afterJob(j)
          .catch((err) => console.error('[brain] tidy record', err));
        void mailDecisionsHooks.afterJob(j);
        ontologyHooks.afterJob(j);
        const relateEvent = relateHooks.afterJob(j);
        if (relateEvent) telemetry.event('brain.project', relateEvent);
        const linkEvent = linkHooks.afterJob(j);
        if (linkEvent) telemetry.event('brain.links', linkEvent);
        waysHooks.afterJob(j);
        const ontologyEvent = ontologyJobProps(j);
        if (ontologyEvent) telemetry.event('brain.ontology', ontologyEvent);
        void ontologyPass
          .afterJob(j)
          .catch((err) => console.error('[brain] ontology record', err));
        runnerEvents.ended(j);
      },
      waited: (j) => brainRuns.waited(j),
      // A finished job failed by the shared-brain sync (it clashed too often): its run ends failed.
      failedAfter: (j) => brainRuns.job(j),
      onChange: (brainId, jobs) => {
        brainJobEvents(jobs);
        runnerEvents.changed(brainId);
      },
    });
    planChanged = () => brainRunner.roomChanged();
    // The reader's requests are not recorded as dependencies (a first push is hundreds of them, and a missing item
    // is an ordinary answer); `reader.push` and `reader.connect` say how it went.
    await readerLoaded;
    const readerSync = new ReaderSync({
      store: readerStore,
      brains: () => brains.list(),
      status: (st) => broadcast('reader:changed', st),
      marksChanged: (brainId) => broadcast('reader:marksChanged', { brainId }),
      telemetry: (event, props) => telemetry.event(event, props),
      files: (brain) => readingFiles(brain),
    });
    readerBrainChanged = () => readerSync.brainChanged();
    // The scheduler starts with the window; the runner stops on quit either way.
    let stopBrainScheduler = () => {};
    let stopWayEnds = () => {};
    stopBrains = () => {
      stopBrainScheduler();
      stopWayEnds();
      brainSyncing.stop();
      brainRunner.stop();
    };
    /** The settings file Claude Code tabs start with (the theme, and a tab's deny rules); null when it could not be written. */
    /**
     * Whether the installed Claude Code knows `--plugin-dir` (the brain agent of a task's tab), read from its own
     * help once, a few seconds after the start and in the helper process. Until it says yes, tabs start without it.
     */
    let claudeKnowsPluginDir = false;
    setTimeout(() => {
      ptyHost
        .run(platform.claudeCommand(null, ['--help']), {
          cwd: userData,
          input: '',
          timeoutMs: 30_000,
        })
        .then((help) => {
          claudeKnowsPluginDir = help.includes('--plugin-dir');
        })
        .catch(() => undefined);
    }, 5_000);
    const claudeSettings = (
      o: Omit<Parameters<typeof claudeSettingsFile>[1], 'theme'> = {},
    ): string | null => {
      try {
        return claudeSettingsFile(path.join(userData, 'claude'), {
          theme: claudeThemeFor(readClaudeTheme(), scheme()),
          ...o,
        });
      } catch (e) {
        console.error('[terminals] could not write the Claude theme file', e);
        return null;
      }
    };
    /** The attention route for agent tabs and the brain terminal; the port is read at each spawn. */
    const attentionEnv = (): Record<string, string> => ({
      SHELLIE_ATTENTION_URL: `http://127.0.0.1:${settings.get().receiverPort}/v1/attention`,
      SHELLIE_ATTENTION_TOKEN: attentionToken,
    });
    brainTerminals = createBrainTerminals({
      brains,
      terminals,
      platform,
      env: (id) => ({ ...brainEnv(id), COLORFGBG: colorFgBg(scheme()) }),
      themeFile: () => claudeSettings(),
      sessionExists: claudeSessionExists,
      // Never a job's session: the runner's jobs and the captured sources' sessions are left out.
      opencodeSession: (brain, since) =>
        openCodeSessions.terminalSession(
          folderPaths(brain.path),
          since,
          new Set([
            ...brainRunner
              .jobs(brain.id)
              .flatMap((j) => (j.sessionId ? [j.sessionId] : [])),
            ...capturedSessionIds(brain.path),
          ]),
        ),
      opencodeSessionExists: (id) => openCodeSessions.sessionExists(id),
      opencodeAttention: () => ({
        env: attentionEnv(),
        plugin: opencodePluginReady ? opencodePlugin : null,
      }),
    });
    protocol.handle(VIEW_SCHEME, (req) => serveView(htmlViews, req.url));
    // Agent tabs that stop right after starting (a missing CLI, an invalid OpenCode config) say why (#109).
    const terminalFailures = new TerminalFailures({
      buffer: (id) => terminals.buffer(id) ?? '',
      runMs: (id) => terminals.runMs(id),
      kindOf: (id) => {
        for (const t of store.state.tasks)
          for (const d of t.terminals) if (d.id === id) return d.kind;
        return brainTerminals?.ownerOf(id)?.terminal?.kind;
      },
      // Read at each call: telemetry is replaced once its client is set up.
      telemetry: {
        event: (...a) => telemetry.event(...a),
        exception: (...a) => telemetry.exception(...a),
      },
    });
    /** What the limits are of: the brains here, and the projects with their bots. */
    const limitFacts = () => {
      const projects = connections.list();
      return {
        installId: installIdHere,
        projects,
        bots: settings.get().bots,
        brains: brains
          .list()
          .filter((b) => !b.archived)
          .map((b) => ({
            id: b.id,
            name: b.name,
            models: [
              ...brainModels(b.options),
              ...(b.options.secondModel ? [b.options.secondModel] : []),
            ],
            limit: brainLimitOf(b.options),
            projects: projects.filter((p) => projectBrain(p.id)?.id === b.id),
          })),
        pagesOf: async (id: string) => {
          const b = projectBrain(id);
          return b ? (await readBotPages(git, b.path)).bots : [];
        },
      };
    };
    const buildRequests = () =>
      buildOfRecords({
        tasks: store.state.tasks,
        builds: buildStore?.ofAllProjects() ?? [],
        runs: agentRuns.all(),
        ...ledger.lookup(),
      });
    const unattended = createUnattended({
      budget,
      brake,
      company: companyBudget,
      records: () => ledgerStore.values(),
      bots: () => settings.get().bots,
      buildOf: buildRequests,
      limits: (of) => dailyLimits({ ...limitFacts(), buildOf: of }),
    });
    const limits = async () => {
      const day = dayKey(new Date());
      const buildOf = buildRequests();
      return limitRows({
        limits: await dailyLimits({ ...limitFacts(), buildOf }, { all: true }),
        used: {
          brain: async (id) => {
            const { tokens, costEur, unpriced } = brainToday(
              id,
              await dreamLimit.dreamsTodayLater(id),
            );
            return { tokens, eur: unpriced ? null : costEur };
          },
          bots: botUse.usage,
          bot: (project, bot) => botStore.usedBy(project, bot, day),
          builds: (project, bot) =>
            buildStore?.usedToday(bot, project) ?? { tokens: 0, eur: 0 },
          computer: botUse.computerUsage,
        },
        priced: botModelPriced,
        buildOf,
        records: () => ledgerStore.values(),
        now: Date.now(),
      });
    };
    // OpenCode's model list for dreams, one for the scheduler and `dream:get` (which never asks), fed also by
    // `agents:opencodeModels`: `opencode models` runs at most every 10 minutes, a failed ask kept as long.
    const dreamModels = opencodeModelList({
      ask: () => opencodeModels(platform, runProbe),
      now: Date.now,
    });
    // The brain a repo's dream may update, for the runner and the setup screen alike.
    const dreamBrainOf = (repoId: string) => {
      const connectionId =
        repos.list().find((r) => r.id === repoId)?.connectionId ?? null;
      const b = projectBrain(connectionId);
      return b && { id: b.id, dir: b.path, name: b.name };
    };
    // Dreams' IPC: reads answer at once; changes to the dream store wait for the scheduler (the store loads with it).
    const dreamApi = createDreamHandlers({
      brainOf: dreamBrainOf,
      runs: brainRuns,
      settings,
      store: dreamStore,
      scheduler: () => dreams,
      repos: () => repos.list(),
      projects: () => connections.list().map((c) => c.id),
      git,
      platform,
      run: agents.run,
      sessionModels: openCodeLater.sessionModels,
      models: dreamModels,
      dreamsWith,
      onUsed: dreamUsed,
      usage: dreamLimit.usage,
      dreamsDir,
      broadcast: () => broadcast('dream:changed', {}),
      brains,
      // As after a job: a shared brain sends by itself once its git writes are quiet (`onBrainGitIdle` above); new
      // pages get the book's first arrangement when it is due.
      afterBrainCommit: (brainId) => {
        void bookHooks
          .bookPass(brainId)
          .catch((e: unknown) =>
            console.error('[brain] book pass after a dream failed', e),
          );
        broadcast('brain:changed', { brainId });
      },
      progress: (repoId, p) =>
        broadcast('ask:progress', { key: dreamAskKey(repoId), ...p }),
      askEnded: (e) => broadcast('ask:ended', e),
      event: (name, props) => telemetry.event(name, props),
    });
    // One registry for the app and its bots: saving or removing a connection drops its client for both. With a
    // registry of their own the bots kept asking the organization a connection pointed at before it was saved.
    const trackers = new TrackerRegistry(
      connections,
      timedFetch(telemetry),
      async (id) => (await githubReposOf(id)).map((r) => r.name),
      { git, dir: path.join(userData, 'github-wikis') },
    );
    const botTrackers = trackers;
    // The project's team members, for the failed-build bots: read at most once an hour, shared by looks and tries.
    const botMemberCache = memberCache(Date.now);
    const botTeamMembers = (connectionId: string) =>
      botMemberCache(connectionId, async () => {
        const conn = connections.list().find((c) => c.id === connectionId);
        if (!conn) throw new Error('The project is not in Shellie any more');
        return botTrackers.tracker(connectionId).repos.memberIds(conn.project);
      });
    const botUse = botLimit({
      reader: openCodeLater,
      limit: (project) => botsOf(settings.get().bots, project).limit,
      // What Claude Code runs reported themselves: without it the page showed none of their use.
      reported: (project, day) => botStore.reportedOn(project, day),
      computer: {
        projects: () => Object.keys(settings.get().bots.projects),
        limit: () => computerLimitOf(settings.get().bots),
      },
      now: Date.now,
    });
    const botUsage = botUse.usage;
    /** One real call of an agent's model, for a bot's or a brain's choice. */
    const testAgentModel = (model: string, project: string) => {
      const claude = claudeModelOf(model);
      return claude
        ? testClaudeBot(
            { platform, run: agents.run },
            claude,
            path.join(botsDirOf(userData), project, 'test'),
          )
        : dreamApi.testModel(model, project);
    };
    /** The same for a task's agent; one test at a time per agent folder. */
    const testTaskModel = (agent: AgentId, model: string) => {
      const folder = path.join(userData, 'model-test', agent);
      switch (agent) {
        case 'claude':
          return testClaudeBot({ platform, run: agents.run }, model, folder);
        case 'opencode':
          return dreamApi.testModel(model, 'tasks');
        case 'codex':
          return testCodexModel({ platform, run: agents.run }, model, folder);
        case 'copilot':
          return Promise.resolve({
            message: 'GitHub Copilot CLI picks its model itself',
          });
      }
    };
    const botApi = createBotHandlers({
      store: botStore,
      ...(buildStore ? { builds: buildStore } : {}),
      tasks: () => store.state.tasks,
      repos: () => repos.list(),
      folders: () => [
        { path: userData, as: 'Shellie’s folder' },
        { path: app.getPath('home'), as: '~' },
      ],
      sessionExists: (agent, id) =>
        agent === 'opencode'
          ? openCodeSessions.sessionExists(id) === true
          : claudeSessionExists(id),
      openClaude: async (taskId, session) => {
        if (!taskServices) throw new Error(BOT_REFUSALS.notStarted);
        return taskServices.openClaude(taskId, session);
      },
      openOpencode: async (taskId, session, model) => {
        if (!taskServices) throw new Error(BOT_REFUSALS.notStarted);
        return taskServices.openOpencode(taskId, session, model);
      },
      closeAgentTab: async (taskId, session, also) => {
        if (!taskServices) throw new Error(BOT_REFUSALS.notStarted);
        return taskServices.closeAgentTab(taskId, session, also);
      },
      wroteSince: async (taskId, session, at) =>
        taskServices?.wroteSince(taskId, session, at) ?? null,
      tabWorking: (id) => tabActivity.view(id)?.state === 'working',
      work: (work) => broadcast('bot:work', work),
      buildLive: (change) => broadcast('build:live', change),
      onItems: (items) => broadcast('bot:onItems', items),
      runs: brainRuns,
      settings,
      bots: () => bots,
      drafts: createDraftStore(botsDirOf(userData)),
      botsDir: botsDirOf(userData),
      git,
      installId: installIdHere,
      connection: (id) => connections.list().find((c) => c.id === id) ?? null,
      tracker: (id) => {
        try {
          return botTrackers.tracker(id);
        } catch {
          return null;
        }
      },
      brainOf: (connectionId) => {
        const b = taskBrainOf(brains, connectionId, null, (id) =>
          connectionProject(connections, id),
        );
        return b && !shellieOutdated(b)
          ? { id: b.id, name: b.name, dir: b.path, shared: b.sharing !== null }
          : null;
      },
      brainOutdated: (connectionId) => {
        const b = taskBrainOf(brains, connectionId, null, (id) =>
          connectionProject(connections, id),
        );
        return !!b && shellieOutdated(b);
      },
      usage: botUsage,
      computerUsed: () => botUse.computerUsage(),
      teamMembers: botTeamMembers,
      saveComputerLimit: (limit) =>
        settings.updateBots((all) => withComputerLimit(all, limit)),
      testModel: testAgentModel,
      // As after a job: a shared brain sends by itself once its git writes are quiet.
      afterBrainCommit: (brainId) => broadcast('brain:changed', { brainId }),
      changed: () => broadcast('bot:changed', {}),
      progress: (p) => broadcast('bot:progress', p),
      now: Date.now,
    });
    // Azure environments in brains: the section's channels and the daily read. A shared brain sends a read's commit
    // by itself once its git writes are quiet (onBrainGitIdle), as after a refresh; no AI run follows a read.
    const brainAzure = createBrainAzure({
      brains,
      git,
      run: azRunner(platform),
      jobRunning: (id) => brainRunner.running(id),
      changed: (brainId) => broadcast('brain:changed', { brainId }),
      progress: (id, progress) =>
        broadcast('brain:azure:progress', { id, progress }),
      event: (name, props) => telemetry.event(name, props),
      runs: brainRuns,
      fetcher: (url, init) => fetch(url, init),
    });
    remoteCache = new RemoteCache(gitRemoteUrl(git));
    const registeredRemoteUrl = remoteCache.remoteUrl;
    // Repositories fetched into a project's folder sign in with that project's connection first.
    fetchQueue = new FetchQueue({
      root: userData,
      file: path.join(userData, 'project-fetches.json'),
      fetch: (connectionId, o) =>
        fetchRepository(
          {
            git,
            auth: createGitAuth({
              connections: authConnections,
              token: authToken,
              connectionIdFor: () => connectionId,
            }),
            isRegistered: (folder) =>
              repos.list().some((r) => samePath(r.path, folder)),
          },
          o,
        ),
      addManaged: async (folder, connectionId) => {
        const repo = await repos.addManaged(folder, connectionId);
        broadcast('repos:changed', repos.list());
        return repo;
      },
      switchToManaged: async (repoId, folder) => {
        const { repo, oldPath } = await repos.switchToManaged(repoId, folder);
        broadcast('repos:changed', repos.list());
        return { id: repo.id, oldPath };
      },
      repos: () => repos.list(),
      remoteUrl: gitRemoteUrl(git),
      registeredRemoteUrl,
      projectName: (id) =>
        connections.list().find((c) => c.id === id)?.project ?? null,
      changed: (connectionId) =>
        broadcast('project:fetchChanged', {
          connectionId,
          // The states ride along: a window does not ask for them on every step of a fetch.
          states: fetchQueue?.states(connectionId) ?? {},
        }),
      event: (name, props) => telemetry.event(name, props),
    });
    /** What the reports read from the handlers once they are made: the setup check's last report, the left-out list. */
    const reportSources = {
      setup: async (): Promise<SetupReport | null> => null,
      recheck: async (_id: SetupCheckId): Promise<SetupReport> => {
        throw new Error('The setup check is not ready yet.');
      },
      leftOut: async (_brainId: string): Promise<readonly string[]> => [],
    };
    const brainOfConnection = (connectionId: string) =>
      taskBrainOf(brains, connectionId, null, (id) =>
        connectionProject(connections, id),
      );
    const knownRemotes = new KnownRemotes();
    const settingsFrom = (pages: ReadPages = shownPages.read) =>
      pageSettingsOf({
        brainDirOf: (connectionId) =>
          brainOfConnection(connectionId)?.path ?? null,
        remoteUrl: registeredRemoteUrl,
        // One read for the configs loaded in one moment; an accept and a write read the pages themselves.
        pages,
        known: knownRemotes,
        seen: (repo, copy) => repos.setPageSeen(repo.id, copy),
      });
    /** What every effective config load reads: the repos, the tasks, and the settings on each repository's page. */
    const configDeps = {
      repos: () => repos.list(),
      tasks: () => store.state.tasks,
      pageSettings: settingsFrom(),
    };
    const gateDeps = {
      pageSettings: configDeps.pageSettings,
      accept: (id: string, commands: Commands) =>
        repos.acceptUnchanged(id, commands),
      autoAccepted: () =>
        telemetry.event('commands.accepted', { source: 'auto' }),
    };
    /** A repository's commands as they may run here, for the report's line, the Review and its Accept. */
    const gatedCommands = (
      repo: Repo,
      pages?: ReadPages,
      loadConfig?: () => Promise<EffectiveConfig>,
    ) =>
      commandsFor(
        repo,
        {
          loadConfig: (p, o) =>
            loadConfig?.() ??
            loadEffectiveConfig(
              p,
              pages
                ? { ...configDeps, pageSettings: settingsFrom(pages) }
                : configDeps,
              o,
            ),
          ...gateDeps,
        },
        { lenient: true },
      );
    const copyListOf = copyLists(
      (p, o) => loadEffectiveConfig(p, configDeps, o),
      () => repos.list(),
    );
    /** The base branch bots and dreams work from; settings that cannot be read are a failure with the reason. */
    const configBase = (p: string) =>
      configBaseOf((f, o) => loadEffectiveConfig(f, configDeps, o), p);
    /** A person's yes or a page's settings, stored; every screen that shows or runs the commands reads them again. */
    const settingsChanged = () =>
      broadcast('repos:changed', repos.list(), { remotesKept: true });
    /**
     * A repository's effective config as one report build reads it (lenient, from the pages it read), loaded once for
     * its commands line and its local files.
     */
    const reportConfigs = new WeakMap<
      ShelliePages,
      Map<string, Promise<EffectiveConfig>>
    >();
    const reportConfig = (repo: Repo, pages: ShelliePages) => {
      let byRepo = reportConfigs.get(pages);
      if (!byRepo) {
        byRepo = new Map();
        reportConfigs.set(pages, byRepo);
      }
      let config = byRepo.get(repo.id);
      if (!config) {
        config = loadEffectiveConfig(
          repo.path,
          { ...configDeps, pageSettings: settingsFrom(async () => pages) },
          { lenient: true },
        );
        byRepo.set(repo.id, config);
      }
      return config;
    };
    /** A brain a report is built for: one that is not archived, of a connection that is still here. */
    const reportBrain = (brainId: string) => {
      const b = brains.get(brainId);
      if (
        !b ||
        b.archived ||
        connectionProject(connections, b.connectionId) === null
      )
        return null;
      return { id: b.id, path: b.path, connectionId: b.connectionId };
    };
    reportBrainOf = (connectionId, brainId) =>
      brainId
        ? reportBrain(brainId)?.connectionId === connectionId
          ? brainId
          : null
        : (brainOfConnection(connectionId)?.id ?? null);
    projectReports = createProjectReports({
      brain: reportBrain,
      signInName: (connectionId) => {
        try {
          return (
            connectionTracker(connections.get(connectionId))?.words ?? null
          );
        } catch {
          return null;
        }
      },
      connections: () =>
        connections.list().flatMap((c) => {
          const tracker = connectionTracker(c)?.tracker;
          return tracker ? [{ id: c.id, tracker }] : [];
        }),
      repos: () => repos.list(),
      remotes: { remoteUrl: registeredRemoteUrl },
      leftOut: (brainId) => reportSources.leftOut(brainId),
      fetchStates: (connectionId) => fetchQueue?.states(connectionId) ?? {},
      setup: () => reportSources.setup(),
      // Each bot as its card shows it, read from the bot pages once per brain commit.
      bots: (brain) =>
        botsHere(
          settings.get().bots,
          brain.connectionId,
          () => readBotPages(git, brain.path),
          {
            installId: installIdHere,
            off: botStore.setup(brain.connectionId).off,
            holdOf: (b) => {
              const held = bots?.holdOfBot(brain.connectionId, b);
              return held?.hold
                ? { why: held.hold, reason: held.reason }
                : null;
            },
          },
        ),
      recheckSetup: (id) => reportSources.recheck(id),
      repoSettings: async (repo, brainId, pages) => {
        // The settings are read from the connection's own brain; another brain's report says nothing of them.
        if (
          !repo.connectionId ||
          brainOfConnection(repo.connectionId)?.id !== brainId
        )
          return { wait: null, localFiles: [] };
        // One config load for both: the gate's config keeps the copy list as loaded.
        const { config, gate } = await gatedCommands(
          repo,
          async () => pages,
          () => reportConfig(repo, pages),
        );
        const { state } = gate;
        const kept = repo.managed && !repo.removing;
        return {
          wait: state === 'waiting' || state === 'never' ? state : null,
          // The gate loads leniently: a file or page that could not be read leaves the local files unknown.
          localFiles: !kept
            ? []
            : config.fileError === null
              ? await neededLocalFiles(repo, config.copy)
              : null,
        };
      },
      // The setup check's runner: one function for the whole run, so the tools' ten-minute keep holds.
      tools: {
        run: runProbe,
        platform,
        now: Date.now,
      },
      now: Date.now,
      changed: (connectionId, brainId) =>
        broadcast('project:reportChanged', { connectionId, brainId }),
      event: (name, props) => telemetry.event(name, props),
    });
    void fetchQueue
      .start()
      .catch((e: unknown) =>
        console.error('[projects] the fetch queue did not start', e),
      );
    /** The tasks as the last `tasks:changed` left them, to tell which repos' tasks changed. */
    const tasksSeen: Parameters<typeof changedTaskRepos>[0] = new Map();
    const codexProfiles = new CodexProfiles(
      codexDir,
      path.join(userData, 'codex-trust.json'),
    );
    /** The tasks that may have a settings file for Codex; at launch also those that ended while Shellie closed. */
    const codexTasks = new Set(store.state.tasks.map((t) => t.id));
    const dropCodexProfiles = () => {
      for (const id of endedTasks(codexTasks, store.state.tasks))
        codexProfiles
          .remove(id)
          .catch((e: unknown) =>
            console.error('[codex] could not remove a task’s settings', e),
          );
    };
    dropCodexProfiles();
    const repoBusy = (repo: Repo): string | null => repoBusyFor(bots, repo);
    // The training's: every agent session on this computer, and which of them Shellie ran itself.
    const claudeSessionsSeen: SessionCache = new Map();
    const sessionIdsIn = (xs: readonly { sessionId?: string | null }[]) =>
      xs.flatMap((x) => x.sessionId ?? []);
    const waysTraining: WaysDeps = {
      queue: waysQueue,
      hooks: waysHooks,
      sessions: async () => [
        ...(await listClaudeSessions(claudeProjectsDir(), claudeSessionsSeen)),
        // In the worker: it reads much of the database. One that cannot be read never holds up Claude Code's.
        ...(await openCodeRemote
          .reader(openCodeDbPath())
          .allSessions()
          .catch((e: unknown) => {
            console.error('[brain] OpenCode sessions not listed', e);
            return [];
          })),
      ],
      ownRuns: async () => {
        const all = brains.list();
        const logged = await Promise.all(all.map((b) => runLog.read(b.id)));
        const builds = [
          ...store.state.tasks.flatMap((t) => buildStore?.ofTask(t.id) ?? []),
          // Also those whose task was discarded.
          ...connections.list().flatMap((c) => buildStore?.all(c.id) ?? []),
        ];
        const asked = () => {
          try {
            return askThreads.list();
          } catch {
            // Safe to go on: a question runs in its brain's folder. No session there is ever read, and the folder of a
            // brain Shellie no longer has cannot be given by hand.
            console.error(
              '[brain] the kept questions were left out of the runs',
            );
            return [];
          }
        };
        return ownRunsOf(
          [botsDirOf(userData), buildsDirOf(userData), dreamsDir],
          [
            store.state.tasks.flatMap((t) => t.botSessions ?? []),
            builds.flatMap(sessionsOf),
            sessionIdsIn(botStore.allRuns()),
            sessionIdsIn(logged.flat()),
            // Those that run now are not in the log yet.
            sessionIdsIn(all.flatMap((b) => brainRunner.jobs(b.id))),
            all.flatMap((b) => capturedSessionIds(b.path)),
            sessionIdsIn(
              asked().flatMap((t) => t.exchanges.map((e) => e.answer ?? {})),
            ),
          ],
        );
      },
      tasks: () => store.state.tasks,
      repos: () => store.state.repos,
      topOf: gitTopOf(git),
      claudeKeepsDays: () =>
        claudeKeepsDays(path.join(claudeConfigDir(), 'settings.json')),
    };
    const handlers = createHandlers({
      githubReposOf,
      editorsQuiet: () => launchQuiet,
      markUpdateRestart: (on) => (updateRestart = on),
      dreams: dreamApi,
      bots: botApi.handlers,
      onTaskServices: (services) => {
        taskServices = services;
      },
      builds: {
        whyNotFinish: (taskId) => bots?.lane?.whyNotFinish(taskId) ?? null,
        whyNotDisconnect: async (project) =>
          (await bots?.lane?.whyNotDisconnect(project)) ?? null,
        discarding: async (taskId) =>
          (await bots?.lane?.discarding(taskId)) ?? (() => undefined),
      },
      dataRoot: userData,
      projectFolder: (connectionId) =>
        fetchQueue?.projectFolder(connectionId) ?? Promise.resolve(null),
      projectFolderPath: (connectionId) =>
        fetchQueue?.projectFolderPath(connectionId) ?? Promise.resolve(null),
      repoBusy: (repo) => repoBusy(repo),
      repoPageIdentity: async (repo) => {
        const brain = repo.connectionId
          ? brainOfConnection(repo.connectionId)
          : null;
        if (!brain) return null;
        const pages = await readShelliePages(brain.path);
        return pageIdentityOf(pages.repositories.values(), repo.name);
      },
      projects: createProjectHandlers({
        queue: fetchQueue,
        keep: {
          root: userData,
          git,
          repo: (id) => repos.find(id),
          tasks: () => store.state.tasks,
          remoteUrl: registeredRemoteUrl,
          dreams: (repo) => dreamApi.holding(repo),
          busy: (repo) => repoBusy(repo),
          copySources: copyListOf,
        },
        brainDirOf: (connectionId) =>
          brainOfConnection(connectionId)?.path ?? null,
        reports: projectReports,
        settings: {
          repo: (id) => repos.find(id),
          brainOf: (connectionId) => {
            const b = brainOfConnection(connectionId);
            return b
              ? { id: b.id, path: b.path, name: b.name, ready: projectReady(b) }
              : null;
          },
          git,
          remoteUrl: registeredRemoteUrl,
          pages: shownPages.read,
          accept: (repoId, commands) => repos.acceptCommands(repoId, commands),
          event: (n, p) => telemetry.event(n, p),
          saved: (brainId) => {
            broadcast('brain:changed', { brainId });
            // The settings every config load reads changed, whether a command was accepted or not.
            settingsChanged();
          },
        },
        commands: {
          repo: (id) => repos.find(id),
          // What an accept compares with is read from the pages as they are now.
          gated: (repo) => gatedCommands(repo, readShelliePages),
          shown: (repo) => shownGateOf(repo, gateDeps),
          accept: (repoId, commands) => repos.acceptCommands(repoId, commands),
          waited: (repoId) =>
            store.state.tasks
              .filter(
                (t) =>
                  t.status !== 'done' && t.setup.waitedRepos?.includes(repoId),
              )
              .map((t) => ({
                name: t.workItem?.title ?? t.name,
                // A tab whose workspace is gone runs in the home, as `terminalWorkspace` has it.
                setupTab: t.terminals.some(
                  (d) =>
                    !!d.setupCommands &&
                    (taskWorkspaces(t).find(
                      (w) => w.id === d.workspaceId && !w.dropped,
                    )?.repoId ?? t.repoId) === repoId,
                ),
              })),
          event: (n, p) => telemetry.event(n, p),
          changed: settingsChanged,
        },
        localFiles: {
          repo: (id) => repos.find(id),
          copy: (repo) => copyListOf(repo.path),
          pick: async ({ kind, entry, name, from }) => {
            const words = `Choose the ${kind} ${visibleText(entry)} for ${name}`;
            const r = await dialog.showOpenDialog({
              title: words,
              message: words,
              ...(from && existsSync(from) ? { defaultPath: from } : {}),
              properties: [
                kind === 'folder' ? 'openDirectory' : 'openFile',
                'showHiddenFiles',
              ],
            });
            return r.canceled ? null : (r.filePaths[0] ?? null);
          },
          changed: settingsChanged,
        },
        reportBrainOf: (connectionId, brainId) =>
          reportBrainOf(connectionId, brainId),
      }),
      projectGone: (connectionId, why) => {
        const brainLeft =
          why === 'brain' &&
          taskBrainOf(brains, connectionId, null, (id) =>
            connectionProject(connections, id),
          ) !== null;
        if (!brainLeft) fetchQueue?.forget(connectionId);
      },
      opencodeModelsRead: (m) => dreamModels.seen(m),
      testTaskModel,
      setupFake: setupFake({
        packaged: app.isPackaged,
        env: process.env,
        platform,
      }),
      setupReady: (check) => {
        reportSources.setup = async () => check.cached();
        reportSources.recheck = (id) => check.recheck(id);
      },
      // Leaving a repository out (or proposing it again) changes what the brain's project reports say.
      projectLeftOut: (brainId) => projectReports?.brainChanged(brainId),
      pulseReady: (f, snapshot) => {
        pulseLastRefreshAt = f;
        pulseSnapshot = snapshot;
      },
      // A pull request may have completed: the repos' material (merged code) is known again.
      pulseChanged: () => dreams?.materialChanged(),
      brainTerminals,
      brain: {
        store: brains,
        home: brainHome,
        signIn: repoSignIn,
        github: githubSignIn,
        runner: brainRunner,
        testModel: testAgentModel,
        modelPriced: botModelPriced,
        asks: brainAsks,
        askThreads,
        azure: brainAzure,
        runs: brainRuns,
        runLog,
        ontology: ontologyPass,
        ways: waysTraining,
        lessons: lessonStore,
        // Left out when the worker could not answer: it is read here then.
        ledgerToday: async (id) =>
          brainToday(
            id,
            await dreamLimit.dreamsTodayLater(id).catch(() => undefined),
          ),
        userData,
        installId: installIdHere,
        sync: brainSyncing.sync,
        workDir: brainWorkDir,
        markers: brainMarkers,
        confluence: { sites: confluenceSites },
        takePendingJoin: () => {
          const link = pendingJoin;
          pendingJoin = null;
          return link;
        },
        remoteUrl: registeredRemoteUrl,
        // A joined project's repositories: fetched by the same queue as the Project view's Fetch.
        projectFetch: (connectionId, items) =>
          fetchQueue
            ? fetchQueue.fetch(connectionId, items)
            : Promise.reject(
                new Error('Fetching repositories is not available'),
              ),
      },
      terminalFailures,
      budget,
      unattended: {
        view: unattended,
        limits,
        roomChanged: () => brainRunner.roomChanged(),
        goOn: async (vendor, on) => {
          await brake.goOn(vendor, on);
          brainRunner.roomChanged();
          broadcast('budget:changed', {});
        },
      },
      ledgerRecords: () => ledgerStore.values(),
      codexUncounted: () => ledger.codexUncounted(),
      ledgerReady: () => ledger.ready(),
      ledgerLookup: () => ledger.lookup(),
      buildOf: buildRequests,
      practised: () =>
        practisedRecords({
          tasks: store.state.tasks,
          builds: buildStore?.ofAllProjects() ?? [],
          ...ledger.lookup(),
        }),
      lineBots: async (id) => {
        const b = projectBrain(id);
        return {
          builds: buildStore?.all(id) ?? [],
          runs: botStore.runs(id),
          triage:
            b !== null &&
            (await readBotPages(git, b.path)).bots.some(
              (x) => x.kind === 'triage',
            ),
        };
      },
      running: createRunning({
        brain: projectBrain,
        config: readAzureConfig,
        repositories: async (id) =>
          new Map(
            await Promise.all(
              repos
                .list()
                .filter((r) => r.connectionId === id)
                .map(async (r) => {
                  const url = await registeredRemoteUrl(
                    r.path,
                    AbortSignal.timeout(10_000),
                  ).catch(() => null);
                  const name = remoteRepoName(url ?? '') ?? r.name;
                  return [name.toLowerCase(), r.id] as const;
                }),
            ),
          ),
        run: azRunner(platform),
        fetcher: (url, init) => fetch(url, init),
        now: Date.now,
      }),
      agentRuns: () => agentRuns.all(),
      dreamNames: () => {
        // A dream's id is unique in its repo only: named by the repo's name with it (`dreamKey`).
        const repoNames = new Map(repos.list().map((r) => [r.id, r.name]));
        return Object.fromEntries(
          dreamStore.journal().flatMap((e) => {
            const repo = repoNames.get(e.repoId) ?? e.repoName;
            return e.closed?.taskName && repo !== undefined
              ? [[dreamKey(repo, e.dreamId), e.closed.taskName]]
              : [];
          }),
        );
      },
      costServer: {
        store: costServer,
        sender,
        ledgerPass: () => ledger.freshPass(),
      },
      reader: readerSync,
      applyTheme: (theme) => {
        nativeTheme.themeSource = theme;
      },
      colorScheme: scheme,
      claudeThemeSettings: claudeSettings,
      learnWays: (work) => waysHooks.learn(work),
      dontLearn: (task, brainId) =>
        waysQueue.dontLearn(brainId, workKey(task), task.id),
      gaveWays: createGivenWatch({
        queue: waysQueue,
        ready: wayEnds.isSignals,
        task: taskOf,
        build: buildOf,
        now: () => new Date(),
      }),
      buildSessions: (taskId) =>
        sessionsOf({
          rounds: buildStore?.ofTask(taskId).flatMap((b) => b.rounds) ?? [],
        }),
      opencodeSessionIds: (dirs, since) =>
        openCodeLater.sessionIds(dirs, since),
      brainAgentPlugin: (b) => {
        // An older Claude Code that does not know the flag would not start at all: no agent until it is known.
        if (!claudeKnowsPluginDir) return null;
        try {
          return brainAgentPlugin(
            path.join(userData, 'claude', 'brain-agents'),
            b,
          );
        } catch (e) {
          console.error('[terminals] could not write the brain agent', e);
          return null;
        }
      },
      opencodeSessionExists: (id) => openCodeSessions.sessionExists(id),
      codexSession: (folders, since) =>
        latestCodexSession(codexDir, folders, since),
      codexProfile: (taskId, t) => {
        try {
          return codexProfiles.write(taskId, t);
        } catch (e) {
          console.error('[codex] could not write the task’s settings', e);
          return null;
        }
      },
      opencodeSessionTexts: (dirs, since) =>
        openCodeLater.sessionTexts(dirs, since),
      opencodeLatestSession: (dirs, since) =>
        openCodeLater.latestSession(dirs, since),
      opencodeTurnsSince: (id, since) => openCodeLater.turnsSince(id, since),
      opencodeWrittenPaths: openCodeLater.writtenPaths,
      claudeSpawned: (id) =>
        retheme.spawned(
          id,
          fixedScheme(claudeThemeFor(readClaudeTheme(), scheme())),
        ),
      update: {
        pending: () => pendingUpdate,
        install: () => updates?.install() ?? false,
        needsMove: () =>
          needsMoveToApplications({
            isPackaged: app.isPackaged,
            platform: process.platform,
            enabled: settings.get().autoUpdate,
            inApplicationsFolder: inApplicationsFolder(),
          }),
        moveToApplications: () => {
          try {
            return app.moveToApplicationsFolder();
          } catch (e) {
            console.error('[update] could not move to Applications', e);
            return false;
          }
        },
      },
      // Dev builds keep package.json's fixed version, which has no release.
      whatsNew: app.isPackaged
        ? createWhatsNew({
            version: app.getVersion(),
            settings: () => settings.get(),
            fetch: timedFetch(
              telemetry,
              fetch,
              pathOperation('api.github.com'),
            ),
          })
        : undefined,
      appVersion: app.getVersion(),
      windowsBuild:
        process.platform === 'win32'
          ? Number(os.release().split('.')[2]) || null
          : null,
      usage,
      time,
      tracker,
      onTerminalInput: (id, data) => {
        agentTimer.input(id, data);
        retheme.input(id, data);
        tabActivity.input(id, data);
      },
      agentSpawned: (id) => tabActivity.spawned(id),
      tabActivity,
      settings,
      receiver,
      copilot,
      usageDir,
      // Production ends at its bound: checked every 30 s and when the machine wakes.
      expiryTimers: {
        every: (fn, ms) => {
          const timer = setInterval(fn, ms);
          return () => clearInterval(timer);
        },
        onResume: (fn) => {
          powerMonitor.on('resume', fn);
          return () => powerMonitor.off('resume', fn);
        },
      },
      onReading: (reading) => {
        readingBrainChanged = (brainId) => reading.brainChanged(brainId);
        readingFiles = (brain) => reading.forPhone(brain);
      },
      // Leftover worktree folders of finished tasks (#115): once soon after launch, then every few minutes.
      onCleanupRetry: (retryAll) => {
        const run = () => void retryAll().catch(() => undefined);
        setTimeout(run, 20_000).unref();
        setInterval(run, CLEANUP_RETRY_EVERY_MS).unref();
      },
      finishFlushMs: 2500,
      connections,
      secrets,
      trackers,
      githubConnect,
      telemetry,
      rememberSensitive: (values) => {
        for (const v of values) learned.add(v);
      },
      openExternal: openLink,
      revealFile: (p) => shell.showItemInFolder(p),
      openPath: (p) => shell.openPath(p),
      grantView: (f) => htmlViews.grant(f),
      docsWatcher,
      gitDirWatcher,
      reviewDir: path.join(userData, 'review'),
      store,
      git,
      platform,
      terminals,
      repos,
      // Copied env files leave out every name stored for the repo, in any environment.
      runAgent: (cmd, o) => ptyHost.run(cmd, o),
      runner: new SetupRunner(git, platform, (repoId) => [
        ...new Set(secrets.list({ repoId }).map((v) => v.name)),
      ]),
      loadConfig: (p, opts) => loadEffectiveConfig(p, configDeps, opts),
      pageSettings: configDeps.pageSettings,
      pickFolder: async () => {
        const r = await dialog.showOpenDialog({
          properties: ['openDirectory'],
        });
        return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
      },
      saveFile: async (name, text) => {
        const r = await dialog.showSaveDialog({
          defaultPath: path.join(app.getPath('downloads'), name),
          filters: [{ name: 'CSV', extensions: ['csv'] }],
        });
        if (r.canceled || !r.filePath) return null;
        await fs.writeFile(r.filePath, text, 'utf8');
        return r.filePath;
      },
      showInFolder: (p) => shell.showItemInFolder(p),
      pickFile: async (defaultPath) => {
        const r = await dialog.showOpenDialog({
          defaultPath,
          properties: ['openFile', 'showHiddenFiles'],
        });
        return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
      },
      launch: (cmd) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(cmd.command, cmd.args, {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: { ...process.env, ...cmd.env },
          });
          child.on('error', (e) =>
            reject(new Error(`Could not start ${cmd.command}: ${e.message}`)),
          );
          child.on('spawn', () => {
            child.unref();
            resolve();
          });
        }),
      attention,
      working: () => tabActivity.working(),
      runs,
      stopRuns: (taskId, reason) => runs.stopForTask(taskId, reason),
      terminalEnv: (def, ctx) => {
        const port = settings.get().receiverPort;
        const env: Record<string, string> = {
          ...attentionEnv(),
          // Agent tabs only: their task's `shellie run` link and the shim on PATH.
          ...(shimsReady
            ? agentRunEnv(def.kind, {
                url: `http://127.0.0.1:${port}/v1/run`,
                // Down only once a bind failed: before the first start the receiver is about to listen.
                listening:
                  receiver.status.listening || receiver.status.error === null,
                token: runs.tokenFor(ctx.taskId),
                shimDir,
                env: process.env,
              })
            : {}),
        };
        if (def.kind === 'opencode') {
          // The deny entries do not depend on the plugin loading.
          const content = opencodeConfigContent(
            process.env.OPENCODE_CONFIG_CONTENT,
            opencodePluginReady ? opencodePlugin : null,
            ctx.context
              ? opencodeTaskInstructions(ctx.taskId, ctx.context)
              : undefined,
            ctx.denyPaths,
            ctx.brainDir,
            ctx.worktrees,
            ctx.brainAgent,
            ctx.folders,
            // OpenCode does not read the project's own agents then: an entry for one would make it.
            opencodeAgents(
              ctx.withoutProjectConfig || projectConfigDisabled()
                ? []
                : (ctx.worktrees ?? []),
            ),
          );
          if (content) env.OPENCODE_CONFIG_CONTENT = content;
          else if (
            process.env.OPENCODE_CONFIG_CONTENT &&
            (ctx.denyPaths?.length ||
              ctx.brainDir ||
              ctx.folders ||
              opencodePluginReady)
          )
            console.warn(
              `[terminals] OPENCODE_CONFIG_CONTENT is not a JSON object; OpenCode starts without Shellie's config (${lostConfig(ctx.denyPaths?.length ?? 0, Boolean(ctx.brainDir), Boolean(ctx.folders))})`,
            );
        }
        return env;
      },
      broadcast: (event, payload) => {
        if (event === 'tasks:changed') {
          const alive = new Set(terminals.ids());
          attention.retain(alive);
          tabActivity.retain(alive);
          // Only the repos of the tasks that changed lose their known material.
          for (const id of changedTaskRepos(tasksSeen, store.state.tasks))
            dreams?.materialChanged(id);
          dropCodexProfiles();
        }
        broadcast(event, payload);
      },
    });
    reportSources.leftOut = (brainId) =>
      handlers['brain:project:leftOut'](brainId);
    registerIpc(ipcMain, trackHandlerFailures(handlers, telemetry), isMainPage);
    lap('handlersMs');
    // A removal of Shellie's copy that stopped half way (a file was in use) was confirmed then: it is finished now.
    for (const r of repos.unfinishedRemovals())
      void handlers['repos:remove'](r.id, { deleteFolder: true }).catch(
        (e: unknown) =>
          console.warn('[repos] a removal was not finished at launch', e),
      );
    copilot.start();
    stopUsage = () => {
      copilot.stop();
      void receiver.stop();
    };
    quitHooks = {
      setting: () => settings.get().terminalsOnQuit,
      remember: (choice) =>
        settings
          .update((cur) => ({ ...cur, terminalsOnQuit: choice }))
          .then(() => undefined),
      handOver: async () => {
        // The receiver has let go of the port (stopUsage runs first); the host binds it, retrying until it is free.
        // The tokens are read before detachAll forgets the terminals that hold them.
        const sent = terminalHost.takePort(settings.get().receiverPort, [
          attentionToken,
          ...terminals.heldTokens().attention,
        ]);
        await Promise.race([sent, sleep(1000)]);
        terminals.detachAll();
      },
    };
    terminals.on('data', (id, data) =>
      broadcast('terminal:data', { id, data }),
    );
    // A moment after the exit, so output that arrives just after it (ConPTY) is in the buffer that is diagnosed.
    terminals.on('exit', (id, exitCode) =>
      setTimeout(() => {
        if (terminals.isRunning(id)) return; // restarted meanwhile
        const failure = terminalFailures.exit(id, exitCode);
        broadcast('terminal:exit', {
          id,
          exitCode,
          ...(failure ? { failure } : {}),
        });
      }, EXIT_SETTLE_MS),
    );
    terminals.on('exit', () => void copilot.poll());
    terminals.on('data', (id) => agentTimer.output(id));
    terminals.on('data', (_id, data) => terminalOutput.add(data.length));
    terminals.on('exit', (id) => agentTimer.close(id));
    terminals.on('exit', (id) => codexTimer.close(id));
    // The old process ends without an exit; the new one may first wait for a sign-in.
    terminals.on('restart', (id) => codexTimer.close(id));
    terminals.on('data', (id, data) => attention.data(id, data));
    terminals.on('exit', (id) => attention.exit(id));
    terminals.on('data', (id) => retheme.output(id));
    terminals.on('exit', (id) => retheme.exit(id));
    terminals.on('data', (id) => tabActivity.output(id));
    terminals.on('exit', (id) => tabActivity.exit(id));
    tabActivity.onWorking((ids) => broadcast('activity:working', ids));
    // An agent tab's turn began or ended: its task's repo may have new material for a dream.
    tabActivity.onState((id) => {
      const t = store.state.tasks.find((x) =>
        x.terminals.some((term) => term.id === id),
      );
      if (t?.repoId) dreams?.materialChanged(t.repoId);
    });
    nativeTheme.on('updated', () => retheme.tick());
    const retick = setInterval(() => retheme.tick(), 1000);
    const timeTick = setInterval(() => {
      tracker.tick();
      agentTimer.tick();
      codexTimer.tick();
    }, 15_000);
    // Task PR status: every 3 minutes while the window is focused (and on focus, below).
    const pulseTick = setInterval(() => {
      if (mainWindow?.isFocused())
        void handlers['pulse:refresh']().catch(() => undefined);
    }, 180_000);
    const timeFlush = setInterval(() => tracker.flush(), 60_000);
    powerMonitor.on('lock-screen', () => tracker.suspend());
    powerMonitor.on('suspend', () => tracker.suspend());
    powerMonitor.on('suspend', () => dreams?.suspend());
    // A sleeping computer gives its item back, so another colleague's computer can take it.
    powerMonitor.on('suspend', () => bots?.suspend());
    powerMonitor.on('resume', () => bots?.wake());
    powerMonitor.on('unlock-screen', () => tracker.resume());
    powerMonitor.on('resume', () => tracker.resume());
    stopTime = () => {
      clearInterval(timeTick);
      clearInterval(timeFlush);
      clearInterval(pulseTick);
      clearInterval(retick);
      // Closes the open intervals at now; will-quit waits for their writes.
      tracker.setFocused(false);
      for (const id of terminals.ids()) {
        agentTimer.close(id);
        codexTimer.close(id);
      }
    };
    // A price the person set, or a new euro rate: the ledger and the budget price again at once (a fresh ledger
    // pass, not one already under way); each announces its own change, and the usage store its tasks'.
    // After a launch the stored records load on the first pass: tell the window once they are there.
    void ledger.ready().then(() => broadcast('ledger:changed', {}));
    priceBook.onChange(() => {
      void budget.pass();
      void ledger.freshPass();
      broadcast('usage:changed', { taskId: '*' });
    });
    onWindowFocus = (focused) => {
      tracker.setFocused(focused);
      attention.setFocused(focused);
      if (focused) {
        void budget.pass();
        void ledger.pass();
        const last = pulseLastRefreshAt();
        if (last === null || Date.now() - last > 60_000)
          void handlers['pulse:refresh']().catch(() => undefined);
      }
    };

    // Before the window loads: the terminals that kept running while Shellie was away are its tabs' again.
    reporter.step('Picking up running terminals');
    await removeStaleFiles(terminalHostFiles, processAlive);
    await reattach({
      client: terminalHost,
      terminals,
      // Open tabs and brain terminals; a closed tab is not running. Neither lists the setup terminal: a fix never outlives
      // the app that ran it.
      claimed: (id) =>
        store.state.tasks.some((t) => t.terminals.some((d) => d.id === id)) ||
        brains.list().some((b) => b.terminal?.id === id),
      timeoutMs: REATTACH_TIMEOUT_MS,
      track: (event, props) => telemetry.event(event, props),
    });
    lap('reattachMs');
    // After the reattach (the host connection): agents kept sending usage to the port while Shellie was away, and
    // the host spooled it. It lets go of the port, the receiver binds it, then replays what was spooled.
    reporter.step(
      `Starting usage receiver 127.0.0.1:${settings.get().receiverPort}`,
    );
    const usagePort = {
      client: terminalHost,
      receiver,
      port: settings.get().receiverPort,
      spoolDir: terminalHostFiles.spool,
      retryMs: RECEIVER_RETRY_MS,
      log: (line: string) => console.info(line),
    };
    const receiverStarted = await takeBackUsagePort(usagePort);
    // A reattach that timed out leaves the host serving the port: take it back when the host connects again.
    if (!receiverStarted.listening)
      takeBackUsagePortOnConnect(usagePort, () =>
        console.info('[usage] usage receiver listening after the host let go'),
      );
    lap('receiverMs');
    // Runtime copies of earlier builds no host runs from any more; this build's copy stays. After a host launch in
    // progress, so a copy it is making or just made is never taken for an old one. Packaged only: a dev app runs
    // from no copy and may share user data with the installed app, whose idle copy it must not remove.
    void (async () => {
      if (!app.isPackaged) return;
      await terminalHost.launchSettled();
      await pruneHostCopies({
        root: terminalHostDir,
        keep: (await launchTerminalHost().currentCopyDir()) ?? '',
        alive: processAlive,
      });
    })().catch((err) =>
      console.error('[terminals] could not remove old host copies', err),
    );
    reporter.step(
      `Checking Azure DevOps ${DOT} ${connections.list().length} connection(s)`,
    );
    mainWindow = win;
    // System mode follows the OS live; a Settings change lands here too.
    nativeTheme.on('updated', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setBackgroundColor(windowBackground(scheme()));
      if (titleBarKind(process.platform) === 'overlay')
        mainWindow.setTitleBarOverlay({
          ...chromeColors(scheme()),
          height: TITLE_BAR_HEIGHT,
        });
    });
    // From here the page's calls are answered: every handler is registered and the terminals are picked up.
    timings.gateMs = performance.now() - bootStart;
    bootIsReady();
    void pageLoaded.then(() => {
      budget.start();
      ledger.start();
      sender.start();
      stopReader = readerSync.start();
      brainSyncing.start();
      // Work an earlier run was still to learn from.
      void waysQueue
        .load()
        // Its jobs run git and an agent: not while the launch still does the same.
        .then(() => waysHooks.resume(launchQuiet))
        .catch((err) =>
          console.error('[brain] the ways queue could not be read', err),
        );
      // How work in which ways were followed ended, asked of the trackers.
      stopWayEnds = startEndsPass(
        createEndsPass({
          queue: waysQueue,
          now: () => new Date(),
          task: taskOf,
          build: buildOf,
          connection: pullConnection,
          ended: async (task, pull, opts) => {
            const { pulls, repo } = pullsAt(task, pull);
            return pulls.ended(repo, pull, opts);
          },
          startReviews: () => {
            waysHooks.startReviews();
            // How work ended may have let some in, on a colleague's computer too.
            for (const b of brains.list()) {
              settleWays(b.id);
              wayEnds
                .cleanCosts(b.id)
                .catch((e: unknown) =>
                  console.error(
                    '[brain] what work cost stays in its records',
                    errorMessage(e),
                  ),
                );
            }
          },
          staged: (brainId) => broadcast('brain:changed', { brainId }),
          signals: {
            ready: wayEnds.isSignals,
            tasks: () => store.state.tasks,
            title: (task) => maskFor(matcherOf(repoIdsOf(task)))(titleOf(task)),
            figures: workFigures,
          },
          ...wayEnds,
        }),
      );
      stopBrainScheduler = startBrainScheduler({
        brains: () => brains.list(),
        refresh: (id) => handlers['brain:refresh'](id, true),
        digest: (id) => {
          brainRunner.enqueue(id, 'digest');
          const at = new Date();
          // On a shared brain the date goes to shared.json too, so a later keeper never digests twice that week.
          void patchFacts(
            { brains, git },
            id,
            { lastDigestAt: at.toISOString() },
            at,
          ).catch((err) => console.error('[brain] lastDigestAt', err));
        },
        running: (id) => brainRunner.running(id),
        newDay: () => brainRunner.resumeNewDay(),
        passes: brainPasses({
          running: (id) => brainRunner.running(id),
          picture: {
            run: pictureHooks.picturePass,
            running: pictureHooks.passRunning,
          },
          book: { run: bookHooks.bookPass, running: bookHooks.passRunning },
          reads: { run: readsHooks.readsPass, running: readsHooks.passRunning },
          tidy: { run: tidyHooks.tidyPass, running: tidyHooks.passRunning },
          ontology: {
            run: ontologyPass.ontologyPass,
            running: ontologyPass.passRunning,
          },
          reflect: {
            run: waysHooks.reflectPass,
            running: waysHooks.reflectRunning,
          },
        }),
        azurePass: brainAzure.pass,
        azurePassRunning: brainAzure.running,
        automatic: (id) => {
          const b = brains.get(id);
          return !!b && isAutomatic(b, installIdHere);
        },
      });
      // After the brain scheduler; a dream scheduler that cannot start never stops the launch.
      startDreams({
        store: dreamStore,
        settings,
        git,
        platform,
        run: agents.run,
        reader: openCodeLater,
        limit: dreamLimit,
        budgetStops,
        dreamsWith,
        onUsed: dreamUsed,
        dreamsDir,
        tasks: () => store.state.tasks,
        repos: () => repos.list(),
        sessionFile: (id) => claudeSessionFile(id),
        configBase,
        pulse: () => pulseSnapshot(),
        brainDirs: () => brains.list().map((b) => b.path),
        brainOf: dreamBrainOf,
        pinnedWays: async (repoId) => {
          const b = dreamBrainOf(repoId);
          return b
            ? pinnedWays(
                await readWayPages(b.dir),
                repoId,
                waysQueue.settledPairs(b.id),
              )
            : [];
        },
        // A keep of the repository switches its folder: no dream starts in it meanwhile.
        repoHeld: (repoId) => fetchQueue?.keeping(repoId) ?? false,
        // Shared with `dream:get`; asked only once the cheap checks pass.
        models: dreamModels,
        idleSeconds: () => powerMonitor.getSystemIdleTime(),
        onBattery: () => powerMonitor.isOnBatteryPower(),
        agentWorking: () =>
          taskAgentWorking(
            store.state.tasks,
            (id) => tabActivity.view(id)?.state ?? null,
          ),
        broadcast: () => broadcast('dream:changed', {}),
        event: (name, props) => telemetry.event(name, props),
      }).then(
        (s) => {
          dreams = s;
        },
        (err) => console.error('[dreams] the scheduler did not start', err),
      );
      // Bots: off for every project until a colleague switches them on, and then nothing runs while a dream does.
      startBots({
        userData,
        installId: installIdHere,
        store: botStore,
        settings,
        git,
        platform,
        run: agents.run,
        reader: openCodeLater,
        trackers: botTrackers,
        teamMembers: botTeamMembers,
        tasks: () => store.state.tasks,
        verify: (id) => handlers['connections:verify'](id),
        remotes: { remoteUrl: registeredRemoteUrl },
        onLine: (project, runId, line) => botApi.line(project, runId, line),
        connections: () => connections.list(),
        repos: () => repos.list(),
        brainOf: (connectionId) => {
          const b = taskBrainOf(brains, connectionId, null, (id) =>
            connectionProject(connections, id),
          );
          return b && !shellieOutdated(b) ? { dir: b.path } : null;
        },
        configBase,
        models: dreamModels,
        budgetStops,
        onBattery: () => powerMonitor.isOnBatteryPower(),
        agentWorking: () =>
          taskAgentWorking(
            store.state.tasks,
            (id) => tabActivity.view(id)?.state ?? null,
          ),
        dreamRunning: () => (dreams?.runningDream() ?? null) !== null,
        changed: () => {
          broadcast('bot:changed', {});
          botApi.buildsChanged();
        },
        event: (name, props) => telemetry.event(name, props),
        ...(buildStore && taskServices
          ? {
              builds: {
                store: buildStore,
                services: taskServices,
                handlers,
                usage,
                sessionExists: claudeSessionExists,
                probeOpencode: () => probeAgent(platform, runProbe, 'opencode'),
                live: botApi.buildLive,
                onSaved: createBuildLookBack({
                  tasks: () => store.state.tasks,
                  brainOf: (task) => {
                    const b = taskBrainOf(
                      brains,
                      taskConnectionId(task, repos.list()),
                      task.workItem?.project,
                      (id) => connectionProject(connections, id),
                      (id) => connectionIsGithub(connections, id),
                    );
                    return b && !shellieOutdated(b) ? b : null;
                  },
                  learn: (work) => waysHooks.learn(work),
                }),
              },
            }
          : {}),
      }).then(
        (b) => {
          bots = b;
          botApi.buildsChanged();
        },
        (err) => console.error('[bots] the scheduler did not start', err),
      );
      void settleHooks
        .resume()
        .catch((err) => console.error('[brain] settles to resume', err));
      const warnings = [
        loaded.recovered &&
          `state.json was unreadable and was moved to ${path.basename(loaded.backup ?? '')}. Starting empty.`,
        connectionsLoaded.recovered &&
          `connections.json was unreadable and was moved to ${path.basename(connectionsLoaded.backup ?? '')}; add your connections again.`,
        secretsLoadNotice(secretsLoaded),
        !receiverStarted.listening && captureOffText(receiverStarted.error),
        usageLoaded.damagedLines > 0 &&
          `${usageLoaded.damagedLines} damaged line(s) in the usage files were skipped.`,
        usageLoaded.billableBackup &&
          `billable.json was unreadable and was moved to ${path.basename(usageLoaded.billableBackup)}; all sessions are billable again. Review them on the Usage screen.`,
        timeLoaded.recovered &&
          `time.json was unreadable and was moved to ${path.basename(timeLoaded.backup ?? '')}; measured time starts empty.`,
        settingsLoaded.recovered &&
          `settings.json was unreadable and was moved to ${path.basename(settingsLoaded.backup ?? '')}; defaults are used.`,
        recovered > 0 &&
          `${recovered} task(s) were interrupted by a previous exit and need attention.`,
      ];
      for (const message of warnings)
        if (message) broadcast('notice', { level: 'warn', message });
    });
    await pagePainted;
    timings.readyMs = performance.now() - bootStart;
    // A splash that painted is held for its minimum; one that has not painted yet is not waited for.
    await reporter.done();
    // The main window fades in over the splash while the splash fades out, instead of one after the other.
    revealMain(win);
    booting = false;
    splashWin = null;
    // Each probe spawns a process (PowerShell on Windows), which stalls the app, so the check waits until it is quiet.
    setTimeout(() => {
      void handlers['setup:check']()
        .catch((e: unknown) =>
          console.error('[setup] the check at launch failed', e),
        )
        .finally(settleLaunchQuiet);
    }, SETUP_CHECK_DELAY_MS);
    void reporter.fadeOut().then(() => reporter.close());
    telemetry.event(
      'app.started',
      {
        splash: settings.get().showSplash,
        repos: repos.list().length,
        openTasks: store.state.tasks.filter((t) => t.status !== 'done').length,
        connections: connections.list().length,
        receiverListening: receiverStarted.listening,
      },
      {
        ...timings,
        // Process start to the main bundle evaluated, and to Electron's `ready` (boot starts right after).
        entryMs,
        appReadyMs,
        // From process start to the main window shown (includes the splash's minimum).
        visibleMs: process.uptime() * 1000,
      },
    );
    telemetry.metric('app.startup.readyMs', timings.readyMs ?? 0);
    health = startHealthReports({
      telemetry: () => telemetry,
      appMetrics: () => app.getAppMetrics(),
      terminals: () => terminals.ids().length,
      rendererHeap: () => rendererHeap,
      watchdogMs: () => stallWatchdog?.takeRestartMs() ?? 0,
    });
    sampleRendererHeap();
    setInterval(sampleRendererHeap, 60_000).unref();
    if (process.env.SHELLIE_STALL_WATCHDOG !== '0') {
      const powerTimes = new PowerTimes();
      const watchdog = new StallWatchdog({
        profiler: inspectorProfiler(),
        dir: path.join(app.getPath('userData'), 'diagnostics', 'stalls'),
        context: () => {
          // Whether it was a pause of the whole machine (minimized, locked, just woken) rather than a block.
          const state = stallState(mainWindow, powerMonitor, powerTimes);
          return {
            activity: { ...perf.activity(), ...state.props },
            measurements: {
              uptimeS: process.uptime(),
              ...hangMeasurements(),
              ...state.measurements,
            },
          };
        },
        // Sent at once, in case the user gives up on a frozen app and ends it.
        onStall: ({ stack, ...measured }, context) => {
          const c = context as
            | {
                activity: ReturnType<typeof perf.activity> &
                  ReturnType<typeof stallState>['props'];
                measurements: Record<string, number>;
              }
            | undefined;
          telemetry.event(
            'main.stall',
            { stack, ...c?.activity },
            { ...measured, ...c?.measurements },
          );
          void telemetry.flush();
        },
      });
      stallWatchdog = watchdog;
      void watchdog.start();
      powerMonitor.on('suspend', () => watchdog.suspend());
      powerMonitor.on('resume', () => {
        powerTimes.resumed();
        watchdog.resume();
      });
      powerMonitor.on('lock-screen', () => powerTimes.locked());
      powerMonitor.on('unlock-screen', () => powerTimes.unlocked());
    }
    updates = startAutoUpdate({
      isPackaged: app.isPackaged,
      platform: process.platform,
      arch: process.arch,
      version: app.getVersion(),
      argv: process.argv,
      enabled: settings.get().autoUpdate,
      inApplicationsFolder: inApplicationsFolder(),
      updater: autoUpdater,
      probeFeed:
        process.platform === 'win32'
          ? (url) =>
              fetchFeedState(
                (u) => net.fetch(u, { signal: AbortSignal.timeout(20_000) }),
                url,
              )
          : undefined,
      onReady: (version) => {
        pendingUpdate = { version };
        telemetry.event('update.ready');
        broadcast('update:ready', pendingUpdate);
      },
      onCheckFailed: () => telemetry.event('update.checkFailed'),
      log: (message, error) => console.error(message, error ?? ''),
    });
    // A laptop that slept past a check, or a screen locked overnight, checks as soon as it is back (#126).
    powerMonitor.on('resume', () => updates?.wake());
    powerMonitor.on('unlock-screen', () => updates?.wake());
  } catch (e) {
    // The hidden main window never opens on a half-booted app.
    if (!win.isDestroyed()) win.destroy();
    const message = errorMessage(e);
    telemetry.exception(e, { source: 'boot' }, 'critical');
    console.error(e);
    void telemetry.flush();
    if (reporter.active) {
      reporter.fail(message);
      // Closing the failed splash (Cmd+W) must not leave a windowless, half-booted app on macOS.
      splashWin?.once('closed', () => app.quit());
    } else {
      dialog.showErrorBox('Shellie could not start', message);
      app.quit();
    }
  }
}

/**
 * The smoke check's pty goes through a terminal host of its own, in a temp user data folder: it proves the packaged
 * runtime copies out, starts on plain Node and loads node-pty, without touching the user's host or terminals.
 * Shut down and removed afterwards.
 */
async function smokeWithTerminalHost(): Promise<boolean> {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-smoke-'));
  // The folder as the app derives it, with the temp folder as local app data: on Windows the same layout, kept apart
  // from the user's host.
  const { root: hostDir, files } = terminalHostLocation({
    userData,
    packaged: app.isPackaged,
    platform: process.platform,
    env: { LOCALAPPDATA: userData },
  });
  const client = new TerminalHostClient({
    files,
    launch: hostLauncher({
      platform: createPlatform(),
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appDir: app.getAppPath(),
      userData,
      hostDir,
    }),
    // A cold CI runner can take a while to copy the runtime and start Node.
    connectTimeoutMs: 15_000,
  });
  try {
    return await runSmoke({
      terminals: new TerminalManager(client),
      platform: createPlatform(),
      log: (line) => console.error(line),
      openCode: openCodeRemote.reader(openCodeDbPath()),
      git: gitHost,
      programs,
    });
  } finally {
    const closed = client.closed();
    await client.shutdown();
    await withTimeout(closed, 5000, () =>
      console.error('smoke: the terminal host did not close'),
    );
    await fs
      .rm(userData, { recursive: true, force: true, maxRetries: 5 })
      .catch(() => undefined);
  }
}

if (process.env.SHELLIE_SMOKE === '1') {
  // Packaged-app smoke check for CI: one pty, then exit. No window, no stores, no single-instance lock.
  app
    .whenReady()
    .then(smokeWithTerminalHost)
    .then((ok) => {
      if (ok) console.log('SHELLIE_SMOKE_OK');
      app.exit(ok ? 0 : 1);
    })
    .catch((e) => {
      console.error(e);
      app.exit(1);
    });
} else if (!started && !app.requestSingleInstanceLock()) {
  // A second Shellie (a double launch, or a stray relaunch of Shellie.exe) hands over to the first one.
  app.quit();
} else if (!started) {
  // shellie:// links open Shellie (the join link). Packaged builds only: a dev run would take the link from the
  // installed app; it takes one as an argument instead. macOS also has the scheme in Info.plist (forge.config.mts).
  if (app.isPackaged) registerJoinScheme();
  pendingJoin = joinLinkIn(process.argv);
  // macOS hands the link over here, also on a cold start (before ready).
  app.on('open-url', (e, url) => {
    e.preventDefault();
    openJoinLink(url);
  });
  app.on('second-instance', (_e, argv) => {
    const link = joinLinkIn(argv);
    if (link) openJoinLink(link);
    // The splash while booting (nothing when it is off: the main window is still hidden), else the main window.
    const win = booting ? splashWin : mainWindow;
    const target = win && !win.isDestroyed() ? win : null;
    if (!target) return;
    if (target.isMinimized()) target.restore();
    target.focus();
  });
  app
    .whenReady()
    .then(() => {
      appReadyMs = process.uptime() * 1000;
      gitHost.warm();
      // Packaged macOS builds get the icon from the bundle; in dev the Dock shows Electron's.
      if (process.platform === 'darwin' && !app.isPackaged)
        app.dock?.setIcon(icon);
      const menu = appMenu(process.platform, app.isPackaged);
      if (menu.kind === 'template')
        Menu.setApplicationMenu(Menu.buildFromTemplate(menu.template));
      else if (menu.kind === 'none') Menu.setApplicationMenu(null);
      return boot();
    })
    // boot reports its own failures on the splash; this catches the ones before it exists (settings load).
    .catch((e) => {
      console.error(e);
      app.quit();
    });
}

app.on('activate', () => {
  // During boot the main window is created (with its handlers) by boot itself.
  if (booting || BrowserWindow.getAllWindows().length > 0) return;
  const w = createWindow();
  w.once('ready-to-show', () => w.show());
  mainWindow = w;
});

app.on('window-all-closed', () => {
  // A splash that closes or dies before the main window exists must not end the boot.
  if (booting) return;
  if (process.platform !== 'darwin') app.quit();
});

/** Asks whether the running terminals keep running after the quit; "Don't ask again" stores the answer. */
async function askAboutTerminals(running: number): Promise<'keep' | 'stop'> {
  const options = {
    type: 'question' as const,
    ...quitQuestion(running),
    defaultId: 0,
    // Escape keeps them: nothing is lost that way.
    cancelId: 0,
    noLink: true,
  };
  const parent = questionParent(mainWindow);
  try {
    const r = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);
    const choice = r.response === 1 ? 'stop' : 'keep';
    if (r.checkboxChecked)
      await quitHooks
        ?.remember(choice)
        .catch((e) => console.error('[quit] could not save the answer', e));
    return choice;
  } catch (e) {
    console.error('[quit] could not ask about the terminals', e);
    return 'keep';
  }
}

/** Ends the terminals as decided: handed to the terminal host (they keep running), or killed and waited for. */
function endTerminals(decision: 'keep' | 'stop'): Promise<unknown> | null {
  if (decision === 'keep') {
    // A setup fix is never handed over: it ends with the app.
    void terminals.kill(SETUP_TERMINAL_ID);
    if (quitHooks) return quitHooks.handOver();
    terminals.detachAll();
    return null;
  }
  const ids = terminals.ids();
  // Waited for, so the kills reach the host before main exits.
  const kills = Promise.all(ids.map((id) => terminals.kill(id)));
  // Before boot finished nothing was handed to or taken from the host: leave it be.
  if (!quitHooks) return ids.length ? kills : null;
  // Then the host exits now instead of idling for ten minutes, unless it runs a terminal no tab took back.
  return kills
    .catch(() => undefined)
    .then(() => stopHostWhenIdle(terminalHost))
    .catch((e) => console.error('[quit] could not stop the terminal host', e));
}

const quitFlow = createQuitFlow({
  decide: () => {
    // Nothing runs while booting (or on a Squirrel event quit), so nothing is asked then.
    const running = terminals
      .ids()
      .filter((id) => !isSetupTerminal(id) && terminals.isRunning(id)).length;
    const setting = quitHooks?.setting() ?? 'stop';
    return { action: quitAction({ setting, running, updateRestart }), running };
  },
  ask: askAboutTerminals,
  endTerminals,
  quit: () => app.quit(),
});

app.on('before-quit', (e) => {
  // The uninstall cleanup quits again once it is done.
  if (uninstalling) return e.preventDefault();
  if (!quitFlow.beforeQuit()) return e.preventDefault();
  // A running dream is stopped as on suspend; will-quit waits for it, at most 3 s.
  dreamsQuit ??= dreams?.quit(3000) ?? null;
  dreams?.stop();
  // A running bot is stopped and gives its item back; one that is not running just stops looking.
  botsQuit ??= bots?.atWork() ? bots.quit() : null;
  bots?.stop();
  // Running fetches stop and stay on the list: the next launch starts them over. Every path that cancels the quit
  // returns above; one added below this line would leave the queue stopped for the session.
  const fetching = fetchQueue?.fetching() ?? false;
  const fetchesStopped = fetchQueue?.stop() ?? null;
  fetchesQuit ??= fetching ? fetchesStopped : null;
  // No project report starts a build during quit's waits.
  projectReports?.dispose();
  stopTime();
  docsWatcher.stopAll();
  gitDirWatcher.stopAll();
  // The receiver lets go of the port first, so a host keeping the terminals can take it.
  stopUsage();
  terminalsQuit = quitFlow.end();
  stopBudget();
  closeAgentRuns();
  stopLedger();
  stopBrains();
  stopReader();
  updates?.stop();
  stallWatchdog?.stop();
  // A dream or bot stopped by the quit still asks what it used.
  void Promise.allSettled([dreamsQuit, botsQuit]).then(() =>
    openCodeRemote.stop(),
  );
});

let quitHeld = false;
app.on('will-quit', (e) => {
  // Hold the quit for the last time writes and one best-effort telemetry send (at most 2 s), then exit.
  const sendTelemetry = telemetry !== NoopTelemetry;
  if (
    quitHeld ||
    (!sendTelemetry &&
      timeWrites.size === 0 &&
      !dreamsQuit &&
      !botsQuit &&
      !fetchesQuit &&
      !terminalsQuit)
  )
    return;
  quitHeld = true;
  e.preventDefault();
  if (sendTelemetry) health?.report();
  if (sendTelemetry)
    telemetry.event('app.quit', undefined, {
      sessionMinutes: (Date.now() - sessionStart) / 60_000,
    });
  void Promise.race([
    Promise.allSettled([
      ...timeWrites,
      ...(sendTelemetry ? [telemetry.flush()] : []),
      ...(dreamsQuit ? [dreamsQuit] : []),
      ...(botsQuit ? [botsQuit] : []),
      ...(fetchesQuit ? [fetchesQuit] : []),
      ...(terminalsQuit ? [terminalsQuit] : []),
    ]),
    sleep(dreamsQuit || botsQuit || fetchesQuit || terminalsQuit ? 3000 : 2000),
  ]).finally(() => app.exit(0));
});
