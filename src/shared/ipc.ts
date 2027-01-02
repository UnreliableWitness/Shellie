import type { CodexAccess } from './codexAccess';
import type { ServicesView } from './running';
import type { RoomToday } from './roomToday';
import type { LineView } from './line';
import type { LiveBranch, LiveFacts } from './liveView';
import type { LivePulse, LiveRunning } from './liveRunning';
import type { LiveDesign } from './liveSteps';
import type { BrainWork } from './brainWork';
import type { LimitRow } from './limitsView';
import type { DayLimit } from './dayLimit';
import type { Lesson, LessonWords } from './lessons';
import type { ProjectRepository } from './proposedRepository';
import type { CostExport, CostReport, CostReportQuery } from './costReport';
import type { GithubSignInState } from './githubApp';
import type { AskProgress, DreamAskEnded } from './askProgress';
import type {
  AddSourceResult,
  AdoWiki,
  AdoWikiPage,
  BrainAgent,
  BrainConflicts,
  BrainJob,
  BrainOptions,
  BrainBook,
  BrainReads,
  BrainPageRow,
  BrainSearchHit,
  BrainCounts,
  BrainSourceRow,
  Brain,
  BrainView,
  WikiChoice,
  RefreshResult,
  SettleDecision,
  SourcePictures,
  SourceType,
} from './brain';
import type { BrainUse } from './brainUse';
import type {
  AddedRepository,
  PickedRepository,
  BlockedOwner,
  RepositoryChoice,
  TeamBrains,
} from './addProject';
import type { FetchState } from './projectFetch';
import type { KeptEntry, ProjectReport } from './projectReport';
import type { KeepCheck, RemovalCheck } from './workAtRisk';
import type { AskOutcome, AskThread } from './brainAsk';
import type {
  AzureConfig,
  AzureProgress,
  AzureReadResult,
  AzureStatus,
} from './brainAzure';
import type {
  OntologyMap,
  OntologyStatus,
  OntologyText,
} from './brainOntologyMap';
import type { SentenceProblem } from './ontologySentences';
import type { ProjectSave, ProjectView } from './projectView';
import type { RelateStatus } from './projectRelations';
import type { PageLinksView } from './pageLinks';
import type { Taught } from './taught';
import type { TrainingSurvey, WaysView, WayWords } from './ways';
import type {
  AccessGiven,
  AccessList,
  BrainActivityEntry,
  BrainHome,
  BrainReaders,
  BrainHomeInput,
  DiscoveredBrain,
  FolderInspect,
  FolderShareResult,
  JoinPreview,
  JoinProjectChoice,
  ShareStep,
  TeamsLook,
} from './brainShare';
import type { SignInForProject } from './projectConnection';
import type { BrainRunsView } from './brainRuns';
import type { ColorScheme } from './theme';
import type {
  DreamFileDiff,
  DreamFileTexts,
  DreamingSettings,
  DreamView,
  DreamWait,
} from './dreams';
import type { BotText } from './botAsk';
import type { Every, Weight } from './botAudit';
import type { ItemAsked, ItemField, ItemPlaces } from './workItemForm';
import type { BotsSettings } from './bots';
import type { BuildLive, BuildLiveChange } from './buildLive';
import type {
  BotWork,
  BuildActed,
  BuildTakenOver,
  BuildView,
} from './buildView';
import type {
  AuditItemForm,
  AuditView,
  BotPick,
  BotRunLog,
  BotRunRow,
  BotRunView,
  BotSaved,
  BotsView,
  BotTeam,
  KeeperAnswer,
  KeeperQuestionAnswer,
  BotTeamRun,
  BotTeamWeek,
} from './botView';
import type { BotOnItem, StartableBot } from './botStart';
import type { BotTarget } from './botTracker';
import type {
  Environment,
  EnvironmentInfo,
  ImportPlan,
  ImportRequest,
  ImportResult,
  LeakState,
  PendingRun,
  SecretInput,
  SecretView,
  SecretsStatus,
} from './secrets';
import type { TrackerProvider } from './trackers';
import type { TerminalFailure } from './terminalFailure';
import type {
  CommandsReview,
  RepositorySettings,
  AcceptResult,
  ShownCommands,
} from './commandsReview';
import type { ConfigSource, OverrideKey, PageCommands } from './repoConfig';
import type { PageSettings } from './projectPages';
import type { GitAuthHint } from './gitAuth';
import type {
  NumberedItem,
  AgentCommands,
  Connection,
  ConnectionInput,
  GithubBoard,
  ConnectionPatch,
  CreateTaskInput,
  DiscardChecks,
  FinishChecks,
  FinishOptions,
  FinishRowResult,
  GitSummary,
  Iteration,
  ShellieConfig,
  PullRequestRef,
  DocFile,
  SessionDoc,
  NewTerminal,
  Repo,
  RepoOverrides,
  SetupEvent,
  CopyEntry,
  StartSettings,
  SetupState,
  Sprint,
  SprintItem,
  SprintIteration,
  Task,
  TaskView,
  TerminalDef,
  WorkItemFacts,
  WorkItemRef,
  WorkItemSearch,
  WorkItemSummary,
  WorkItemTypeMeta,
  Workspace,
} from './types';
import type {
  AppSettings,
  Rate,
  UnpricedModel,
  ReceiverStatus,
  TaskUsage,
  UsageTool,
} from './usage';
import type { AgentId, AgentsDetected } from './agents';
import type {
  SetupFix,
  SetupFixState,
  SetupFixStatus,
  SetupReport,
  SetupStep,
} from './setup';
import type { RepoInspection } from './repoInspection';
import type { EditorChoice, EditorId, EditorOptions } from './editors';
import type { RendererTelemetry } from './telemetry';
import type { Look } from './look';
import type { TitleBarKind } from './titleBar';
import type { DropLogRecord } from './dropLog';
import type { LocalItemTime, TaskTime, WeekTime } from './time';
import type { AttentionSnapshot, AttentionView } from './attention';
import type { Vendor } from './budget';
import type { BudgetToday } from './budgetToday';
import type { BudgetView } from './budgetView';
import type { UnattendedView } from './unattended';
import type { CostServerStatus } from './costServer';
import type { ReaderMarkSet, ReaderStatus } from './reader';
import type { ReadingBrain } from './reading';
import type { InvoiceView, UnreadText } from './invoiceText';
import type { PrDraft } from './prDraft';
import type { HomePeriod, HomeSnapshot, HomeStats } from './home';
import type { PulseSnapshot } from './pulse';
import type {
  FileContent,
  NewReviewComment,
  ReviewCount,
  ReviewFileRef,
  ReviewFiles,
  ReviewScope,
  ReviewState,
} from './review';

export type RestartOptions = { withoutProjectConfig?: boolean };

/**
 * How the join screen signs in for a brain's tracker: as `SignInForProject`, or with the connect screens' GitHub
 * sign-in (`github:connect:*`), whose token main uses and never sends.
 */
export type TrackerSignIn = SignInForProject | { signIn: true };

/**
 * The token a GitHub connect call uses: the device flow's (held in main), one the person typed, or a saved
 * connection's.
 */
export type GithubAuth =
  | { signIn: true }
  | { pat: string }
  | { connectionId: string };

/** One permission of a token. `read-only-checked`: it reads; whether it writes shows only when it is used. */
export type TokenLine = {
  permission: string;
  state: 'ok' | 'read-only-checked' | 'missing' | 'unknown';
  /** What to add after its name; empty when all is well. */
  say: string;
};
export type TokenCheckInput =
  | {
      host: 'azure-devops';
      organizationUrl: string;
      pat: string;
      project?: string;
    }
  | { host: 'github'; pat: string; owner?: string };
export type TokenCheck = {
  user: string | null;
  lines: TokenLine[];
  /** Why the token cannot be used at all, else null. */
  problem: string | null;
  ok: boolean;
};

/** What a new sign-in repaired (project names), or that it is another account's and nothing was saved. */
export type FixedSignIns =
  | { fixed: string[]; skipped: { name: string; why: string }[] }
  | { otherAccount: { was: string; now: string } };

export type GithubOwner = { login: string; kind: 'organization' | 'user' };

/** How the connect screen's sign-in stands. Never carries the token. */
export type GithubConnectState = {
  state: 'idle' | 'waiting' | 'signed-in' | 'expired' | 'denied' | 'failed';
  login: string | null;
  message: string | null;
};

/** Where a repository's settings are: on its page in the project (with the base branch it sets), or not. */
export type PageState =
  | { state: 'none' }
  | { state: 'settings'; base: string | null }
  | { state: 'unreadable'; reason: string };

