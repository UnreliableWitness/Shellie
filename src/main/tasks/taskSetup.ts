import fs from 'node:fs/promises';
import path from 'node:path';
import { signalsReady, type RefreshResult } from '../../shared/brain';
import { errorMessage } from '../../shared/errors';
import type { Events } from '../../shared/ipc';
import { withStateLine } from '../../shared/naming';
import {
  type SetupEvent,
  type SetupState,
  type SetupStepDef,
  type Task,
  type TerminalDef,
} from '../../shared/types';
import { isReopening, taskWorkspaces } from '../../shared/workspaces';
import { joinGiven } from '../../shared/ways';
import { withTimeout } from '../async';
import { appendBrainContext } from '../brain/context';
import { taskFileOf } from '../docs/worktreeFiles';
import { setupWaitOf } from '../services/commandsFor';
import {
  planSteps,
  resumeSteps,
  type SetupPlan,
  type SetupRunner,
} from '../services/SetupRunner';
import type { TerminalManager } from '../services/TerminalManager';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import { safeEvent } from '../telemetry/helpers';
import { createNewTasks, type NewTaskDeps } from './newTask';
import {
  createSetupPlans,
  ItemTaken,
  SETUP_TAB,
  setupTerminal,
  type SetupPlanDeps,
} from './setupPlan';
import type { TaskOps } from './taskOps';

const BRAIN_REFRESH_TIMEOUT_MS = 8_000;

/** `cutOff`: Shellie quit before the setup was done. Nothing is wrong with it, and it can be run again. */
export type SetupOutcome =
  | { ok: true }
  | { ok: false; reason: string; cutOff?: true };
/** `taken`: the item is somebody else's by now, or closed. */
export type StartOutcome =
  | { ok: true }
  | { ok: false; reason: string; taken?: true };

/** Who follows a task's setup. What it is at when the watch begins comes first. */
export type SetupWatch = {
  /** A step began or ended; one that ended before the watch began is not told. */
  step: (s: {
    def: SetupStepDef;
    status: SetupState['steps'][number]['status'];
    ms?: number;
  }) => void;
  /** A line the setup itself printed. */
  line: (text: string) => void;
  /** The Setup tab opened, and runs these commands one after the other. */
  tab: (id: string, commands: string[]) => void;
  /** What the Setup tab prints, as it comes: with escape sequences, and with secrets. */
  print: (text: string) => void;
};

/** How long a stopped setup may take to end. */
const STOP_WAIT_MS = 10_000;

const failed = (reason: string) => ({ ok: false as const, reason });
const cutOff = (reason: string) => ({
  ...failed(reason),
  cutOff: true as const,
});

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

export type TaskSetupDeps = SetupPlanDeps &
  NewTaskDeps & {
    ops: Pick<TaskOps, 'claim' | 'release' | 'patchTask' | 'onChanged'>;
    runner: Pick<SetupRunner, 'run'>;
    terminals: Pick<
      TerminalManager,
      | 'on'
      | 'off'
      | 'has'
      | 'exitCode'
      | 'exitedAt'
      | 'runMs'
      | 'buffer'
      | 'end'
    >;
    telemetry: Pick<Telemetry, 'event' | 'metric' | 'exception'>;
    broadcast: <K extends 'setup' | 'notice'>(
      event: K,
      payload: Events[K],
    ) => void;
    /** Starts a tab's process; `task` holds the tabs it is started among. */
    spawnTerminal: (task: Task, def: TerminalDef) => Promise<void>;
    /** Starts a reopened task's tabs, resuming their sessions. */
    startRestored: (task: Task, defs: TerminalDef[]) => Promise<void>;
    /** Whether the task's time on Production has passed, and what puts it back on Development. */
    productionOver: (task: Task) => boolean;
    endProduction: (task: Task) => Promise<void>;
    /** The task was just given ways of this brain, and remembers them; its failure never fails the setup. */
    gaveWays?: (task: Task, brainId: string) => Promise<void>;
    /** Refreshes a brain's copy of its wiki, for a brain that has one. */
    hasWiki: (brainId: string) => boolean;
    refreshBrain: (brainId: string) => Promise<RefreshResult>;
  };

