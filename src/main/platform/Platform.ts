import type { AgentId } from '../../shared/agents';
import type { SetupWay } from '../../shared/setup';

/** Apple's stand-in for a tool on a Mac (see `Platform.appleStub`). */
export type AppleStub = { path: string; lookup: Command; guard: Command };

/** `env` is merged over the process environment by every caller that starts the command. */
export type Command = {
  command: string;
  args: string[];
  env?: Record<string, string>;
};

export type OneDriveAccount = {
  kind: 'work' | 'personal';
  name: string;
  root: string;
};
/** A library or channel folder added with "Sync" in Teams: on Windows it stands outside the account's folder. */
export type OneDriveLibrary = { path: string; name: string };
export type OneDriveState = {
  installed: boolean;
  /** null: the system did not say. */
  running: boolean | null;
  accounts: OneDriveAccount[];
  /** Only with a work account, and only those outside every account's folder. */
  libraries: OneDriveLibrary[];
};

/** Runs a program and waits; never rejects. `code` is the program's own, or -1 when it did not start or ran out of time. */
export type RunCommand = (
  command: string,
  args: string[],
  o: { timeoutMs: number },
) => Promise<{ code: number; stdout: string }>;

/** The OneDrive and Teams probes give each command this long. */
export const ONEDRIVE_TIMEOUT_MS = 5000;

