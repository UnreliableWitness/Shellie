import { InvoiceTextSchema } from './invoiceText';
import { CODEX_ACCESS, CODEX_RUNS } from './codexAccess';
import {
  type AgentModels,
  AgentModelsSchema,
  TaskModelSchema,
} from './taskOrder';
import { type AgentMoved, AgentMovedSchema } from './roomToday';
import { AGENT_IDS } from './agents';
import { TrackerProviderSchema, type TrackerProvider } from './trackers';
import { z } from 'zod';
import { TimeBookingSchema } from './time';
import type { GitAuthHint } from './gitAuth';
import { ENVIRONMENTS, type Environment } from './secrets';
import type { StateCategory } from './tracker';

export const EnvironmentSchema = z.enum(ENVIRONMENTS);

/** Work item type names come from the project's process (Agile, Scrum, Basic, custom); any string is valid. */
export type WorkItemType = string;

export const WorkItemRefSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  title: z.string().min(1),
  url: z.string().nullable().default(null),
  /** The place the item lives in, the Azure DevOps project or the GitHub repository; null on refs from before it was stored, or typed by hand. */
  project: z.string().nullable().default(null),
});
export type WorkItemRef = z.infer<typeof WorkItemRefSchema>;

/** What the person reads before they give a task another item. */
export type WorkItemFacts = {
  /** Another open task on this computer that has the item. */
  otherTask: string | null;
  /** What the task cost in earlier calendar months (`YYYY-MM`), oldest first: an export of those will differ. */
  earlier: { month: string; costEur: number }[];
  /** The task has a pull request, which keeps its title and link. */
  hasPullRequest: boolean;
};

/** Everything Azure DevOps knows about a work item, written into task.md at setup. */
export type WorkItemDetails = {
  /** Every field by reference name, as the API returns it. */
  fields: Record<string, unknown>;
  url: string | null;
  /** Linked work items: the link's name (Parent, Child, Related) and the item's id. */
  links: { name: string; id: string }[];
  /** Oldest first; `html` when the comment is HTML rather than markdown. */
  comments: {
    author: string;
    createdDate: string;
    text: string;
    html: boolean;
  }[];
};

const TAB_KINDS = ['shell', 'run', ...AGENT_IDS] as const;
export const TerminalDefSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(TAB_KINDS),
  label: z.string(),
  command: z.string().optional(),
  /** Claude Code's session id (a UUID), so Restart resumes the same conversation. Absent on older tasks. */
  sessionId: z.string().optional(),
  /** When an OpenCode brain terminal last started a new session (epoch ms), so its session id can be found afterwards. */
  spawnedAt: z.number().optional(),
  /** The workspace (repo worktree) the tab runs in; absent means the task's active home. */
  workspaceId: z.string().optional(),
  /** The Setup tab: a `run` tab that runs these setup commands in order. Never restarted by itself. */
  setupCommands: z.array(z.string()).optional(),
  /** The model a new conversation of an agent's tab starts with; one that goes on keeps its own. */
  model: TaskModelSchema.optional().catch(undefined),
  /** What the tab's Codex was last started with; absent when that is not known, or for one that is to start anew. */
  codexRuns: z.enum(CODEX_RUNS).optional().catch(undefined),
});
export type TerminalDef = z.infer<typeof TerminalDefSchema>;
/** A tab of an agent only a newer Shellie knows; one without a kind is damage, not that. */
export const isUnknownTab = (tab: unknown): boolean => {
  const kind = (tab as { kind?: unknown } | null | undefined)?.kind;
  return (
    typeof kind === 'string' && !(TAB_KINDS as readonly string[]).includes(kind)
  );
};
/**
 * A task's tabs, without those of an agent this Shellie does not know: a newer version wrote them, and one such tab
 * must not make the whole file count as damaged (every task and repository would be gone).
 */
const TerminalsSchema = z.preprocess(
  (tabs) => (Array.isArray(tabs) ? tabs.filter((t) => !isUnknownTab(t)) : tabs),
  z.array(TerminalDefSchema),
);
export type NewTerminal = Omit<TerminalDef, 'id'>;

