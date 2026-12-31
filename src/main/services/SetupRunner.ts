import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Brain } from '../../shared/brain';
import type { SetupEvent, SetupStepDef } from '../../shared/types';
import { serialByKey } from '../async';
import { pathExists } from '../fsRetry';
import { isInside } from '../paths';
import { entrySegments } from '../copyEntry';
import { copyKept, linkInWorktree, sourceOf } from '../projects/localFiles';
import type { Command, Platform } from '../platform/Platform';
import { errorFrom, streamProgram } from '../platform/program';
import { GitAuthError, type GitClient } from './GitClient';
import { nodeModulesMatch } from './nodeModules';
import { normalizeOpenCodeAgents } from './opencodeAgents';
import {
  keepInstalledFor,
  PACKAGE_RULES,
  rulesToCompile,
} from './packageFiles';
import { errorMessage } from '../../shared/errors';
import { strippableKind, stripKeys } from '../secrets/inject';
import { replaceFile } from '../secrets/replaceFile';
import { plural } from '../../shared/text';

/** Untracked agent config copied into new worktrees by default (`copyAgentConfig: false` turns it off). */
const AGENT_CONFIG_PATHS = [
  'opencode.json',
  'opencode.jsonc',
  '.opencode',
  '.mcp.json',
  '.claude/settings.local.json',
  '.vscode/mcp.json',
];

/** Why nothing was copied for an entry of a clone Shellie keeps. */
const NOT_KEPT = {
  missing: 'not on this computer yet, choose it in the Project view',
  outside: 'outside the repository',
  link: 'a link, not followed',
} as const;

export type SetupPlan = {
  taskId: string;
  /** Whose stored secret names are stripped from copied env files; absent strips nothing. */
  repoId?: string;
  repoPath: string;
  worktreePath: string;
  branch: string;
  baseRef: string;
  copy: string[];
  /** Also copy untracked agent config files (see AGENT_CONFIG_PATHS). */
  copyAgentConfig?: boolean;
  /** Where Shellie keeps a clone's local files (`localFilesOf`): copies come from there, and from `repoPath` for what it lacks. */
  localFiles?: string | null;
  /** Run in the task's Setup tab once the terminals start, not by the setup itself. */
  commands: string[];
  taskMd: string;
  /**
   * Where the task-file step writes task.md: `<taskFolder>/.shellie/task.md` for a task in a task folder, else
   * `<worktreePath>/.shellie/task.md`. Git's exclude gets `.shellie/` only when it is inside the worktree.
   */
  taskFilePath: string;
  /** task.md as it reads once the work item has moved to this state; used when the update step moved it. */
  taskMdMovedTo?: (state: string) => string;
  /** The tabs setup opens (without the Setup tab), or null for none. */
  startTerminalsLabel: string | null;
  /** Clone the repo's node_modules into the worktree when it is up to date (see nodeModules.ts). */
  cloneNodeModules?: boolean;
  /** `apm install --target` targets, when the repo has an apm.yml. */
  apmTargets?: string[];
  updateWorkItem: boolean;
  /** What the work item step will do, from the same rule as Start; absent when the item's state is not known. */
  updateDetail?: string;
  /** Reopening a finished task: the worktree is made again for its branch (see Task.reopen). */
  restore?: { from: string | null };
  /** Reopen: skip the home's worktree, copy, task-file and command steps (home dropped, or its worktree kept). */
  skipHome?: boolean;
  /** Reopen: the task's other repos whose worktrees are made again, each with its own copies and setup commands. */
  extraRestores?: ExtraRestore[];
  /**
   * `shellie use`: another repository's worktree made for a ready task (with `skipHome`), each fetched, made on the
   * task's branch from its base, given its copies and node_modules, and its setup commands in their own run tab.
   */
  extraNew?: ExtraNew[];
  /** The project's brain whose index task.md gets (the `brainContext` hook); absent for none. */
  brain?: Pick<Brain, 'id' | 'name' | 'path' | 'templatesVersion'>;
  /** A task without a repo (#225): `worktreePath` is a plain folder, made without git; no fetch, copy or commands. */
  noRepo?: boolean;
  /** One sentence per repository whose page commands nobody accepted on this computer: shown as a warning step. */
  commandsWait?: string[];
};

/** What installing agent packages needs to know. */
type PackagesPlan = Pick<SetupPlan, 'repoPath' | 'worktreePath' | 'apmTargets'>;

export type ExtraRestore = {
  workspaceId: string;
  repoId?: string;
  repoName: string;
  repoPath: string;
  worktreePath: string;
  branch: string;
  from: string | null;
  copy: string[];
  copyAgentConfig?: boolean;
  /** As `SetupPlan.localFiles`. */
  localFiles?: string | null;
  commands: string[];
};

type ExtraNew = {
  workspaceId: string;
  /** Whose stored secret names are stripped from copied env files. */
  repoId?: string;
  repoName: string;
  repoPath: string;
  branch: string;
  baseRef: string;
  worktreePath: string;
  copy: string[];
  copyAgentConfig?: boolean;
  /** As `SetupPlan.localFiles`. */
  localFiles?: string | null;
  cloneNodeModules: boolean;
  /** Run in the workspace's own setup tab (`startWorkspaceSetup`), not by the setup itself. */
  commands: string[];
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/** Where a step says what it does. Its commands end with everything they started when `signal` aborts. */
type Log = ((line: string) => void) & { signal?: AbortSignal };

/** Rejects when the signal aborts; never settles otherwise. `off` lets go of the signal. */
function stopOf(signal: AbortSignal | undefined) {
  let off = () => undefined as void;
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => reject(new Error('It was stopped'));
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    off = () => signal?.removeEventListener('abort', stop);
  });
  stopped.catch(() => undefined);
  return { stopped, off };
}