export interface Platform {
  /** Short name shown on the shell tab, e.g. "zsh" or "PowerShell". */
  shellLabel: string;
  /** An interactive shell for a terminal tab. */
  interactiveShell(): Command;
  /**
   * Run one setup command line non-interactively, with the user's PATH loaded. Its output goes to pipes
   * (SetupRunner), and the exit code reports success. With `needs`, the exit code is 127 when no command of
   * that name is installed: a POSIX shell says so by itself, PowerShell is asked first.
   */
  shellCommand(cmd: string, needs?: string): Command;
  /**
   * Run one command line in a terminal (a pty, e.g. the dev server), with the user's PATH loaded. The
   * program keeps the console: no pipe in between, so colour, UTF-8 output and unbuffered logs survive.
   * `args` (`shellie run <name> -- args`) go after the command's last line as arguments, never through the shell
   * line: they reach the shell as data (argv, or an environment variable) and are expanded as one word each.
   */
  runCommand(cmd: string, args?: string[]): Command;
  /**
   * Run a task's setup command lines one after another in a terminal (the Setup tab), printing each before it runs
   * and stopping at the first one that fails.
   */
  setupCommands(cmds: string[]): Command;
  /** Copy a folder as a cheap copy-on-write clone; absent where the file system has none. `dest` must not exist. */
  cloneDir?(src: string, dest: string): Command;
  /**
   * Start Claude Code. `context` (the task) is appended to its system prompt, so Claude knows the task but waits
   * for the user's first message; null when resuming, as the session already has it. `flags` are Shellie's own
   * (session id, resume). `base` is the repo's own command line (the user's shell text, run as written, with the
   * flags after it); empty or absent means plain `claude`. `prompt` is the first message, sent as Claude's positional
   * prompt argument after everything else (Claude starts working on it).
   */
  claudeCommand(
    context: string | null,
    flags?: string[],
    base?: string,
    prompt?: string,
  ): Command;
  /**
   * Look for an agent CLI on the user's PATH: stdout is the executable's path on line 1 and `<name> --version`
   * on line 2; the exit code is non-zero when `name` is not found.
   */
  probeCommand(name: string): Command;
  /** macOS: `xcode-select -p` (exit 0 when the command line tools are there); absent on Windows. */
  gitToolsProbe?(): Command;
  /**
   * How to ask for Python's version here, in the order to try: `[program, ...args]` each, run through `toolCommand`.
   * Windows asks the py launcher first.
   */
  pythonVersionArgs(): string[][];
  /**
   * macOS: Apple's stand-in for a tool (`python3`, `java`) that opens an install window when run without the real
   * one: the path it has, a command that says where the name resolves without running it, and a probe that exits 0
   * when the real tool is there. Null for any other name; absent on Windows (no such stand-ins).
   */
  appleStub?(name: string): AppleStub | null;
  /** The installers that can exist here, probed with `toolCommand(<name>, ['--version'])` (exit 0 means present). */
  installers: readonly ('winget' | 'brew' | 'npm')[];
  /**
   * The ways to install `check` here, in the order to offer them, limited to the installers that exist (`has`).
   * `node22`: the Node check's version is 22 or later (Copilot's npm way needs it). Empty when none can run.
   */
  installWays(
    check: 'git' | 'node' | 'az' | AgentId,
    has: {
      winget: boolean;
      brew: boolean;
      npm: boolean;
      node22: boolean;
    },
  ): SetupWay[];
  /**
   * Dev hand checks only (`SHELLIE_SETUP_FAKE`): a command line that prints `text` (Shellie's own words, no user
   * text), then waits two seconds, or exits 1 when `fail`.
   */
  setupStandIn(text: string, fail: boolean): string;
  /**
   * Windows: prints the machine PATH and the user PATH as stored in the registry (unexpanded, `%VAR%` as written),
   * with a line `---` between them. Absent on macOS, where a login shell reads the PATH each time.
   */
  pathProbe?(): Command;
  /** `<name> <args…>` with the user's PATH loaded, output on stdout (every word single-quoted). */
  toolCommand(name: string, args: string[]): Command;
  /** Start GitHub Copilot CLI. */
  copilotCommand(): Command;
  /** Start Codex CLI. `prompt` is the first message, passed after everything else the same safe way as Claude's. */
  codexCommand(base?: string, args?: string[], prompt?: string): Command;
  /**
   * What holds Codex's commands to their limits: the system itself, or on Windows a sandbox that the person chooses in
   * Codex. That one makes an empty folder of each closed path that is not there.
   */
  codexSandbox: 'system' | 'chosen';
  /**
   * Start OpenCode (no AI cost tracking); `base` is the repo's own command line, like for Claude; `args` are Shellie's
   * own tokens (no user text), quoted. `prompt` is the first message, passed as `--prompt` after everything else the
   * same safe way as Claude's (never in `args`: user text must not reach a Windows shim's command line).
   */
  opencodeCommand(base?: string, args?: string[], prompt?: string): Command;
  /** Where .NET stores a project's user secrets (`secrets.json` inside); the folder may not exist; null when the home folder is unknown. */
  userSecretsDir(id: string): string | null;
  /**
   * Convert a picture file to PNG with the platform's own image tool (`src` and `dest` are absolute paths; `dest`
   * is written). Null when the platform has no tool for `src`'s format.
   */
  rasterizeCommand?(src: string, dest: string): Command | null;
  /**
   * Kill a process and everything it started, then run `done` once. `kill` kills the process itself (e.g.
   * `child.kill()`); where a tree's helpers outlive their parent and keep a worktree locked (Windows), the whole
   * tree goes first.
   */
  killTree(pid: number | undefined, kill: () => void, done: () => void): void;
  /** Open a folder in the editor. */
  editorCommand(path: string): Command;
  /** Open a file in the editor at a line (and column), in the worktree's window. */
  editorGotoCommand(
    worktree: string,
    file: string,
    line?: number,
    col?: number,
  ): Command;
  /**
   * Start a process that outlives the app (the terminal host): its own process group, no console window, no pipes
   * back to the app, not waited for. `env` is the whole environment. Throws when the spawn fails at once.
   */
  spawnDetached(
    file: string,
    args: string[],
    o: { cwd: string; env: Record<string, string> },
  ): void;
  /** Whether OneDrive is installed and running, and the accounts and libraries it syncs (with their folders). Never rejects. */
  oneDrive(): Promise<OneDriveState>;
  /** Only whether OneDrive runs, with one command; null when the system did not say. Never rejects. */
  oneDriveRunning(): Promise<boolean | null>;
  /** Open the Teams app, else https://teams.microsoft.com in the browser. */
  openTeams(): Promise<void>;
  /** Start the OneDrive app. */
  openOneDrive(): Promise<void>;
}