/** Request/response channels. `args` is the tuple the renderer passes; `result` is what main resolves. */
export type Channels = {
  'repos:list': { args: []; result: Repo[] };
  /** What Shellie finds in a folder and the `.shellie.yml` it would write; throws when it is not a git repository. */
  'repos:inspect': { args: [folder: string]; result: RepoInspection };
  /**
   * Whether the settings of the repository in `folder` would come from its page in the project of `connectionId`;
   * `unreadable`: that could not be read, with a sentence that says why. For Add a repository, before it is added.
   */
  'repos:pageState': {
    args: [folder: string, connectionId: string | null];
    result: PageState;
  };
  /** The added repositories whose settings are in their project, or may be there and cannot be read, by id. */
  'repos:pageStates': { args: []; result: Record<string, PageState> };
  /** The repositories added for a GitHub project, with their names on GitHub (what an issue's `project` names); empty for Azure DevOps. */
  'repos:githubNames': {
    args: [connectionId: string];
    result: { repoId: string; name: string }[];
  };
  'repos:add': {
    args: [
      folder: string,
      options?: {
        writeConfig?: string;
        baseBranch?: string;
        connectionId?: string | null;
      },
    ];
    result: Repo;
  };
  /**
   * Forgets a repository. One Shellie fetched (`managed`, inside the workspaces folder) also has its folder deleted,
   * with the worktrees of finished tasks beside it, only with `deleteFolder` (the person confirmed what
   * `repos:removeCheck` showed); without it such a removal is refused. Open tasks, or a terminal or unfinished task in
   * the folder, refuse it.
   */
  'repos:remove': {
    args: [
      id: string,
      /** `seen`: the `RemovalCheck.seen` of the question the person confirmed. */
      options?: { deleteFolder?: boolean; seen?: string },
    ];
    result: void;
  };
  /** The person read where their old folder is after "Let Shellie keep it": the Project view no longer names it. */
  'repos:dismissKept': { args: [id: string]; result: void };
  /**
   * The person confirmed that their own folder's remote, which differs from the project's repository page (a fork, a
   * moved repository), is right (`identity`: the remote's identity the report showed); null takes it back. The
   * project report then says so quietly while the folder's remote is still that one.
   */
  'repos:acceptRemote': {
    args: [id: string, identity: string | null];
    result: Repo;
  };
  /**
   * "Use another folder": the repository's record (same id) now points at `folder`. Refused, with a sentence, while
   * an open task has a workspace of it, and when the folder's address is not the repository's. The old folder stays.
   */
  'repos:usePath': {
    args: [repoId: string, folder: string, o?: { acceptFork?: string }];
    /**
     * `fork`: the folder's address, when it looks like a fork of the repository; call again with `acceptFork` set to
     * it to use the folder anyway (main accepts only while the folder still has that address).
     */
    result:
      | {
          ok: true;
          /** The local files Shellie kept for its own copy, and where they stay. */
          kept?: { folder: string; files: string[] };
        }
      | { ok: false; reason: string; fork?: string };
  };
  /** What `repos:remove` would do with a repository and lose, and what refuses it now. Reads only. */
  'repos:removeCheck': { args: [id: string]; result: RemovalCheck };
  'repos:pickFolder': { args: []; result: string | null };
  /** The agent CLIs on this machine; cached per launch unless `force`. */
  'agents:detect': { args: [force?: boolean]; result: AgentsDetected };
  /** The setup check: the cached report, or a fresh one with `force` (or when there is none). */
  'setup:check': { args: [force?: boolean]; result: SetupReport };
  /** The last setup report, or null before the first check; never starts one (Home and the Get started cards). */
  'setup:cached': { args: []; result: SetupReport | null };
  /** What can be fixed on this computer now: per problem line, the ways that can run here (installers probed). */
  'setup:fixes': { args: []; result: SetupFix[] };
  /**
   * Runs the ways in order in the setup terminal (one at a time: a second run rejects), stopping at the first that
   * does not fix its line; resolves when started. Progress comes as `setup:fixState`. It resolves with the terminal
   * also when nothing was spawned: the last `setup:fixState` then says why (`running: false` with `outcome: 'ok'`
   * and `checkId: null` when every step's line was already ok; `outcome: 'failed'` when a step's way is not offered
   * here any more). Kill or stop of the setup terminal stops the run; restart is refused (run it again instead).
   * Rejects "Nothing to run" when `steps` is not a non-empty list of `{ checkId, wayId }` strings.
   */
  'setup:run': {
    args: [steps: SetupStep[]];
    result: TerminalDef;
  };
  /** Stops a run: its process tree is killed, the run reports cancelled. */
  'setup:stop': { args: []; result: void };
  /**
   * The runner's current run, or the last run's end until a new run or `setup:fixClear`: a page opened mid-run (or
   * after it) shows it. A run keeps going when its page is left.
   */
  'setup:fixStatus': { args: []; result: SetupFixStatus | null };
  /** Forgets the last run's end (the panel was closed); a running run is kept. */
  'setup:fixClear': { args: []; result: void };
  /** Saves git's global name and email (rejects empty or malformed input), then probes the line again. */
  'setup:identity': {
    args: [name: string, email: string];
    result: SetupReport;
  };
  /** OpenCode's `provider/model` ids from `opencode models` (no model call); cached per launch; null when it cannot be read. */
  'agents:opencodeModels': { args: []; result: string[] | null };
  /** The models Codex offers, from the list it keeps itself; null when it has none yet. */
  'agents:codexModels': { args: []; result: string[] | null };
  /** One short question to an agent's model, from an empty folder. Nothing is saved. */
  'agents:testModel': {
    args: [agent: AgentId, model: string];
    result: { ok: true } | { ok: false; message: string };
  };
  /** The repo's config with its overrides on top; `sources` per key, `file` the values the file alone gives. */
  'repos:config': {
    args: [repoId: string];
    result: {
      config: ShellieConfig;
      sources: Record<OverrideKey, ConfigSource>;
      file: Partial<RepoOverrides>;
      /** Why `.shellie.yml` or the project's page could not be read; null when it was fine or there is none. */
      fileError: string | null;
      /** `fileError` is about the settings in the project, not about `.shellie.yml`. */
      pageUnread?: true;
      /**
       * Present when the settings come from the repository's page in the project. `config` then holds the commands
       * that may run here; `commands` are the page's own (null: the page does not set it), `defaults` what Shellie does
       * by itself for such a field, and `waits` the fields that wait for a yes on this computer. `settings` is the
       * whole page, so a value changed on this computer can show the project's beside it.
       */
      page?: {
        settings: PageSettings;
        commands: PageCommands;
        defaults: PageCommands;
        waits: (keyof PageCommands)[];
      };
    };
  };
  /** Masked views only; a repo id also returns the All repositories ones. */
  'secrets:list': { args: [scope: string]; result: SecretView[] };
  'secrets:save': { args: [input: SecretInput]; result: SecretView };
  'secrets:delete': { args: [id: string]; result: void };
  /** The plain value of one environment, for a held reveal; main logs the reveal (never the value). */
  'secrets:reveal': { args: [id: string, env: Environment]; result: string };
  /**
   * Looks in the repo's known places and .NET user secrets and compares with what the repo has stored: masks and keys
   * only; main keeps the values by key for the import.
   */
  'secrets:importPlan': { args: [repoId: string]; result: ImportPlan };
  /** Saves the picked keys' values (resolved in main), then the chosen file rewrites; forgets the held values. */
  'secrets:import': { args: [request: ImportRequest]; result: ImportResult };
  /** Forgets the values the last discovery of the repo holds in main (the import page closed). */
  'secrets:forget': { args: [repoId: string]; result: void };
  /** The repo's secrets status for the manager's panel. */
  'secrets:status': { args: [repoId: string]; result: SecretsStatus };
  /**
   * Rewrites the copied env files of the repo's open tasks (one task with `taskId`) without the stored keys and
   * starts their secret-holding tabs again; agent tabs are never touched. Returns the cleaned task ids.
   */
  'secrets:cleanWorktrees': {
    args: [repoId: string, taskId?: string];
    result: string[];
  };
  /** The environment Start uses for the repo: Development or Test, never UAT or Production. */
  'secrets:repoDefault': { args: [repoId: string]; result: Environment };
  'secrets:setRepoDefault': {
    args: [repoId: string, env: Environment];
    result: void;
  };
  'connections:list': { args: []; result: Connection[] };
  'connections:save': { args: [input: ConnectionInput]; result: Connection };
  /** Changes a connection's name or settings without its token; no sign-in, status kept. */
  'connections:update': {
    args: [id: string, patch: ConnectionPatch];
    result: Connection;
  };
  'connections:remove': { args: [id: string]; result: void };
  'connections:verify': { args: [id: string]; result: Connection };
  /** Signs in with a new token (`pat`) or a connection's stored one (`connectionId`, its own organization) and lists the projects; saves nothing. */
  'connections:probe': {
    args: [
      input: { organizationUrl: string; pat?: string; connectionId?: string },
    ];
    result: {
      user: string;
      uniqueName: string | null;
      projects: { id: string; name: string }[];
      /** False when the token signs in but is refused the project list (no Project and Team: Read). */
      canListProjects: boolean;
    };
  };
  /** One `connections:save` per project (named `<org>/<project>`), skipping projects the organization already has a connection for. */
  'connections:saveMany': {
    args: [
      input: {
        organizationUrl: string;
        pat?: string;
        connectionId?: string;
        projects: string[];
        workItemOnStart: StartSettings;
        provider: TrackerProvider;
      },
    ];
    result: Connection[];
  };
  /**
   * Connecting a GitHub project. `start` asks GitHub a code for the device flow (scopes repo, project, workflow)
   * and opens nothing; how it goes arrives as `github:connect:state` events. The token stays in main.
   */
  /** What a pasted token can do, before anything is saved. */
  'token:check': { args: [input: TokenCheckInput]; result: TokenCheck };
  /**
   * A new sign-in for this project and every other rejected one of the same account. Another account answers
   * `otherAccount` and saves nothing until told to; it then repairs only this project.
   */
  'connections:fixSignIn': {
    args: [
      connectionId: string,
      auth: GithubAuth,
      o?: { otherAccount?: boolean },
    ];
    result: FixedSignIns;
  };
  /** One stored GitHub sign-in per account, for the Add project page's list. Only the id of a project that has it. */
  'addProject:sources': {
    args: [];
    result: { connectionId: string; login: string | null; host: 'github' }[];
  };
  /** The repositories a sign-in reaches, last pushed first; `more`: GitHub has others. */
  'addProject:repositories': {
    args: [auth: GithubAuth];
    result: {
      login: string;
      missingScopes: string[];
      repositories: RepositoryChoice[];
      more: boolean;
      /** The account's organizations that hide theirs. */
      blocked: BlockedOwner[];
    };
  };
  /** One repository by its owner and name (a pasted link), or why its owner hides it. */
  'addProject:find': {
    args: [auth: GithubAuth, owner: string, name: string];
    result: RepositoryChoice | BlockedOwner;
  };
  /** The brains a team shared under an owner; kept for some minutes unless `fresh`. */
  'addProject:brains': {
    args: [
      auth: GithubAuth,
      owner: string,
      ownerKind: 'organization' | 'user',
      fresh?: boolean,
    ];
    result: TeamBrains;
  };
  /** The name and email of a GitHub project's sign-in, to put on commits; null for another project. */
  'addProject:person': {
    args: [connectionId: string];
    result: { name: string; email: string } | null;
  };
  /** The project each repository has here already, and its folder on this computer; in the order of the names. */
  'addProject:states': {
    args: [owner: string, names: string[]];
    result: {
      projectId: string | null;
      here: { repoId: string; folder: string } | null;
    }[];
  };
  /**
   * Makes a project of one or several repositories of one owner: saves it with the sign-in, then links the folders that
   * are here and downloads the others. What is wrong with one of them is said before anything is saved.
   */
  'addProject:add': {
    args: [
      input: {
        auth: GithubAuth;
        owner: string;
        title: string;
        repositories: PickedRepository[];
        board: GithubBoard | null;
        workItemOnStart: StartSettings;
      },
    ];
    result: { connection: Connection; repositories: AddedRepository[] };
  };
  /**
   * Adds repositories to a GitHub project that is there. `everyone`: to its brain first, so the team gets them too;
   * `note`: why they are on this computer only.
   */
  'addProject:into': {
    args: [
      input: {
        connectionId: string;
        auth: GithubAuth;
        repositories: PickedRepository[];
        everyone: boolean;
      },
    ];
    result: { repositories: AddedRepository[]; note: string | null };
  };
  'github:connect:start': {
    args: [];
    result: { userCode: string; verificationUri: string };
  };
  /** Stops the sign-in and drops its token. */
  'github:connect:cancel': { args: []; result: void };
  /** Who signed in with it and made no project yet; null without one. */
  'github:connect:held': { args: []; result: string | null };
  /** Opens GitHub's device page (https://github.com/login/device). */
  'github:connect:openPage': { args: []; result: void };
  /** Who the token is, the owners it can connect (the user first) and the scopes it lacks. */
  'github:connect:probe': {
    args: [auth: GithubAuth];
    result: {
      login: string;
      owners: GithubOwner[];
      missingScopes: string[];
    };
  };
  /** The owner's open boards; `note` says why there are none GitHub would show (single sign-on, a refusal). */
  'github:connect:boards': {
    args: [auth: GithubAuth, owner: string];
    result: { boards: GithubBoard[]; note: string | null };
  };
  /**
   * Checks the token and saves the project. With `connectionId` the stored token is kept (changing the board);
   * with `tokenFor` the new token replaces that project's (Update token). Otherwise a new project, refused for an
   * owner and board another project already has.
   */
  'github:connect:save': {
    args: [
      input: {
        auth: GithubAuth;
        /** Update token: the project whose token this replaces. */
        tokenFor?: string;
        owner: string;
        ownerKind: 'organization' | 'user';
        board: GithubBoard | null;
        workItemOnStart: StartSettings;
      },
    ];
    result: Connection;
  };
  'repos:setConnection': {
    args: [repoId: string, connectionId: string | null];
    result: Repo;
  };
  'repos:setWorkItemOnStart': {
    args: [repoId: string, settings: StartSettings];
    result: Repo;
  };
  /** Drops the repo's own value, so it inherits its project's again. */
  'repos:clearWorkItemOnStart': {
    args: [repoId: string];
    result: Repo;
  };
  /** The repo's own Claude Code and OpenCode start commands; an empty one means the default. */
  'repos:setAgentCommands': {
    args: [repoId: string, commands: AgentCommands];
    result: Repo;
  };
  /** One setting that wins over `.shellie.yml`; null removes it. */
  'repos:setOverride': {
    args: [repoId: string, key: OverrideKey, value: unknown];
    result: Repo;
  };
  /** The state of each `copy:` entry, and ignored env files not listed (Settings). */
  'repos:copyEntries': {
    args: [repoId: string];
    result: { entries: CopyEntry[]; suggestions: string[] };
  };
  /** Shows a file inside the repo (or, with null, the repo folder) in the file manager. */
  'repos:reveal': { args: [repoId: string, rel: string | null]; result: void };
  /** A file picked inside the repo, repo-relative with forward slashes; null when cancelled. Refuses a file outside. */
  'repos:pickFile': { args: [repoId: string]; result: string | null };
  /** Opens `.shellie.yml` (or `.miac.yml`) in the repo's editor. */
  'repos:openConfigFile': { args: [repoId: string]; result: void };
  /** Writes `.shellie.yml` with the settings that differ from the defaults, then drops the overrides. */
  'repos:createConfigFile': { args: [repoId: string]; result: Repo };
  /** Clearing the mark makes a repo found in a task a normal repo. */
  'repos:setDiscovered': {
    args: [repoId: string, discovered: boolean];
    result: Repo;
  };
  'tasks:prAvailability': {
    args: [taskId: string, workspaceId?: string];
    result: {
      available: boolean;
      reason: string | null;
      target: string | null;
    };
  };
  'tasks:prStatus': {
    args: [taskId: string, workspaceId?: string];
    result: PullRequestRef | null;
  };
  'workItems:currentIteration': {
    args: [connectionId: string];
    result: Iteration | null;
  };
  'workItems:search': {
    args: [connectionId: string, search: WorkItemSearch];
    result: WorkItemSummary[];
  };
  /** The items with this number, closed ones too: at most one, or on GitHub one per repository of the project. */
  'workItems:byNumber': {
    args: [connectionId: string, n: number];
    result: NumberedItem[];
  };
  /**
   * A sprint in backlog order: the chosen iteration of `team` (a name; the default team without one), else the
   * current one. `iteration: null` when the project has no current sprint or the chosen one is gone.
   */
  'workItems:sprint': {
    args: [connectionId: string, iterationId?: string, team?: string];
    result: Sprint;
  };
  /**
   * Every sprint, past, current and future, of each of my teams in the project, tagged with the team; with fewer than
   * two teams, the default team's sprints untagged.
   */
  'workItems:iterations': {
    args: [connectionId: string];
    result: SprintIteration[];
  };
  /** The project's work item types with icons as data URLs and state colors; cached in main for the session. */
  'workItems:types': {
    args: [connectionId: string];
    result: WorkItemTypeMeta[];
  };
  /** One work item, live; null when it is gone or unreadable. */
  'workItems:get': {
    /** `project` is the item's place (its Azure DevOps project or GitHub repository); the connection's own when null. */
    args: [connectionId: string, id: string, project?: string | null];
    result: SprintItem | null;
  };
  'shell:openExternal': { args: [url: string]; result: void };
  /** Saves text as a CSV (with a byte order mark) through a save dialog; the path, or null when cancelled. */
  'file:saveCsv': {
    args: [name: string, text: string];
    result: { path: string } | null;
  };
  /** Shows a file in Finder or Explorer. */
  'shell:showInFolder': { args: [path: string]; result: void };
  'docs:list': { args: [taskId: string]; result: { files: DocFile[] } };
  /** The task's session docs (every workspace, plus files outside them); the target names the task. */
  'docs:session': { args: [taskId: string]; result: { files: SessionDoc[] } };
  'docs:read': {
    args: [taskId: string, path: string];
    result: { text: string; mtimeMs: number };
  };
  'docs:asset': { args: [taskId: string, path: string]; result: string };
  'docs:resolve': {
    args: [taskId: string, path: string];
    result: {
      path: string;
      kind: 'md' | 'html' | 'file';
      workspaceId?: string;
    } | null;
  };
  /**
   * A `shellie-view:` URL for an HTML file to show in a tab: worktree-relative, or an absolute path outside the
   * worktrees (any `.html`/`.htm` file the developer clicked).
   */
  'html:open': {
    args: [taskId: string, path: string];
    result: { url: string; name: string };
  };
  /** Opens the same HTML file in the default browser. */
  'html:openExternal': { args: [taskId: string, path: string]; result: void };
  /** Installed editors; `refresh` looks again instead of using this launch's cached detection. */
  'editor:installed': { args: [refresh?: boolean]; result: EditorChoice[] };
  /** `refresh` detects the installed editors again (the menu opening). */
  'editor:options': {
    args: [taskId: string, workspaceId?: string, refresh?: boolean];
    result: EditorOptions;
  };
  'editor:openFolder': {
    args: [
      taskId: string,
      workspaceId: string | undefined,
      o: { editorId?: EditorId; solution?: string },
    ];
    result: void;
  };
  /** Opens the workspace's worktree folder in Explorer or Finder. */
  'editor:showFolder': {
    args: [taskId: string, workspaceId?: string];
    result: void;
  };
  /** Opens a worktree file (root-relative) at a line in the chosen editor, or in `editorId`. */
  'editor:openFile': {
    args: [
      taskId: string,
      workspaceId: string | undefined,
      path: string,
      line?: number,
      editorId?: EditorId,
    ];
    result: void;
  };
  'docs:openInEditor': {
    args: [taskId: string, path: string, line?: number, col?: number];
    result: void;
  };
  'docs:reveal': { args: [taskId: string, path: string]; result: void };
  'docs:watch': {
    args: [taskId: string, on: boolean];
    result: { live: boolean };
  };
  'links:open': { args: [url: string]; result: void };
  /** Everything the task changed in the scope, per repo; a repo that fails carries `error`. */
  'review:files': {
    args: [taskId: string, scope: ReviewScope];
    result: ReviewFiles;
  };
  /** How many files All changes lists across the task's repos, for the Changes badge; a failing repo counts none. */
  'review:count': { args: [taskId: string]; result: number };
  /** The files and lines All changes holds, per repo, for the Build page; a failing repo is left out. */
  'review:counts': { args: [taskId: string]; result: ReviewCount[] };
  'review:file': {
    args: [
      taskId: string,
      workspaceId: string,
      file: ReviewFileRef,
      scope: ReviewScope,
    ];
    result: FileContent;
  };
  /** The comments, located again in the current files. */
  'review:state': { args: [taskId: string]; result: ReviewState };
  'review:addComment': {
    args: [taskId: string, input: NewReviewComment];
    result: ReviewState;
  };
  'review:updateComment': {
    args: [
      taskId: string,
      id: string,
      patch: { text?: string; status?: 'open' | 'resolved' },
    ];
    result: ReviewState;
  };
  'review:deleteComment': {
    args: [taskId: string, id: string];
    result: ReviewState;
  };
  'review:markSent': {
    args: [taskId: string, ids: string[]];
    result: ReviewState;
  };
  /** Discards one listed file's changes in the scope (`all` or `uncommitted`): restored to the scope's base side, or deleted when new there. */
  'review:discard': {
    args: [
      taskId: string,
      workspaceId: string,
      path: string,
      scope: ReviewScope,
    ];
    result: void;
  };
  /** Holds the file and git-dir watchers of one worktree (a docs target); `live` false means poll. */
  'review:watch': {
    args: [target: string, on: boolean];
    result: { live: boolean };
  };
  /**
   * Gives a task that is there this work item, or none; its earlier cost goes along. `note`: what of "Work items on
   * start" failed, with the item given all the same.
   */
  'tasks:setWorkItem': {
    args: [taskId: string, item: WorkItemRef | null];
    result: { task: Task; note: string | null };
  };
  /** What a new work item of the task can be, and who can read it there. Asks the tracker. */
  'tasks:itemForm': { args: [taskId: string]; result: ItemPlaces };
  /** What the project asks of a new item of this type, beside its title and text. Asks the tracker. */
  'tasks:itemFields': {
    args: [taskId: string, type: string];
    result: ItemField[];
  };
  /** Makes a work item, given to this person, and gives it to the task as `tasks:setWorkItem` does. */
  'tasks:makeWorkItem': {
    args: [taskId: string, o: ItemAsked];
    result: { task: Task; note: string | null };
  };
  /** An agent drafts a new item from what was done in the task; its cost is the task's. Null when it was stopped. */
  'tasks:draftItem': {
    args: [taskId: string];
    result: { title: string; text: string } | { error: string } | null;
  };
  'tasks:stopItemDraft': { args: [taskId: string]; result: void };
  /** What a person should know before `tasks:setWorkItem`. */
  'tasks:workItemFacts': {
    args: [taskId: string, item: WorkItemRef | null];
    result: WorkItemFacts;
  };
  'tasks:list': { args: []; result: TaskView[] };
  'tasks:create': { args: [input: CreateTaskInput]; result: Task };
  /**
   * Switches the task's secrets to another environment and restarts the tabs that hold secrets (never agent tabs).
   * UAT and Production are refused unless `confirmed` is true; Production lasts the productionMinutes setting.
   */
  'tasks:setEnvironment': {
    args: [taskId: string, env: Environment, confirmed?: boolean];
    result: Task;
  };
  /**
   * Sets what Codex may do in the task, and restarts its running Codex tabs on their conversation. A tab whose
   * repository has a Codex command that says it itself is left alone.
   */
  'tasks:setCodexAccess': {
    args: [taskId: string, access: CodexAccess];
    result: Task;
  };
  /** What the environment chip and its confirm show: value counts, the tabs a switch restarts, key names. */
  'tasks:environmentInfo': { args: [taskId: string]; result: EnvironmentInfo };
  'tasks:setupState': { args: [taskId: string]; result: SetupState | null };
  'tasks:retrySetup': { args: [taskId: string]; result: void };
  'tasks:cancelSetup': { args: [taskId: string]; result: void };
  'tasks:gitSummary': {
    args: [taskId: string, workspaceId?: string];
    result: GitSummary;
  };
  'tasks:finishChecks': { args: [taskId: string]; result: FinishChecks };
  /**
   * Finish's Push button: pushes one workspace's branch (the home's when no workspace is named) with the project's
   * token, as the pull request push does. A failure is the result, not a throw, so the page can show git's own text.
   */
  'tasks:pushBranch': {
    args: [taskId: string, workspaceId?: string, confirmLeak?: boolean];
    result: {
      error: string | null;
      auth?: GitAuthHint;
      /** Main refused the push for a stored secret (`found`) or because it could not look (`unchecked`). */
      leak?: 'found' | 'unchecked';
    };
  };
  /** The task's PR drafts (the "what changed and why" of each PR, #111) by workspace id; kept in main for the app session. */
  'prDrafts:get': {
    args: [taskId: string];
    result: Record<string, PrDraft>;
  };
  /**
   * Writes (or writes again) a workspace's PR draft: the task's idle agent tab is asked, else a headless Claude Code
   * or OpenCode run writes it. Resolves with the draft once written, skipped or failed; progress is `prDrafts:changed`.
   */
  'prDrafts:write': {
    args: [taskId: string, workspaceId: string];
    result: PrDraft;
  };
  /** Stops a draft being written; a late answer is ignored. */
  'prDrafts:skip': {
    args: [taskId: string, workspaceId: string];
    result: void;
  };
  /** The developer's own text for a draft, so it outlives the page. */
  'prDrafts:edit': {
    args: [taskId: string, workspaceId: string, text: string];
    result: void;
  };
  /** What a customer reads about the task on an invoice. Each answer is the text as it is then; later changes are `invoice:changed`. */
  'invoice:get': { args: [taskId: string]; result: InvoiceView };
  /** The Finish page opened: drafts the text when there is none of this work and no person decided about it. */
  'invoice:open': { args: [taskId: string]; result: InvoiceView };
  /** Drafts it again. `replace`: also over what a person wrote, which is refused without it. */
  'invoice:write': {
    args: [taskId: string, replace: boolean];
    result: InvoiceView;
  };
  'invoice:type': {
    args: [taskId: string, text: string];
    result: InvoiceView;
  };
  /** A person read it and it is right. */
  'invoice:read': { args: [taskId: string]; result: InvoiceView };
  /** The task has no text, by choice. */
  'invoice:none': { args: [taskId: string]; result: InvoiceView };
  /** The finished tasks of the report's period and filters whose text is not in the Work items export yet. */
  'invoice:unread': { args: [query: CostReportQuery]; result: UnreadText[] };
  /** Sets the project's language for these texts. */
  'invoice:language': {
    args: [taskId: string, language: string];
    result: InvoiceView;
  };
  /** Each row's outcome of the last Finish with workspaces (null before one ran); read after a failed Finish. */
  'tasks:finishResults': {
    args: [taskId: string];
    result: FinishRowResult[] | null;
  };
  /**
   * Brings a finished task back: `setup` is true when its worktree is being made again (Setup page). An `agent`
   * makes that agent the task's only agent tab instead of the agent tabs it had.
   */
  'tasks:reopen': {
    args: [taskId: string, agent?: AgentId];
    result: { setup: boolean };
  };
  /** Retries a done task's leftover worktree folders now (#115); true when nothing is left. */
  'tasks:retryCleanup': { args: [taskId: string]; result: boolean };
  'tasks:finish': {
    args: [taskId: string, options: FinishOptions];
    /** Finish of several workspaces says what it could not do beyond the Finish itself (no failure). */
    result: { warnings: string[] } | void;
  };
  /** What Discard would lose (#124): per workspace its commits no remote has and its uncommitted files. */
  'tasks:discardChecks': { args: [taskId: string]; result: DiscardChecks };
  /**
   * Throws a ready task away (#124): closes its terminals, removes its worktrees and branches (a held folder is
   * retried in the background) and removes the task. Nothing is pushed, booked or written to the work item.
   * Refused when that loses uncommitted files or commits no remote has, unless `confirmDiscardUnsaved` (#244).
   */
  'tasks:discard': {
    args: [taskId: string, confirmDiscardUnsaved?: boolean];
    result: void;
  };
  'tasks:openInEditor': {
    args: [taskId: string, workspaceId?: string];
    result: void;
  };
  /** Looks for other repos' worktrees the task worked in and joins them; returns the ones added. */
  'tasks:scanWorkspaces': { args: [taskId: string]; result: Workspace[] };
  /** Joins the worktree containing a folder by hand. */
  'tasks:addWorkspace': {
    args: [taskId: string, folder: string];
    result: Workspace;
  };
  /**
   * `shellie use` from a button: makes a worktree of the project's repository `repoId` in the task folder, on the
   * task's branch, with its setup; `already` when the task has it. Refused with one sentence (see useRepository.ts).
   */
  'tasks:useRepository': {
    args: [taskId: string, repoId: string];
    /** `setupTab`: the run tab its setup commands run in, when they were started. */
    result: { path: string; already: boolean; setupTab?: string };
  };
  /** What Shellie would call a blank task of this repository (null: of none); reserves nothing. */
  'tasks:proposeName': { args: [repoId: string | null]; result: string };
  /**
   * Where a new task would be made now, for New task's Folder line: the home worktree in a new task folder for a
   * task of a project, else beside the repository (or the scratch folder for no repository). Writes and reserves nothing.
   */
  'tasks:folderPreview': {
    args: [repoId: string | null, connectionId: string | null, slug: string];
    result: string;
  };
  /**
   * The project's repositories for "Use another repository" on a task: role from the brain's pages, whether it is on
   * this computer, and whether the task has it. Empty for a task with no project. Reads only.
   */
  'tasks:projectRepositories': {
    args: [taskId: string];
    result: (ProjectRepository & { inTask: boolean })[];
  };
  /** Drops an extra workspace from the task; its worktree and branch stay on disk. */
  'tasks:removeWorkspace': {
    args: [taskId: string, workspaceId: string];
    result: void;
  };
  'terminals:open': {
    args: [taskId: string, def: NewTerminal];
    result: TerminalDef;
  };
  'terminals:write': { args: [id: string, data: string]; result: void };
  'terminals:resize': {
    args: [id: string, cols: number, rows: number];
    result: void;
  };
  'terminals:kill': { args: [id: string]; result: void };
  /** Ends the tab's process and keeps the tab (its exit bar offers Restart or Resume session). */
  'terminals:stop': { args: [id: string]; result: void };
  /** Leak watch: the names that showed up in this agent tab and whether its input is paused; null when none. */
  'terminals:leak': { args: [id: string]; result: LeakState | null };
  /** Forwards input again to a tab paused because a Production value showed up. */
  'terminals:resume': { args: [id: string]; result: void };
  /** `shellie run` requests on UAT or Production that wait for the developer's approve. */
  'runs:pending': { args: []; result: PendingRun[] };
  /** Approves (true) or refuses a waiting `shellie run`. */
  'runs:approve': { args: [id: string, ok: boolean]; result: void };
  /** `withoutProjectConfig`: OpenCode starts without the repo's own config (#109). */
  'terminals:restart': {
    args: [id: string, options?: RestartOptions];
    result: void;
  };
  /** Why an agent tab stopped, when its exit needs explaining (#109); null otherwise. */
  'terminals:failure': { args: [id: string]; result: TerminalFailure | null };
  /** null for a terminal main does not know: the app was relaunched since it started (#180). */
  'terminals:buffer': { args: [id: string]; result: string | null };
  'terminals:isRunning': { args: [id: string]; result: boolean };
  /** How an exited terminal ended (-1: code unknown); null while it runs or when main does not know it (#288). */
  'terminals:exitCode': { args: [id: string]; result: number | null };
  /** The renderer re-coloured this terminal; programs that asked (mode 2031) are told the scheme changed. */
  'terminals:reportScheme': {
    args: [id: string, scheme: ColorScheme];
    result: void;
  };
  /** The last Home snapshot (from disk at launch), null before the first build. */
  'home:get': { args: []; result: HomeSnapshot | null };
  /** Rebuilds the Home snapshot over every connection, or joins the rebuild already running. */
  'home:refresh': { args: []; result: HomeSnapshot };
  /** The last PR, CI and review status per task workspace (from disk at launch). */
  'pulse:get': { args: []; result: PulseSnapshot };
  /** Checks Azure DevOps for every open task now, or joins the check already running. */
  'pulse:refresh': { args: []; result: PulseSnapshot };
  /** The developer's own totals for this week or month, from local data. */
  'home:stats': { args: [period: HomePeriod]; result: HomeStats };
  /** A budget for a month: 0 is this one, -1 the one before. */
  'budget:get': {
    args: [vendor: Vendor, monthOffset: number];
    result: BudgetView;
  };
  /** Every budget with an amount, with what is left of today's share. */
  'budget:today': { args: []; result: BudgetToday[] };
  /** The agents of this computer, with what the budget of each has left today: which one a new task starts on. */
  'agents:room': { args: []; result: RoomToday };
  /** What unattended work cost and may cost until the budget's period ends, and which used-up budgets stop it. */
  'budget:unattended': { args: []; result: UnattendedView };
  /** Every daily limit of this computer, with what each counted today. */
  'limits:get': { args: []; result: LimitRow[] };
  /** Lets unattended work go on past a used-up budget until its period ends, or stops it again. */
  'budget:goOn': { args: [vendor: Vendor, on: boolean]; result: void };
  /** The cost server connection, what was last sent and what waits. Never carries the key. */
  'costServer:status': { args: []; result: CostServerStatus };
  /** Checks the server with `hello` and saves the connection only when it answers; `error` says what went wrong. */
  'costServer:connect': {
    args: [c: { url: string; email: string; key: string }];
    result: CostServerStatus;
  };
  /** Forgets the server and its key and stops sending; the ledger stays. */
  'costServer:disconnect': { args: []; result: CostServerStatus };
  /** The phone reading site's connection and what was last sent. Never carries the secret. */
  'reader:status': { args: []; result: ReaderStatus };
  /** Makes this install's account on a reader server and saves the connection; `error` says what went wrong. */
  'reader:connect': {
    args: [address: string, invite: string];
    result: ReaderStatus;
  };
  /**
   * Removes the account and everything on the server, then forgets the connection. A server that cannot be reached
   * answers with `error` and keeps the connection, unless `anyway`.
   */
  'reader:disconnect': { args: [anyway: boolean]; result: ReaderStatus };
  /** The link the phone opens (the QR code's content); it holds the secret, so it is asked for only when shown. */
  'reader:link': { args: []; result: string | null };
  /** Pushes now and answers when it is done. */
  'reader:send': { args: []; result: ReaderStatus };
  /**
   * The Read view's marks for a brain, merged with what main keeps and, for a brain that goes to the phone, with the
   * phone's. Answers with the merged set.
   */
  'reader:marks': {
    args: [brainId: string, marks: ReaderMarkSet];
    result: ReaderMarkSet;
  };
  /** The reading list's data: every brain with a long read or a letter, the reader's marks and the work links. */
  'reading:get': { args: []; result: ReadingBrain[] };
  'usage:task': { args: [taskId: string]; result: TaskUsage };
  /** Billable EUR per task id (the ledger), in a range (ISO, `to` exclusive) when given; tasks without usage are absent. */
  'usage:costs': {
    args: [taskIds: string[], range?: { from: string; to: string }];
    result: Record<string, number>;
  };
  /**
   * One task's billable EUR per tool from the ledger, so a split shown under the task's total adds up to it; null
   * when the ledger has nothing for the task (the usage store's split is shown then).
   */
  'usage:costByTool': {
    args: [taskId: string];
    result: Record<UsageTool, number> | null;
  };
  'usage:setBillable': {
    args: [taskId: string, sessionId: string, billable: boolean];
    result: TaskUsage;
  };
  'usage:exportCsv': { args: [taskId: string]; result: string };
  'usage:receiverStatus': { args: []; result: ReceiverStatus };
  'rates:list': { args: []; result: { rates: Rate[]; officialAsOf: string } };
  /**
   * The project's line, from item to merged. What the tracker said is kept a few minutes; `fresh` asks it again.
   */
  'line:get': {
    args: [connectionId: string, fresh?: boolean];
    result: LineView;
  };
  /**
   * What the live view of a project is made of. The tracker's part is kept a few minutes; `fresh` asks it again.
   * `have`: the stamp of what the window has; null when that is still all there is to say, for it is some megabytes.
   */
  'live:facts': {
    args: [connectionId: string, fresh?: boolean, have?: string | null];
    result: LiveFacts | null;
  };
  /**
   * What runs in an environment (`slug`; null: the one people use) as the project's brain knows it; null when it knows
   * nothing that runs. Files only.
   */
  'live:running': {
    args: [connectionId: string, slug: string | null];
    result: LiveRunning | null;
  };
  /** What goes on there now, asked of Application Insights; null when nobody said yes to that. Never stored. */
  'live:pulse': {
    args: [connectionId: string, slug: string];
    result: LivePulse | null;
  };
  /** The steps above what runs, and the agent that designs them; null for a project without a brain. */
  'live:design': { args: [connectionId: string]; result: LiveDesign | null };
  /** Asks an agent, once; `wish`: what should be different. */
  'live:design:start': {
    args: [connectionId: string, wish: string];
    result: void;
  };
  'live:design:stop': { args: [connectionId: string]; result: void };
  /** The design that waits goes in the brain; `at`: which one was looked at. */
  'live:design:keep': {
    args: [connectionId: string, at: string];
    result: void;
  };
  /** The design that waits goes. */
  'live:design:drop': { args: [connectionId: string]; result: void };
  /** The kept one goes. */
  'live:design:off': { args: [connectionId: string]; result: void };
  /** What the project's open tasks changed so far; asked every few seconds while the view is on screen. */
  'live:branches': { args: [connectionId: string]; result: LiveBranch[] };
  /**
   * The lines of one file of the view, as the default branch has it, or a task's worktree (`branch`, a `LiveBranch.key`);
   * null for one it does not show.
   */
  'live:text': {
    args: [
      connectionId: string,
      repoId: string,
      path: string,
      branch: string | null,
    ];
    result: string[] | null;
  };
  /** The Cost page's report from the ledger. */
  'cost:report': { args: [query: CostReportQuery]; result: CostReport };
  /**
   * Saves the report as CSV through a save dialog; the path, or null when cancelled. `workItems` is the file a
   * business calculates from: a line per work item with person time, agent time and AI cost by kind.
   */
  'cost:saveCsv': {
    args: [query: CostReportQuery, kind: CostExport];
    result: { path: string } | null;
  };
  /** The models the ledger holds requests of without a price, most first. */
  'prices:unpriced': { args: []; result: UnpricedModel[] };
  /** A downloaded update waiting for a restart; null when there is none (always in dev and on macOS). */
  'update:status': { args: []; result: PendingUpdate | null };
  /** Quits Shellie and starts the downloaded update. */
  'update:install': { args: []; result: void };
  /** True when a packaged macOS build runs outside /Applications and so cannot update itself. */
  'update:needsMove': { args: []; result: boolean };
  /** Moves Shellie to /Applications; true when the move started (Electron relaunches from there), false on refusal or error. */
  'update:moveToApplications': { args: []; result: boolean };
  /** Home's What's new card for the releases since the last dismissed one; null when none is due (always in dev). */
  'app:whatsNew': { args: []; result: WhatsNew | null };
  'app:info': {
    args: [];
    /** windowsBuild: the OS build number on Windows (for xterm's ConPTY handling), else null. */
    result: { version: string; windowsBuild: number | null };
  };
  'settings:get': { args: []; result: AppSettings };
  'settings:save': { args: [settings: AppSettings]; result: AppSettings };
  /** The task on screen, for active time (null: no task page is showing). */
  'time:focus': { args: [taskId: string | null]; result: void };
  'time:task': { args: [taskId: string]; result: TaskTime };
  /** The task's time as CSV text. */
  'time:exportCsv': { args: [taskId: string]; result: string };
  /** Local time per work item id, over every task of the item on repos linked to the connection. */
  'time:sprint': {
    args: [connectionId: string];
    result: Record<string, LocalItemTime>;
  };
  /** Realistic time per task and local day of the week from `weekStart` (YYYY-MM-DD, a Monday), over every task. */
  'time:week': { args: [weekStart: string]; result: WeekTime };
  /** The terminal tab on screen (null: no task page), so main does not flag what the developer is looking at. */
  'attention:view': { args: [view: AttentionView]; result: void };
  'attention:get': { args: []; result: AttentionSnapshot };
  /** Terminal ids whose agent last said it is working. */
  'activity:working': { args: []; result: string[] };
  /** The company's organization and project shared brains live in (no token); null until set. */
  'brainHome:get': { args: []; result: BrainHome | null };
  /** Checks the token and the project, then stores both (the token encrypted). */
  'brainHome:save': { args: [input: BrainHomeInput]; result: BrainHome };
  'brainHome:remove': { args: []; result: void };
  /** The Confluence sites this computer is signed in to; a token never comes back. */
  'confluence:sites': {
    args: [];
    result: { siteUrl: string; email: string }[];
  };
  /** Tries the sign-in and keeps it when it works, in place of the one there. */
  'confluence:connect': {
    args: [input: { siteUrl: string; email: string; token: string }];
    result: { siteUrl: string; email: string };
  };
  'confluence:signOut': { args: [siteUrl: string]; result: void };
  'confluence:spaces': {
    args: [siteUrl: string];
    result: { id: string; key: string; name: string }[];
  };
  /** A space's pages in the order of its tree, titles only. */
  'confluence:pages': {
    args: [siteUrl: string, spaceId: string];
    result: { id: string; title: string; depth: number }[];
  };
  'brain:list': { args: []; result: BrainView[] };
  'brain:get': { args: [brainId: string]; result: BrainView };
  /** The brain of the task's connection and work item project, null when there is none. */
  'brain:forTask': { args: [taskId: string]; result: BrainView | null };
  /** What a finished task taught the brain of its project; null when Shellie did not look back at it. */
  'brain:taught': { args: [taskId: string]; result: Taught | null };
  /**
   * The name of the brain whose context a task being made gets: of the work item's project, else the connection's
   * (a blank task); null when there is none or it adds no context.
   */
  'brain:forNewTask': {
    args: [connectionId: string | null, project: string | null];
    result: string | null;
  };
  /** `path` null: `<userData>/brains/<id>`; an existing brain folder is adopted (its skills show as changed). */
  'brain:create': {
    args: [
      input: {
        name: string;
        connectionId: string;
        project: string;
        path: string | null;
        wiki: WikiChoice | null;
        agent: BrainAgent;
        opencodeModel?: string | null;
      },
    ];
    result: BrainView;
  };
  /**
   * Tests the model with one real call and, when it answers, keeps it: for one kind of the brain's work, or (`work`
   * null) as the brain's own agent and model. `model` null: the work runs on its standard again, nothing is tested.
   */
  'brain:model': {
    args: [brainId: string, work: BrainWork | null, model: string | null];
    result: { ok: true } | { ok: false; message: string };
  };
  /** The brain's second model becomes its first, and the other way round. Both were tested when chosen. */
  'brain:swap': { args: [brainId: string]; result: void };
  /** Tests and keeps the brain's second model, for when a budget holds the first; null: it has none, and waits. */
  'brain:second': {
    args: [brainId: string, model: string | null];
    result: { ok: true } | { ok: false; message: string };
  };
  'brain:update': {
    args: [
      brainId: string,
      patch: {
        name?: string;
        /** Confluence is the keeper's to choose on a shared brain. */
        wiki?: WikiChoice | null;
        options?: Partial<BrainOptions>;
        /** Archive (true) or restore (false): see `Brain.archived`. */
        archived?: boolean;
      },
    ];
    result: BrainView;
  };
  /**
   * Deletes a source (its original and assets too), forgets its capture, commits, and queues `/retract` to take
   * its claims out of the pages. Not a wiki mirror page. The file stays in the brain's git history.
   */
  'brain:removeSource': { args: [brainId: string, path: string]; result: void };
  /**
   * Replaces every occurrence of a value (and its URL-encoded and base64 forms) in the brain's text files with
   * `[REDACTED]`, renames files named after it, and commits; the value never leaves the call. `files`: how many
   * changed. History keeps the old text.
   */
  'brain:scrub': {
    args: [brainId: string, value: string];
    /**
     * `files` changed; `skipped`: too large to scan. `sentBefore`: a Teams folder holds the value already, and `note`
     * says what that means.
     */
    result: {
      files: number;
      skipped: number;
      sentBefore?: boolean;
      note?: string;
      /** This scrub ended the hold of one that did not finish. */
      released?: true;
    };
  };
  /** Redacts what the secret scan flags in these brain files, everywhere in the brain; the values never leave main. */
  'brain:scrubFound': {
    args: [brainId: string, files: string[]];
    /** `values` found and scrubbed; `files` changed by them. */
    result: {
      values: number;
      files: number;
      sentBefore?: boolean;
      note?: string;
    };
  };
  /** Every wiki page as the front page shows it, in its order. */
  'brain:pages': { args: [brainId: string]; result: BrainPageRow[] };
  /** The brain's book (`brain/book.json`) read against its pages, or null without a usable one. */
  'brain:book': { args: [brainId: string]; result: BrainBook | null };
  /** The brain's long reads and letters; each long read with the pages that made it out of date. */
  'brain:reads': { args: [brainId: string]; result: BrainReads };
  /**
   * Queues a long read: `chapter:<title>`, `topic:<text>`, or the path of a long read to bring up to date. One per
   * target at a time: the job already waiting is returned.
   */
  'brain:write': { args: [brainId: string, target: string]; result: BrainJob };
  /** Lines of pages then sources holding the query (2+ characters), capped. */
  'brain:search': {
    args: [brainId: string, query: string];
    result: BrainSearchHit[];
  };
  /** The pages that mention the task's words, best first (at most 5). */
  'brain:relevant': {
    args: [brainId: string, taskId: string];
    result: string[];
  };
  /**
   * How much the task's agent used the brain so far, counted from the task's Claude Code sessions (files it read
   * itself, searches in the brain's folder, questions to the brain agent). OpenCode sessions are not counted.
   */
  'brain:taskUse': {
    args: [brainId: string, taskId: string];
    result: BrainUse;
  };
  /**
   * Asks the brain from a task: a headless, read-only run of the brain's agent, outside the job queue. `resume`
   * continues that session (a follow-up). A refusal (the daily cap, held jobs) and a failed, timed-out or stopped run
   * resolve with `ok: false`; one question per task at a time.
   */
  'brain:ask': {
    args: [
      brainId: string,
      /** The task that asks, for what "this" means; null from the brain's own page. */
      taskId: string | null,
      question: string,
      resume: string | null,
      /** The asker (`askOwner`): one question runs per asker, and `ask:progress` is keyed by it. */
      key: string,
      /** The agent that held the session `resume` names. */
      resumeAgent: BrainAgent | null,
    ];
    result: AskOutcome;
  };
  /** Stops the asker's running question; nothing when none runs. */
  'brain:askStop': { args: [key: string]; result: void };
  /** What was asked of the brains and answered, as last saved (`AskThreadStore`). */
  'brainAsk:load': { args: []; result: AskThread[] };
  /** Replaces what is kept by `threads`; main applies the limits. */
  'brainAsk:save': { args: [threads: AskThread[]]; result: void };
  /**
   * Hands a brain's answer to the task's agent: written to `.shellie/brain-answer-<n>.md` in the agent tab's folder,
   * and one line naming it typed into the tab's prompt, not sent. Only into a running, unpaused agent tab that waits
   * at an empty prompt; else the reason, and nothing is written or typed.
   */
  'brain:sendAnswer': {
    args: [taskId: string, question: string, answer: string];
    result: SendAnswerResult;
  };
  /** Opens a file under sources/ (an original, a picture) with the system. */
  'brain:openSource': { args: [brainId: string, path: string]; result: void };
  /** A source's pictures with their status (`sources/wiki`: the mirror's attachments); none is zero counts. */
  'brain:pictures': {
    args: [brainId: string, source: string];
    result: SourcePictures;
  };
  /** "Fine, I know": marks the source's drop at `where` accepted and commits that alone. */
  'brain:acceptDrop': {
    args: [brainId: string, source: string, where: string];
    result: void;
  };
  'brain:delete': {
    args: [brainId: string, deleteFolder: boolean];
    result: void;
  };
  'brain:pickFolder': { args: []; result: string | null };
  'brain:wikis': {
    args: [connectionId: string, project: string];
    result: AdoWiki[];
  };
  'brain:wikiPages': {
    args: [connectionId: string, project: string, wikiId: string];
    result: AdoWikiPage[];
  };
  /** Each file that is added is queued as a capture; `note` is what the person says about the file. */
  'brain:addFiles': {
    args: [
      brainId: string,
      files: {
        path: string;
        type: SourceType;
        note?: string;
        /** A mail only: the names of the attachments to add with it; absent means the ticks Shellie offered. */
        attachments?: string[];
      }[],
      /** Capture with: the model for these captures only; none is the brain's. */
      model?: string,
      /** `capture: false` adds the sources without queuing their captures (its agent cannot run yet). */
      opts?: { capture?: boolean },
    ];
    result: AddSourceResult[];
  };
  /** A mail file's header and the attachments worth offering (signature pictures left out); nothing is added. */
  'brain:mailPeek': {
    args: [path: string];
    result:
      | {
          ok: true;
          from: string | null;
          to: string[];
          cc: string[];
          sent: string | null;
          subject: string;
          attachments: {
            name: string;
            bytes: number;
            ticked: boolean;
            reason?: string;
          }[];
        }
      | { ok: false; message: string };
  };
  'brain:addText': {
    args: [
      brainId: string,
      text: string,
      title: string,
      type: SourceType,
      note?: string,
      model?: string,
      /** `capture: false` adds the source without queuing its capture (an answer a settle reads). */
      opts?: { capture?: boolean },
    ];
    result: AddSourceResult;
  };
  /** The brain's contradictions and scope changes: open, parked and settled (Settle view). */
  'brain:conflicts': { args: [brainId: string]; result: BrainConflicts };
  /** Records the decision (pending) and queues `/settle` for it; skills v9 only. */
  'brain:settle': {
    args: [brainId: string, decision: SettleDecision];
    result: void;
  };
  /** Queues a failed settle again from the decision it kept. */
  'brain:settleRetry': { args: [brainId: string, id: string]; result: void };
  /** Parks a conflict while someone is asked; the question is kept, the name never. */
  'brain:park': {
    args: [brainId: string, id: string, question: string];
    result: void;
  };
  /** Someone's reply: added as a source (no capture), kept with the conflict, which is open again. */
  'brain:answer': {
    args: [brainId: string, id: string, text: string];
    result: { path: string };
  };
  /**
   * Mirrors the wiki; queues a sync when `syncAfterRefresh` is on and pages changed.
   * `background`: the scheduler or a task being set up, not the Refresh button (the run log tells them apart).
   * `acceptLost`: the person agreed that this many pages Confluence no longer shows are removed.
   */
  'brain:refresh': {
    args: [brainId: string, background?: boolean, acceptLost?: number];
    result: RefreshResult;
  };
  /**
   * The Azure section: `az` here and signed in (asked at most once a minute; for a brain with no environments only when
   * `askAz`), the environments, the last read, a read's progress.
   */
  'brain:azure:status': {
    args: [brainId: string, askAz?: boolean];
    result: AzureStatus;
  };
  /** What the Ontology tab draws: the modules, the validator's result, a waiting proposal, the back-fill, Take back. */
  'brain:ontology:map': { args: [brainId: string]; result: OntologyMap };
  /** The ontology as text: the brain's own module as sentences, the others to read, and the own file as it is. */
  'brain:ontology:text': { args: [brainId: string]; result: OntologyText };
  /** A draft of the own text judged against the pages, nothing written: its problems, or the tab's data for it. */
  'brain:ontology:check': {
    args: [brainId: string, text: string, asYaml: boolean];
    result:
      | { problems: SentenceProblem[] }
      | { map: OntologyMap; stopFitting: number };
  };
  /**
   * Saves the own text (or, with `asYaml`, the file itself) in one commit that Take back can put back. `version` is
   * the module's version the edit started from (`OntologyText.version`): a module changed since is not overwritten.
   */
  'brain:ontology:save': {
    args: [brainId: string, text: string, asYaml: boolean, version: number];
    result: void;
  };
  /** Tags pages against the ontology on a person's word: those that do not fit, or all of them. */
  'brain:ontology:tag': {
    args: [brainId: string, which: 'unfit' | 'all'];
    result: void;
  };
  /** The ontology's state without reading pages: a waiting proposal, Take back, the back-fill's unsure pages. */
  'brain:ontology:status': { args: [brainId: string]; result: OntologyStatus };
  /**
   * Accepts the waiting proposal (the one made at `at`) with a choice per candidate: Shellie writes or extends the brain's own module, removes
   * the proposal and starts tagging the pages. `skipped`: what was kept but could not be added, with why. Throws with
   * one sentence when nothing kept can be added.
   */
  'brain:ontology:accept': {
    args: [
      brainId: string,
      decisions: Record<string, 'keep' | 'drop' | 'same'>,
      /** The id of the proposal decided on (the map's `proposal.id`): refused when the one waiting is another. */
      id: string,
    ];
    result: { skipped: { name: string; reason: string }[] };
  };
  /** Dismisses the waiting proposal. */
  'brain:ontology:dismiss': { args: [brainId: string]; result: void };
  /**
   * Removes the waiting proposal and asks for another, with the person's questions (at most 5, 200 characters each);
   * on a shared brain only on the computer that keeps it.
   */
  'brain:ontology:proposeAgain': {
    args: [brainId: string, questions: string[]];
    result: void;
  };
  /** Puts back the latest accepted ontology and the pages tagged after it; throws with the reason when it cannot. */
  'brain:ontology:takeBack': { args: [brainId: string]; result: void };
  /** Continues tagging the pages against the brain's own module after it was stopped. */
  'brain:ontology:continue': { args: [brainId: string]; result: void };
  /**
   * The Project view: the brain's project and repository pages, and Shellie's proposal for what they lack (worked out
   * now from the connection and this computer's repositories; never stored).
   */
  'brain:project:get': { args: [brainId: string]; result: ProjectView };
  /**
   * Writes the project page and the given repositories' pages in one commit (`Brain: project pages`), keeping what
   * others wrote in them; `saved`: the pages that changed; `note`: one sentence when the save left something undone
   * (the brain's index not brought up to date), else null. Throws with one sentence, nothing written, when a page
   * cannot be saved.
   */
  'brain:project:save': {
    args: [brainId: string, save: ProjectSave];
    result: { saved: string[]; note: string | null };
  };
  /**
   * Starts "Work out how these repositories relate" on a person's word: an agent reads the repositories' folders on
   * this computer and writes suggestions (`brain/project-relations.json`). Throws with one sentence when it cannot run
   * here (old skills, a shared brain another computer keeps, one already running, nothing to read).
   */
  'brain:project:relate': {
    /** `leftOut`: the identities left out on this computer; the pass skips them. */
    args: [brainId: string, leftOut?: string[]];
    result: void;
  };
  /**
   * The repositories (by identity) left out of the brain's project on this computer. `fromWindow`: the list the
   * window kept before (localStorage), taken in only when this computer has none for the brain yet.
   */
  'brain:project:leftOut': {
    args: [brainId: string, fromWindow?: string[]];
    result: string[];
  };
  /** Leaves a repository out on this computer (`out`), or proposes it again; the list as it is now. */
  'brain:project:setLeftOut': {
    args: [brainId: string, identity: string, out: boolean];
    result: string[];
  };
  /** The suggestions waiting for the Project view's cards, and what the last pass on this brain cost here. */
  'brain:project:suggestions': {
    args: [brainId: string];
    result: RelateStatus;
  };
  /**
   * Dismisses the suggestions made at `at` for the repositories given (by identity), or all of them (null): taken out
   * of the file, removed with the last, committed alone. Nothing happens when the file is another pass's.
   */
  'brain:project:dismissSuggestions': {
    args: [brainId: string, at: string, repositories: string[] | null];
    result: void;
  };
  /**
   * Connecting pages to the parts: the offer, the pass running, the last pass, the questions Shellie was unsure about
   * and why each page was linked (`brain/page-links.json`; the links themselves are on the pages).
   */
  'brain:links:view': { args: [brainId: string]; result: PageLinksView };
  /**
   * "Connect them": one `link` job per batch of pages, on this computer (a member of a shared brain may start it).
   * Throws with one sentence when it cannot start (old skills, one already waiting or running, nothing to ask).
   */
  'brain:links:start': {
    args: [brainId: string];
    result: { pages: number; batches: number; repositories: number };
  };
  /** Stops the pass: what earlier batches wrote stays; how far it got in pages, null when none ran. */
  'brain:links:stop': {
    args: [brainId: string];
    result: { done: number; total: number } | null;
  };
  /** Undo: takes the values the pass added out of its pages, nothing else; how many links were taken out. */
  'brain:links:undo': {
    args: [brainId: string, passId: string];
    result: number;
  };
  /** Takes one page's link to one repository page out, and remembers it so no pass links them again. */
  'brain:links:remove': {
    args: [brainId: string, page: string, repository: string];
    result: void;
  };
  /** Answers a question Shellie was unsure about: yes links the pair ("You said so"), no remembers it. */
  'brain:links:answer': {
    args: [brainId: string, page: string, repository: string, yes: boolean];
    result: void;
  };
  /** The brain's ways of working, how its training goes, and the ways that wait for a person's look. */
  'brain:ways:view': { args: [brainId: string]; result: WaysView };
  /** How many ways `brain:ways:view` would list for a person's look: the number on the tab, without the pages. */
  'brain:ways:count': { args: [brainId: string]; result: number };
  /** Pins or removes a way, or takes that back (null). */
  'brain:ways:set': {
    args: [brainId: string, page: string, set: 'pinned' | 'removed' | null];
    result: void;
  };
  /** Changes a way's words, each within its limit (`WAY_LIMITS`); Shellie never rewrites them after. */
  'brain:ways:save': {
    args: [brainId: string, page: string, way: WayWords];
    result: void;
  };
  /** What the training would read of the sessions on this computer. Nothing is read of what was said. */
  'brain:ways:survey': { args: [brainId: string]; result: TrainingSurvey };
  /** Starts the training, or goes on with a paused one: a background job per piece of work; how many were queued. */
  'brain:ways:train': { args: [brainId: string]; result: { work: number } };
  /**
   * Says that a folder the last survey listed as `assignable` is this brain's project's, or takes that back: its work
   * that waits is not read then.
   */
  'brain:ways:place': {
    args: [brainId: string, folder: string, mine: boolean];
    result: void;
  };
  /** Stops the training; what waits for a look stays. */
  'brain:ways:stop': { args: [brainId: string]; result: void };
  /**
   * The person's look, whatever the training does: the staged ways (by their own ids, not their work's) to put in the
   * brain, `way` with the words the person made of one (of the way itself, not of one that repeats it), and those to
   * drop. How many pages were made or seen again, and how many were changed; `left`: how many of
   * those to keep still wait (a page that cannot be read now, a second change of one page, a repeat of a way that waits,
   * a merge whose pages changed so that it cannot be done). `pin`: it goes in as a rule on this project, as a person
   * said it is right and the rule of a repository that says the opposite is not.
   */
  'brain:ways:accept': {
    args: [
      brainId: string,
      keep: { id: string; way?: WayWords; pin?: true }[],
      drop: string[],
    ];
    result: { ways: number; changes: number; left: number };
  };
  /** Puts in what needs no yes (`WaysView.byItself`), when the brain does that; how many ways and changes went in. */
  'brain:ways:settle': { args: [brainId: string]; result: number };
  /** Takes back one of `WaysView.byItself`; it is not proposed again. Throws when the way was changed since. */
  'brain:ways:undo': { args: [brainId: string, id: string]; result: void };
  /** What finished work taught and waits for a person's yes, on this computer, the oldest first. */
  'brain:lessons:list': { args: [brainId: string]; result: Lesson[] };
  /** The person's answer to one: these words become a page of the brain; null: left out, and not proposed again. */
  'brain:lessons:answer': {
    args: [brainId: string, id: string, keep: LessonWords | null];
    result: void;
  };
  /** Ways may be proposed again for the situations whose way a person left out on this computer (`WaysView.notWanted`). */
  'brain:ways:forget': { args: [brainId: string]; result: void };
  /**
   * Fetches the connection's repositories, by identity, into its project's folder
   * (`<data>/workspaces/<project>/repos/<repo>`), at most three at once over all projects, each registered as a
   * managed repository of the connection when it is in. The address and default branch come from the repository
   * pages of the connection's brain, never from the window: an identity no page names is refused (throws, nothing
   * asked). One already on this computer (by its remote, under any project or none) is `done` at once; one that
   * waits or is being fetched is not asked again. How each goes arrives as `project:fetchChanged` events.
   */
  'project:fetch': {
    args: [connectionId: string, identities: string[]];
    result: void;
  };
  /**
   * "Make the first commit": when the repository still has no commit, one with a README that holds the project's name
   * is pushed with the connection's sign-in, never forced; then it is fetched as `project:fetch` does. Somebody
   * pushed meanwhile: only the fetch. The server did not take it: the fetch ends `failed` with the reason
   * `no-first-commit`. Refused as `project:fetch` refuses.
   */
  'project:firstCommit': {
    args: [connectionId: string, identity: string];
    result: void;
  };
  /**
   * Stops a repository's fetch that waits or runs: it ends `cancelled` and leaves no folder. A fetch already being
   * registered (git is done) is not stopped: it ends `done`.
   */
  'project:fetchCancel': {
    args: [connectionId: string, identity: string];
    result: void;
  };
  /**
   * What "Let Shellie keep it" would do with the person's own repository `repoId` of the connection's project: why it
   * cannot now (Shellie's copy already, an open task, no page in the brain names it), where the folder is, and what is
   * in it that Shellie's copy will not have. Reads only.
   */
  'project:keepCheck': {
    args: [connectionId: string, repoId: string];
    result: KeepCheck;
  };
  /**
   * "Let Shellie keep it": fetches a copy of the person's own repository `repoId` into the project's folder (the page's
   * address and default branch), as `project:fetch` does, and when it is in, points the repository's record at the
   * copy, keeping every setting; the old folder is left alone, and the fetch's `note` says where it is. Refused as
   * `project:keepCheck` refuses.
   */
  'project:keep': {
    /** `seen`: the `KeepCheck.seen` of the question the person confirmed. */
    args: [connectionId: string, repoId: string, seen: string];
    result: void;
  };
  /**
   * "Move .shellie.yml into the project": writes the fields the repository's `.shellie.yml` sets (not the defaults) on
   * its page in the connection's brain, with the page's save (one commit, as the person), and accepts those commands
   * on this computer. Refused with a sentence when the page has settings already, has no page, or the file is missing,
   * does not parse (its error) or sets nothing, or no longer sets `seen` (the fields the preview showed). Never
   * deletes the file.
   */
  'project:moveSettings': {
    args: [connectionId: string, repoId: string, seen?: PageSettings];
    result: { ok: true } | { ok: false; reason: string };
  };
  /**
   * Saves a repository's settings on its page: `base` as the card showed them (null: the page had none), `next` as
   * the person left them (empty: none). Merged per field with the page now (run commands per run); a field both
   * changed differently refuses with a sentence. Accepts on this computer only the commands `next` changed.
   */
  'project:saveSettings': {
    args: [
      connectionId: string,
      repoId: string,
      base: PageSettings | null,
      next: PageSettings,
    ];
    result: { ok: true } | { ok: false; reason: string };
  };
  /**
   * What a repository's card shows of its settings: the page's, what its `.shellie.yml` here sets, and the fields
   * that differ. Null without a page, or when `brainId` is not the brain this computer reads the settings from.
   */
  'project:settings': {
    args: [connectionId: string, repoId: string, brainId: string];
    result: RepositorySettings | null;
  };
  /** The commands of a repository's page that wait for a yes on this computer; null when nothing waits. */
  'project:commands': {
    args: [repoId: string];
    result: CommandsReview | null;
  };
  /**
   * A person accepts a repository's commands on this computer: `seen` is `CommandsReview.next` exactly as shown,
   * `packages` its `packages`.
   * Refused with a sentence when the page no longer says that. Broadcasts `repos:changed`. `note`: what is left to do.
   */
  'project:acceptCommands': {
    args: [repoId: string, seen: ShownCommands, packages?: boolean];
    result: AcceptResult;
  };
  /**
   * Asks the person for the file or folder of a `copy` entry a repository Shellie keeps still needs, and keeps a copy of
   * it on this computer for the repository's tasks. Main opens the picker and reads the choice: no path or content
   * reaches the window. `replace`: another one takes the place of the one that is kept. Null when cancelled; `links`: the links inside a chosen folder that were left out.
   */
  'project:chooseLocalFile': {
    args: [
      repoId: string,
      entry: string,
      kind: 'file' | 'folder',
      replace?: boolean,
    ];
    result: { ok: true; links: number } | { ok: false; reason: string } | null;
  };
  /** The `copy` entries of a repository Shellie keeps whose file or folder it holds on this computer. Names only. */
  'project:keptFiles': { args: [repoId: string]; result: KeptEntry[] };
  /** Where each repository asked for since the app started is, by identity. */
  'project:fetchStates': {
    args: [connectionId: string];
    result: Record<string, FetchState>;
  };
  /**
   * What this computer still lacks to work on the connection's project, one plain line each: the pages, the tracker's
   * sign-in, the repositories and their tools, an agent, the bots. The kept report while nothing it reads changed;
   * `fresh` (the person asks again) builds it anew and reads the tools' versions again. Null when the connection has
   * no brain here or its brain has no project page. `kept` only reads the report last built (null when there is none)
   * and never starts a build that waits: for screens that must not wait. Never throws for a part that cannot be
   * checked: that line says so. `brainId`: the report of that brain of the connection (the Project view, Settings, the
   * join); absent: of the connection's project brain (`projectBrainOf`, the New task screen). The report names its
   * brain.
   */
  'project:report': {
    args: [
      connectionId: string,
      o?: { fresh?: boolean; kept?: boolean; brainId?: string },
    ];
    result: ProjectReport | null;
  };
  /**
   * The repositories of the connection's project with their role from its brain's pages, so New task can propose the
   * one a work item belongs to. Reads only; empty when the connection has none.
   */
  'project:repositories': {
    args: [connectionId: string];
    result: ProjectRepository[];
  };
  /**
   * The services that run, with the repository a person said each comes from and the one Shellie would say. Files only:
   * never runs `az`.
   */
  'brain:services:list': { args: [brainId: string]; result: ServicesView };
  /** Keeps what a person said: a repository's page or `not-ours`, by the service's page. One commit. */
  'brain:services:answer': {
    args: [brainId: string, answers: Record<string, string>];
    result: ServicesView;
  };
  /** What the signed-in `az` can see: its subscriptions, and the resource groups of one when given. */
  'brain:azure:choices': {
    args: [brainId: string, subscriptionId: string | null];
    result: { subscriptions: { id: string; name: string }[]; groups: string[] };
  };
  /** Saves the environments to `brain/azure.json` and commits it alone (`Brain: Azure environments`). */
  'brain:azure:save': {
    args: [brainId: string, config: AzureConfig];
    result: AzureStatus;
  };
  /**
   * Reads the environments from Azure into `sources/azure/` (one commit, only when something changed; no AI run
   * after it). One read per brain at a time: a second call gets the running one. A stopped read answers not ok with
   * no problem, and is not kept as the last read.
   */
  'brain:azure:read': { args: [brainId: string]; result: AzureReadResult };
  /** Stops the brain's running Azure read; nothing of it is written. */
  'brain:azure:stop': { args: [brainId: string]; result: void };
  'brain:run': {
    args: [
      brainId: string,
      kind:
        | 'lint'
        | 'digest'
        | 'sync'
        | 'capture'
        | 'retract'
        | 'lessons'
        | 'pictures'
        | 'tidy',
      source?: string,
      /** A capture's own model (a Retry keeps it); ignored for the other kinds. */
      model?: string,
    ];
    result: BrainJob;
  };
  'brain:resumeQueue': { args: [brainId: string]; result: void };
  /** Stops a waiting or running job of the brain (Stop); false when it is neither any more. */
  'brain:stopJob': { args: [brainId: string, jobId: string]; result: boolean };
  /** A shared brain pulls the server's changes and sends its own now; a sync error shows in its status, never throws. */
  'brain:syncNow': { args: [brainId: string]; result: void };
  /**
   * Shares a local brain: a repo in the home, one fresh commit pushed. `syncing`: a /sync was queued first, ask again
   * when it is done; `secrets`: the files that may hold one.
   */
  'brain:share': {
    args: [
      input: {
        brainId: string;
        /** `repo`: an empty repo the person made themselves (GitHub or any git host), named by `repoUrl`. */
        home: 'customer' | 'company' | 'repo';
        repoName: string;
        repoUrl?: string;
        /** A token typed for that repo, after `needsToken`; kept encrypted in main, for this brain. */
        repoToken?: string;
        /** The call that follows the /sync: it never queues another one, and answers `changed` when one is needed. */
        afterSync?: true;
      },
    ];
    result:
      | { status: 'shared'; joinLink: string }
      | { status: 'secrets'; files: string[] }
      | { status: 'syncing' }
      | { status: 'changed' }
      /** Nothing on this machine opens the repo: ask again with a token for `host`. */
      | { status: 'needsToken'; host: string; tried: string[] }
      /** This person cannot have the repo made in the GitHub project (`message` says why); nothing was changed. */
      | { status: 'cannotCreate'; message: string };
  };
  /** The `shellie://join?…` link of a shared brain (no token in it); for a repo home and GitHub it carries the repo's address. */
  'brain:joinLink': { args: [brainId: string]; result: string | null };
  /** The brain's history, newest first: who added, wrote or changed what (read from its git log). */
  'brain:activity': { args: [brainId: string]; result: BrainActivityEntry[] };
  /** The brain's runs on this computer (its run log, 90 days), oldest first, with what each cost; `since`: the first run's time. */
  'brain:runs': { args: [brainId: string]; result: BrainRunsView };
  /**
   * What the Teams guides check: OneDrive, git, the channel folders and the brains found in them. Asked again every few
   * seconds while a guide waits.
   */
  'brain:teams:look': { args: []; result: TeamsLook };
  /** A folder picked by hand, to share into or to join from. */
  'brain:teams:inspect': { args: [path: string]; result: FolderInspect };
  /** Opens the Teams or the OneDrive app. */
  'brain:teams:open': { args: [what: 'teams' | 'onedrive']; result: void };
  /** Shares a local brain through a folder of its own in `parent`, a Teams channel's folder; results as `brain:share`. */
  'brain:shareFolder': {
    args: [input: { brainId: string; parent: string; afterSync?: true }];
    result: FolderShareResult;
  };
  /** Joins the brain in a Teams folder; `via` (telemetry only): the folder in the guide, or the "Your team has a brain" card. */
  'brain:joinFolder': {
    args: [input: { folder: string; via: 'folder' | 'card' }];
    result: Brain;
  };
  /** Puts the whole brain in its Teams folder again after somebody emptied it, its lost marker too. */
  'brain:fillFolderAgain': { args: [brainId: string]; result: void };
  /**
   * The Teams folder of the brain is elsewhere now: the brain's folder, or the channel's it is in. Stored when it is
   * this brain's, then synced; rejects with why it is not.
   */
  'brain:relinkFolder': {
    args: [brainId: string, folder: string];
    result: void;
  };
  /** The person saw that lost jobs were not run again: they are no longer counted. */
  'brain:dismissLeft': { args: [brainId: string]; result: void };
  /**
   * Ends the hold of a secret's removal that did not finish (`heldReason: 'scrub'`) without doing it again, then syncs:
   * what waits is sent, that secret too if it is still in it. Rejects when the brain has no such hold.
   */
  'brain:releaseHold': { args: [brainId: string]; result: void };
  /** Makes a shared brain local again; its folder, history and origin.json stay. */
  'brain:stopSharing': { args: [brainId: string]; result: void };
  /**
   * A member leaves a shared brain: their members.json line is taken out by a last push when the server is reachable,
   * the brain becomes local, then it is archived or deleted (`deleteFolder` as for brain:delete). Refused for the keeper.
   */
  'brain:leave': {
    args: [brainId: string, then: 'archive' | 'delete', deleteFolder?: boolean];
    result: void;
  };
  /** The keeper names a member (by install id, from `BrainView.keeper.members`) as the new keeper. */
  'brain:handOver': {
    args: [brainId: string, installId: string];
    result: void;
  };
  /** A member becomes the keeper; refused while the keeper's Shellie sent changes in the last 14 days. */
  'brain:takeOver': { args: [brainId: string]; result: void };
  /**
   * What a `shellie://join?…` link, or a pasted repo address, leads to; `pat` is a token typed for the link's
   * organization (never stored here). Once the brain opens it is cloned to a waiting place and its project page read
   * (`projectPage`), with the tracker connection as `signInForTracker` (or the link's token) would find or make it;
   * nothing is made. `joinKey`: the clone this screen's last preview left waiting, used again when it is of this link.
   */
  'brain:previewJoin': {
    args: [
      link: string,
      pat?: string,
      signInForTracker?: TrackerSignIn,
      joinKey?: string,
      connectionId?: string,
    ];
    result: JoinPreview;
  };
  /**
   * Clones the shared brain of a join link (or moves in the clone the preview made) and records it on the person's
   * connection; a typed `pat` becomes the brain home when there is none. `via`: how the person came to join
   * (telemetry only), a link or the "Your team has a brain" card. `project`, for a brain with a project page: the
   * tracker's sign-in or the connection picked, the repositories to fetch and those left out. The page's connection
   * is found or made first; a failure at any step leaves nothing made.
   */
  'brain:join': {
    args: [
      link: string,
      pat?: string,
      via?: 'link' | 'card',
      project?: Omit<JoinProjectChoice, 'signInForTracker'> & {
        signInForTracker?: TrackerSignIn;
      },
    ];
    result: BrainView;
  };
  /** The join screen closed: the brain's clone its preview left waiting (`JoinPreview.joinKey`) is removed, no other. */
  'brain:abandonJoin': { args: [joinKey: string]; result: void };
  /**
   * Shellie's own sign-in to GitHub (the device flow): asks GitHub a code, opens its page in the browser and
   * follows it; how it goes arrives as `brain:githubSignIn` events. The token never leaves main.
   */
  'brain:githubSignIn:start': {
    args: [];
    result: { userCode: string; verificationUri: string };
  };
  'brain:githubSignIn:cancel': { args: []; result: void };
  /** The waiting sign-in's GitHub page once more. */
  'brain:githubSignIn:openPage': { args: []; result: void };
  /** Forgets the GitHub sign-in on this machine. */
  'brain:githubSignIn:signOut': { args: []; result: void };
  /** Accepts a waiting invitation to a repo (from a join preview's `github.problem`) as the signed-in account. */
  'brain:githubSignIn:acceptInvitation': {
    args: [invitationId: number];
    result: void;
  };
  /** The join link opened before the renderer was listening (a cold start), cleared once returned; null when none. */
  'brain:pendingJoin': { args: []; result: string | null };
  /**
   * Whether main is joining the brain of this link now (a join screen opened again while it runs); `project`: the join
   * sets up a project page's project. Null when no join of it runs.
   */
  'brain:joinRunning': {
    args: [link: string];
    result: { project: boolean } | null;
  };
  /**
   * The shared brains in a connection's project (the Join card), kept for the app session; none found is looked up again
   * after some minutes, and `refresh` looks again at once.
   */
  'brain:discover': {
    args: [connectionId: string, refresh?: boolean];
    result: DiscoveredBrain[];
  };
  /** Who can open a brain shared with this connection's project without being given access; before a share. */
  'brain:readers': { args: [connectionId: string]; result: BrainReaders };
  /**
   * The teams and people of a GitHub project's repos, and what each has on the brain's repo. For the keeper of a brain
   * that lives with a GitHub project; refused for any other.
   */
  'brain:access': { args: [brainId: string]; result: AccessList };
  /**
   * Gives these of `brain:access`'s rows (`AccessRow.id`) the right to write in the brain's repo, one result each.
   * Main reads the list anew: an id that is not in it gets nothing.
   */
  'brain:giveAccess': {
    args: [brainId: string, ids: string[]];
    result: AccessGiven[];
  };
  /** The brain's sources (the wiki mirror's pages included), newest first, with whether each was captured. */
  'brain:sources': { args: [brainId: string]; result: BrainSourceRow[] };
  /** How many wiki pages and sources a brain has, without the health check's git and lint work. */
  'brain:counts': { args: [brainId: string]; result: BrainCounts };
  'brain:read': {
    args: [brainId: string, rel: string];
    result: { text: string };
  };
  /** An image of the brain as a data URL. */
  'brain:asset': { args: [brainId: string, rel: string]; result: string };
  /**
   * Shows the brain's terminal on `agent` (default the brain's). `resumeSession` other than the running one, or another
   * agent, restarts it on that session; `prompt` is sent: as the first message of a new process, or typed and
   * submitted into a running one.
   */
  'brain:terminal': {
    args: [
      brainId: string,
      resumeSession?: string | null,
      prompt?: string,
      agent?: BrainAgent,
    ];
    result: TerminalDef;
  };
  /** A person checked a wiki page: writes today's local date as its `verified` and commits. */
  'brain:verify': {
    args: [brainId: string, page: string];
    result: { verified: string };
  };
  'brain:templateDiff': {
    args: [brainId: string];
    result: { path: string; status: 'same' | 'changed' | 'missing' }[];
  };
  'brain:updateTemplates': {
    args: [brainId: string, paths: string[]];
    result: void;
  };
  /** Tidy now: queues a tidy; on skills older than v11 it updates the skills first. */
  'brain:tidy': { args: [brainId: string]; result: void };
  /** Gives the findings Shellie left as they are back to the next tidy. */
  'brain:tidyRetry': { args: [brainId: string]; result: void };
  /** Puts the pages a tidy changed back as they were; throws with the reason when it cannot. */
  'brain:tidyTakeBack': {
    args: [brainId: string, commit: string];
    result: void;
  };
  'brain:openFolder': { args: [brainId: string]; result: void };
  /** A project's bots as this computer knows them: the pages in its brain, the settings, what runs, the runs. */
  'bot:get': { args: [connectionId: string]; result: BotsView };
  /** What every computer's bots did, from Azure DevOps; fails when Azure DevOps cannot be asked. */
  'bot:team': { args: [connectionId: string]; result: BotTeam };
  /**
   * What the bots did on every computer in the last seven days, read from Azure DevOps when a person opens the view
   * (a bounded number of requests, kept for five minutes); fails when none of it can be read.
   */
  'bot:teamWeek': { args: [connectionId: string]; result: BotTeamWeek };
  /** Adds a ready-made bot (`READY_BOTS`) to the project's brain, by its id (Triage when left out). */
  'bot:add': { args: [connectionId: string, ready?: string]; result: void };
  /**
   * Takes a bot out of the project for the whole team: its page leaves the brain, and this computer drops its draft,
   * agent, limit and OK and stops its run. Its past runs, their cost, the fixes it left waiting and the marks on
   * items stay. `expected`: the project's page in the brain still lists it, which a person changes there.
   */
  'bot:remove': {
    args: [connectionId: string, botId: string];
    result: { expected: boolean };
  };
  /** A colleague's answer to a Brain keeper's proposal: accepting changes the brain page. */
  'bot:proposal': {
    args: [connectionId: string, id: string, answer: KeeperAnswer];
    result: 'ok' | 'answered' | 'stale';
  };
  /** An answer to a Brain keeper's question, or setting it aside. */
  'bot:question': {
    args: [connectionId: string, id: string, answer: KeeperQuestionAnswer];
    result: 'ok' | 'answered';
  };
  /** The job as written by hand. `from`: the job the edit began from; refused when the page has another one by now. */
  'bot:saveJob': {
    args: [connectionId: string, botId: string, job: string, from: string];
    result: void;
  };
  /**
   * One small call with the model. When it answers it is kept: with a bot (also the one being made, `NEW_BOT`) as
   * that bot's own, and as the default too when there is no tested one; without a bot as the default. A test that
   * fails changes nothing, and of two for the same bot the one asked for last wins.
   */
  'bot:test': {
    args: [connectionId: string, model: string, botId?: string];
    result: { ok: true } | { ok: false; message: string };
  };
  /** Tests and keeps the bot's second model, for when a budget holds the first; null: it has none, and waits. */
  'bot:second': {
    args: [connectionId: string, botId: string, model: string | null];
    result: { ok: true } | { ok: false; message: string };
  };
  /** The bot's second model becomes its first, and the other way round. Both were tested when chosen. */
  'bot:swap': { args: [connectionId: string, botId: string]; result: void };
  /** The bot follows this computer's default model again. */
  'bot:useDefault': {
    args: [connectionId: string, botId: string];
    result: void;
  };
  /** What the bot may use a day on this computer, on top of the other limits; null: no limit of its own. */
  'bot:limitOf': {
    args: [connectionId: string, botId: string, limit: DayLimit | null];
    result: void;
  };
  /** Saves the limit and when to run; never `enabled`, the model or what was accepted. */
  'bot:save': {
    args: [connectionId: string, next: BotSaved];
    result: BotsSettings;
  };
  /**
   * The only way this computer starts running a project's bots, also after Shellie switched them off here. `seen` is
   * `botSeen` of every bot the colleague allows, each with a model to run with; when one of them changed since or is
   * gone, all of it is refused and nothing is written. What was accepted earlier stays so: with `{}` those bots run again.
   */
  'bot:switchOn': {
    args: [connectionId: string, seen: Record<string, string>];
    result: BotsSettings;
  };
  /** The tick for a bot that is new, or that may do more than was agreed: `seen` is `botSeen` as the page showed it, with the model. */
  'bot:accept': {
    args: [connectionId: string, botId: string, seen: string];
    result: BotsSettings;
  };
  /** This computer's daily limit for all projects' bots together; gives it back as saved. */
  'bot:computerLimit': { args: [limit: DayLimit]; result: DayLimit };
  'bot:switchOff': { args: [connectionId: string]; result: BotsSettings };
  'bot:pause': {
    args: [connectionId: string, paused: boolean];
    result: BotsSettings;
  };
  /**
   * Pauses the project's bots for the whole team, with an optional one-line reason, or resumes them for everyone
   * (null): a commit to the brain, which its sync takes to every colleague. Tries by a person still work.
   */
  'bot:teamPause': {
    args: [connectionId: string, pause: { reason: string | null } | null];
    result: void;
  };
  /**
   * Puts a bot in shadow (it runs and posts nothing) or makes it live, for the whole team: a change to its page in
   * the brain like any bot edit. No colleague ticks again for it.
   */
  'bot:shadow': {
    args: [connectionId: string, botId: string, shadow: boolean];
    result: void;
  };
  /** "Switch off here" for one bot, and on again. */
  'bot:botOff': {
    args: [connectionId: string, botId: string, off: boolean];
    result: BotsSettings;
  };
  /** The Security auditor's plan and findings, on the computer that runs it; elsewhere only who does. */
  'bot:audit': {
    args: [connectionId: string, botId: string];
    result: AuditView;
  };
  /** Changes how often it looks, how much a part matters, or whether a part is left out. */
  'bot:auditSet': {
    args: [
      connectionId: string,
      botId: string,
      set:
        | { every: Every }
        | { part: number; weight: Weight }
        | { part: number; leftOut: boolean },
    ];
    result: void;
  };
  /** Lets it look now, not at its time. */
  'bot:auditNow': {
    args: [connectionId: string, botId: string];
    result: { ok: true } | { ok: false; reason: string };
  };
  /**
   * A person says that an open finding is fine. `inBrain`: the page to keep in the brain first (`decisionDraft`), which
   * everyone who has the brain can read; null keeps the reason on this computer.
   */
  'bot:auditFine': {
    args: [
      connectionId: string,
      botId: string,
      findingId: string,
      o: { reason: string; inBrain: { title: string; text: string } | null },
    ];
    result: void;
  };
  /** What a work item of a finding can be, and who can read it there. Asks the tracker. */
  'bot:auditItemForm': {
    args: [connectionId: string, botId: string, findingId: string];
    result: AuditItemForm;
  };
  /** What the project asks of a new item of this type, beside its title and text. Asks the tracker. */
  'bot:auditItemFields': {
    args: [
      connectionId: string,
      botId: string,
      findingId: string,
      type: string,
    ];
    result: ItemField[];
  };
  /**
   * Makes a work item of an open finding, with the text the person saw. `publicOk`: they know that everyone can read it;
   * `instead`: the item it has already, to make another one.
   */
  'bot:auditItem': {
    args: [
      connectionId: string,
      botId: string,
      findingId: string,
      o: ItemAsked & { instead?: number },
    ];
    result: BotTarget & { title: string };
  };
  /** Opens a fine finding again; its page in the brain stays. */
  'bot:auditReopen': {
    args: [connectionId: string, botId: string, findingId: string];
    result: void;
  };
  /** Makes this the computer that runs the Security auditor, for the whole team. It then needs this person's OK. */
  'bot:takeOver': {
    args: [connectionId: string, botId: string];
    result: void;
  };
  /** Work items to try a bot on: the recently changed ones, or those matching a number or words. */
  'bot:items': {
    /** `botId`: whose marks say what was done with an item; Triage's when left out. */
    args: [connectionId: string, query: string, botId?: string];
    result: BotPick[];
  };
  /** Runs the bot on an item and posts nothing. It answers at once; the view tells how it goes. */
  'bot:try': {
    args: [
      connectionId: string,
      botId: string,
      itemId: number,
      /** Run the bot's draft of this computer instead of its page. */
      draft?: boolean,
      /** The repository the item's number counts in (a GitHub issue's); left out on Azure DevOps. */
      repo?: string | null,
    ];
    result: { queued: boolean };
  };
  /**
   * The bots a person can start on an item of the project (the Implementer, Triage). With the item: also why one
   * cannot now, which asks the tracker; without it only their names, for a menu that is not open.
   */
  'bot:startable': {
    args: [connectionId: string, item?: BotTarget];
    result: StartableBot[];
  };
  /**
   * Starts a bot on an item: after what runs now, before what the bots found themselves. The bot's own limits (triaged,
   * size, risk, type, who has it) do not count; what still does comes back as the reason.
   */
  'bot:start': {
    args: [
      connectionId: string,
      botId: string,
      item: BotTarget & { title: string },
    ];
    result: { ok: true } | { ok: false; reason: string };
  };
  /** Takes an item a person started a bot on out of the line, or puts away how that went. */
  'bot:startOff': {
    args: [connectionId: string, item: BotTarget];
    result: void;
  };
  /** What bots do with items that have no task here, over all projects; later changes come as the event. */
  'bot:onItems': { args: []; result: BotOnItem[] };
  /** Asks the bots' agent for a change to a bot. It answers at once; the view tells how it goes. */
  'bot:ask': {
    args: [
      connectionId: string,
      botId: string,
      ask: string,
      quote: string | null,
      /** Only for `NEW_BOT`: the ask is the brief typed on the New bot page, and the agent fills in the whole bot. */
      brief?: boolean,
    ];
    result: void;
  };
  'bot:askStop': { args: [connectionId: string]; result: void };
  'bot:askUndo': { args: [connectionId: string, botId: string]; result: void };
  'bot:askRedo': { args: [connectionId: string, botId: string]; result: void };
  /**
   * Keeps what a person changed by hand on a bot's form as the bot's draft on this computer, like an ask's change.
   * Only for a bot made of blocks (also the one being made, `NEW_BOT`).
   */
  'bot:draftEdit': {
    args: [connectionId: string, botId: string, text: BotText];
    result: void;
  };
  /** Writes the draft to the bot's page in the brain: the team has it from then on. */
  'bot:draftSave': {
    args: [connectionId: string, botId: string];
    result: void;
  };
  /** Writes the bot that was made here (the draft under `NEW_BOT`) to the brain as a new bot; gives its id. */
  'bot:addMade': { args: [connectionId: string]; result: string };
  'bot:draftDrop': {
    args: [connectionId: string, botId: string];
    result: void;
  };
  'bot:stop': { args: [connectionId: string]; result: void };
  /** One bot's runs on this computer, newest first, 50 at a time from `skip` on; `failed`: only those that failed, tries left out. */
  'bot:runs': {
    args: [
      connectionId: string,
      botId: string,
      o: { failed?: boolean; skip: number },
    ];
    result: { rows: BotRunRow[]; more: boolean };
  };
  'bot:run': {
    args: [connectionId: string, runId: string];
    result: BotRunView | null;
  };
  /** What a run of this computer printed and wrote, for the person who wants to see why. */
  'bot:log': { args: [connectionId: string, runId: string]; result: BotRunLog };
  'bot:teamRun': {
    /** `repo`: the repository the item's number counts in (GitHub); left out on Azure DevOps. */
    args: [connectionId: string, itemId: number, repo?: string | null];
    result: BotTeamRun;
  };
  'bot:postTry': {
    args: [connectionId: string, runId: string];
    result: { ok: true } | { ok: false; reason: string };
  };
  /** What the colleague does with a fix that waits on this computer. */
  'bot:fix': {
    args: [
      connectionId: string,
      runId: string,
      what: 'push' | 'open' | 'discard',
    ];
    result: { ok: true } | { ok: false; reason: string };
  };
  /** Throws a try away. */
  'bot:dropTry': { args: [connectionId: string, runId: string]; result: void };
  /** "Was this right?" Kept on this computer. */
  'bot:feedback': {
    args: [connectionId: string, runId: string, right: boolean, note: string];
    result: void;
  };
  /**
   * What the bot's builds may use a day in this project on this computer, between `BUILD_LIMIT_MIN` and
   * `BUILD_LIMIT_MAX` tokens, or the euros of `BUILD_LIMIT_EUR`; null: the default. The other limits do not count builds.
   */
  'bot:buildLimitOf': {
    args: [connectionId: string, botId: string, limit: DayLimit | null];
    result: void;
  };
  /** Makes tidying up a change before its review a rule in the project's brain, or an idea again (`BotsView.beforeReview`). */
  'bot:tidyOf': {
    args: [connectionId: string, botId: string, on: boolean];
    result: void;
  };
  /**
   * Tests the Implementer on items people finished (`BotsView.past`): it writes its approach, and a second agent holds
   * it beside what was merged. `again`: the items of the last test. It goes on after this answers.
   */
  'bot:pastTest': {
    args: [connectionId: string, botId: string, again: boolean];
    result: void;
  };
  'bot:pastStop': { args: [connectionId: string]; result: void };
  /** What the Implementer does in the tasks of this computer, over all projects; later changes come as `bot:work`. */
  'bot:work': { args: []; result: BotWork };
  /** A person's word on a kind of work: whether the bot opens its pull requests by itself. On only when its record is ready. */
  'bot:opensOf': {
    args: [connectionId: string, botId: string, kind: string, on: boolean];
    result: void;
  };
  /** A person's word: whether the bot changes its open pull requests after a comment, on this computer. */
  'bot:answersOf': {
    args: [connectionId: string, botId: string, on: boolean];
    result: void;
  };
  /** A person's word on an Azure environment (`lookKey`): whether the bot may read the app's log there, on this computer. */
  'bot:looksOf': {
    args: [connectionId: string, botId: string, key: string, on: boolean];
    result: void;
  };
  /** The person has the comment that the bot left to them. */
  'build:askedSeen': {
    args: [connectionId: string, buildId: string];
    result: BuildActed;
  };
  /**
   * What a person does with a build. Each is refused in plain words when the build is not in a state for it, by the
   * rule its `can…` in the view comes from. None throws for that.
   *
   * Opens the pull requests, or links those that are there. Pressed again after one failed, it opens the others.
   * `leak`: a push was refused for a stored secret in it, or because that could not be checked.
   */
  'build:openPulls': {
    args: [connectionId: string, buildId: string];
    result:
      | { ok: true; pulls: BuildView['pulls'] }
      | { ok: false; reason: string; leak?: true };
  };
  /**
   * The build is the person's for a while: ends the agent, and opens a tab in the task that goes on in its session, as
   * the person's own. For a build that they have or kept, it shows that tab or opens it again.
   */
  'build:takeOver': {
    args: [connectionId: string, buildId: string];
    result: BuildTakenOver;
  };
  /**
   * Closes that tab, and the bot goes on by what the person said and changed. `note`: what they write for the bot, may
   * be empty. `asWas`: nothing was said or changed, so the build is again what it was.
   */
  'build:handBack': {
    args: [connectionId: string, buildId: string, note: string];
    result: BuildActed & { asWas?: boolean };
  };
  /** The task is the person's for good, with the tab of `build:takeOver`. */
  'build:keep': {
    args: [connectionId: string, buildId: string];
    result: BuildTakenOver;
  };
  /**
   * How many files are not committed in the task of a build that a person has, over all its worktrees; null when that
   * cannot be told, or nobody has the build.
   */
  'build:uncommitted': {
    args: [connectionId: string, buildId: string];
    result: number | null;
  };
  /** Ends the agent; the build waits until `build:goOn`. The bot itself is not paused. */
  'build:stop': {
    args: [connectionId: string, buildId: string];
    result: BuildActed;
  };
  'build:goOn': {
    args: [connectionId: string, buildId: string];
    result: BuildActed;
  };
  /** Three new rounds in the same task, with what was answered on the item. */
  'build:tryAgain': {
    args: [connectionId: string, buildId: string];
    result: BuildActed;
  };
  /**
   * The item is new again for everybody. `taskStays`: there is work in the task, or that cannot be told, so it was kept.
   * `removedLater`: it goes by itself a little later, if there is no work in it then.
   */
  'build:letGo': {
    args: [connectionId: string, buildId: string];
    result:
      | {
          ok: true;
          taskStays: boolean;
          removedLater?: boolean;
          note?: string;
        }
      | { ok: false; reason: string };
  };
  /**
   * What goes on in a build and what went on before. With `follow` what changes comes as `build:live` for
   * `FOLLOW_MS`: a page that shows it asks again before that is over.
   */
  'build:log': {
    args: [connectionId: string, buildId: string, follow?: boolean];
    result: BuildLive;
  };
  /** An item that failed or was left alone is given to the bot (Triage when left out) again. */
  'bot:retry': {
    /** `repo`: the repository the item's number counts in (GitHub); left out on Azure DevOps. */
    args: [
      connectionId: string,
      itemId: number,
      botId?: string,
      repo?: string | null,
    ];
    result: void;
  };
  /**
   * Dreams of one project (`connectionId`): its settings, what the scheduler knows of it, its repos' records and
   * their journal. Every call about a setup takes the project; the ones about one repo's result take the repo.
   */
  'dream:get': { args: [connectionId: string]; result: DreamView };
  /**
   * Saves the repos, folders and idle minutes (never `enabled`). While dreaming is
   * on, a change that widens it needs `acknowledged`. A repo of another project is refused.
   */
  'dream:save': {
    args: [connectionId: string, next: DreamingSettings, acknowledged: boolean];
    result: DreamingSettings;
  };
  /** The only way a project's dreaming is switched on: with a brain that has a model, a repo ticked and the owner's tick. */
  'dream:switchOn': {
    args: [connectionId: string, acknowledged: boolean];
    result: DreamingSettings;
  };
  'dream:switchOff': { args: [connectionId: string]; result: DreamingSettings };
  /** The dream setup was opened: the "Dreams can now update the brain" line is not shown again. */
  'dream:brainNoticeSeen': { args: []; result: void };
  /** Dream now, for the repo's project: starts at once unless a rule says to wait. */
  'dream:now': {
    args: [repoId: string];
    result: { started: true } | { wait: DreamWait };
  };
  /** Stops the running dream when it is the project's. */
  'dream:stop': { args: [connectionId: string]; result: void };
  /** Drops a proposal of the open result, or takes it back (`dropped: false`). */
  'dream:drop': {
    args: [repoId: string, proposalId: string, dropped: boolean];
    result: void;
  };
  /**
   * Ask for a change to a kept proposal of the open result: one OpenCode run in the dream's worktree, as a dream
   * runs. Resolves once the run has started (`result.adjusting`); what came of it arrives with `dream:changed`, as
   * a new entry in the proposal's `adjustments` or as `result.adjustFailed`. Refused with a fixed phrase for a
   * dropped proposal, an empty or too long ask, a run already under way, or a dream whose worktree is gone.
   */
  'dream:adjust': {
    args: [repoId: string, proposalId: string, ask: string, quote?: string];
    result: void;
  };
  /** Stops the ask being worked on; the proposal stays as it was. */
  'dream:adjustStop': { args: [repoId: string]; result: void };
  /** Takes back the proposal's newest change that is not undone; its row stays, marked. */
  'dream:adjustUndo': {
    args: [repoId: string, proposalId: string];
    result: void;
  };
  /** Puts back the oldest undone change of the proposal that still can be. */
  'dream:adjustRedo': {
    args: [repoId: string, proposalId: string];
    result: void;
  };
  /** Removes the open result's worktree, branch and data; every proposal is remembered as rejected. */
  'dream:discard': { args: [repoId: string]; result: void };
  /**
   * Add to the brain: the open result's kept brain proposals go onto the brain in one `Brain: dream:` commit with the
   * dream note; one whose page changed since is skipped and stays (`skipped`). The dream closes once neither side
   * waits. Failures: "The brain is busy; try again in a moment", "The brain is not there any more", "The dream note
   * holds a secret", "The dream could not be added to the brain".
   */
  'dream:toBrain': {
    args: [repoId: string];
    result: { added: number; skipped: number };
  };
  /**
   * The open result's branch with the kept proposals only, its worktree removed; `tasks:create` with `fromDream`
   * then makes a task on it. While brain proposals wait, the dream stays open for them.
   */
  'dream:openAsTask': { args: [repoId: string]; result: { branch: string } };
  /**
   * Create pull request: pushes the open result's branch with the kept proposals and opens a published pull request
   * to the repo's PR target, or only pushes where Shellie can make none (`dream:prTarget`); then the dream closes,
   * or, while brain proposals wait, stays open for them.
   * A stored secret in what would be pushed refuses the push (the message holds `LEAK_IN_BRANCH` or
   * `LEAK_UNCHECKED`) unless `pushAnyway`. The other failures are "Could not push the branch" and "Could not create
   * the pull request"; after the second, a new call finds the branch pushed and creates the pull request.
   */
  'dream:pr': {
    args: [repoId: string, pushAnyway?: boolean];
    result:
      | { kind: 'pr'; id: number; url: string }
      | { kind: 'pushed'; branch: string };
  };
  /** Whether Shellie can make a pull request for the repo, and why not (a line for the screen). */
  'dream:prTarget': {
    args: [repoId: string];
    result: { available: boolean; reason: string | null };
  };
  /**
   * Forgets a result opened as a task whose task was never made: Shellie no longer offers to make it. The branch stays
   * in the repo.
   */
  'dream:leaveBranch': { args: [repoId: string]; result: void };
  /**
   * Whether a folder or file a dream may change exists, with that exact spelling, in the repo's HEAD tree (git paths
   * are case-sensitive). The setup warns once when it does not; a dream may still create it. A folder that is a link
   * is refused there: `link` is the folder to allow instead, null when a dream may not change that place.
   */
  'dream:folderExists': {
    args: [repoId: string, folder: string];
    result: boolean | { link: string | null };
  };
  /**
   * The files a proposal of the open result changes, each with git's own hunks against the commit's parent, bounded
   * (`DreamFileDiff`); read from the repo's git objects, so also once the dream worktree is gone.
   */
  'dream:diff': {
    /** With `askAt` (an ask's `at`): only what that ask changed. */
    args: [repoId: string, proposalId: string, askAt?: string];
    result: DreamFileDiff[];
  };
  /** Both texts of one file the proposal's commit changes (exactly as git lists it), for the full diff. */
  'dream:file': {
    args: [repoId: string, proposalId: string, path: string];
    result: DreamFileTexts;
  };
};