type SetupHooks = {
  /** Ends the setup: its step fails, and the commands of it are ended. */
  signal?: AbortSignal;
  onEvent(e: SetupEvent): void;
  /** Opens the task's tabs, plus a Setup tab running `commands` when there are any. */
  startTerminals(commands: string[]): Promise<void>;
  /** The commit a freshly made worktree's branch starts from. */
  onBaseSha?(sha: string): Promise<void>;
  /** Moves the task's work item and assigns it; a thrown error becomes a warning. */
  updateWorkItem?: () => Promise<{
    detail: string;
    warn: boolean;
    /** The state the item was moved to, when it was; task.md then shows it. */
    state?: string;
  }>;
  /**
   * A new workspace's worktree exists now (`extraNew`): with the commit its branch starts from, null when the branch
   * was there already. Called before anything else is done in it.
   */
  onNewWorktree?(workspaceId: string, baseSha: string | null): Promise<void>;
  /** Opens a new workspace's setup tab running `commands` (`extraNew`); not called when there are none. */
  startWorkspaceSetup?(workspaceId: string, commands: string[]): Promise<void>;
  /** Appends the brain's context to task.md; a thrown error becomes a warning. */
  brainContext?: () => Promise<{ detail: string; warn?: boolean }>;
  fromStep?: number;
  /** Steps at or after `fromStep` that are done already (a retry of a plan that changed): not run again. */
  done?: ReadonlySet<number>;
};

/**
 * Where a retry goes on in `steps`, after `finished` steps of the run before. The plan may have changed since (an
 * accept brings or takes away commands), so steps are matched by what they do, not by their number: `fromStep` is
 * the first step not done yet, `done` the ones that are.
 */
export function resumeSteps(
  steps: SetupStepDef[],
  finished: SetupStepDef[],
): { fromStep: number; done: Set<number> } {
  const key = (d: SetupStepDef) =>
    JSON.stringify([d.kind, d.label, d.workspaceId ?? null]);
  const left = finished.map(key);
  const done = new Set<number>();
  steps.forEach((d, i) => {
    const at = left.indexOf(key(d));
    if (at < 0) return;
    left.splice(at, 1);
    done.add(i);
  });
  const first = steps.findIndex((_, i) => !done.has(i));
  return { fromStep: first < 0 ? steps.length : first, done };
}

export function planSteps(plan: SetupPlan): SetupStepDef[] {
  if (plan.noRepo) return noRepoSteps(plan);
  const steps: SetupStepDef[] = [];
  if (!plan.skipHome) {
    if (plan.restore)
      steps.push({
        kind: 'worktree',
        label: 'Restore worktree',
        detail: restoreDetail(plan.branch, plan.restore.from),
      });
    else
      steps.push(
        { kind: 'fetch', label: 'Fetch base', detail: plan.baseRef },
        {
          kind: 'worktree',
          label: 'Create branch and worktree',
          detail: plan.branch,
        },
      );
  }
  if (plan.updateWorkItem)
    steps.push({
      kind: 'work-item',
      label: 'Update work item',
      detail: plan.updateDetail ?? 'Move to In Progress',
    });
  if (!plan.skipHome) {
    if (plan.copy.length > 0 || plan.copyAgentConfig)
      steps.push({
        kind: 'copy',
        label: 'Copy local files',
        detail: [
          ...plan.copy,
          ...(plan.copyAgentConfig ? ['agent config'] : []),
        ].join(', '),
      });
    if (plan.cloneNodeModules)
      steps.push({
        kind: 'node-modules',
        label: 'Clone node_modules',
        detail: `from ${path.basename(plan.repoPath)}`,
      });
    steps.push({
      kind: 'task-file',
      label: 'Write task file',
      detail: '.shellie/task.md',
    });
    if (plan.brain)
      steps.push({
        kind: 'brain',
        label: 'Brain context',
        detail: plan.brain.name,
      });
    if (plan.apmTargets && plan.apmTargets.length > 0)
      steps.push({
        kind: 'apm',
        label: 'Install agent packages',
        detail: `apm install --target ${plan.apmTargets.join(', ')}`,
      });
  }
  for (const x of plan.extraRestores ?? []) {
    const workspaceId = x.workspaceId;
    steps.push({
      kind: 'worktree',
      label: `Restore ${x.repoName} worktree`,
      detail: restoreDetail(x.branch, x.from),
      workspaceId,
    });
    if (x.copy.length > 0)
      steps.push({
        kind: 'copy',
        label: `Copy local files (${x.repoName})`,
        detail: x.copy.join(', '),
        workspaceId,
      });
    for (const command of x.commands)
      steps.push({
        kind: 'command',
        label: command,
        detail: `in ${x.repoName}`,
        command,
        workspaceId,
      });
  }
  for (const x of plan.extraNew ?? []) steps.push(...newSteps(x));
  const commands = homeCommands(plan);
  if (plan.startTerminalsLabel || commands.length > 0)
    steps.push({
      kind: 'terminals',
      label:
        plan.restore || plan.skipHome ? 'Restore terminals' : 'Start terminals',
      detail: terminalsDetail(plan.startTerminalsLabel, commands),
    });
  // Last, after everything that runs: nothing waits for it, and it goes away after an accept.
  for (const sentence of plan.commandsWait ?? [])
    steps.push({
      kind: 'commands-wait',
      label: sentence,
      detail: 'Review them in the Project view',
    });
  return steps;
}

