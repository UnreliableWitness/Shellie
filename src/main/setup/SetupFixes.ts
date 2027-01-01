import {
  isProblem,
  SETUP_OWNER_ID,
  SETUP_TERMINAL_ID,
  type SetupCheckId,
  type SetupFix,
  type SetupFixOutcome,
  type SetupFixState,
  type SetupFixStatus,
  type SetupReport,
  type SetupState,
  type SetupStep,
  type SetupWay,
} from '../../shared/setup';
import { isAgentKind } from '../../shared/agents';
import type { TerminalDef } from '../../shared/types';
import type { Platform } from '../platform/Platform';
import { signInWay } from '../platform/setupWays';
import type { ProbeRunner } from '../services/agentDetector';
import type { TerminalManager } from '../services/TerminalManager';
import { fakeFixes, type SetupFake } from './fake';
import { attempt, nodeMajor } from './probes';
import { fixesFor, type Installers } from './recipes';

export { SETUP_OWNER_ID, SETUP_TERMINAL_ID };

/** The setup terminal: not counted with the running terminals at quit, and killed instead of kept running. */
export const isSetupTerminal = (terminalId: string): boolean =>
  terminalId === SETUP_TERMINAL_ID;

const SETUP_TERMINAL: TerminalDef = {
  id: SETUP_TERMINAL_ID,
  kind: 'run',
  label: 'Setup',
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SetupFixesDeps = {
  platform: Platform;
  run: ProbeRunner;
  terminals: Pick<
    TerminalManager,
    'spawn' | 'kill' | 'has' | 'print' | 'killTree'
  > & {
    on(event: 'exit', listener: (id: string, code: number) => void): unknown;
  };
  check: {
    check(force?: boolean): Promise<SetupReport>;
    cached(): SetupReport | null;
    recheck(id: SetupCheckId): Promise<SetupReport>;
    assume(id: SetupCheckId, state: SetupState): SetupReport;
  };
  /** Where fixes run: the home folder. */
  home: string;
  /** Runs git with these arguments (argv, never a shell line). */
  git: (args: string[]) => Promise<unknown>;
  /** Reads the PATH again after an install (`refreshPath`, `addShellPath`). */
  refreshPath: () => Promise<unknown>;
  fake: SetupFake | null;
  now: () => number;
  onState: (s: SetupFixState) => void;
  event: (
    name: 'setup.fix',
    props: {
      check: 'git' | 'node' | 'az' | 'agent' | 'sign-in' | 'identity';
      way: string;
      outcome: SetupFixOutcome;
      seconds: number;
    },
  ) => void;
};

const telemetryCheck = (fix: SetupFix) =>
  fix.kind === 'sign-in'
    ? ('sign-in' as const)
    : fix.checkId === 'git' || fix.checkId === 'node' || fix.checkId === 'az'
      ? fix.checkId
      : ('agent' as const);

export function createSetupFixes(d: SetupFixesDeps) {
  /** The running step waits on this: the exit code, or a stop. */
  let settle: ((r: number | 'cancelled') => void) | null = null;
  let active: { cancelled: boolean } | null = null;
  /** The current run, or the last one's end until cleared (`fixStatus`). */
  let status: SetupFixStatus | null = null;
  /** Changes the run's status without telling the window yet. */
  const set = (patch: Partial<SetupFixState>) => {
    if (status) status = { ...status, ...patch };
  };
  /** Changes the run's status and tells the window (a page opened later reads it with `status`). */
  const emit = (patch: Partial<SetupFixState>) => {
    set(patch);
    if (!status) return;
    const { steps: _steps, ...state } = status;
    d.onState(state);
  };

  d.terminals.on('exit', (id, code) => {
    if (isSetupTerminal(id)) settle?.(code);
  });

  const report = async () => d.check.cached() ?? (await d.check.check());

  /** The installers found here, kept until an install ends or a forced check runs (`forgetInstallers`). */
  let probed: Promise<{
    found: Omit<Installers, 'node22'>;
    unsure: boolean;
  }> | null = null;
  const probeInstallers = async () => {
    // A probe that could not run (timed out on a busy first launch, or would not start) says nothing sure.
    let unsure = false;
    const present = async (name: 'winget' | 'brew' | 'npm') => {
      if (!d.platform.installers.includes(name)) return false;
      const r = await attempt(d, d.platform.toolCommand(name, ['--version']));
      if (r === null) unsure = true;
      return r?.code === 0;
    };
    const [winget, brew, npm] = await Promise.all([
      present('winget'),
      present('brew'),
      present('npm'),
    ]);
    return { found: { winget, brew, npm }, unsure };
  };
  const forgetInstallers = () => {
    probed = null;
  };

  const installers = async (r: SetupReport): Promise<Installers> => {
    const mine = (probed ??= probeInstallers());
    const { found, unsure } = await mine;
    // Not kept when unsure: the next read looks again, so a slow first look does not hide the install ways for good.
    if (unsure && probed === mine) probed = null;
    const node = r.checks.find((c) => c.id === 'node')?.detail ?? null;
    return { ...found, node22: (nodeMajor(node) ?? 0) >= 22 };
  };

  /** What can be fixed here now, with the stand-ins in fake mode. */
  const fixes = async (): Promise<SetupFix[]> => {
    const r = await report();
    const list = fixesFor(r, await installers(r), d.platform);
    return d.fake ? fakeFixes(list, d.fake) : list;
  };

  /** The fix and way for a step, looked up when it starts (an install can make a sign-in the line's fix). */
  const find = async (
    step: SetupStep,
  ): Promise<{ fix: SetupFix; way: SetupWay } | null> => {
    if (step.again && isAgentKind(step.checkId)) {
      const way = signInWay(step.checkId);
      return step.wayId === way.id
        ? {
            fix: {
              checkId: step.checkId,
              kind: 'sign-in',
              ways: [way],
              manualUrl: null,
            },
            way,
          }
        : null;
    }
    const fix = (await fixes()).find((f) => f.checkId === step.checkId);
    const way = fix?.ways.find((w) => w.id === step.wayId);
    return fix && way ? { fix, way } : null;
  };

  /** Runs one step's way to its end. `started` is called once the process started (or could not). */
  const runStep = async (
    step: SetupStep,
    { fix, way }: { fix: SetupFix; way: SetupWay },
    state: { cancelled: boolean },
    started: () => void,
  ): Promise<SetupFixOutcome> => {
    const t0 = d.now();
    // A fresh process in the same terminal id: the previous step's is replaced.
    if (d.terminals.has(SETUP_TERMINAL_ID))
      await d.terminals.kill(SETUP_TERMINAL_ID);
    if (state.cancelled) return 'cancelled';
    const ended = new Promise<number | 'cancelled'>((r) => {
      settle = r;
    });
    const cmd = d.platform.runCommand(way.commandLine);
    try {
      const spawned = d.terminals.spawn({
        id: SETUP_TERMINAL_ID,
        taskId: SETUP_OWNER_ID,
        cwd: d.home,
        command: cmd.command,
        args: cmd.args,
        ...(cmd.env ? { env: cmd.env } : {}),
      });
      // Before the host can answer, so it comes before the program's own output.
      d.terminals.print(SETUP_TERMINAL_ID, `$ ${way.commandLine}\r\n`);
      await spawned;
    } catch (e) {
      console.error('[setup] could not start a fix', e);
      settle = null;
      started();
      return 'failed';
    }
    started();
    const code = await ended;
    settle = null;
    let outcome: SetupFixOutcome;
    // A stop can let the process's own exit (non-zero, Windows' taskkill) arrive before the stop settles the step.
    if (code === 'cancelled' || state.cancelled) outcome = 'cancelled';
    else {
      // Only an install can change the PATH.
      if (fix.kind === 'install') await d.refreshPath().catch(() => undefined);
      // A stand-in installs nothing: its exit 0 stands for a fixed line.
      const after =
        d.fake && code === 0
          ? d.check.assume(step.checkId, 'ok')
          : await d.check.recheck(step.checkId);
      const s = after.checks.find((c) => c.id === step.checkId)?.state;
      // Unknown is not a problem: Copilot has no status command, so a sign-in can end unknown. A fresh agent install
      // reads signed out (Claude Code): it was found, and its sign-in is the line's next fix.
      const fixed =
        s !== undefined &&
        (!isProblem(s) || (fix.kind === 'install' && s === 'signed-out'));
      // A fixed line is ok whatever the exit code (winget exits non-zero for "already installed" when only the PATH
      // was stale). A hands-off way's exit 0 only means its installer's window opened.
      if (fixed) outcome = 'ok';
      else if (code !== 0) outcome = 'failed';
      else outcome = way.handsOff ? 'handed-off' : 'not-found';
    }
    d.event('setup.fix', {
      check: telemetryCheck(fix),
      way: way.id,
      outcome,
      seconds: Math.round((d.now() - t0) / 1000),
    });
    return outcome;
  };

  const runAll = async (
    steps: SetupStep[],
    state: { cancelled: boolean },
    started: () => void,
  ) => {
    const total = steps.length;
    try {
      for (const [i, step] of steps.entries()) {
        if (state.cancelled) {
          set({ outcome: 'cancelled' });
          break;
        }
        const r = await report();
        // Fixed meanwhile, or by an earlier step: nothing to run.
        if (
          !step.again &&
          r.checks.find((c) => c.id === step.checkId)?.state === 'ok'
        ) {
          set({ step: i + 1, outcome: 'ok' });
          continue;
        }
        const at = { step: i + 1, checkId: step.checkId };
        const found = await find(step);
        if (!found) {
          set({ ...at, outcome: 'failed', commandLine: null });
          break;
        }
        const commandLine = found.way.commandLine;
        emit({ running: true, ...at, outcome: null, commandLine });
        let outcome: Awaited<ReturnType<typeof runStep>>;
        try {
          outcome = await runStep(step, found, state, started);
        } finally {
          // What an install put there may have brought an installer with it, also when the step broke after it ran.
          if (found.fix.kind === 'install') forgetInstallers();
        }
        if (outcome !== 'ok' || i === total - 1) {
          set({ outcome });
          break;
        }
        emit({ outcome });
      }
    } catch (e) {
      console.error('[setup] a fix failed', e);
      set({ outcome: 'failed' });
    }
    emit({ running: false });
  };

  /** Stops a run: the step's process tree is killed and the run reports cancelled. */
  const stop = async (): Promise<void> => {
    if (!active) return;
    active.cancelled = true;
    await new Promise<void>((done) =>
      d.terminals.killTree(SETUP_TERMINAL_ID, done),
    );
    settle?.('cancelled');
  };

  return {
    fixes,
    stop,
    forgetInstallers,

    /** Runs the steps in order in the setup terminal; resolves once the first one started. */
    async run(steps: SetupStep[]): Promise<TerminalDef> {
      // Checked before the run is marked active: malformed steps from the window must not leave it stuck.
      const valid =
        Array.isArray(steps) &&
        steps.length > 0 &&
        steps.every(
          (x: unknown) =>
            typeof x === 'object' &&
            x !== null &&
            typeof (x as SetupStep).checkId === 'string' &&
            typeof (x as SetupStep).wayId === 'string',
        );
      if (!valid) throw new Error('Nothing to run');
      if (active) throw new Error('A setup step is already running');
      const state = { cancelled: false };
      active = state;
      status = {
        running: true,
        step: 0,
        total: steps.length,
        checkId: null,
        outcome: null,
        steps: steps.map(({ checkId, wayId, again }) => ({
          checkId,
          wayId,
          ...(again === true ? { again } : {}),
        })),
        commandLine: null,
      };
      let started = () => {};
      const first = new Promise<void>((r) => {
        started = r;
      });
      void runAll(steps, state, started).finally(() => {
        active = null;
        started();
      });
      await first;
      return SETUP_TERMINAL;
    },

    /** The current run, or the last one's end until `clear` or a new run. */
    status: (): SetupFixStatus | null => status,

    /** Forgets a finished run's end (the panel was closed); a running one stays. */
    clear(): void {
      if (!active) status = null;
    },

    /**
     * A kill or stop of a terminal (`terminals:kill`, `terminals:stop`): false when it is not the setup terminal.
     * The setup terminal's stops the running fix, or with none running forgets the finished terminal.
     */
    async kill(id: string): Promise<boolean> {
      if (!isSetupTerminal(id)) return false;
      if (active) await stop();
      else await d.terminals.kill(SETUP_TERMINAL_ID);
      return true;
    },

    /** Saves the name and email as git's global identity, then probes the line again. */
    async identity(name: string, email: string): Promise<SetupReport> {
      const n = name.trim();
      const e = email.trim();
      if (n === '') throw new Error('Enter your name.');
      if (!EMAIL.test(e))
        throw new Error('Enter an email address like name@example.com.');
      const t0 = d.now();
      const event = (outcome: SetupFixOutcome) =>
        d.event('setup.fix', {
          check: 'identity',
          way: 'form',
          outcome,
          seconds: Math.round((d.now() - t0) / 1000),
        });
      try {
        await d.git(['config', '--global', 'user.name', n]);
        await d.git(['config', '--global', 'user.email', e]);
      } catch (err) {
        event('failed');
        throw err;
      }
      const r = await d.check.recheck('git-identity');
      const s = r.checks.find((c) => c.id === 'git-identity')?.state;
      event(s === 'ok' ? 'ok' : 'not-found');
      return r;
    },
  };
}
