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
  type SetupWay,
} from '../../shared/setup';
import type { TerminalDef } from '../../shared/types';
import type { Platform } from '../platform/Platform';
import type { ProbeRunner } from '../services/agentDetector';
import type { TerminalManager } from '../services/TerminalManager';
import { fakeFixes, type SetupFake } from './fake';
import { fixesFor, type Installers } from './recipes';

export { SETUP_OWNER_ID, SETUP_TERMINAL_ID };

/**
 * The setup terminal: never adopted after a restart, never counted with a task's terminals or flagged for attention,
 * never handed to the terminal host at quit.
 */
export const isSetupTerminal = (terminalId: string): boolean =>
  terminalId === SETUP_TERMINAL_ID;

const SETUP_TERMINAL: TerminalDef = {
  id: SETUP_TERMINAL_ID,
  kind: 'run',
  label: 'Setup',
};

const INSTALLER_TIMEOUT_MS = 5000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SetupStep = { checkId: SetupCheckId; wayId: string };

export type SetupFixesDeps = {
  platform: Platform;
  run: ProbeRunner;
  terminals: Pick<
    TerminalManager,
    'spawn' | 'kill' | 'has' | 'print' | 'pid' | 'isRunning'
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
  /** Windows: reads the PATH again after an install (`refreshPath`). */
  refreshPath: () => Promise<unknown>;
  fake: SetupFake | null;
  now: () => number;
  onState: (s: SetupFixState) => void;
  event: (
    name: 'setup.fix',
    props: {
      check: 'git' | 'node' | 'agent' | 'sign-in' | 'identity';
      way: string;
      outcome: SetupFixOutcome;
      seconds: number;
    },
  ) => void;
};

/** The Node check's major version is 22 or later ("Node 22.1.0, npm 10.0.0"). */
const node22 = (r: SetupReport): boolean => {
  const detail = r.checks.find((c) => c.id === 'node')?.detail ?? '';
  const major = /^Node v?(\d+)\./.exec(detail)?.[1];
  return major !== undefined && Number(major) >= 22;
};

const telemetryCheck = (fix: SetupFix) =>
  fix.kind === 'sign-in'
    ? ('sign-in' as const)
    : fix.checkId === 'git' || fix.checkId === 'node'
      ? fix.checkId
      : ('agent' as const);

export function createSetupFixes(d: SetupFixesDeps) {
  /** The running step waits on this: the exit code, or a stop. */
  let settle: ((r: number | 'cancelled') => void) | null = null;
  let active: { cancelled: boolean } | null = null;
  /** The current run, or the last one's end until cleared (`fixStatus`). */
  let status: SetupFixStatus | null = null;
  /** Tells the window, and keeps it for a page opened later. */
  const emit = (st: SetupFixState) => {
    if (status) status = { ...status, ...st };
    d.onState(st);
  };

  d.terminals.on('exit', (id, code) => {
    if (isSetupTerminal(id)) settle?.(code);
  });

  const report = async () => d.check.cached() ?? (await d.check.check());

  const installers = async (r: SetupReport): Promise<Installers> => {
    const present = async (cmd: Parameters<ProbeRunner>[0]) => {
      try {
        return (await d.run(cmd, INSTALLER_TIMEOUT_MS)).code === 0;
      } catch {
        return false;
      }
    };
    const probe = d.platform.installersProbe();
    const [winget, brew, npm] = await Promise.all([
      present(probe.winget),
      present(probe.brew),
      present(probe.npm),
    ]);
    return { winget, brew, npm, node22: node22(r) };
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
      await d.refreshPath().catch(() => undefined);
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
    let last: SetupFixState = {
      running: false,
      step: 0,
      total,
      checkId: null,
      outcome: 'ok',
      commandLine: null,
    };
    try {
      for (const [i, step] of steps.entries()) {
        if (state.cancelled) {
          last = { ...last, outcome: 'cancelled' };
          break;
        }
        const r = await report();
        // Fixed meanwhile, or by an earlier step: nothing to run.
        if (r.checks.find((c) => c.id === step.checkId)?.state === 'ok') {
          last = { ...last, step: i + 1, outcome: 'ok' };
          continue;
        }
        const at = { step: i + 1, total, checkId: step.checkId };
        const found = await find(step);
        if (!found) {
          last = {
            running: false,
            ...at,
            outcome: 'failed',
            commandLine: null,
          };
          break;
        }
        const commandLine = found.way.commandLine;
        emit({ running: true, ...at, outcome: null, commandLine });
        const outcome = await runStep(step, found, state, started);
        last = { running: false, ...at, outcome, commandLine };
        if (outcome !== 'ok') break;
        if (i < total - 1) emit({ ...last, running: true });
      }
    } catch (e) {
      console.error('[setup] a fix failed', e);
      last = { ...last, outcome: 'failed' };
    }
    emit({ ...last, running: false });
  };

  return {
    fixes,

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
        steps: steps.map(({ checkId, wayId }) => ({ checkId, wayId })),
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

    /** Stops a run: the step's process tree is killed and the run reports cancelled. */
    async stop(): Promise<void> {
      if (!active) return;
      active.cancelled = true;
      // Between steps the last process has exited: its pid may belong to another process by now (Windows' taskkill
      // /T would end that one's tree).
      const pid = d.terminals.isRunning(SETUP_TERMINAL_ID)
        ? d.terminals.pid(SETUP_TERMINAL_ID)
        : undefined;
      await new Promise<void>((done) =>
        d.platform.killTree(
          pid,
          () => void d.terminals.kill(SETUP_TERMINAL_ID),
          done,
        ),
      );
      settle?.('cancelled');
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