/** The steps of a workspace `shellie use` makes: fetch, worktree, copies, node_modules and its setup tab. */
function newSteps(x: ExtraNew): SetupStepDef[] {
  const workspaceId = x.workspaceId;
  const steps: SetupStepDef[] = [
    {
      kind: 'fetch',
      label: `Fetch ${x.repoName}`,
      detail: x.baseRef,
      workspaceId,
    },
    {
      kind: 'worktree',
      label: `Create ${x.repoName} worktree`,
      detail: x.branch,
      workspaceId,
    },
  ];
  if (x.copy.length > 0 || x.copyAgentConfig)
    steps.push({
      kind: 'copy',
      label: `Copy local files (${x.repoName})`,
      detail: [...x.copy, ...(x.copyAgentConfig ? ['agent config'] : [])].join(
        ', ',
      ),
      workspaceId,
    });
  if (x.cloneNodeModules)
    steps.push({
      kind: 'node-modules',
      label: `Clone node_modules (${x.repoName})`,
      detail: `from ${path.basename(x.repoPath)}`,
      workspaceId,
    });
  if (x.commands.length > 0)
    steps.push({
      kind: 'terminals',
      label: `Open setup · ${x.repoName}`,
      detail: x.commands.join(', '),
      workspaceId,
    });
  return steps;
}

/** A task without a repo: its folder, task.md, the brain's context and the tabs. */
function noRepoSteps(plan: SetupPlan): SetupStepDef[] {
  return [
    { kind: 'worktree', label: 'Create folder', detail: plan.worktreePath },
    { kind: 'task-file', label: 'Write task file', detail: '.shellie/task.md' },
    ...(plan.brain
      ? [
          {
            kind: 'brain' as const,
            label: 'Brain context',
            detail: plan.brain.name,
          },
        ]
      : []),
    ...(plan.startTerminalsLabel
      ? [
          {
            kind: 'terminals' as const,
            label: 'Start terminals',
            detail: plan.startTerminalsLabel,
          },
        ]
      : []),
  ];
}

const restoreDetail = (branch: string, from: string | null) =>
  from ? `${branch} from ${from}` : branch;

/** The home's setup commands for its Setup tab; none when the reopen keeps or drops the home. */
const homeCommands = (plan: SetupPlan): string[] =>
  plan.skipHome ? [] : plan.commands;

const NPM_CI = 'npm ci';

/** The exit code of a shell whose command is not installed (`Platform.shellCommand`). */
const NOT_INSTALLED = 127;
/** A line of `apm install --verbose`: "Phase: resolve -> 0.496s". */
const APM_PHASE = /\bPhase: ([a-z_]{1,40}) -> (\d+(?:\.\d+)?)s\b/;
/** How long output may still arrive after a command exits before its pipes are closed (#148). */
const EXIT_DRAIN_MS = 2_000;

function terminalsDetail(label: string | null, commands: string[]): string {
  return [label, commands.length > 0 ? `Setup (${commands.join(', ')})` : null]
    .filter(Boolean)
    .join(', ');
}

const excludeLock = serialByKey();
const packagesLock = serialByKey();
/** What git must not see of a worktree. */
const EXCLUDED = '.shellie/';

/** Adds `.shellie/` to the repository's .git/info/exclude (shared by all worktrees) if it is not there yet. */
export async function ensureExcluded(
  git: GitClient,
  repoPath: string,
): Promise<void> {
  const common = await git.commonDir(repoPath);
  const file = path.join(common, 'info', 'exclude');
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Serialise check-then-append per file within this process; appending (never rewriting) keeps other writers' lines.
  await excludeLock(file, async () => {
    let text = '';
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (text.split('\n').some((l) => l.trim() === EXCLUDED)) return;
    const sep = text.length === 0 || text.endsWith('\n') ? '' : '\n';
    await fs.appendFile(file, `${sep}${EXCLUDED}\n`, 'utf8');
  });
}

/** Rewrites copied env and JSON files (a file, or those in a copied folder) without the stored secret names. */
async function stripCopied(
  root: string,
  target: string,
  names: string[],
  log: Log,
): Promise<void> {
  const stat = await fs.lstat(target);
  if (!stat.isDirectory()) return stripFile(root, target, target, names, log);
  for (const e of await fs.readdir(target, { withFileTypes: true }))
    if (!NOT_STRIPPED.includes(e.name))
      await stripCopied(root, path.join(target, e.name), names, log);
}

/** Folders in a copied one with too much in them to read, and nothing of the person's own. */
const NOT_STRIPPED = ['node_modules', '.git'];

/** The same for one file that was copied as or in `entry`; anything else than a file, or one that is not there, is left. */
async function stripFile(
  root: string,
  file: string,
  entry: string,
  names: string[],
  log: Log,
): Promise<void> {
  const parts = path.relative(entry, file).split(path.sep);
  if (parts.some((p) => NOT_STRIPPED.includes(p))) return;
  const kind = strippableKind(path.relative(root, file));
  if (!kind) return;
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat?.isFile()) return;
  const text = await fs.readFile(file, 'utf8');
  const stripped = stripKeys(text, kind, names);
  if (stripped === text) return;
  await replaceFile(file, stripped);
  log(`left stored secrets out of ${path.basename(file)}`);
}