const TaskStatusSchema = z.enum([
  'setting-up',
  'ready',
  'setup-failed',
  'finishing',
  'done',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/**
 * What a task was given at creation ("This task will…"), shown on its setup page. Recorded once, so a setting
 * changed later applies to the next task, not this one.
 */
export const SetupSummarySchema = z.object({
  branch: z.string(),
  base: z.string(),
  copy: z.array(z.string()),
  commands: z.array(z.string()),
  /** The `apm` setting: false is off, null means the harnesses of the tabs. */
  apm: z.union([z.literal(false), z.array(z.string())]).nullable(),
  tabs: z.array(z.string()),
  run: z.array(z.string()),
  /** Null when the task has no work item; `move` is the state it moves to, null when it is not moved. */
  workItem: z
    .object({
      move: z.string().nullable(),
      assign: z.boolean(),
      /** Where the start settings came from ("from project DXP", "set on this repo", "default"); absent on older tasks. */
      source: z.string().optional(),
    })
    .nullable(),
  /** The chosen editor's label; null when Shellie picks one. */
  editor: z.string().nullable(),
  /** The name of the project's brain whose context task.md gets; null when none. */
  brain: z.string().nullable().default(null),
});
export type SetupSummary = z.infer<typeof SetupSummarySchema>;

const TaskSetupSchema = z.object({
  copy: z.boolean(),
  commands: z.array(z.string()),
  startClaude: z.boolean(),
  openShell: z.boolean(),
  openCopilot: z.boolean().default(false),
  /** Open an OpenCode tab when the task is ready. Absent on tasks from before the choice existed. */
  openOpencode: z.boolean().optional(),
  openCodex: z.boolean().optional(),
  /** Why it started on another agent than the person's own; one that cannot be read is left out. */
  agentMoved: AgentMovedSchema.optional().catch(undefined),
  /** The model each agent's tab was opened with, by the person's order of agents. */
  agentModels: AgentModelsSchema.optional().catch(undefined),
  /** What the task was given at creation; null on tasks from before it was recorded. */
  summary: SetupSummarySchema.nullable().default(null),
  /**
   * The repositories (ids) whose setup commands from the project nobody had accepted here when the task set them up:
   * they did not run, and a setup run by hand takes what is accepted by then, not `commands`.
   */
  waitedRepos: z.array(z.string()).optional(),
  /** The setup leaves the work item alone, also on a retry: who made the task starts it later (`startItem`). */
  itemLater: z.literal(true).optional(),
});

/** What a finished task did, captured from git just before its worktree is removed. */
export const TaskSummarySchema = z.object({
  commits: z.array(z.object({ sha: z.string(), subject: z.string() })),
  commitCount: z.number().int().min(0),
  filesChanged: z.number().int().min(0),
  insertions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  pushed: z.boolean(),
  upstream: z.string().nullable(),
  /** False when the branch's starting point could not be found, so commits and changes are unknown. */
  baseKnown: z.boolean().default(true),
});
export type TaskSummary = z.infer<typeof TaskSummarySchema>;

export const StartSettingsSchema = z.object({
  moveToInProgress: z.boolean().default(true),
  assignToMe: z.boolean().default(true),
  /** Work item type -> state name. Empty means the type's first In Progress state. */
  stateOverrides: z.record(z.string(), z.string()).default({}),
});
export type StartSettings = z.infer<typeof StartSettingsSchema>;

export const PullRequestRefSchema = z.object({
  id: z.number().int(),
  url: z.string(),
  repositoryId: z.string(),
  project: z.string(),
  repo: z.string(),
  status: z.enum(['active', 'completed', 'abandoned']),
  isDraft: z.boolean(),
});
export type PullRequestRef = z.infer<typeof PullRequestRefSchema>;

/** One more repo's worktree and branch that belongs to a task, besides its home repo. */
const WorkspaceSchema = z.object({
  id: z.string().min(1),
  repoId: z.string().min(1),
  branch: z.string().min(1),
  worktreePath: z.string().min(1),
  baseRef: z.string().min(1),
  baseSha: z.string().nullable().default(null),
  source: z.enum(['detected', 'manual', 'use']),
  summary: TaskSummarySchema.nullable().default(null),
  pullRequest: PullRequestRefSchema.nullable().default(null),
  reopen: z.object({ from: z.string().nullable() }).nullable().default(null),
  dropped: z.boolean().default(false),
  /** Made by `shellie use`, which stopped before its copies and setup were done; the next use finishes it. */
  useIncomplete: z.boolean().optional(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

/**
 * A worktree folder (and maybe its branch) Finish could not remove yet, usually because a process still holds
 * a file in it (#115). The task is done; Shellie retries in the background until it is gone.
 */
const PendingCleanupSchema = z.object({
  workspaceId: z.string().min(1),
  repoPath: z.string().min(1),
  worktreePath: z.string().min(1),
  /** The branch to delete once the folder is gone; null keeps it. */
  branch: z.string().nullable(),
  /** When Finish first failed to remove it. */
  since: z.string(),
  attempts: z.number().int().min(0),
  /** The last failure, as git or the file system said it, and its code (EPERM, EBUSY, git, ...). */
  error: z.string(),
  code: z.string(),
  /** The one notice that it still fails after a day was shown. */
  notified: z.boolean().default(false),
  /** Retries stopped: another worktree has the branch checked out, or it failed too often that way (#400). */
  final: z.boolean().optional(),
});
export type PendingCleanup = z.infer<typeof PendingCleanupSchema>;

/** Where the cost of a task belongs since its work item was changed: what `ledgerItem` said at that moment. */
const ItemPlaceSchema = z.object({
  organization: z.string(),
  project: z.string(),
  workItemId: z.number().int().nullable(),
  workItemTitle: z.string().nullable(),
  workItemType: z.string().nullable(),
});
export type ItemPlace = z.infer<typeof ItemPlaceSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  /** Null for a task without a repo (#225): a scratch folder, no branch, no git. */
  repoId: z.string().min(1).nullable().default(null),
  name: z.string(),
  workItem: WorkItemRefSchema.nullable(),
  slug: z.string().min(1),
  /** Empty for a task without a repo. */
  branch: z.string(),
  worktreePath: z.string().min(1),
  /** Empty for a task without a repo. */
  baseRef: z.string(),
  /** The commit the branch started from, recorded when its worktree is made; null for older tasks. */
  baseSha: z.string().nullable().default(null),
  status: TaskStatusSchema,
  setup: TaskSetupSchema,
  terminals: TerminalsSchema,
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  usageSyncedAt: z.string().nullable().default(null),
  usageSyncError: z.string().nullable().default(null),
  usageCommentId: z.number().int().nullable().default(null),
  /** Null for tasks finished before Shellie recorded summaries, and while a task is open. */
  summary: TaskSummarySchema.nullable().default(null),
  pullRequest: PullRequestRefSchema.nullable().default(null),
  /** The terminal tabs when the task was finished, so Reopen can bring them (and Claude's sessions) back. */
  closedTerminals: TerminalsSchema.default([]),
  /** The agent a running Reopen was asked for instead of the task's own agent tabs; absent otherwise. */
  reopenAgent: z.enum(AGENT_IDS).optional().catch(undefined),
  /**
   * Set while a finished task's worktree is being made again. `from` is where the branch comes back from:
   * null when the local branch still exists, else a ref or commit to make it from.
   */
  reopen: z.object({ from: z.string().nullable() }).nullable().default(null),
  /** Worktrees in other repos that joined the task (the flat fields above are the home repo's). */
  extraWorkspaces: z.array(WorkspaceSchema).default([]),
  /** Worktree paths the user detached, so a scan does not attach them again. */
  detachedPaths: z.array(z.string()).default([]),
  /** The home workspace was dropped from the task. */
  homeDropped: z.boolean().default(false),
  /** The connection of the task's work item; null on older tasks (the home repo's connection applies). */
  connectionId: z.string().nullable().default(null),
  /** Repos whose main checkout Claude edited directly; shown as a warning, never touched. */
  mainCheckoutEdits: z
    .array(z.object({ repoPath: z.string(), branch: z.string().nullable() }))
    .default([]),
  /** When the task was open, as ISO instants; `end: null` while it is. Empty on older tasks (time falls back to createdAt/finishedAt). */
  openPeriods: z
    .array(z.object({ start: z.string(), end: z.string().nullable() }))
    .default([]),
  /** What was booked at Finish; null while open and for tasks finished before time tracking. */
  time: TimeBookingSchema.nullable().default(null),
  /** Which environment's secrets the task's tabs get; tasks from before secrets are on Development. */
  environment: EnvironmentSchema.default('development'),
  /** When a Production task falls back to Development (ISO instant); null otherwise. */
  environmentUntil: z.string().nullable().default(null),
  /** The environment the task was on when it finished (Finish then puts it back on Development); absent before. */
  finishedEnvironment: EnvironmentSchema.optional(),
  /** What Codex may do in this task; absent is normal. Finish puts it back. */
  codexAccess: z.enum(CODEX_ACCESS).optional().catch(undefined),
  /** Worktrees a finished task still has to remove; retried in the background (#115). */
  pendingCleanup: z.array(PendingCleanupSchema).default([]),
  /**
   * The task was made on a branch that existed before it (a dream's, `fromDream`): setup checks that branch out
   * instead of making it, also on a retry after a restart, and cancelling the setup never deletes it. Absent on
   * every other task.
   */
  existingBranch: z.literal(true).optional(),
  /**
   * For a task made from a dream: what its agents are told about the dream (`dreamBriefing`), written as the Dream
   * section of `.shellie/task.md`. Absent on every other task.
   */
  dreamBriefing: z.string().optional(),
  /** Markdown: what was agreed about the work before it started, a section of `.shellie/task.md`; absent for none. */
  agreed: z.string().optional(),
  /** The build of the Implementer this task was made for (`Build.id`); absent on every other task. */
  botBuild: z.string().optional(),
  /** The agent that build works with, which has no tab: setup installs the agent packages for it too. */
  botAgent: z.enum(['claude', 'opencode']).optional().catch(undefined),
  /**
   * The sessions of that build's builder and reviewers, which have no tab: the ledger counts their use for this task.
   * Lessons and the finding of sessions do not know them.
   */
  botSessions: z.array(z.string()).optional(),
  /** Those of them that read the log of the running app: the brain never learns from what they saw. */
  lookSessions: z.array(z.string()).optional(),
  /**
   * The runs without a tab in which Shellie drafted something for the task (a pull request's text, a work item, the text
   * for the invoice): their use is the task's, wherever they ran, and never decides whether the task is own work.
   */
  draftSessions: z.array(z.string()).optional(),
  /** What a customer reads about the task on an invoice; absent until there was one. */
  invoice: InvoiceTextSchema.optional().catch(undefined),
  /**
   * The ways of working written into `.shellie/task.md`, each with the number of steps it had then; absent when none
   * was, and on older tasks. `full`: its steps were written too, not only its `when` and page; a task from before that was
   * kept says it of none, so what it was given in full is not known. `moment`: it stands in that moment's file beside
   * the brief (`WAY_MOMENTS`), so an agent has it only once it opened that.
   */
  ways: z
    .array(
      z.object({
        page: z.string(),
        steps: z.number().int().min(0),
        full: z.literal(true).optional(),
        moment: z.string().optional(),
      }),
    )
    .optional(),
  /**
   * What `startItem` set on the work item, stored right before it did: the state, and whom it assigned. A start that
   * was cut off is known by it as this task's own.
   */
  itemStart: z
    .object({ state: z.string().nullable(), assigned: z.string().nullable() })
    .optional(),
  /**
   * Set when the task's item was given, changed or taken off after it started: all its cost records go there
   * (`movedTo`). Absent on every other task: their records stay as they were stored.
   */
  itemPlace: ItemPlaceSchema.optional(),
  /** The task folder (`<data>/workspaces/<project>/tasks/<name>`); set only for tasks made with task folders. */
  taskFolder: z.string().nullable().default(null),
  /** The home was made by `shellie use` (a task without a repository), which stopped before it was done. */
  homeUseIncomplete: z.boolean().optional(),
  /** Repository id to the commit first given in the brief; empty on older tasks. */
  repoCommits: z.record(z.string(), z.string()).default({}),
});
export type Task = z.infer<typeof TaskSchema>;

/** A repo's own start commands for agent tabs: free shell text, Shellie adds its flags after it. */
export const AgentCommandsSchema = z.object({
  claude: z.string().optional(),
  opencode: z.string().optional(),
  codex: z.string().optional(),
});
export type AgentCommands = z.infer<typeof AgentCommandsSchema>;

/** Per-repo settings that win over `.shellie.yml`; a missing key means "not overridden". */
export const RepoOverridesSchema = z
  .object({
    base: z.string().min(1),
    branch: z.string().min(1),
    copy: z.array(z.string()),
    copyAgentConfig: z.boolean(),
    setup: z.array(z.string()),
    run: z.record(z.string(), z.string()),
    apm: z.union([z.literal(false), z.literal('auto'), z.array(z.string())]),
    reviewCollapse: z.array(z.string()),
  })
  .partial();
export type RepoOverrides = z.infer<typeof RepoOverridesSchema>;

const RepoObjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  baseBranch: z.string().min(1),
  connectionId: z.string().nullable(),
  configFound: z.boolean(),
  /** Added by Shellie when a task's Claude session worked in it, not by the user; Start never picks it. */
  discovered: z.boolean().default(false),
  /**
   * Fetched by Shellie into the project folder (`<data>/workspaces/`), not a folder of the person's own: Shellie
   * wrote nothing into it, and removing it may delete the folder.
   */
  managed: z.boolean().default(false),
  /**
   * A removal of Shellie's copy that stopped half way (a file in use): the person confirmed it, and Remove (or the
   * next launch) finishes it. No task starts on it meanwhile.
   */
  removing: z.object({ since: z.string(), error: z.string() }).optional(),
  /**
   * After "Let Shellie keep it": the person's old folder, which Shellie left alone, named on the Project view until
   * the person dismisses it.
   */
  keptFrom: z.string().optional(),
  /**
   * The remote (its `remoteIdentity`) the person confirmed is right for this folder of their own, though the
   * project's repository page names another address (a fork, a moved repository). The project report then says so
   * quietly, as long as the folder's remote is still this one.
   */
  acceptedRemote: z.string().optional(),
  /**
   * The commands from the repository's page in the project that a person on this computer last accepted (null: the
   * page did not set that field; absent: nobody accepted that field here), and when. Only commands accepted here run
   * here; the old ones until a new yes.
   */
  acceptedCommands: z
    .object({
      setup: z.array(z.string()).nullable().optional(),
      run: z.record(z.string(), z.string()).nullable().optional(),
      apm: z
        .union([z.literal(false), z.array(z.string())])
        .nullable()
        .optional(),
      /** The agent packages of its own `apm.yml` were shown and accepted too (only asked of one that asks first). */
      packages: z.boolean().optional(),
      at: z.string(),
    })
    .optional(),
  /**
   * Added by its link, so nobody has seen what it runs: nothing of it runs here before a yes, Shellie's own defaults and
   * its `.shellie.yml` included (`commandsFor`).
   */
  asksFirst: z.literal(true).optional(),
  /**
   * This computer last saw the repository with settings on its page in the project, and the `copy` list the page gave
   * then. While its page cannot be read, its `.shellie.yml` never takes over and agents are kept from these files.
   */
  pageSettingsSeen: z.object({ copy: z.array(z.string()) }).optional(),
  /** The repo's own on-start options; absent means it inherits its project's (see `effectiveStartSettings`). */
  workItemOnStart: StartSettingsSchema.optional(),
  /** The command line a Claude Code or OpenCode tab runs in this repo (#191); absent means `claude` or `opencode`. */
  agentCommands: AgentCommandsSchema.optional(),
  overrides: RepoOverridesSchema.default({}),
});
// Repos saved before the rename have miacYmlFound.
export const RepoSchema = z.preprocess(
  (v) =>
    v && typeof v === 'object' && 'miacYmlFound' in v && !('configFound' in v)
      ? { ...v, configFound: (v as { miacYmlFound: unknown }).miacYmlFound }
      : v,
  RepoObjectSchema,
);
export type Repo = z.infer<typeof RepoObjectSchema>;

/** What a discarded task left: the task is gone from the store, so its leftovers wait here (#124). */
const DiscardedCleanupSchema = PendingCleanupSchema.extend({
  taskId: z.string().min(1),
});
export type DiscardedCleanup = z.infer<typeof DiscardedCleanupSchema>;

export const StateSchema = z.object({
  version: z.literal(1),
  repos: z.array(RepoSchema),
  tasks: z.array(TaskSchema),
  discardedCleanup: z.array(DiscardedCleanupSchema).default([]),
});
export type State = z.infer<typeof StateSchema>;

export type CopyEntryState =
  | 'present'
  | 'missing'
  | 'holdsSecrets'
  | 'notIgnored'
  | 'outside';
/** One `copy:` entry of a repo, as Settings shows it (never contents). */
export type CopyEntry = {
  path: string;
  state: CopyEntryState;
  folder: boolean;
  files?: number;
  size?: number;
  modified?: string;
};

export type ShellieConfig = {
  base: string;
  branch: string;
  copy: string[];
  /** Copy untracked agent config (opencode.json, .mcp.json, ...) into new worktrees; `copyAgentConfig` in .shellie.yml, default true. */
  copyAgentConfig?: boolean;
  setup: string[];
  run: Record<string, string>;
  /** `apm install` targets; false turns the step off; absent means the harnesses of the task's tabs. */
  apm?: string[] | false;
  /** Extra globs collapsed under "Generated" on the Changes page (`review.collapse`). */
  reviewCollapse?: string[];
  found: boolean;
};

export type TaskView = Task & { worktreeMissing: boolean };

export type CreateTaskInput = {
  /** Null makes a task without a repo in a scratch folder: branch, base, copy, commands and environment are unused. */
  repoId: string | null;
  /** The project of a task without a repo (for its brain); a repo's task takes its repo's. */
  connectionId?: string | null;
  baseRef: string;
  name: string;
  /**
   * The name is Shellie's (`tasks:proposeName`): when it is taken by now, main gives another. `branch`: the branch
   * follows the name; false for one the person typed.
   */
  proposed?: { branch: boolean };
  workItem: WorkItemRef | null;
  /** The picked item's state and assignee when it was listed, for the summary of what Start will change. */
  workItemNow?: { state: string; assignedTo: string | null } | null;
  branch: string;
  copy: boolean;
  commands: string[];
  startClaude: boolean;
  openShell: boolean;
  openCopilot?: boolean;
  openOpencode?: boolean;
  openCodex?: boolean;
  /** The agent was chosen by what the budgets have left (`agentsFor`). */
  agentMoved?: AgentMoved;
  /** The model each agent's tab opens with; of an agent that opens none it is dropped. */
  agentModels?: AgentModels;
  /** Absent: the repo's default environment (Development or Test, never UAT or Production). */
  environment?: Environment;
  /** UAT and Production need the developer's confirm; main refuses them without it. */
  environmentConfirmed?: boolean;
  /** The dream whose branch `dream:openAsTask` returned: the task is made on that existing branch. */
  fromDream?: string;
};

/**
 * What Finish does with one workspace: `pr` pushes and opens a draft PR, `push` only pushes, `keep` does
 * neither (it is still cleaned up per the global options), `drop` takes it out of the task without a push
 * and always removes its worktree and branch.
 */
export type WorkspaceAction = 'pr' | 'push' | 'keep' | 'drop';

export type FinishOptions = {
  /** What stood under For the invoice; absent while it was still being written, which goes on. */
  invoiceText?: string;
  closeTerminals: boolean;
  removeWorktree: boolean;
  deleteBranch: boolean;
  createPullRequest?: boolean;
  /** One entry per workspace; absent is the single-repo Finish (home: `pr` when createPullRequest, else `keep`). */
  workspaces?: {
    workspaceId: string;
    action: WorkspaceAction;
    /** Push this workspace even when its branch holds a stored secret's value, or could not be checked. */
    confirmLeak?: boolean;
  }[];
  /** The time to book on the task (seconds); absent books nothing. */
  bookedSeconds?: number;
  /** Per workspace id (`home` for a single repo): the "what changed and why" the new PR's description starts with. */
  prSummaries?: Record<string, string>;
  /** Single repo: push even when the branch holds a stored secret's value, or could not be checked (confirmed). */
  confirmLeak?: boolean;
  /** Remove folders and delete branches even when that loses uncommitted files or commits no remote has (#244). */
  confirmDiscardUnsaved?: boolean;
  /** Copy the task's .shellie/task.md into its project's brain as a source and capture it. */
  captureTaskMd?: boolean;
  /**
   * Dream about this task: queue its own sessions for the brain to learn from, what they taught and ways of working. False when a person left it unticked:
   * nothing is written of the work then; absent when it was not offered.
   */
  learnWays?: boolean;
};

type GitFile = { status: string; path: string };
export type GitSummary = {
  branch: string;
  ahead: number;
  behind: number;
  files: GitFile[];
};
/** What Finish did with one workspace, kept so the page can show each row's state after a failure. */
export type FinishRowResult = {
  workspaceId: string;
  action: WorkspaceAction;
  ok: boolean;
  /** The branch is on origin (pushed now or before). */
  pushed: boolean;
  /** `linked`: an existing PR, not one made by this Finish. */
  pullRequest: { id: number; url: string; linked: boolean } | null;
  error: string | null;
  /** Set when the push could not sign in to the remote. */
  auth?: GitAuthHint;
  /** Not pushed: the branch adds a stored secret's value (`found`) or could not be checked (`unchecked`). */
  leak?: 'found' | 'unchecked';
};

/** The Finish page's look at one workspace still in the task. */
export type WorkspaceCheck = {
  workspaceId: string;
  repoId: string;
  repoName: string;
  branch: string;
  /** The worktree folder is gone (removed by hand): Finish skips it. */
  missing: boolean;
  uncommitted: GitFile[];
  unpushed: number;
  /** Commits on the branch since it left its base. */
  commits: number;
  /** False when the branch's starting point could not be found: changes are unknown, so never "no changes". */
  baseKnown: boolean;
  pr: {
    available: boolean;
    reason: string | null;
    target: string | null;
    /** False when the repo is in another organization than the work item: the PR names it instead. */
    linksWorkItem: boolean;
  };
};

export type FinishChecks = {
  /** The home worktree's (as before #48). */
  uncommitted: GitFile[];
  unpushed: number;
  runningTerminals: number;
  /** Every workspace still in the task, home first. */
  workspaces: WorkspaceCheck[];
};

/** One workspace on the Discard confirm (#124). */
export type DiscardWorkspaceCheck = {
  workspaceId: string;
  repoName: string;
  worktreePath: string;
  branch: string;
  /** On another branch than the task's (joined by hand): Discard leaves it as it is, like Finish. */
  kept: boolean;
  /** The folder is gone already. */
  missing: boolean;
  /** Commits on the branch since its base. */
  commits: number;
  /** Commits on the branch that no remote has: deleting the branch loses them. */
  unpushed: number;
  /** Changed files in the folder, lost with it. */
  uncommitted: number;
};

export type DiscardChecks = {
  workspaces: DiscardWorkspaceCheck[];
  runningTerminals: number;
  /** Over the workspaces Discard removes. */
  commitsLost: number;
  uncommitted: number;
  /** Nothing done on any branch: no commits since the base and nothing uncommitted. */
  blank: boolean;
};

type SetupStepKind =
  | 'fetch'
  | 'worktree'
  | 'copy'
  | 'task-file'
  | 'node-modules'
  | 'apm'
  /** A setup command run by the setup itself; only a reopened extra workspace's commands (the home's go to its Setup tab). */
  | 'command'
  | 'terminals'
  | 'work-item'
  /** The project's brain: its index appended to task.md. */
  | 'brain'
  /** A repository's commands from the project wait for a person's yes on this computer: none of them run. */
  | 'commands-wait';
export type SetupStepDef = {
  kind: SetupStepKind;
  label: string;
  detail: string;
  command?: string;
  /** The extra workspace a reopen step restores; absent for the home's steps. */
  workspaceId?: string;
};
type SetupStepStatus = 'todo' | 'running' | 'done' | 'warn' | 'failed';
export type SetupEvent =
  | {
      taskId: string;
      type: 'step';
      index: number;
      status: SetupStepStatus;
      detail?: string;
      ms?: number;
      /** A finished copy step: the files and bytes its `copy` entries held (agent config files not counted). */
      copied?: { files: number; bytes: number };
      /** A finished apm step: the ms its parts took (`install`, `git`, and `apm.<phase>` as apm reports them). */
      timings?: Record<string, number>;
      /** A failed step whose git command could not sign in to its remote. */
      auth?: GitAuthHint;
    }
  | { taskId: string; type: 'log'; line: string }
  | { taskId: string; type: 'finished'; ok: boolean; failedStep?: number };
export type SetupState = {
  steps: {
    def: SetupStepDef;
    status: SetupStepStatus;
    detail?: string;
    ms?: number;
    auth?: GitAuthHint;
  }[];
  log: string[];
  finished: boolean;
  ok: boolean | null;
  failedStep: number | null;
};

export type Notice = {
  id: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  /** One thing to do about it (the renderer's own notices only). A notice with one stays until it is dismissed or acted on. */
  action?: {
    label: string;
    run: () => void;
    /** What the button leads to (e.g. `setup:<task>`): notices with the same words for other targets stay apart. */
    key?: string;
    /** What the notice says also stands somewhere lasting (Home's Needs you, the setup list): it leaves by itself after half a minute instead of staying over the page's own buttons. */
    fades?: boolean;
  };
  /** The raw text behind a plain-words message, shown behind Details. */
  details?: string;
  /** How many times this same notice came while it was up (1 when absent). */
  count?: number;
  /** When it last came: its timer restarts from here. */
  at?: number;
};

/** Where a notice from main leads; the window turns it into the notice's button. */
export type NoticeGo =
  | { kind: 'setup'; taskId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'settings'; section?: string };

const ConnectionStatusSchema = z.enum([
  'unknown',
  'ok',
  'unauthorized',
  'unreachable',
]);
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

/** The GitHub Projects v2 board a connection is bound to. */
const GithubBoardSchema = z.object({
  number: z.number().int(),
  id: z.string(),
  title: z.string(),
  statusFieldId: z.string().nullable(),
  iterationFieldId: z.string().nullable(),
});
export type GithubBoard = z.infer<typeof GithubBoardSchema>;
/** What a GitHub connection adds: the owner (organization or user) and, optionally, a board. */
const GithubConnectionSchema = z.object({
  owner: z.string().min(1),
  ownerKind: z.enum(['organization', 'user']),
  board: GithubBoardSchema.nullable(),
  /** The name of the repository the project was made from; absent for a project of an owner or a board. */
  repository: z.string().min(1).optional(),
  /** All it started with, `repository` among them; absent before 2027. Its brain's pages say what it has now. */
  startsWith: z
    .array(
      z.object({
        name: z.string().min(1),
        role: z.enum(['work', 'reference', 'sample']),
      }),
    )
    .optional()
    .catch(undefined),
});
export type GithubConnection = z.infer<typeof GithubConnectionSchema>;

export const ConnectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  organizationUrl: z.string().min(1),
  project: z.string().min(1),
  user: z.string().nullable(),
  status: ConnectionStatusSchema,
  checkedAt: z.string().nullable(),
  userUniqueName: z.string().nullable().default(null),
  provider: TrackerProviderSchema.default('azure-devops'),
  /** The project's on-start options; every linked repo inherits them unless it has its own. */
  workItemOnStart: StartSettingsSchema.default({
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  }),
  /** The repo New task and Start begin on; absent, or no longer one of the project's repos, means the first added (see `startRepoFor`). */
  defaultRepoId: z.string().min(1).optional(),
  /** Set for a GitHub connection: the owner and board. */
  github: GithubConnectionSchema.optional(),
  /** As the project page's `invoiceLanguage`, for a project whose brain cannot hold it. */
  invoiceLanguage: z.string().optional().catch(undefined),
});
export type Connection = z.infer<typeof ConnectionSchema>;
/** The settings of a connection the user changes in Settings > Project, saved without its token. A null `defaultRepoId` clears it. */
export type ConnectionPatch = Partial<
  Pick<Connection, 'workItemOnStart' | 'invoiceLanguage'>