/** Push events from main to the renderer. */
export type SendAnswerResult =
  | { ok: true; terminalId: string }
  | { ok: false; reason: 'none' | 'busy' | 'typing' };

export type Events = {
  setup: SetupEvent;
  'terminal:data': { id: string; data: string };
  /** A PR draft changed (status, text): the Finish page shows it. */
  'prDrafts:changed': { taskId: string; workspaceId: string; draft: PrDraft };
  'invoice:changed': { taskId: string; view: InvoiceView };
  'terminal:exit': { id: string; exitCode: number; failure?: TerminalFailure };
  /** Main started the terminal again by itself (a Claude Code tab resumed in the new theme): clear and size it. */
  'terminal:reset': { id: string };
  /** Leak watch in an agent tab: a new name showed up, or input was paused or resumed. Names only. */
  'terminal:leak': { id: string } & LeakState;
  /** The `shellie run` requests waiting for an approve changed (all of them, every task). */
  'runs:pending': PendingRun[];
  'tasks:changed': TaskView[];
  'repos:changed': Repo[];
  'connections:changed': Connection[];
  'github:connect:state': GithubConnectState;
  /** The setup check ran or one line was probed again. */
  'setup:changed': SetupReport;
  /** The fix runner started a step, or a step ended. */
  'setup:fixState': SetupFixState;
  'secrets:changed': null;
  'usage:changed': { taskId: string };
  'time:changed': { taskId: string };
  /** Terminals that wait on the developer. */
  'attention:changed': AttentionSnapshot;
  /** A notification was clicked: show this task's terminal tab. */
  'attention:open': { taskId: string; terminalId: string };
  /** The agent tabs at work changed: terminal ids whose agent last said it is working. */
  'activity:working': string[];
  'usage:receiverStatus': ReceiverStatus;
  'docs:changed': { taskId: string; paths: string[] };
  /** Main stopped a task's watcher (an error, or Finish/Cancel before removing the worktree); Docs tabs poll instead. */
  'docs:watchStopped': { taskId: string };
  /** A worktree's git dir changed (commit, amend, reset, staging); `taskId` is a docs target. */
  'review:changed': { taskId: string };
  notice: {
    level: 'info' | 'warn' | 'error';
    message: string;
    /** Where the notice leads: its button. */
    go?: import('./types').NoticeGo;
  };
  /** An update finished downloading; the renderer offers Restart and update. */
  'update:ready': PendingUpdate;
  /** A Home rebuild finished. */
  'home:updated': HomeSnapshot;
  /** A pulse refresh changed something. */
  'pulse:changed': PulseSnapshot;
  /** The budget numbers changed, or a new day began. */
  'budget:changed': Record<string, never>;
  /** The cost ledger stored new or changed records (a pass, a price change). */
  'ledger:changed': Record<string, never>;
  /** The cost server connection or its sending status changed. */
  'costServer:changed': CostServerStatus;
  /** The phone reading site's connection or its sending status changed. */
  'reader:changed': ReaderStatus;
  /** The phone marked something in this brain; the Read view asks `reader:marks` again. */
  'reader:marksChanged': { brainId: string };
  /** A budget notification was clicked; the renderer opens the budget view. */
  'budget:open': Record<string, never>;
  /** The main window entered or left full screen (also sent on every load). */
  'window:fullScreen': boolean;
  /** A repository fetch of this connection's project waits, moved on or ended: how each goes now (`project:fetchStates`). */
  'project:fetchChanged': {
    connectionId: string;
    states: Record<string, FetchState>;
  };
  /** A brain's project report was built again (something it reads changed) or dropped: ask `project:report`. */
  'project:reportChanged': { connectionId: string; brainId: string };
  /** A brain's store entry, jobs, state, files or mirror changed; the renderer fetches `brain:get` again. */
  'brain:changed': { brainId: string };
  /** A brain's Azure read in progress: the environment and how far; null when it ended. */
  'brain:azure:progress': { id: string; progress: AzureProgress | null };
  /** A share in progress: its step, and how far the upload is when git says so. */
  'brain:shareProgress': {
    brainId: string;
    step: ShareStep;
    percent: number | null;
  };
  /** A join from a Teams folder in progress: how many of its files are in. */
  'brain:joinProgress': { folder: string; read: number; of: number };
  /** Where Shellie's GitHub sign-in is: waiting for the person, done, or how it ended. */
  'brain:githubSignIn': GithubSignInState;
  /** A `shellie://join?…` link was opened (macOS open-url, Windows argv); the renderer shows the join screen. */
  'brain:openJoin': { link: string };
  /** A dream started or ended, or what dreams remember or wait for changed; the renderer fetches `dream:get` again. */
  'dream:changed': Record<string, never>;
  /** What the agent of the running bot run is doing now. */
  'bot:progress': { project: string; runId: string | null; step: string };
  /** A bot's run started or ended, or what bots wait for changed. */
  'bot:changed': Record<string, never>;
  /** What the Implementer does in tasks changed: all of it (`bot:work`). */
  'bot:work': BotWork;
  /** What changed in a build that a window follows (`build:log`). */
  'build:live': BuildLiveChange;
  /** What bots do with items that have no task here: all of it (`bot:onItems`). */
  'bot:onItems': BotOnItem[];
  /**
   * What the agent of a running ask is doing: its steps so far and, where the agent says, the answer as far as it
   * is written. `key` is `brainAskKey(taskId)` or `dreamAskKey(repoId)`, at most four a second per run; or
   * `brainJobKey(jobId)` for a running brain job (its steps, no text), at most once a second. Never kept by main.
   */
  'ask:progress': { key: string } & AskProgress;
  /** A dream's ask ended: the renderer says so when nobody was looking, and sends the ask that waited for it. */
  'ask:ended': DreamAskEnded;
};