/** Counts the files and bytes of a copied file or folder; symlinks are counted, never followed. */
async function treeSize(
  target: string,
): Promise<{ files: number; bytes: number }> {
  const stat = await fs.lstat(target);
  if (!stat.isDirectory()) return { files: 1, bytes: stat.size };
  const total = { files: 0, bytes: 0 };
  for (const name of await fs.readdir(target)) {
    const s = await treeSize(path.join(target, name));
    total.files += s.files;
    total.bytes += s.bytes;
  }
  return total;
}

function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} kB`;
  return `${Math.round(n / 1_000_000)} MB`;
}

export function insideDir(base: string, rel: string): string | null {
  const target = path.resolve(base, rel);
  return isInside(base, target) ? target : null;
}

export class SetupRunner {
  /** The state each task's work item was moved to by its setup. */
  private readonly movedTo = new Map<string, string>();

  constructor(
    private readonly git: GitClient,
    private readonly platform: Platform,
    /** The secret names stored for a repo (its own and All, any environment), kept out of copied env files. */
    private readonly strippedNames: (repoId: string) => string[] = () => [],
    /** `commandTimeoutMs`: a deadline for every command setup runs; none by default, since `npm ci` can run long. */
    private readonly opts: { commandTimeoutMs?: number } = {},
  ) {}

  async run(
    plan: SetupPlan,
    hooks: SetupHooks,
  ): Promise<{ ok: boolean; failedStep?: number }> {
    const movedTo = this.movedTo;
    const steps = planSteps(plan);
    const from = hooks.fromStep ?? 0;
    // Equal: every step left in the plan is done, nothing to run.
    if (
      from < 0 ||
      (from >= steps.length && !(hooks.done && from === steps.length))
    ) {
      throw new Error(
        `Cannot retry from step ${from}: the plan has ${steps.length} steps`,
      );
    }
    const emit = (e: DistributiveOmit<SetupEvent, 'taskId'>) =>
      hooks.onEvent({ taskId: plan.taskId, ...e } as SetupEvent);
    const log: Log = Object.assign(
      (line: string) => emit({ type: 'log', line }),
      { signal: hooks.signal },
    );

    // The state the update step moved the work item to, for the task file written after it. Kept per task across
    // retries: a retry from a later step skips the update step but its item has still moved.
    if (from === 0) this.movedTo.delete(plan.taskId);
    const moved = {
      get to() {
        return movedTo.get(plan.taskId) ?? null;
      },
      set to(state: string | null) {
        if (state) movedTo.set(plan.taskId, state);
      },
    };
    for (let index = 0; index < steps.length; index++) {
      if (index < from || hooks.done?.has(index)) {
        emit({ type: 'step', index, status: 'done' });
        continue;
      }
      emit({ type: 'step', index, status: 'running' });
      const started = Date.now();
      const { stopped, off } = stopOf(hooks.signal);
      try {
        hooks.signal?.throwIfAborted();
        // What git does ends by its own time limit.
        const out = await Promise.race([
          this.execute(steps[index], plan, hooks, log, moved),
          stopped,
        ]);
        emit({
          type: 'step',
          index,
          status: out && out.warn ? 'warn' : 'done',
          ...(out && out.detail ? { detail: out.detail } : {}),
          ...(out && out.copied ? { copied: out.copied } : {}),
          ...(out && out.timings ? { timings: out.timings } : {}),
          ms: Date.now() - started,
        });
      } catch (e) {
        const detail = errorMessage(e);
        log(detail);
        emit({
          type: 'step',
          index,
          status: 'failed',
          detail,
          ms: Date.now() - started,
          ...(e instanceof GitAuthError ? { auth: e.hint } : {}),
        });
        emit({ type: 'finished', ok: false, failedStep: index });
        return { ok: false, failedStep: index };
      } finally {
        off();
      }
    }
    emit({ type: 'finished', ok: true });
    return { ok: true };
  }

  private async execute(
    step: SetupStepDef,
    plan: SetupPlan,
    hooks: SetupHooks,
    log: Log,
    moved: { to: string | null },
  ): Promise<{
    detail?: string;
    warn?: boolean;
    copied?: { files: number; bytes: number };
    timings?: Record<string, number>;
  } | void> {
    if (step.workspaceId !== undefined) {
      const n = plan.extraNew?.find((r) => r.workspaceId === step.workspaceId);
      if (n) return this.executeNew(step, n, hooks, log);
      const x = plan.extraRestores?.find(
        (r) => r.workspaceId === step.workspaceId,
      );
      if (!x) throw new Error(`Unknown workspace ${step.workspaceId}`);
      if (step.kind === 'worktree') return this.restoreWorktree(x, x.from, log);
      if (step.kind === 'copy')
        return this.copyFiles(x, x.copy, log, x.copyAgentConfig);
      const cmd = step.command ?? '';
      log(`$ ${cmd}`);
      return this.spawnLogged(
        this.platform.shellCommand(cmd),
        x.worktreePath,
        log,
        cmd,
      );
    }
    switch (step.kind) {
      case 'fetch': {
        log(fetchLine(plan.baseRef));
        const fetched = await this.git.fetch(plan.repoPath, plan.baseRef);
        if (!fetched) log(`${plan.baseRef} has no remote, nothing to fetch`);
        return;
      }
      case 'worktree':
        if (plan.noRepo) {
          await fs.mkdir(plan.worktreePath, { recursive: true });
          log(`made ${plan.worktreePath}`);
          return;
        }
        if (plan.restore)
          return this.restoreWorktree(plan, plan.restore.from, log);
        if (await this.reusable(plan, log)) return;
        log(
          `$ git worktree add -b ${plan.branch} ${plan.worktreePath} ${plan.baseRef}`,
        );
        {
          const sha = await this.git.worktreeAdd(plan.repoPath, {
            branch: plan.branch,
            path: plan.worktreePath,
            baseRef: plan.baseRef,
          });
          await hooks.onBaseSha?.(sha);
        }
        return;
      case 'work-item': {
        if (!hooks.updateWorkItem) return { detail: 'Skipped' };
        try {
          const { state, ...r } = await hooks.updateWorkItem();
          if (state) moved.to = state;
          log(r.detail);
          return r;
        } catch (e) {
          const detail = errorMessage(e);
          log(detail);
          return { detail, warn: true };
        }
      }
      case 'copy':
        return this.copyFiles(plan, plan.copy, log, plan.copyAgentConfig);
      case 'node-modules':
        return this.cloneNodeModules(plan, log);
      case 'task-file':
        await fs.mkdir(path.dirname(plan.taskFilePath), { recursive: true });
        await fs.writeFile(
          plan.taskFilePath,
          moved.to && plan.taskMdMovedTo
            ? plan.taskMdMovedTo(moved.to)
            : plan.taskMd,
          'utf8',
        );
        // A task folder's task.md is outside every repository: nothing for git to ignore.
        if (!plan.noRepo && isInside(plan.worktreePath, plan.taskFilePath))
          await ensureExcluded(this.git, plan.repoPath);
        log('wrote .shellie/task.md');
        return;
      case 'brain': {
        if (!hooks.brainContext) return { detail: 'Skipped' };
        try {
          const r = await hooks.brainContext();
          log(r.detail);
          return r;
        } catch (e) {
          const detail = errorMessage(e);
          log(detail);
          return { detail, warn: true };
        }
      }
      case 'apm':
        return this.installAgentPackages(plan, log);
      case 'commands-wait':
        log(step.label);
        return { warn: true };
      case 'terminals': {
        const commands = await this.withoutNeedlessNpmCi(
          homeCommands(plan),
          plan.worktreePath,
          log,
        );
        hooks.signal?.throwIfAborted();
        await hooks.startTerminals(commands);
        return {
          detail: terminalsDetail(plan.startTerminalsLabel, commands),
        };
      }
    }
  }

  /** A step of a workspace `shellie use` makes (`extraNew`). */
  private async executeNew(
    step: SetupStepDef,
    x: ExtraNew,
    hooks: SetupHooks,
    log: Log,
  ): Promise<{
    detail?: string;
    warn?: boolean;
    copied?: { files: number; bytes: number };
    timings?: Record<string, number>;
  } | void> {
    switch (step.kind) {
      case 'fetch': {
        log(fetchLine(x.baseRef));
        if (!(await this.git.fetch(x.repoPath, x.baseRef)))
          log(`${x.baseRef} has no remote, nothing to fetch`);
        return;
      }
      case 'worktree': {
        if (await this.reusable(x, log)) {
          await hooks.onNewWorktree?.(x.workspaceId, null);
          return;
        }
        await fs.mkdir(path.dirname(x.worktreePath), { recursive: true });
        if (await this.git.branchExists(x.repoPath, x.branch)) {
          log(`$ git worktree add ${x.worktreePath} ${x.branch}`);
          await this.git.worktreeAddExisting(x.repoPath, {
            branch: x.branch,
            path: x.worktreePath,
          });
          await hooks.onNewWorktree?.(x.workspaceId, null);
          return;
        }
        log(`$ git worktree add -b ${x.branch} ${x.worktreePath} ${x.baseRef}`);
        const sha = await this.git.worktreeAdd(x.repoPath, {
          branch: x.branch,
          path: x.worktreePath,
          baseRef: x.baseRef,
        });
        await hooks.onNewWorktree?.(x.workspaceId, sha);
        return;
      }
      case 'copy':
        return this.copyFiles(x, x.copy, log, x.copyAgentConfig);
      case 'node-modules':
        return this.cloneNodeModules(x, log);
      case 'terminals': {
        const commands = await this.withoutNeedlessNpmCi(
          x.commands,
          x.worktreePath,
          log,
        );
        hooks.signal?.throwIfAborted();
        if (commands.length > 0)
          await hooks.startWorkspaceSetup?.(x.workspaceId, commands);
        return { detail: commands.join(', ') || 'Nothing to run' };
      }
      default:
        throw new Error(`Unknown step ${step.kind} for ${x.repoName}`);
    }
  }

  /** `commands` without `npm ci` when the worktree's node_modules already matches its package-lock.json. */
  private async withoutNeedlessNpmCi(
    commands: string[],
    worktreePath: string,
    log: Log,
  ): Promise<string[]> {
    if (
      commands.some((c) => c.trim() === NPM_CI) &&
      (await nodeModulesMatch(
        path.join(worktreePath, 'node_modules'),
        path.join(worktreePath, 'package-lock.json'),
      ))
    ) {
      log('node_modules matches package-lock.json, npm ci skipped');
      return commands.filter((c) => c.trim() !== NPM_CI);
    }
    return commands;
  }

  /** A worktree left by an earlier run of this setup is used as it is. */
  private async reusable(
    w: { repoPath: string; worktreePath: string; branch: string },
    log: Log,
  ): Promise<boolean> {
    if (
      (await pathExists(w.worktreePath)) &&
      (await this.git.branchExists(w.repoPath, w.branch))
    ) {
      log(`worktree ${w.worktreePath} already exists, reusing it`);
      return true;
    }
    return false;
  }

  /** Makes a reopened workspace's worktree again; the branch keeps its original base (no onBaseSha). */
  private async restoreWorktree(
    w: { repoPath: string; worktreePath: string; branch: string },
    from: string | null,
    log: Log,
  ): Promise<void> {
    if (await this.reusable(w, log)) return;
    if (from === null) {
      log(`$ git worktree add ${w.worktreePath} ${w.branch}`);
      await this.git.worktreeAddExisting(w.repoPath, {
        branch: w.branch,
        path: w.worktreePath,
      });
      return;
    }
    log(`$ git worktree add -b ${w.branch} ${w.worktreePath} ${from}`);
    await this.git.worktreeAdd(w.repoPath, {
      branch: w.branch,
      path: w.worktreePath,
      baseRef: from,
    });
  }

  private async copyFiles(
    w: {
      repoId?: string;
      repoPath: string;
      worktreePath: string;
      localFiles?: string | null;
    },
    copy: string[],
    log: Log,
    agentConfig = false,
  ): Promise<{ copied: { files: number; bytes: number } }> {
    const names = w.repoId ? this.strippedNames(w.repoId) : [];
    const copied = { files: 0, bytes: 0 };
    // For a clone, a folder before what is inside it: the folder may come from the clone, a file in it from what is kept.
    const depth = (rel: string) => entrySegments(rel)?.length ?? 0;
    const entries = w.localFiles
      ? [...copy].sort((a, b) => depth(a) - depth(b))
      : copy;
    const { signal } = log;
    for (const rel of entries) {
      signal?.throwIfAborted();
      const started = Date.now();
      let dest: string | null;
      if (w.localFiles) {
        const kept = await copyKept(
          w.localFiles,
          w.repoPath,
          rel,
          w.worktreePath,
        );
        if (kept.state !== 'copied') {
          log(`skipped ${rel} (${NOT_KEPT[kept.state]})`);
          continue;
        }
        dest = kept.dest;
        if (kept.links > 0)
          log(
            `left ${plural(kept.links, 'link', 'links')} out of ${rel} (not followed)`,
          );
      } else {
        const src = insideDir(w.repoPath, rel);
        dest = insideDir(w.worktreePath, rel);
        if (src === null || dest === null) {
          log(`skipped ${rel} (outside the repository)`);
          continue;
        }
        if (!(await pathExists(src))) {
          log(`skipped ${rel} (not present in ${path.basename(w.repoPath)})`);
          continue;
        }
        // What it leads to is not of this task.
        const inside = path.relative(w.worktreePath, dest);
        if (await linkInWorktree(w.worktreePath, inside)) {
          log(`skipped ${rel} (${NOT_KEPT.link})`);
          continue;
        }
        /** What was copied, in part when it is stopped. The branch's own files beside it stay as they are. */
        const written: string[] = [];
        try {
          await fs.cp(src, dest, {
            recursive: true,
            // Asked before each file, when the one before it is whole.
            filter: (_from, to) => {
              signal?.throwIfAborted();
              if (names.length > 0) written.push(to);
              return true;
            },
          });
        } finally {
          for (const file of written)
            await stripFile(w.worktreePath, file, dest, names, log);
        }
      }
      if (w.localFiles && names.length > 0)
        await stripCopied(w.worktreePath, dest, names, log);
      const ms = Date.now() - started;
      const size = await treeSize(dest);
      copied.files += size.files;
      copied.bytes += size.bytes;
      log(
        `copied ${rel} (${plural(size.files, 'file')}, ${formatBytes(size.bytes)}, ${ms} ms)`,
      );
    }
    if (agentConfig) await this.copyAgentConfigFiles(w, log);
    return { copied };
  }

  /**
   * Copies agent config files the main checkout has but git does not track (tracked ones reach the worktree through
   * git); for a clone Shellie keeps, each from its local folder when that has it. Symlinks are never followed, and an existing file in
   * the worktree is kept.
   */
  private async copyAgentConfigFiles(
    w: { repoPath: string; worktreePath: string; localFiles?: string | null },
    log: Log,
  ): Promise<void> {
    const tracked = new Set(
      (
        await this.git.run(w.repoPath, [
          'ls-files',
          '-z',
          '--',
          ...AGENT_CONFIG_PATHS,
        ])
      )
        .split('\0')
        .filter(Boolean),
    );
    const visit = async (rel: string, from: string): Promise<void> => {
      log.signal?.throwIfAborted();
      const src = path.join(from, rel);
      const dest = path.join(w.worktreePath, rel);
      let st;
      try {
        st = await fs.lstat(src);
      } catch {
        return;
      }
      if (st.isSymbolicLink()) {
        log(`skipped ${rel} (symbolic link)`);
        return;
      }
      if (st.isDirectory()) {
        for (const name of await fs.readdir(src))
          await visit(`${rel}/${name}`, from);
        return;
      }
      if (!st.isFile() || tracked.has(rel) || (await pathExists(dest))) return;
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(src, dest);
      log(`copied ${rel} (agent config)`);
    };
    for (const rel of AGENT_CONFIG_PATHS)
      if (w.localFiles) {
        const source = await sourceOf(w.localFiles, w.repoPath, rel);
        const linked =
          source.state === 'link' ||
          (source.state === 'found' &&
            (await linkInWorktree(w.worktreePath, rel)));
        if (linked) log(`skipped ${rel} (${NOT_KEPT.link})`);
        else if (source.state === 'found') await visit(rel, source.base);
      } else await visit(rel, w.repoPath);
  }

  /**
   * Clones the main checkout's node_modules when it is what `npm ci` would install for the worktree's lockfile.
   * The clone goes to a temporary folder first, so an interrupted clone never looks like an installed tree.
   */
  private async cloneNodeModules(
    plan: { repoPath: string; worktreePath: string },
    log: Log,
  ): Promise<{ detail: string; warn?: boolean }> {
    const name = path.basename(plan.repoPath);
    const src = path.join(plan.repoPath, 'node_modules');
    const dest = path.join(plan.worktreePath, 'node_modules');
    const outdated = `node_modules in ${name} is missing or out of date, npm ci installs`;
    if (await pathExists(dest)) {
      log('node_modules is already in the worktree');
      return { detail: 'Already in the worktree' };
    }
    if (
      !this.platform.cloneDir ||
      !(await nodeModulesMatch(
        src,
        path.join(plan.worktreePath, 'package-lock.json'),
      ))
    ) {
      log(outdated);
      return { detail: outdated };
    }
    const tmp = `${dest}.shellie-clone`;
    await fs.rm(tmp, { recursive: true, force: true });
    const cmd = this.platform.cloneDir(src, tmp);
    log(`cloning ${src}`);
    try {
      await this.spawnLogged(cmd, plan.worktreePath, log, 'clone');
      await fs.rename(tmp, dest);
    } catch (e) {
      await fs.rm(tmp, { recursive: true, force: true });
      const detail = `Clone failed, npm ci installs: ${errorMessage(e)}`;
      log(detail);
      return { detail, warn: true };
    }
    log(`cloned node_modules from ${name}`);
    return { detail: `Cloned from ${name}, npm ci skipped` };
  }

  /**
   * `apm install --target <t>` per target. A missing apm or a failing install is a warning, so the task
   * still starts without the packages (#550); the full apm output is in the log. Nothing is retried or
   * cleaned: a hash mismatch may be a supply-chain attack, so the user decides. `timings` says in ms where
   * the step's time went: the installs, git before and after, and apm's own phases.
   */
  private async installAgentPackages(
    plan: PackagesPlan,
    log: Log,
  ): Promise<{
    detail: string;
    warn?: boolean;
    timings?: Record<string, number>;
  }> {
    if (!(await pathExists(path.join(plan.worktreePath, 'apm.yml')))) {
      log('no apm.yml in the worktree');
      return { detail: 'No apm.yml in the worktree' };
    }
    const targets = plan.apmTargets ?? [];
    const timings: Record<string, number> = {};
    const add = (key: string, ms: number) => {
      timings[key] = (timings[key] ?? 0) + ms;
    };
    const timed = async <T>(key: string, work: () => Promise<T>) => {
      const t0 = Date.now();
      try {
        return await work();
      } finally {
        add(key, Date.now() - t0);
      }
    };
    const changedBefore = await timed('git', () =>
      this.changedTrackedFiles(plan.worktreePath),
    );
    let restored: string[] = [];
    const installed: string[] = [];
    const failed: string[] = [];
    let firstError = '';
    let missing = false;
    let rulesMissed = false;
    // apm's own account of where its time went, one line per phase.
    const phases: Log = Object.assign(
      (line: string) => {
        const phase = APM_PHASE.exec(line);
        if (phase) add(`apm.${phase[1]}`, Math.round(Number(phase[2]) * 1000));
        log(line);
      },
      { signal: log.signal },
    );
    try {
      for (const target of targets) {
        log.signal?.throwIfAborted();
        const shown = `apm install --target ${target}`;
        log(`$ ${shown}`);
        try {
          // No `apm --version` first: starting apm takes seconds on Windows, and the shell says when it is missing.
          await timed('install', () =>
            this.spawnLogged(
              this.platform.shellCommand(`${shown} --verbose`, 'apm'),
              plan.worktreePath,
              phases,
              shown,
            ),
          );
          installed.push(target);
        } catch (e) {
          const message = errorMessage(e);
          if (message === `${shown} exited with code ${NOT_INSTALLED}`) {
            missing = true;
            break;
          }
          log(message);
          if (failed.length === 0) firstError = message.split(/\r?\n/)[0];
          failed.push(target);
        }
      }
      // Before restoreTouched, so an agent file committed in the repo goes back to how it was committed.
      if (installed.includes('opencode')) {
        await normalizeOpenCodeAgents(plan.worktreePath, log);
        rulesMissed = !(await timed('compile', () =>
          this.compileRules(plan, log),
        ));
      }
      if (!missing) {
        await ensureExcluded(this.git, plan.repoPath);
        // Also what failed: the setup said so, and a tab that opens later does not wait for it again.
        await keepInstalledFor(plan.worktreePath, targets);
      }
    } finally {
      if (!missing)
        restored = await timed('git', () =>
          this.restoreTouched(plan.worktreePath, changedBefore, log),
        );
    }
    if (missing) {
      const detail = 'apm is not installed, skipped';
      log(`${detail} (see https://microsoft.github.io/apm/)`);
      return { detail, warn: true };
    }
    const kept =
      restored.length > 0 ? `; kept ${restored.join(', ')} as committed` : '';
    if (failed.length === 0)
      return {
        detail: `Installed for ${targets.join(', ')}${rulesMissed ? ', but OpenCode does not get their rules' : ''}${kept}`,
        ...(rulesMissed ? { warn: true } : {}),
        timings,
      };
    const rest =
      installed.length > 0 ? `. Installed for ${installed.join(', ')}` : '';
    return {
      detail: `apm install failed for ${failed.join(', ')}: ${firstError}; continuing without it${rest}${kept}`,
      warn: true,
      timings,
    };
  }

  /** The rules of the packages in a file OpenCode is given; false when that failed. */
  private async compileRules(plan: PackagesPlan, log: Log): Promise<boolean> {
    const file = path.join(plan.worktreePath, PACKAGE_RULES);
    await fs.rm(file, { force: true });
    if (!(await rulesToCompile(plan.worktreePath))) return true;
    await ensureExcluded(this.git, plan.repoPath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const cmd = `apm compile --target opencode --single-agents -o ${PACKAGE_RULES}`;
    log(`$ ${cmd}`);
    try {
      await this.spawnLogged(
        this.platform.shellCommand(cmd, 'apm'),
        plan.worktreePath,
        log,
        cmd,
      );
      return true;
    } catch (e) {
      log.signal?.throwIfAborted();
      log(errorMessage(e));
      return false;
    }
  }

  /** The packages of a worktree for an agent whose tab opens after the setup. One at a time in a worktree. */
  installPackages(
    plan: PackagesPlan,
  ): Promise<{ detail: string; warn?: boolean }> {
    return packagesLock(plan.worktreePath, () =>
      this.installAgentPackages(
        plan,
        Object.assign((line: string) => console.info(`[apm] ${line}`), {
          signal: undefined,
        }),
      ),
    );
  }

  /** Tracked files that differ from HEAD (staged or not). */
  private async changedTrackedFiles(worktree: string): Promise<Set<string>> {
    const out = await this.git.run(worktree, [
      'diff',
      'HEAD',
      '--name-only',
      '-z',
      '--',
    ]);
    return new Set(out.split('\0').filter(Boolean));
  }

  /**
   * `apm install` rewrites committed files such as apm.lock.yaml (another apm version, or one target of
   * several), so a new task started with changes nobody made (#74). Tracked files it changed go back to
   * HEAD; the files it deployed (untracked, usually ignored) stay.
   */
  private async restoreTouched(
    worktree: string,
    before: Set<string>,
    log: Log,
  ): Promise<string[]> {
    try {
      const touched = [...(await this.changedTrackedFiles(worktree))].filter(
        (f) => !before.has(f),
      );
      if (touched.length === 0) return [];
      await this.git.run(worktree, ['checkout', 'HEAD', '--', ...touched]);
      log(
        `kept as committed (apm install changed them): ${touched.join(', ')}`,
      );
      return touched;
    } catch (e) {
      log(`could not restore files apm install changed: ${errorMessage(e)}`);
      return [];
    }
  }

  /**
   * Runs a command, logging its output. With `timeoutMs` (or the runner's `commandTimeoutMs`) a command still
   * running then is killed with everything it started and fails with `<cmd> timed out after <s> s`.
   */
  private async spawnLogged(
    { command, args, env }: Command,
    cwd: string,
    log: Log,
    cmd: string,
    timeoutMs = this.opts.commandTimeoutMs,
  ): Promise<void> {
    const lines = () => {
      let buf = '';
      return {
        take: (text: string) => {
          buf += text;
          let nl = buf.indexOf('\n');
          while (nl >= 0) {
            log(buf.slice(0, nl).replace(/\r$/, ''));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
          }
        },
        end: () => {
          if (buf.length > 0) log(buf);
        },
      };
    };
    const out = lines();
    const err = lines();
    const end = await streamProgram(
      {
        command,
        args,
        cwd,
        env: { ...process.env, ...env },
        timeoutMs,
        wholeTree: true,
        drainMs: EXIT_DRAIN_MS,
      },
      { signal: log.signal, onStdout: out.take, onStderr: err.take },
    );
    if (end.error) throw errorFrom(end.error);
    if (end.ended === 'stopped') throw new Error(`${cmd} was stopped`);
    if (end.ended === 'timeout')
      throw new Error(`${cmd} timed out after ${(timeoutMs ?? 0) / 1000} s`);
    out.end();
    err.end();
    if (end.code === 0) return;
    throw new Error(
      end.code === null
        ? `${cmd} was killed by signal ${end.signal}`
        : `${cmd} exited with code ${end.code}`,
    );
  }
}

/** The fetch of `baseRef` as git runs it: `origin/main` is `git fetch origin main`. */
const fetchLine = (baseRef: string): string => {
  const i = baseRef.indexOf('/');
  return i > 0
    ? `$ git fetch ${baseRef.slice(0, i)} ${baseRef.slice(i + 1)}`
    : `$ git fetch ${baseRef}`;
};
