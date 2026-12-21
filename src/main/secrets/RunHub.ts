import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  isGuarded,
  type Environment,
  type PendingRun,
} from '../../shared/secrets';
import type { ShellieConfig } from '../../shared/types';
import { errorMessage } from '../../shared/errors';
import { sameToken } from '../tokens';
import { setupOf } from '../services/commandsFor';
import { UseFailed, UseRefused } from '../workspaces/useRepository';
import { argsRefusal, packageScripts, withScriptSeparator } from './runArgs';

/** The name agents may not `shellie run`: tests run in their own shell (#319). */
const TESTS_NAME = 'test';

/** The start of the last line of a `/v1/run` response: `\0exit:<code>`. Output never holds a NUL. */
export const RUN_EXIT = '\u0000exit:';

/** What a `shellie run` needs to know about the task. */
export type RunTask = {
  id: string;
  /** Only a ready task runs commands. */
  ready: boolean;
  environment: Environment;
  /** The task's setup commands (`setup` in the home; another workspace runs its repo's own `setup:`). */
  setupCommands: string[];
  /** Its setup commands from the project waited for a yes when it was set up: `setup` is what is accepted now. */
  setupWaited?: boolean;
  /** The task's active workspaces, home first. `repoPath` is the repo's main checkout. */
  workspaces: { id: string; repoPath: string; worktreePath: string }[];
  /** The task's agent tabs (Claude Code, Copilot, OpenCode). */
  agentTabs: string[];
};

/** A resolved named command. `command` is the repo's own line from .shellie.yml. */
export type RunSpec = {
  name: string;
  given: 'run' | 'setup';
  command: string | null;
  setupCommands: string[] | null;
  /** Passed as arguments, never through a shell line (with `--` in front for an npm script). */
  args: string[];
  workspaceId: string;
  /** The environment the run was resolved (and approved) for; the tab refuses to start on another. */
  environment: Environment;
};

type Filter = (
  o: { id: string; taskId: string },
  data: string,
  carry: string,
  final: boolean,
) => { text: string; carry: string };

/** What an agent can run by name; `refusal` when the repository's commands wait for a person's yes (no names then). */
export type RunNames = {
  names: string[];
  refusal: string | null;
  /** The settings come from the repository's page in the project, not from `.shellie.yml`. */
  fromPage: boolean;
};

/** The names as one line, or where a person adds them. */
export const runNamesLine = (r: Pick<RunNames, 'names' | 'fromPage'>): string =>
  r.names.length > 0
    ? `Commands for shellie run: ${r.names.join(', ')}`
    : r.fromPage
      ? "This task has no commands for shellie run; a person can add them to the repository's settings in the project"
      : 'This task has no commands for shellie run; add them under run: in .shellie.yml';