/** `version` is null when the release name holds none. */
export type PendingUpdate = { version: string | null };

/** One GitHub Release on Home's What's new card: its PR titles as short notes. */
export type ReleaseNote = { version: string; url: string; items: string[] };
/**
 * What's new since the version whose card was last dismissed (`whatsNewSeen`), up to the running `version`.
 * `url` is the release page on GitHub (the long notes), or the releases list when several are covered;
 * `fetched` is false when GitHub could not be reached, and the card then shows only the link.
 */
export type WhatsNew = {
  version: string;
  url: string;
  fetched: boolean;
  releases: ReleaseNote[];
};

export type Handlers = {
  [K in keyof Channels]: (
    ...args: Channels[K]['args']
  ) => Promise<Channels[K]['result']>;
};

export type ShellieApi = {
  invoke<K extends keyof Channels>(
    channel: K,
    ...args: Channels[K]['args']
  ): Promise<Channels[K]['result']>;
  on<K extends keyof Events>(
    event: K,
    listener: (payload: Events[K]) => void,
  ): () => void;
  /** The real path of a file dropped on the window (Electron hides it from the File itself). */
  pathForFile(file: File): string;
  /** Fire-and-forget app telemetry; main validates, scrubs and drops it when the user opted out. */
  track(message: RendererTelemetry): void;
  /** How the window draws its title bar, so the header keeps room for the window controls (#49). */
  titleBar: TitleBarKind;
  /** The look the window was opened in, so its first frame has it; after that the settings say it. */
  look: Look;
  /** True when the app was started with SHELLIE_DROP_LOG=1: drops on Brain › Add are then logged (a debug aid). */
  dropLog: boolean;
  /** One drop for the drop log; main ignores it unless started with SHELLIE_DROP_LOG=1. */
  logDrop(record: DropLogRecord): void;
};

export const EVENT_PREFIX = 'shellie-event:';
/**
 * Answered by main once boot has every handler and store ready. The main window starts loading before that (its
 * process and page are the slow part of a launch), so the preload holds every `invoke` until this one returns.
 */
export const BOOT_READY_CHANNEL = 'boot:ready';