> & {
  defaultRepoId?: string | null;
};

export const ConnectionsFileSchema = z.object({
  version: z.literal(1),
  connections: z.array(
    ConnectionSchema.extend({ tokenCiphertext: z.string() }),
  ),
});
export type ConnectionsFile = z.infer<typeof ConnectionsFileSchema>;

/** What the renderer sends to save a connection. The PAT travels only in this direction. */
export type ConnectionInput = {
  id?: string;
  name?: string;
  organizationUrl: string;
  project: string;
  pat: string;
  provider?: TrackerProvider;
  workItemOnStart?: StartSettings;
  github?: GithubConnection;
};

export type Iteration = { path: string; name: string };
/**
 * A sprint as the sprint page needs it; ADO leaves the dates null until someone sets them.
 * `timeframe` is set when ADO says where the sprint falls relative to today.
 */
export type SprintIteration = Iteration & {
  id: string;
  startDate: string | null;
  finishDate: string | null;
  timeframe?: 'past' | 'current' | 'future';
  /** The team the sprint belongs to, set when the list spans several of my teams. */
  team?: { id: string; name: string };
};

export type WorkItemSummary = {
  id: string;
  type: string;
  title: string;
  state: string;
  areaPath: string;
  iterationPath: string;
  assignedTo: string | null;
  url: string;
  /** The place the item lives in: the Azure DevOps project, or the GitHub repository's name. */
  project: string | null;
  /** The item's tags as people and bots set them, in Azure DevOps's order. */
  tags: string[];
};

