import { readFileSync, rmSync } from 'node:fs';
import type { AppSettings } from '../../shared/usage';
import { TerminalHostClient } from './client';
import type { hostFiles } from './endpoint';
import type { HostTerminal } from './protocol';

type HostFiles = ReturnType<typeof hostFiles>;
type TerminalsOnQuit = AppSettings['terminalsOnQuit'];

/**
 * What a quit does with the running terminals: an update restart keeps them (Shellie comes back at once), a quit with
 * none running has nothing to ask, otherwise the setting decides.
 */
export function quitAction(o: {
  setting: TerminalsOnQuit;
  running: number;
  updateRestart: boolean;
}): TerminalsOnQuit {
  if (o.updateRestart) return 'keep';
  if (o.running === 0) return 'stop';
  return o.setting;
}

/** The quit question's text for `n` running terminals. */
export function quitQuestion(n: number) {
  return {
    message: `Keep ${n} terminal${n === 1 ? '' : 's'} running in the background?`,
    detail:
      'They keep running after Shellie quits, and Shellie picks them up when it starts again.',
    buttons: ['Keep running', 'Stop them'],
    checkboxLabel: "Don't ask again",
  };
}

/** The window the quit question is parented to: one the user can see, else none (a sheet on a hidden window is lost). */
export function questionParent<
  W extends {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isMinimized(): boolean;
  },
>(w: W | null): W | null {
  return w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() ? w : null;
}

/**
 * The quit's decision about the running terminals, for `before-quit`: decided once (asked once, even when a second
 * quit comes during the question), and the terminals ended once.
 */
export function createQuitFlow(o: {
  /** What the setting and the running terminals say now. */
  decide(): { action: TerminalsOnQuit; running: number };
  ask(running: number): Promise<'keep' | 'stop'>;
  endTerminals(decision: 'keep' | 'stop'): Promise<unknown> | null;
  /** Quits again once the question is answered. */
  quit(): void;
}) {
  let decision: 'keep' | 'stop' | null = null;
  let asking = false;
  let ended = false;
  let ending: Promise<unknown> | null = null;
  return {
    /** False while the quit must wait (the caller prevents it): the question is showing. */
    beforeQuit(): boolean {
      if (decision) return true;
      if (asking) return false;
      const { action, running } = o.decide();
      if (action !== 'ask') {
        decision = action;
        return true;
      }
      asking = true;
      void o
        .ask(running)
        .catch(() => 'keep' as const)
        .then((choice) => {
          decision = choice;
          asking = false;
          o.quit();
        });
      return false;
    },
    /** Ends the terminals as decided, the first time only; what the quit waits for. */
    end(): Promise<unknown> | null {
      if (!ended) {
        ended = true;
        ending = o.endTerminals(decision ?? 'stop');
      }
      return ending;
    },
  };
}

/**
 * After "Stop them": tells the host to exit when nothing it holds still runs (every terminal main held was killed;
 * one the reattach did not adopt keeps it). Never starts a host. True when the shutdown was sent.
 */
export async function stopHostWhenIdle(client: {
  connect(): Promise<HostTerminal[] | null>;
  shutdown(): Promise<void>;
}): Promise<boolean> {
  const terminals = await client.connect();
  if (!terminals || terminals.some((t) => !t.exited)) return false;
  await client.shutdown();
  return true;
}

/** Whether a process runs (one of another user still counts). */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The host's pid from its pid file (first line); null when there is none. */
function hostPid(file: string): number | null {
  try {
    const pid = Number(readFileSync(file, 'utf8').split('\n')[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** `p`, or nothing once `ms` passed. */
async function within(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    p.then(() => undefined),
    new Promise<void>((r) => (timer = setTimeout(r, ms))),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Windows uninstall: tells a running host to stop its terminals and exit, waits for it to be gone (its program files
 * are locked while it runs), then removes the host's folder. All within `budgetMs`; never throws.
 */
export async function stopHostForUninstall(o: {
  files: HostFiles;
  budgetMs?: number;
  alive?: (pid: number) => boolean;
}): Promise<void> {
  const deadline = Date.now() + (o.budgetMs ?? 3000);
  const left = () => Math.max(0, deadline - Date.now());
  const alive = o.alive ?? processAlive;
  // Read first: the host removes the file as it exits.
  const pid = hostPid(o.files.pid);
  const client = new TerminalHostClient({
    files: o.files,
    // Never start a host to stop it.
    launch: () => Promise.reject(new Error('Not launched on uninstall')),
    connectTimeoutMs: Math.min(1000, left()),
  });
  let answered = false;
  try {
    await within(
      client.connect().then((terminals) => (answered = terminals !== null)),
      Math.min(1000, left()),
    );
    if (answered) {
      const closed = client.closed();
      await within(client.shutdown(), left());
      await within(closed, left());
    }
  } catch {
    // The folder goes either way.
  } finally {
    client.detach();
  }
  // Its connection closes as it exits; the process itself can take a moment longer to end.
  if (answered && pid !== null)
    while (left() > 0 && alive(pid))
      await new Promise((r) => setTimeout(r, 50));
  try {
    rmSync(o.files.dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {
    // A file still held stays; the uninstaller removes the rest.
  }
}