/** Main's side (handlers): the task, its config, the tabs, leak watch and the renderer. */
export type RunBackend = {
  task(taskId: string): RunTask | null;
  /**
   * The repo's settings (from its main checkout) as they may run here. `refusal`: the repository's commands wait for a
   * person's yes, and an agent asking by name gets this sentence and nothing runs.
   */
  config(
    repoPath: string,
  ): Promise<ShellieConfig & { refusal?: string | null; fromPage?: boolean }>;
  /**
   * Opens (or reuses) the visible run tab `agent · <name>` and spawns the command with the task environment's
   * secrets. Calls `attach` with the tab's id right before the spawn, so no output is missed; `attach` returns
   * false when the run already ended (cancelled while the tab was being prepared), and then nothing may spawn.
   */
  openTab(
    taskId: string,
    spec: RunSpec,
    attach: (terminalId: string) => boolean,
  ): Promise<void>;
  kill(terminalId: string): void;
  /** Leak watch's masking for what the agent gets back (no notice, no pause: it never sees a value). */
  filter: Filter;
  /** The runs waiting for an approve changed (`runs:pending`). */
  pending(list: PendingRun[]): void;
  /** Telemetry: a run passed its checks (and its approve) and its tab opens now. */
  started?(spec: RunSpec): void;
  /**
   * `shellie use <repo>`: the task's worktree of the project's repository `asked` names, made when it has none.
   * Progress lines go to `out`; a refusal rejects with one sentence (`UseRefused`), a use that
   * failed part way with what to do (`UseFailed`).
   */
  useRepository?(
    taskId: string,
    asked: string,
    out: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<{ path: string; already: boolean; setupTab?: string }>;
};

export type StartOptions = {
  /** The folder the agent ran `shellie run` in (`$PWD`); picks the workspace. */
  workspace?: string;
  /** The agent tab that asked (`$SHELLIE_TERMINAL_ID`); leak notices go to it. */
  terminal?: string;
  /** Aborted when the caller goes away (the agent cancelled): the run stops. */
  signal?: AbortSignal;
};

type Running = {
  taskId: string;
  name: string;
  workspaceId: string;
  terminalId: string | null;
  /** The tab leak notices go to. */
  noticeId: string | null;
  carry: string;
  out: (chunk: string) => void;
  finish: (code: number, message?: string) => void;
};

type Waiting = PendingRun & { decide: (ok: boolean | string) => void };

const MAX_ARGS = 200;
const MAX_ARG_LENGTH = 32_768;

/** Whether `folder` is `root` or inside it (path.relative is case-insensitive on Windows). */
function inside(root: string, folder: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(folder));
  return (
    rel === '' ||
    (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`))
  );
}

/**
 * `shellie run` for agents: runs a task's **named** commands (the repo's `run:` entries, `setup`) in a
 * visible `run` tab with the task environment's secrets, and streams the tab's output back to the agent only
 * after leak filtering. A token per task per launch says which task a request is for. UAT and Production runs
 * wait for an approve in Shellie. Never a free command line: the name picks the command, arguments stay arguments.
 */
export class RunHub {
  private backend: RunBackend | null = null;
  private readonly tokens = new Map<string, string>();
  private readonly runs = new Set<Running>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly random: () => string;
  private readonly platform: NodeJS.Platform;
  private readonly held: () => Map<string, string>;

  /**
   * `held`: the tokens running terminals still hold from an earlier launch (adopted from the terminal host), with
   * their task, so an agent that outlived a restart can still `shellie run`.
   */
  constructor(
    o: {
      random?: () => string;
      platform?: NodeJS.Platform;
      held?: () => Map<string, string>;
    } = {},
  ) {
    this.random = o.random ?? (() => randomBytes(24).toString('hex'));
    this.platform = o.platform ?? process.platform;
    this.held = o.held ?? (() => new Map());
  }

  attach(backend: RunBackend): void {
    this.backend = backend;
  }

  /** The task's token for this launch (made on first use). */
  tokenFor(taskId: string): string {
    let t = this.tokens.get(taskId);
    if (!t) {
      t = this.random();
      this.tokens.set(taskId, t);
    }
    return t;
  }

  /**
   * The task a token is for, compared in constant time; this launch's tokens first, then those running terminals
   * hold from an earlier launch. Null when it is no task's.
   */
  taskFor(token: string): string | null {
    let found: string | null = null;
    for (const [taskId, t] of this.tokens)
      if (sameToken(token, t)) found = taskId;
    if (found !== null) return found;
    for (const [t, taskId] of this.held())
      if (sameToken(token, t)) found = taskId;
    return found;
  }

  /** The names an agent can run in the task (in the workspace `folder` is in, else the home). */
  async names(taskId: string, folder?: string): Promise<RunNames> {
    const task = this.backend?.task(taskId);
    if (!task) return { names: [], refusal: null, fromPage: false };
    const { names, refusal, fromPage } = await this.catalog(task, folder);
    return { names, refusal, fromPage };
  }

  /**
   * The named command, or why not (`code` is the exit code, 1 when absent). `args` are passed as arguments, never
   * through a shell line; refused where they would not stay arguments.
   */
  async resolve(
    taskId: string,
    name: string,
    args: string[],
    folder?: string,
  ): Promise<RunSpec | { error: string; code?: number }> {
    const task = this.backend?.task(taskId);
    if (!task) return { error: 'This task is not in Shellie' };
    // Tests run in the agent's own shell, never through Shellie (#319): Windows showed a security prompt.
    if (name === TESTS_NAME)
      return {
        error:
          "Tests do not run through shellie run: run the repo's test command (dotnet test, npm test) directly in your shell, without this project's secrets.",
        code: 2,
      };
    const { names, ws, run, setupCommands, refusal, fromPage } =
      await this.catalog(task, folder);
    if (refusal) return { error: refusal, code: 1 };
    const list = runNamesLine({ names, fromPage });
    if (!names.includes(name))
      return { error: `Unknown command "${name}". ${list}` };
    if (args.length > MAX_ARGS) return { error: 'Too many arguments' };
    if (args.some((a) => a.length > MAX_ARG_LENGTH))
      return { error: 'An argument is too long' };
    if (args.some((a) => a.includes('\0')))
      return { error: 'An argument holds a NUL character' };
    const base = {
      name,
      workspaceId: ws.id,
      environment: task.environment,
    };
    const command = Object.hasOwn(run, name) ? run[name]! : null;
    if (command === null) {
      if (args.length > 0) return { error: 'setup takes no arguments' };
      return {
        ...base,
        args,
        given: 'setup',
        command: null,
        setupCommands,
      };
    }
    const refused = argsRefusal(name, command, args, this.platform);
    if (refused) return { error: refused, code: 2 };
    return {
      ...base,
      args: withScriptSeparator(command, args),
      given: 'run',
      command,
      setupCommands: null,
    };
  }

  /**
   * Runs the named command and streams its leak-filtered output to `out`; resolves with its exit code (1 when it
   * was refused, not approved, stopped or could not start, with the reason in the output).
   */
  async start(
    taskId: string,
    name: string,
    args: string[],
    out: (chunk: string) => void,
    o: StartOptions = {},
  ): Promise<number> {
    const say = (line: string) => {
      out(`${line}\n`);
      return 1;
    };
    const backend = this.backend;
    if (!backend) return say('Shellie is still starting; try again');
    const task = backend.task(taskId);
    if (!task?.ready) return say('This task is not ready in Shellie');
    const spec = await this.resolve(taskId, name, args, o.workspace);
    if ('error' in spec) {
      say(spec.error);
      return spec.code ?? 1;
    }
    const label = `agent · ${spec.name}`;
    if (o.signal?.aborted) return 1;
    if (
      [...this.runs].some(
        (r) =>
          r.taskId === taskId &&
          r.name === spec.name &&
          r.workspaceId === spec.workspaceId,
      )
    )
      return say(`${label} is already running in Shellie; stop it there first`);

    const run: Running = {
      taskId,
      name: spec.name,
      workspaceId: spec.workspaceId,
      terminalId: null,
      noticeId:
        o.terminal && task.agentTabs.includes(o.terminal) ? o.terminal : null,
      carry: '',
      out: (chunk) => out(chunk.replaceAll('\0', '')),
      finish: () => undefined,
    };
    // Held from here, so a second run of the name is refused while this one waits for its approve.
    this.runs.add(run);
    const result = new Promise<number>((resolve) => {
      run.finish = (code, message) => {
        if (!this.runs.delete(run)) return;
        this.flush(run);
        if (message) run.out(`\n${message}\n`);
        resolve(code);
      };
    });
    const onAbort = () => {
      if (run.terminalId) backend.kill(run.terminalId);
      run.finish(1);
    };
    o.signal?.addEventListener('abort', onAbort, { once: true });
    void (async () => {
      if (isGuarded(spec.environment)) {
        const ws = task.workspaces.find((w) => w.id === spec.workspaceId);
        // What `npm test` really runs: the worktree's scripts (pre and post too), which the agent can change.
        const scripts =
          spec.command && ws
            ? await packageScripts(ws.worktreePath, spec.command)
            : null;
        if (!this.runs.has(run)) return;
        const ok = await this.approval(taskId, spec, scripts, run, o.signal);
        if (!this.runs.has(run)) return;
        if (ok !== true) {
          if (typeof ok === 'string') run.finish(1, ok);
          else {
            run.out('Not approved in Shellie\n');
            run.finish(1);
          }
          return;
        }
      }
      if (!this.runs.has(run)) return;
      backend.started?.(spec);
      try {
        await backend.openTab(taskId, spec, (id) => {
          // Cancelled or stopped while the tab was being prepared: no tab may spawn with the secrets.
          if (!this.runs.has(run)) return false;
          run.terminalId = id;
          run.noticeId ??= id;
          return true;
        });
      } catch (e) {
        if (!this.runs.has(run)) return;
        run.out(`Shellie could not start ${label}: ${errorMessage(e)}\n`);
        run.finish(1);
      }
    })();
    const code = await result;
    o.signal?.removeEventListener('abort', onAbort);
    return code;
  }

  /**
   * `shellie use <repo>`: streams the progress lines, then the path alone as the last line, all leak-filtered;
   * resolves with the exit code (1 for a refusal, with its sentence in the output).
   */
  async use(
    taskId: string,
    asked: string,
    out: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<number> {
    const backend = this.backend;
    const task = backend?.task(taskId);
    const say = (text: string) => {
      const line = text.replaceAll('\0', '').replace(/\r?\n$/, '');
      if (line === '') return;
      const r = backend?.filter(
        { id: task?.agentTabs[0] ?? '', taskId },
        `${line}\n`,
        '',
        true,
      );
      out(r ? r.text : `${line}\n`);
    };
    if (!backend?.useRepository) {
      say('Shellie is still starting; try again');
      return 1;
    }
    if (!task?.ready) {
      say('This task is not ready in Shellie');
      return 1;
    }
    try {
      const r = await backend.useRepository(
        taskId,
        asked,
        (line) => say(line),
        signal,
      );
      say(r.path);
      return 0;
    } catch (e) {
      say(
        e instanceof UseRefused || e instanceof UseFailed
          ? e.message
          : 'Shellie could not use that repository',
      );
      return 1;
    }
  }

  /** Output of a terminal: passed on, leak filtered, when a run owns it. */
  data(terminalId: string, data: string): void {
    const run = this.byTerminal(terminalId);
    if (!run || !this.backend) return;
    const r = this.backend.filter(
      { id: run.noticeId ?? terminalId, taskId: run.taskId },
      data,
      run.carry,
      false,
    );
    run.carry = r.carry;
    run.out(r.text);
  }

  /** A terminal exited: its run ends with the exit code. */
  exit(terminalId: string, code: number): void {
    this.byTerminal(terminalId)?.finish(code);
  }

  /** A run's tab was stopped, closed or restarted in Shellie: the run ends (the process is already gone). */
  tabGone(terminalId: string, reason = 'Stopped in Shellie'): void {
    this.byTerminal(terminalId)?.finish(1, reason);
  }

  /** Ends the task's runs (and drops its waiting ones), e.g. "Production ended". Their tabs are stopped. */
  stopForTask(taskId: string, reason = 'Stopped in Shellie'): void {
    for (const w of this.waiting.values())
      if (w.taskId === taskId) w.decide(reason);
    for (const run of this.runs)
      if (run.taskId === taskId) {
        if (run.terminalId) this.backend?.kill(run.terminalId);
        run.finish(1, reason);
      }
  }

  /** The runs waiting for an approve (the renderer asks on load). */
  pendingRuns(): PendingRun[] {
    return [...this.waiting.values()].map(({ decide: _decide, ...p }) => p);
  }

  /** The developer's answer to a waiting run. */
  approve(id: string, ok: boolean): void {
    this.waiting.get(id)?.decide(ok);
  }

  private approval(
    taskId: string,
    spec: RunSpec,
    scripts: { name: string; text: string }[] | null,
    run: Running,
    signal: AbortSignal | undefined,
  ): Promise<boolean | string> {
    run.out('Waiting for your approve in Shellie…\n');
    return new Promise((resolve) => {
      const id = this.random();
      const done = (ok: boolean | string) => {
        if (!this.waiting.delete(id)) return;
        signal?.removeEventListener('abort', onAbort);
        this.backend?.pending(this.pendingRuns());
        resolve(ok);
      };
      const onAbort = () => done(false);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(id, {
        id,
        taskId,
        name: spec.name,
        command: spec.setupCommands
          ? spec.setupCommands.join(' && ')
          : (spec.command ?? ''),
        ...(scripts !== null ? { scripts } : {}),
        args: spec.args,
        environment: spec.environment,
        decide: done,
      });
      this.backend?.pending(this.pendingRuns());
    });
  }

  private flush(run: Running): void {
    if (!run.carry || !this.backend) return;
    const r = this.backend.filter(
      { id: run.noticeId ?? run.terminalId ?? '', taskId: run.taskId },
      '',
      run.carry,
      true,
    );
    run.carry = '';
    run.out(r.text);
  }

  private byTerminal(terminalId: string): Running | undefined {
    for (const r of this.runs) if (r.terminalId === terminalId) return r;
    return undefined;
  }

  /** The names in the workspace `folder` is in (else the home), with what they resolve from. */
  private async catalog(task: RunTask, folder: string | undefined) {
    const home = task.workspaces[0]!;
    const ws =
      (folder
        ? [...task.workspaces]
            // The deepest worktree that holds the folder (a worktree can sit inside another repo's folder).
            .sort((a, b) => b.worktreePath.length - a.worktreePath.length)
            .find((w) => inside(w.worktreePath, folder))
        : undefined) ?? home;
    const config = await this.backend!.config(ws.repoPath);
    const refusal = config.refusal ?? null;
    const fromPage = config.fromPage ?? false;
    if (refusal)
      return {
        names: [] as string[],
        ws,
        run: {},
        setupCommands: [],
        refusal,
        fromPage,
      };
    const { [TESTS_NAME]: _tests, ...run } = config.run;
    // The home runs the task's own setup commands; another workspace its repo's `setup:`.
    const setupCommands =
      ws === home
        ? setupOf(config, task.setupCommands, !!task.setupWaited)
        : config.setup;
    const names = Object.keys(run);
    if (setupCommands.length > 0 && !names.includes('setup'))
      names.push('setup');
    return { names, ws, run, setupCommands, refusal, fromPage };
  }
}