/**
 * Making a task and setting it up: its folder, branch and place in the store, the setup's run, and how that ended.
 * New task, Reopen and a bot go through this one, so they never make the same task twice. What a setup does is
 * decided in `setupPlan.ts`.
 */
export function createTaskSetup(deps: TaskSetupDeps) {
  const { ops, store, repos, runner, terminals, broadcast } = deps;
  const { spawnTerminal, startRestored, productionOver, endProduction } = deps;
  const { hasWiki, refreshBrain, telemetry: tel } = deps;
  const { taskById, claim, release, mutateTask, patchTask } = ops;
  const plans = createSetupPlans(deps);
  const { buildPlan, homeWaited, startsItem, startWorkItem } = plans;
  const { initialTerminals, restoredTerminals } = plans;

  /** How each task's last setup went, for its page and for a retry. */
  const setupStates = new Map<string, SetupState>();
  /** Tasks whose setup runs now, until its claim is released. */
  const running = new Set<string>();
  /** Why a setup stopped outside its steps. */
  const failures = new Map<string, string>();
  /** The Setup tab each setup opened; null when it had nothing to run. */
  const setupTabs = new Map<string, string | null>();
  /** Whether the home's own commands waited for a yes in each task's last setup, and so did not run. */
  const homeWaits = new Map<string, boolean>();
  /** When each task's first setup ended, its commands aside: what is there at a retry can be a person's. */
  const ends = new Map<string, number>();
  /** When a Setup tab that Shellie stopped itself was seen to end: one that is stopped keeps no exit. */
  const stopped = new Map<string, number>();
  /** What `setupDone` looks at again: a setup ended, or the tab with this id was stopped. */
  const waiting = new Set<(stoppedTab?: string) => void>();
  const watches = new Map<string, Set<SetupWatch>>();
  /** What ends each setup that runs, and its end. */
  const runs = new Map<
    string,
    { stop: AbortController; over: Promise<void> }
  >();

  /** Clears every workspace's reopen mark, in the same store write as `patch`. */
  const endReopen = (taskId: string, patch: Partial<Task>) =>
    mutateTask(taskId, (t) => {
      Object.assign(t, patch, { reopen: null });
      delete t.reopenAgent;
      for (const w of t.extraWorkspaces) w.reopen = null;
    });

  /**
   * The brain's index appended to task.md, after refreshing its wiki mirror (a failed or slow refresh only warns); the
   * task remembers the ways of working written with it.
   */
  const brainContext = async (
    b: NonNullable<SetupPlan['brain']>,
    taskId: string,
    taskFilePath: string,
    bot: boolean,
  ): Promise<{ detail: string; warn: boolean }> => {
    let detail: string | null = null;
    let warn = false;
    if (hasWiki(b.id)) {
      const r = await withTimeout<RefreshResult>(
        refreshBrain(b.id).catch((e: unknown) => ({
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
    const made = await appendBrainContext(b, taskFilePath, indexMd, detail, {
      builds: bot,
      dirs: taskWorkspaces(taskById(taskId)).flatMap(
        (w) => w.worktreePath || [],
      ),
    });
    // Joined with what an earlier setup stored: its agents were given those, and the brain may only have been too slow
    // this time.
    if (made.ways.length) {
      await patchTask(taskId, {
        ways: joinGiven(taskById(taskId).ways ?? [], made.ways),
      });
      if (signalsReady(b)) {
        const moments = made.ways.filter((w) => w.moment).length;
        const full = made.ways.filter((w) => w.full && !w.moment).length;
        safeEvent(() =>
          tel.event('brain.ways.given', undefined, {
            full,
            named: made.ways.length - full - moments,
            moments,
          }),
        );
      }
    }
    // How a bot's work ends is kept also when it was given none.
    if (made.ways.length || bot) {
      try {
        await deps.gaveWays?.(taskById(taskId), b.id);
      } catch (e) {
        console.error(
          '[brain] work that was given ways is not watched:',
          errorMessage(e),
        );
      }
    }
    return { detail: made.detail, warn };
  };

  /** Runs the setup. The caller must hold the in-flight claim; it is released before the final 'finished' event. */
  const runSetup = async (
    taskId: string,
    signal: AbortSignal,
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
      const waited = homeWaits.get(taskId) ?? homeWaited(task);
      const built = await buildPlan(task, finished === undefined);
      const { plan } = built;
      // A retry reads the item again: its state may have changed since.
      let preread = finished === undefined ? built.read : undefined;
      steps = planSteps(plan);
      const resume = finished ? resumeSteps(steps, finished) : null;
      // The commands run with the tabs. Accepted since, they still did not run when that step is not done again.
      const isPast = finished?.some((s) => s.kind === 'terminals') ?? false;
      homeWaits.set(taskId, built.homeWaits || (isPast && waited));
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
      failures.delete(taskId);
      setupStates.set(taskId, current);
      const result = await runner.run(plan, {
        ...resume,
        signal,
        onEvent: (e) => {
          applySetupEvent(current, e);
          for (const w of watches.get(taskId) ?? [])
            if (e.type === 'log') w.line(e.line);
            else if (e.type === 'step')
              w.step({
                def: current.steps[e.index].def,
                status: e.status,
                ms: e.ms,
              });
          if (e.type === 'step' && e.ms !== undefined)
            tel.metric(
              `setup.step.${steps[e.index]?.kind ?? 'unknown'}`,
              e.ms,
              {
                status: e.status,
              },
            );
          if (e.type === 'step' && e.timings)
            for (const [part, ms] of Object.entries(e.timings))
              tel.metric('setup.apm.ms', ms, { part });
          if (e.type === 'step' && e.copied) {
            tel.metric('setup.copy.files', e.copied.files);
            tel.metric('setup.copy.bytes', e.copied.bytes);
          }
          // Hold back 'finished' until the task status is persisted, so listeners never see a stale status.
          if (e.type === 'finished') finishedEvent = e;
          else broadcast('setup', e);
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
          setupTabs.set(taskId, setupTab[0]?.id ?? null);
          if (setupTab[0])
            for (const w of watches.get(taskId) ?? [])
              w.tab(setupTab[0].id, commands);
          /** Opens tabs until the setup is stopped; those that are open then stay, but for the Setup tab. */
          const open = async (of: Task, defs: TerminalDef[]) => {
            const opened: TerminalDef[] = [];
            for (const def of defs) {
              if (signal.aborted) break;
              await spawnTerminal(of, def);
              if (signal.aborted && setupTab.includes(def)) {
                await terminals.end(def.id);
                break;
              }
              tel.event('terminal.opened', { kind: def.kind, initial: true });
              opened.push(def);
            }
            return opened;
          };
          if (isReopening(cur)) {
            const restored = restoredTerminals(cur);
            await startRestored(cur, restored);
            const opened = await open(
              { ...cur, terminals: restored },
              setupTab,
            );
            await mutateTask(taskId, (t) => {
              t.terminals = [...restored, ...opened];
            });
            return;
          }
          const defs = [...initialTerminals(cur), ...setupTab];
          const opened = await open({ ...cur, terminals: defs }, defs);
          await mutateTask(taskId, (t) => {
            t.terminals = [...t.terminals, ...opened];
          });
        },
        updateWorkItem: async () => {
          // Never planned for a task without a repo: the repo's settings say how to update the work item.
          if (task.repoId === null) return { detail: 'Skipped', warn: false };
          const read = preread;
          preread = undefined;
          const started = await startWorkItem(task, { read });
          return {
            detail: started.detail,
            warn: false,
            ...(started.moved ? { state: started.state } : {}),
          };
        },
        ...(plan.brain
          ? {
              brainContext: () =>
                brainContext(
                  plan.brain!,
                  taskId,
                  plan.taskFilePath,
                  !!task.botBuild,
                ),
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
      failures.set(taskId, message);
      report(false, null);
      tel.exception(e, { source: 'setup' });
      broadcast('notice', {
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
      running.delete(taskId);
      if (!ends.has(taskId)) ends.set(taskId, Date.now());
    }
    for (const look of waiting) look();
    if (finishedEvent) broadcast('setup', finishedEvent);
  };

  const startSetupInBackground = (
    taskId: string,
    finished?: SetupStepDef[],
  ) => {
    running.add(taskId);
    // A new setup opens a Setup tab of its own, or none; a retry may go on after the step that opened it.
    if (!finished) setupTabs.set(taskId, null);
    const stop = new AbortController();
    const over = runSetup(taskId, stop.signal, finished).finally(() => {
      if (runs.get(taskId)?.stop === stop) runs.delete(taskId);
    });
    runs.set(taskId, { stop, over });
  };

  /** Runs a failed setup again from the first step that is not done. */
  const retry = async (taskId: string): Promise<void> => {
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
    // From here on, so the failure of the setup before is not taken for this one's.
    running.add(taskId);
    try {
      await patchTask(taskId, { status: 'setting-up' });
    } catch (e) {
      running.delete(taskId);
      release(taskId);
      throw e;
    }
    startSetupInBackground(taskId, finished);
    tel.event('setup.retried');
  };

  /** Why the task's setup failed, in one sentence. */
  const setupFailure = (taskId: string): string => {
    const thrown = failures.get(taskId);
    if (thrown) return `The setup failed: ${thrown}`;
    const state = setupStates.get(taskId);
    const step = state?.steps[state.failedStep ?? -1];
    return step
      ? `The setup failed at "${step.def.label}"${step.detail ? `: ${step.detail}` : ''}`
      : 'The setup was cut off before it was done.';
  };

  /** The Setup tab of the task's home; undefined when its setup had nothing to run. */
  const setupTabOf = (task: Task): string | undefined => {
    const opened = setupTabs.get(task.id);
    if (opened !== undefined) return opened ?? undefined;
    // Set up before Shellie was started again.
    return task.terminals.find(
      (d) => d.setupCommands && d.label === SETUP_TAB && !d.workspaceId,
    )?.id;
  };

  /** How the setup ended as far as can be seen now; undefined while it, or a command of it, still runs. */
  const setupOutcome = (taskId: string): SetupOutcome | undefined => {
    const task = store.state.tasks.find((t) => t.id === taskId);
    if (!task) return failed('The task was removed.');
    if (running.has(taskId)) return undefined;
    // First: when the end of a setup cannot be stored, the task still reads as setting up.
    if (task.status === 'setup-failed' || failures.has(taskId))
      // Nothing is known of a setup that a quit ended: this Shellie never ran one for the task.
      return failures.has(taskId) || setupStates.has(taskId)
        ? failed(setupFailure(taskId))
        : cutOff(setupFailure(taskId));
    if (task.status === 'done') return failed('The task was finished.');
    if (task.status !== 'ready') return undefined;
    // Its own commands did not run, whatever else did.
    if (homeWaits.get(taskId) ?? homeWaited(task))
      return failed(setupWaitOf(repos.find(task.repoId!)?.name ?? 'This task'));
    const tab = setupTabOf(task);
    if (!tab) return { ok: true };
    if (!task.terminals.some((d) => d.id === tab))
      return failed(
        'The Setup tab was closed, so it is not known whether its commands worked.',
      );
    const code = terminals.exitCode(tab);
    if (code === null) return undefined;
    if (code === 0) return { ok: true };
    return failed(
      code < 0
        ? 'The setup commands ended, but it is not known whether they worked.'
        : `The setup commands failed with exit code ${code}.`,
    );
  };

  /**
   * Waits until the task's setup has ended with its commands, which run in the Setup tab after the task is ready:
   * `ok` when they ended with 0 or there were none. Ends early when the task or the tab goes, or `signal` aborts.
   */
  const setupDone = (
    taskId: string,
    signal: AbortSignal,
  ): Promise<SetupOutcome> =>
    new Promise((resolve) => {
      const STOPPED = 'The Setup tab was stopped before its commands ended.';
      const isTab = (id: string) => {
        const task = store.state.tasks.find((t) => t.id === taskId);
        return task !== undefined && setupTabOf(task) === id;
      };
      const end = (outcome: SetupOutcome) => {
        waiting.delete(look);
        stopListening();
        terminals.off('exit', onExit);
        signal.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      const look = (stoppedTab?: string) => {
        const outcome =
          stoppedTab !== undefined && isTab(stoppedTab)
            ? failed(STOPPED)
            : setupOutcome(taskId);
        if (outcome) end(outcome);
      };
      const onExit = (id: string) => {
        if (isTab(id)) look();
      };
      const onAbort = () => end(failed('Waiting for the setup was stopped.'));
      const stopListening = ops.onChanged(() => look());
      waiting.add(look);
      terminals.on('exit', onExit);
      signal.addEventListener('abort', onAbort);
      if (signal.aborted) return onAbort();
      const task = store.state.tasks.find((t) => t.id === taskId);
      const tab = task && setupTabOf(task);
      // A tab that is listed but not known here ended with an earlier Shellie: no exit will come. Only asked now, as
      // a Restart takes the tab away for a moment.
      if (
        task?.status === 'ready' &&
        !running.has(taskId) &&
        tab &&
        !terminals.has(tab)
      )
        end(cutOff(STOPPED));
      else look();
    });

  /**
   * Starts the work item of a task made with `startItem: 'after'`, as the setup of a person's task does, and brings
   * its state in `task.md` up to date. An item that was closed, started or taken by somebody else since is left alone,
   * and that is the reason given, with `taken`. `ok` too when there is no item, the start settings ask for nothing, or
   * an earlier call started it. `assignee`: who had the item when it was agreed to work on it all the same.
   */
  const startItem = async (
    taskId: string,
    o: { assignee?: string | null } = {},
  ): Promise<StartOutcome> => {
    try {
      const task = taskById(taskId);
      if (task.repoId === null || !startsItem(task, repos.get(task.repoId)))
        return { ok: true };
      const { state } = await startWorkItem(task, {
        unlessTaken: true,
        ...o,
      });
      await writeItemState(task, state).catch((e: unknown) =>
        // The item is started: a brief with its old state is no reason to say it is not.
        console.warn('[setup] state not written to task.md', errorMessage(e)),
      );
      return { ok: true };
    } catch (e) {
      if (e instanceof ItemTaken) return { ...failed(e.message), taken: true };
      return failed(errorMessage(e));
    }
  };

  const writeItemState = async (task: Task, state: string): Promise<void> => {
    const file = taskFileOf(task);
    const old = await fs.readFile(file, 'utf8');
    const next = withStateLine(old, state, task.agreed);
    if (next !== old) await fs.writeFile(file, next, 'utf8');
  };

  /**
   * The task that was made for this build, also when Shellie stopped before the build knew. It is stored in one write,
   * so one that is there was made.
   */
  const taskOfBuild = (buildId: string): Task | null =>
    store.state.tasks.find((t) => t.botBuild === buildId) ?? null;

  /** The task's setup state as its page shows it. */
  const stateOf = (taskId: string): SetupState | null =>
    setupStates.get(taskId) ?? null;

  /** A task that is gone: nothing about its setup is kept. */
  const forget = (taskId: string) => {
    setupStates.delete(taskId);
    failures.delete(taskId);
    const tab = setupTabs.get(taskId);
    if (tab) stopped.delete(tab);
    setupTabs.delete(taskId);
    homeWaits.delete(taskId);
    ends.delete(taskId);
  };

  /**
   * When the task's setup was over, the commands of its Setup tab included. Null when that is not known: it still runs,
   * the tab is gone, its commands ran once more, or it was set up before Shellie was started again.
   */
  const endedAt = (taskId: string): number | null => {
    const end = ends.get(taskId);
    if (end === undefined || running.has(taskId)) return null;
    const tab = setupTabs.get(taskId);
    if (!tab) return end;
    if (isStopped(tab)) return Math.max(end, stopped.get(tab) ?? end);
    const at = terminals.exitedAt(tab);
    // Opened during that setup, unless it was started again since.
    if (at === null || at - terminals.runMs(tab) > end) return null;
    return Math.max(end, at);
  };

  /** Whether this Shellie stopped the Setup tab with this id and saw it end. */
  const isStopped = (terminalId: string): boolean =>
    stopped.has(terminalId) && !terminals.has(terminalId);

  /** Follows the setup of a task until the function it gives is called. */
  const watchSetup = (taskId: string, w: SetupWatch): (() => void) => {
    const tab = () => {
      const task = store.state.tasks.find((t) => t.id === taskId);
      const id = task && setupTabOf(task);
      return id ? task.terminals.find((t) => t.id === id) : undefined;
    };
    const onData = (id: string, text: string) => {
      const opened = setupTabs.get(taskId);
      if (id === (opened === undefined ? tab()?.id : opened)) w.print(text);
    };
    const all = watches.get(taskId) ?? new Set();
    watches.set(taskId, all.add(w));
    const now = setupStates
      .get(taskId)
      ?.steps.find((s) => s.status === 'running');
    if (now) w.step({ def: now.def, status: 'running' });
    const there = tab();
    if (there) {
      w.tab(there.id, there.setupCommands ?? []);
      const printed = terminals.buffer(there.id);
      if (printed) w.print(printed);
    }
    terminals.on('data', onData);
    return () => {
      terminals.off('data', onData);
      all.delete(w);
      if (all.size === 0 && watches.get(taskId) === all) watches.delete(taskId);
    };
  };

  /**
   * Ends the task's setup, with its commands, as they end when the task is removed. The task stays, set up in part,
   * and so do the tabs a person has open in it.
   */
  const stopSetup = async (taskId: string): Promise<void> => {
    const run = runs.get(taskId);
    if (run) {
      run.stop.abort();
      await withTimeout(run.over, STOP_WAIT_MS, () => undefined);
    }
    const task = store.state.tasks.find((t) => t.id === taskId);
    const tab = task && setupTabOf(task);
    if (!tab || terminals.exitCode(tab) !== null) return;
    if (await terminals.end(tab)) stopped.set(tab, Date.now());
    tabStopped(tab);
  };

  /** Tells `setupDone` that a tab was stopped, which gives no exit. */
  const tabStopped = (terminalId: string) => {
    for (const look of waiting) look(terminalId);
  };

  return {
    ...createNewTasks({ ...deps, startSetup: startSetupInBackground }),
    restoredTerminals,
    homeWaited,
    setupWaited: plans.setupWaited,
    projectReads: plans.projectReads,
    writeBrief: plans.writeBrief,
    start: startSetupInBackground,
    retry,
    setupDone,
    watchSetup,
    stopSetup,
    startItem,
    startsItem,
    startWorkItem,
    taskOfBuild,
    endReopen,
    stateOf,
    endedAt,
    forget,
    tabStopped,
    isStopped,
  };
}

export type TaskSetup = ReturnType<typeof createTaskSetup>;
