import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type AgentId, isAgentKind } from '../../shared/agents';
import type { Brain } from '../../shared/brain';
import { opencodeWorkModel } from '../../shared/brainWork';
import {
  BRAIN_AGENT,
  brainAgentDescription,
  brainAgentPrompt,
  CLAUDE_BRAIN_AGENT,
} from '../../shared/brainAgent';
import { claudeContext } from '../../shared/naming';
import type { ColorScheme } from '../../shared/theme';
import type { Repo, Task, TerminalDef } from '../../shared/types';
import {
  activeHome,
  activeWorkspaces,
  taskWorkspaces,
} from '../../shared/workspaces';
import type { OpencodeBrainAgent } from '../attention/opencodePlugin';
import { entryParts } from '../copyEntry';
import { folderPaths, isInside, samePath } from '../paths';
import type { Command, Platform } from '../platform/Platform';
import { localFilesOf, rootOf } from '../projects/localFiles';
import {
  type CopyEntry,
  denyRulesFor,
  denyTargets,
  editDenyRulesFor,
  folderDenyRules,
  inWorktree,
  taskFolderCopyDenyRules,
  taskFolderCopyTargets,
} from '../secrets/deny';
import type { discoverSecrets } from '../secrets/discover';
import type { RunHub } from '../secrets/RunHub';
import { colorFgBg } from '../services/claudeTheme';
import { packageRules } from '../services/packageFiles';
import type { CodexTask } from '../services/codexProfile';
import type { GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import { telemetryEnv } from '../usage/telemetryEnv';

/** What is started for a task: a tab's definition, which needs no terminal id and need not be a tab of the task. */
export type LaunchDef = Omit<TerminalDef, 'id'>;

/** What was looked up before a start, see `prepare`. */
export type PreparedTab = {
  /** The stored secrets it gets; none for an agent. */
  env: Record<string, string>;
  /** The definition with the command as it runs. */
  def: LaunchDef;
  /** What an agent is told it can `shellie run` (only when its repo has a stored secret). */
  runNames?: string[];
  /** The untracked secret files an agent must not read. */
  denyPaths?: string[];
  /** A task folder's `copy:` entries, denied in every worktree of the folder. */
  copyEntries?: CopyEntry[];
  /** The worktrees secret files were looked for in: no other one is made readable. */
  looked?: string[];
  /** The Codex session to go on with; `pick` when several tabs share the folder and only the person knows which. */
  codexSession?: string;
  /** That search failed in one of them, so its files are not in `denyPaths`. A tab of a person starts all the same. */
  secretsUnread?: true;
};

type LaunchOptions = {
  /** Claude Code goes on with the definition's session instead of starting it. */
  resume?: boolean;
  /** Set last, over everything Shellie sets. */
  extraEnv?: Record<string, string>;
  /** OpenCode starts with this model, in place of the person's own. */
  opencodeModel?: string;
  /** Extra arguments of a run command (`shellie run`), passed as arguments and never in its command line. */
  runArgs?: string[];
  /**
   * For Claude Code that a bot starts; refused for anything else. A person's tab passes none. The rules are all that
   * holds an agent nobody watches, so it starts plain `claude`, never the repository's own start command, and not at
   * all when a rule may be missing.
   */
  claude?: {
    /** Command line flags, after Shellie's own. Never `--settings`: a second one takes the place of the first. */
    flags?: string[];
    /** Permission rules (`Bash(git push:*)`) for the settings file, before those every tab gets. */
    deny?: string[];
    /** What a new session is told about starting, in place of waiting for the user. */
    start?: string;
    /** Environment for the settings file, where nothing of the person's or the repository's settings goes over it. */
    env?: Record<string, string>;
  };
};

/** What main is told about a start, to add the environment only it knows. */
export type LaunchContext = {
  taskId: string;
  /** The names agents are told about, only when the repo has a stored secret. */
  runNames?: string[];
  /** The untracked secret files an agent must not read (relative to its folder, absolute for another repo's worktree). */
  denyPaths?: string[];
  /** The task's brain folder an OpenCode tab may read (when the brain gives tasks read access). */
  brainDir?: string;
  /** The tab's folder as given and real, which OpenCode's edit rules are relative to. */
  worktrees?: string[];
  /** This OpenCode start leaves the project's own config out. */
  withoutProjectConfig?: boolean;
  /** A task-folder task's folders: those its agents may read, and those they may not edit. */
  folders?: { read: string[]; denyEdit: string[]; denyRead: string[] };
  /**
   * For OpenCode, the start context Claude gets as its system prompt (the task, `.shellie/task.md`, the `shellie run`
   * names and the brain), which main gives OpenCode as an instructions file.
   */
  context?: string;
  /** The brain agent an OpenCode tab gets in its config (opencodeConfigContent). */
  brainAgent?: OpencodeBrainAgent;
};

/** OpenCode's start context with the rules of the agent packages, which Claude Code loads by itself. */
const withPackageRules = (context: string, worktree: string): string =>
  [context, packageRules(worktree)].filter(Boolean).join('\n\n');

/** How one agent is started in a task's tab. */
type AgentLauncher = {
  command: (task: Task, prepared: PreparedTab, o: LaunchOptions) => Command;
  /** What main needs for an agent that takes its briefing and rules through its environment. */
  context?: (task: Task, prepared: PreparedTab) => Partial<LaunchContext>;
};

/** What an OpenCode that a bot starts is given (`unwatched`), all with whole paths. */
export type Unwatched = {
  /** The task's folder it belongs to. */
  cwd: string;
  worktrees: { name: string; path: string }[];
  /** The brain it may read. */
  brain: string | null;
  /** The helper that answers from that brain, which `context` names as `BRAIN_AGENT`. */
  brainAgent: { description: string; prompt: string } | null;
  /** What it may neither read nor change: files, and a folder as `dir/**`. */
  secrets: string[];
  /** Files that hold a secret in every folder inside one of `under`. */
  copies: { under: string[]; entries: CopyEntry[] };
  /** The start context Claude Code gets as its system prompt. */
  context: string;
  env: Record<string, string>;
};

/** The workspace a terminal runs in; a removed or dropped one falls back to the active home. */
export const terminalWorkspace = (
  task: Task,
  def: Pick<TerminalDef, 'workspaceId'>,
) => {
  const w = taskWorkspaces(task).find((x) => x.id === def.workspaceId);
  return w && !w.dropped ? w : activeHome(task);
};

/**
 * Throws when an agent that nobody watches could read a secret file Shellie does not know of: this computer could not
 * look for them, or not in every worktree of the task.
 */
function requireRules(
  task: Task,
  prepared: PreparedTab,
  agent = 'Claude Code',
): void {
  if (prepared.secretsUnread)
    throw new Error(
      `${agent} was not started: Shellie could not look for the secret files it must not read`,
    );
  const { looked = [] } = prepared;
  if (activeWorkspaces(task).some((w) => !looked.includes(w.worktreePath)))
    throw new Error(
      `${agent} was not started: a repository joined the task just now`,
    );
}

/** Codex options that name what it may do. They go over the permissions in the task's file. */
const NAMES_LEVEL =
  /(^|\s)(-s|--sandbox|--yolo|--full-auto|--dangerously-bypass-approvals-and-sandbox)([\s=]|$)|sandbox_mode|default_permissions/;
/** One that changes the normal level without naming it. The permissions in the file would go over this one. */
const CHANGES_LEVEL = /sandbox_workspace_write/;

export type AgentLaunchDeps = {
  platform: Pick<
    Platform,
    | 'claudeCommand'
    | 'opencodeCommand'
    | 'copilotCommand'
    | 'codexCommand'
    | 'setupCommands'
    | 'runCommand'
    | 'interactiveShell'
  >;
  repos: Pick<RepoRegistry, 'find' | 'list'>;
  git: Pick<GitClient, 'run'>;
  /** The brain of the task's project. */
  brainOf: (task: Task) => Brain | null;
  /** A repository's `copy:` list. */
  copyOf: (repoPath: string) => Promise<string[]>;
  /** The secret files in a folder. */
  discover: (folder: string) => ReturnType<typeof discoverSecrets>;
  /** Whether the repo it runs in has a stored secret. */
  hasSecrets: (task: Task, def: LaunchDef) => boolean;
  runs?: Pick<RunHub, 'names'>;
  sessionExists: (sessionId: string) => boolean;
  /** Whether OpenCode has the session; null when that is not known. */
  opencodeSessionExists?: (sessionId: string) => boolean | null;
  /** The last Codex session in one of the folders since then. */
  codexSession?: (
    folders: readonly string[],
    since: number,
  ) => Promise<string | null>;
  /** Writes the task's Codex settings file and returns its name; null when it could not. */
  codexProfile?: (taskId: string, t: CodexTask) => string | null;
  /** Writes Claude Code's settings file; null when there is none. */
  claudeSettings: (o: {
    deny?: string[];
    additionalDirectories?: string[];
    env?: Record<string, string>;
  }) => string | null;
  /** The plugin folder with the brain's agent; null when there is none. */
  brainAgentPlugin: (brain: Brain) => string | null;
  /** The environment only main knows. */
  terminalEnv: (
    def: LaunchDef,
    ctx: LaunchContext,
  ) => Record<string, string> | undefined;
  colorScheme: () => ColorScheme | null;
  receiverPort: () => number;
  usageDir: string;
  now: () => number;
};

/**
 * What a task's agents and other tabs are started with: the command, the settings file, the folders and files an agent
 * is kept from, the brain and the environment. It starts nothing and keeps nothing about what runs.
 */
export function createAgentLaunch(deps: AgentLaunchDeps) {
  const { platform, repos, git, runs, brainOf, copyOf, discover } = deps;
  const { opencodeSessionExists = () => null } = deps;
  const { hasSecrets, sessionExists, claudeSettings, brainAgentPlugin } = deps;
  const { terminalEnv, colorScheme, receiverPort, usageDir, now } = deps;

  /** The task's brain its agent tabs may read, when the brain gives tasks read access and the folder is there. */
  const brainToRead = (task: Task): Brain | undefined => {
    const b = brainOf(task);
    return b?.options.addDirForClaude && existsSync(b.path) ? b : undefined;
  };

  /**
   * The registered repositories of a task folder's project and those its workspaces use (a managed clone of another
   * connection included).
   */
  const taskFolderRepos = (task: Task): Repo[] => {
    const connectionId =
      task.connectionId ??
      (task.repoId ? (repos.find(task.repoId)?.connectionId ?? null) : null);
    const workspaceRepos = new Set(activeWorkspaces(task).map((w) => w.repoId));
    return repos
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
        git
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

  /** Whether the folder's secret files are denied. A repository can join the task between `prepare` and the start. */
  const isLooked = (prepared: PreparedTab, folder: string): boolean =>
    prepared.looked?.includes(folder) ?? true;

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
    prepared: PreparedTab,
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
      .filter(
        (p) => !isInside(folder, p) && isLooked(prepared, p) && existsSync(p),
      );
    return {
      read: unique([folder, ...readOnly.filter(existsSync), ...outside]),
      denyEdit: [...readOnly, ...denyRead],
      denyRead,
    };
  };

  /** Claude Code's rules for the copied and local files of a task folder. */
  const taskFolderDenyRules = (
    task: Task,
    prepared: PreparedTab,
    denyRead: string[],
  ): string[] => [
    ...copyRoots(task).flatMap((f) =>
      taskFolderCopyDenyRules(f, prepared.copyEntries ?? []),
    ),
    ...denyRead.flatMap(folderDenyRules),
  ];

  /** The repo's own start commands (#191); a repo removed since falls back to the default. */
  const ownCommands = (task: Task, def: LaunchDef) =>
    repos.find(terminalWorkspace(task, def).repoId)?.agentCommands;

  /** The tab's model for a new conversation, unless the repo's own start command names one. */
  const modelFlag = (flag: string, def: LaunchDef, own?: string): string[] =>
    def.model && !/(^|\s)-m([\s=]|$)|model/i.test(own ?? '')
      ? [flag, def.model]
      : [];

  /**
   * Claude Code starts with the task in its system prompt and waits for the user. Resuming continues the tab's own
   * session, starts it again when the user never sent a message (nothing was saved), or continues the latest
   * session in the worktree for tabs from before session ids.
   */
  const claudeLaunch: AgentLauncher = {
    command: (task, prepared, o) => {
      const { def, runNames, denyPaths = [] } = prepared;
      const own = o.claude ? undefined : ownCommands(task, def);
      const cwd = terminalWorkspace(task, def).worktreePath;
      // A task folder's folders go in the settings file instead of a flag per workspace.
      const folders = taskFolderAccess(task, prepared);
      const dirs = folders
        ? []
        : activeWorkspaces(task)
            // A folder removed by hand would make Claude refuse to start.
            .filter(
              (w) =>
                w.worktreePath !== cwd &&
                isLooked(prepared, w.worktreePath) &&
                existsSync(w.worktreePath),
            )
            .flatMap((w) => ['--add-dir', w.worktreePath]);
      const b = brainToRead(task);
      if (b) dirs.push('--add-dir', b.path);
      // The brain agent: a question about the project is answered in a conversation of its own.
      // Not for a repo's own start command: what it runs may not be a Claude Code that knows the flag.
      const plugin = b && !own?.claude?.trim() ? brainAgentPlugin(b) : null;
      if (plugin) dirs.push('--plugin-dir', plugin);
      const deny = [...(o.claude?.deny ?? []), ...denyRulesFor(denyPaths)];
      const themeFile = claudeSettings({
        ...(o.claude?.env ? { env: o.claude.env } : {}),
        ...(folders
          ? {
              deny: [
                ...deny,
                ...taskFolderDenyRules(task, prepared, folders.denyRead),
                ...editDenyRulesFor(folders.denyEdit),
              ],
              additionalDirectories: folders.read,
            }
          : { deny }),
      });
      // A tab of a person starts without its rules when the file cannot be written.
      if (!themeFile && o.claude)
        throw new Error(
          'Claude Code was not started: its settings file with the deny rules could not be written',
        );
      const flags = [
        ...dirs,
        ...(themeFile ? ['--settings', themeFile] : []),
        ...(o.claude?.flags ?? []),
      ];
      if (o.resume && !def.sessionId)
        return platform.claudeCommand(
          null,
          ['--continue', ...flags],
          own?.claude,
        );
      if (o.resume && def.sessionId && sessionExists(def.sessionId))
        return platform.claudeCommand(
          null,
          ['--resume', def.sessionId, ...flags],
          own?.claude,
        );
      return platform.claudeCommand(
        // Only a brain Claude can read is named in its prompt.
        claudeContext(
          task,
          runNames,
          b && {
            name: b.name,
            path: b.path,
            ...(plugin ? { agent: CLAUDE_BRAIN_AGENT } : {}),
          },
          o.claude?.start,
        ),
        [
          ...(def.sessionId ? ['--session-id', def.sessionId] : []),
          ...modelFlag('--model', def, own?.claude),
          ...flags,
        ],
        own?.claude,
      );
    },
  };

  /** OpenCode has no flags for what it is told and kept from: that goes in through its config, which main writes. */
  const opencodeLaunch: AgentLauncher = {
    command: (task, { def }, o) =>
      platform.opencodeCommand(ownCommands(task, def)?.opencode, [
        // One that is gone is not asked for: the tab starts a new one.
        ...(def.sessionId && opencodeSessionExists(def.sessionId) !== false
          ? ['--session', def.sessionId]
          : o.opencodeModel
            ? []
            : modelFlag('-m', def, ownCommands(task, def)?.opencode)),
        ...(o.opencodeModel ? ['-m', o.opencodeModel] : []),
      ]),
    context: (task, prepared) => {
      // The counterpart of Claude's --add-dir for the brain.
      const brain = brainToRead(task);
      const folders = taskFolderAccess(task, prepared);
      const denyPaths = [
        ...(prepared.denyPaths ?? []),
        ...(folders && prepared.copyEntries
          ? copyRoots(task).flatMap((f) =>
              taskFolderCopyTargets(f, prepared.copyEntries!),
            )
          : []),
      ];
      return {
        ...(denyPaths.length > 0 ? { denyPaths } : {}),
        // OpenCode also looks in the tab's folder for the developer's own agents, to deny the files to each.
        ...(brain || folders || denyPaths.length > 0
          ? {
              worktrees: folderPaths(
                terminalWorkspace(task, prepared.def).worktreePath,
              ),
            }
          : {}),
        ...(folders ? { folders } : {}),
        ...(brain
          ? {
              brainDir: brain.path,
              brainAgent: {
                description: brainAgentDescription(brain.name),
                prompt: brainAgentPrompt(brain.path),
                // The OpenCode model that answers the brain's questions when it has one; else the tab's.
                model:
                  brain.options.agent === 'opencode'
                    ? opencodeWorkModel(brain.options, 'questions')
                    : null,
              },
            }
          : {}),
        // Claude's start context, as instructions.
        context: withPackageRules(
          claudeContext(
            task,
            prepared.runNames,
            brain && { name: brain.name, path: brain.path, agent: BRAIN_AGENT },
          ),
          terminalWorkspace(task, prepared.def).worktreePath,
        ),
      };
    },
  };

  /**
   * Codex takes what it is told and kept from in a settings file of the task's. The permissions are named once more on
   * the command line: a project's own Codex settings go over the file, and would open the secret files.
   */
  const codexLaunch: AgentLauncher = {
    command: (task, prepared, o) => {
      const { def } = prepared;
      const own = ownCommands(task, def)?.codex;
      const session = !o.resume
        ? []
        : prepared.codexSession === 'pick'
          ? ['resume']
          : prepared.codexSession
            ? ['resume', prepared.codexSession]
            : [];
      // A level on the command line goes over a file. Codex would keep that one, or be given more than was chosen.
      const namesLevel = NAMES_LEVEL.test(own ?? '');
      const briefOnly = !namesLevel && CHANGES_LEVEL.test(own ?? '');
      const ownLevel = namesLevel || briefOnly;
      // One profile at a time: a person who names their own keeps it, and gets no briefing.
      const name = /(^|\s)(-p|--profile)([\s=]|$)/.test(own ?? '')
        ? null
        : (deps.codexProfile?.(task.id, {
            ...codexTask(task, prepared),
            // Otherwise the permissions stay in the file, also when the command names a level: Codex keeps their
            // name with each conversation, and /resume fails on one whose permissions are gone.
            ...(briefOnly ? { briefOnly } : {}),
          }) ?? null);
      return platform.codexCommand(own, [
        ...session,
        ...(session.length > 0 ? [] : modelFlag('-m', def, own)),
        ...(name
          ? [
              '--profile',
              name,
              ...(ownLevel ? [] : ['-c', `default_permissions=${name}`]),
            ]
          : []),
      ]);
    },
  };

  const codexTask = (task: Task, prepared: PreparedTab): CodexTask => {
    const cwd = terminalWorkspace(task, prepared.def).worktreePath;
    const brain = brainToRead(task);
    const folders = taskFolderAccess(task, prepared);
    // As given and as they are: the sandbox goes by the real path.
    const real = (list: string[]) => [...new Set(list.flatMap(folderPaths))];
    return {
      brief: claudeContext(
        task,
        prepared.runNames,
        brain && { name: brain.name, path: brain.path },
      ),
      write: real([
        ...(task.taskFolder ? [task.taskFolder] : []),
        ...activeWorkspaces(task)
          .map((w) => w.worktreePath)
          .filter((p) => isLooked(prepared, p) && existsSync(p)),
      ]),
      read: real([
        ...(brain ? [brain.path] : []),
        ...(folders?.read.filter((p) => p !== task.taskFolder) ?? []),
      ]),
      deny: [
        ...folderPaths(cwd).flatMap((h) =>
          (prepared.denyPaths ?? []).map((p) => inWorktree(h, p)),
        ),
        ...(folders && prepared.copyEntries
          ? copyRoots(task).flatMap((f) =>
              taskFolderCopyTargets(f, prepared.copyEntries!),
            )
          : []),
        ...(folders?.denyRead ?? []),
      ],
    };
  };

  /** How each agent is started. A new agent gets a launcher of its own here. */
  const launchers: Record<AgentId, AgentLauncher> = {
    claude: claudeLaunch,
    copilot: { command: () => platform.copilotCommand() },
    opencode: opencodeLaunch,
    codex: codexLaunch,
  };

  const terminalCommand = (
    task: Task,
    prepared: PreparedTab,
    o: LaunchOptions,
  ): Command => {
    const { def } = prepared;
    if (isAgentKind(def.kind))
      return launchers[def.kind].command(task, prepared, o);
    if (def.kind === 'run' && def.setupCommands)
      return platform.setupCommands(def.setupCommands);
    if (def.kind === 'run' && def.command)
      return platform.runCommand(def.command, o.runArgs);
    return platform.interactiveShell();
  };

  /** A worktree's deny targets, kept briefly so a task opening Claude and OpenCode walks each repo once. */
  const denyCache = new Map<
    string,
    { at: number; targets: Promise<string[] | null> }
  >();
  const DENY_CACHE_MS = 30_000;
  /** Null when the search failed. */
  const searchDenyTargets = (
    worktreePath: string,
  ): Promise<string[] | null> => {
    const hit = denyCache.get(worktreePath);
    if (hit && now() - hit.at < DENY_CACHE_MS) return hit.targets;
    const targets = discover(worktreePath)
      .then((r) =>
        denyTargets(r).filter(
          // A file that is gone needs no rule; a user-secrets path is absolute already.
          (t) => t.endsWith('/**') || existsSync(path.resolve(worktreePath, t)),
        ),
      )
      // Not remembered: the next tab tries again. Nothing found is logged.
      .catch(() => {
        denyCache.delete(worktreePath);
        console.warn('[secrets] could not look for secret files to deny');
        return null;
      });
    denyCache.set(worktreePath, { at: now(), targets });
    return targets;
  };
  /** No rules rather than a failed tab. */
  const worktreeDenyTargets = async (worktreePath: string): Promise<string[]> =>
    (await searchDenyTargets(worktreePath)) ?? [];

  /**
   * The untracked secret files in the task's worktrees, for an agent tab: relative to the tab's own folder, absolute
   * for another repo's worktree (Claude's --add-dir) and for user secrets. Tracked config stays readable.
   */
  const agentDenyPaths = async (
    task: Task,
    def: LaunchDef,
  ): Promise<{ paths: string[]; looked: string[]; failed: boolean }> => {
    const own = terminalWorkspace(task, def);
    const workspaces = activeWorkspaces(task);
    const lists = await Promise.all(
      workspaces.map(async (w) => {
        if (!existsSync(w.worktreePath)) return [];
        const targets = await searchDenyTargets(w.worktreePath);
        return w.id === own.id
          ? targets
          : (targets?.map((t) => inWorktree(w.worktreePath, t)) ?? null);
      }),
    );
    return {
      paths: [...new Set(lists.flatMap((l) => l ?? []))],
      looked: workspaces.map((w) => w.worktreePath),
      failed: lists.includes(null),
    };
  };

  /** The secret files in the main folders of the task's repositories, for an agent that may read the whole disk. */
  const mainDenyPaths = async (task: Task) => {
    const folders = [
      ...new Set(
        activeWorkspaces(task).flatMap((w) => repos.find(w.repoId)?.path ?? []),
      ),
    ].filter(existsSync);
    const lists = await Promise.all(
      folders.map(async (f) =>
        (await searchDenyTargets(f))?.map((t) => inWorktree(f, t)),
      ),
    );
    return {
      paths: lists.flatMap((l) => l ?? []),
      failed: lists.includes(undefined),
    };
  };

  /** The `shellie run` names for an agent tab, when its repo has a stored secret; undefined otherwise. */
  const agentRunNames = async (
    task: Task,
    def: LaunchDef,
  ): Promise<string[] | undefined> => {
    const ws = terminalWorkspace(task, def);
    if (!runs || !hasSecrets(task, def)) return undefined;
    // An unreadable .shellie.yml only means the agent is not told the names.
    return runs.names(task.id, ws.worktreePath).then(
      (r) => r.names,
      () => undefined,
    );
  };

  /**
   * What an agent of the task (Claude Code, OpenCode, Codex, Copilot) is told and kept from, read at each start. Rejects
   * when Shellie cannot tell which files are copied, rather than keep the agent from fewer.
   */
  const prepare = async (task: Task, def: LaunchDef): Promise<PreparedTab> => {
    const runNames = await agentRunNames(task, def);
    const cwd = terminalWorkspace(task, def).worktreePath;
    const codexTabs = task.terminals.filter(
      (d) =>
        d.kind === 'codex' && terminalWorkspace(task, d).worktreePath === cwd,
    );
    const [secret, inMain, copyEntries, codexSession] = await Promise.all([
      agentDenyPaths(task, def),
      def.kind === 'codex' ? mainDenyPaths(task) : { paths: [], failed: false },
      taskFolderCopyEntries(task),
      def.kind === 'codex' && deps.codexSession
        ? deps
            .codexSession(folderPaths(cwd), Date.parse(task.createdAt) || 0)
            .catch(() => null)
        : null,
    ]);
    const denyPaths = [...secret.paths, ...inMain.paths];
    return {
      env: {},
      def,
      ...(runNames ? { runNames } : {}),
      ...(denyPaths.length > 0 ? { denyPaths } : {}),
      ...(copyEntries.length > 0 ? { copyEntries } : {}),
      looked: secret.looked,
      ...(codexSession
        ? { codexSession: codexTabs.length > 1 ? 'pick' : codexSession }
        : {}),
      ...(secret.failed || inMain.failed
        ? { secretsUnread: true as const }
        : {}),
    };
  };

  /**
   * What to start: the command, its folder, and the environment to add to Shellie's own. Reads nothing the caller has
   * to wait for, so one that holds a claim keeps it only for the start itself. Writes Claude Code's settings file.
   */
  const build = (
    task: Task,
    def: LaunchDef,
    prepared: PreparedTab,
    o: LaunchOptions = {},
  ): {
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
  } => {
    if (o.claude && def.kind !== 'claude')
      throw new Error('Only Claude Code takes extra flags and deny rules');
    // The command is made of the prepared definition, the folder and the environment of the given one.
    if (
      (['kind', 'workspaceId', 'sessionId'] as const).some(
        (k) => def[k] !== prepared.def[k],
      )
    )
      throw new Error('This is not the terminal that was prepared');
    if (o.claude) {
      if (o.claude.flags?.some((f) => /^--settings(=|$)/.test(f)))
        throw new Error('Claude Code gets its settings file from Shellie');
      requireRules(task, prepared);
    }
    const cmd = terminalCommand(task, prepared, o);
    const cwd = terminalWorkspace(task, def).worktreePath;
    const scheme = colorScheme();
    return {
      command: cmd.command,
      args: cmd.args,
      cwd,
      // Values go in as environment variables, never through a shell line, so they arrive as stored.
      env: {
        ...prepared.env,
        ...telemetryEnv(task.id, receiverPort(), usageDir),
        ...(scheme ? { COLORFGBG: colorFgBg(scheme) } : {}),
        ...terminalEnv(def, {
          taskId: task.id,
          ...(prepared.runNames ? { runNames: prepared.runNames } : {}),
          ...(prepared.denyPaths?.length
            ? { denyPaths: prepared.denyPaths }
            : {}),
          ...(o.extraEnv?.OPENCODE_DISABLE_PROJECT_CONFIG
            ? { withoutProjectConfig: true }
            : {}),
          ...(isAgentKind(def.kind)
            ? launchers[def.kind].context?.(task, prepared)
            : {}),
        }),
        ...cmd.env,
        ...o.extraEnv,
      },
    };
  };

  /**
   * For an agent of the task that stands in a folder of its own and only reads: the folders it may read, the rules
   * that keep it from the same files as the task's agents, all with whole paths, and what the ledger knows it by.
   */
  const readOnly = (
    task: Task,
    prepared: PreparedTab,
  ): { read: string[]; deny: string[]; env: Record<string, string> } => {
    requireRules(task, prepared);
    const home = terminalWorkspace(task, prepared.def).worktreePath;
    const paths = (prepared.denyPaths ?? []).flatMap((p) =>
      folderPaths(home).map((h) => inWorktree(h, p)),
    );
    const folders = taskFolderAccess(task, prepared);
    const b = brainToRead(task);
    return {
      read: [
        ...activeWorkspaces(task)
          .map((w) => w.worktreePath)
          .filter(existsSync),
        ...(b ? [b.path] : []),
      ],
      deny: [
        ...denyRulesFor([...new Set(paths)]),
        ...(folders
          ? taskFolderDenyRules(task, prepared, folders.denyRead)
          : []),
      ],
      env: telemetryEnv(task.id, receiverPort(), usageDir),
    };
  };

  /**
   * The same for an OpenCode that a bot starts, which gets its configuration from the bot: plain paths instead of
   * rules. For the builder, which stands in the task, and for the reviewer, which does not.
   */
  const unwatched = (
    task: Task,
    prepared: PreparedTab,
    start: string,
  ): Unwatched => {
    requireRules(task, prepared, 'OpenCode');
    const { def, runNames } = prepared;
    const cwd = terminalWorkspace(task, def).worktreePath;
    const b = brainToRead(task);
    // The configuration of a tab, which main would add, does not fit a run nobody answers.
    const { OPENCODE_CONFIG_CONTENT: _, ...fromMain } =
      terminalEnv(def, {
        taskId: task.id,
        ...(runNames ? { runNames } : {}),
      }) ?? {};
    return {
      cwd,
      worktrees: activeWorkspaces(task)
        .filter((w) => existsSync(w.worktreePath))
        .map((w) => ({
          name: repos.find(w.repoId)?.name ?? path.basename(w.worktreePath),
          path: w.worktreePath,
        })),
      brain: b?.path ?? null,
      brainAgent: b
        ? {
            description: brainAgentDescription(b.name),
            prompt: brainAgentPrompt(b.path),
          }
        : null,
      secrets: [
        ...(prepared.denyPaths ?? []).map((p) => inWorktree(cwd, p)),
        ...(taskFolderAccess(task, prepared)?.denyRead ?? []).map(
          (d) => `${d}/**`,
        ),
      ],
      copies: prepared.copyEntries
        ? { under: copyRoots(task), entries: prepared.copyEntries }
        : { under: [], entries: [] },
      context: withPackageRules(
        claudeContext(
          task,
          runNames,
          b && { name: b.name, path: b.path, agent: BRAIN_AGENT },
          start,
        ),
        cwd,
      ),
      env: {
        ...telemetryEnv(task.id, receiverPort(), usageDir),
        ...fromMain,
      },
    };
  };

  return {
    prepare,
    build,
    readOnly,
    unwatched,
    brainToRead,
    worktreeDenyTargets,
  };
}

export type AgentLaunch = ReturnType<typeof createAgentLaunch>;