/** An item found by its number, whatever its state. */
export type NumberedItem = WorkItemSummary & {
  /** Done or removed; an item that waits to be accepted is not. */
  closed: boolean;
};

export type WorkItemSearch = {
  /** `open`: the open issues of a GitHub project's page (its board's, with one); `all`: everything open, the 50 that changed last. */
  scope: 'sprint' | 'mine' | 'open' | 'all';
  text: string;
  /** Where the search was made, for telemetry: the work item picker, the Sprint page or a GitHub project's Issues page. */
  screen: 'picker' | 'sprint' | 'issues';
};

/** A sprint backlog item: the picker's fields plus the estimate fields (hours, null when unset). */
export type SprintItem = WorkItemSummary & {
  remainingWork: number | null;
  originalEstimate: number | null;
  completedWork: number | null;
};
/** One grid row of the sprint page, in ADO's backlog order; children follow their parent. */
export type SprintRow = {
  item: SprintItem;
  depth: number;
  /** The parent row's item key (`itemKey`: the id for Azure DevOps, repo#number for GitHub). */
  parentId: string | null;
  hasChildren: boolean;
};
export type Sprint = { iteration: SprintIteration | null; rows: SprintRow[] };

/** A state of a work item type, with its color (`#rrggbb`) and its category in Shellie's words (null when the tracker gave none we know). */
export type WorkItemStateMeta = {
  name: string;
  color: string | null;
  category: StateCategory | null;
};
/** A work item type of the project: its color, its real ADO icon as a data URL (null when it could not be fetched) and its states. */
export type WorkItemTypeMeta = {
  name: string;
  color: string | null;
  icon: string | null;
  states: WorkItemStateMeta[];
};

/** A Markdown file in a task's worktree; `changed` is relative to the task's base. */
export type DocFile = { path: string; changed: 'new' | 'modified' | null };

/**
 * A Markdown file of the task's session: one its Claude Code sessions wrote, or one changed in a worktree.
 * `path` is relative ("/") to the workspace's worktree, or absolute ("/" separators) when `workspaceId` is null.
 */
export type SessionDoc = {
  path: string;
  workspaceId: string | null;
  changed: 'new' | 'modified' | null;
  /** Written by a Claude Code session of the task (Write, Edit, MultiEdit, NotebookEdit). */
  claude: boolean;
  mtimeMs: number;
};
