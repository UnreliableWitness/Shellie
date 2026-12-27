import { EventEmitter } from 'node:events';
import type { ColorScheme } from '../../shared/theme';
import { sleep, withTimeout } from '../async';
import { processAlive } from '../terminalHost/pidFile';
import { killGroup, killTree, ownGroupSpawn } from '../platform';
import type { Platform } from '../platform/Platform';
import type {
  PtyListeners,
  PtyProcess,
  TerminalHost,
} from '../terminalHost/client';
import type { HostTerminal, TerminalMeta } from '../terminalHost/protocol';

/** Defined with the terminal host's protocol, which keeps it to restore the terminal after a restart. */
export type SpawnOptions = TerminalMeta;

/**
 * Rewrites a filtered tab's output before it is kept or shown (main: leak watch masks stored values). `carry` is
 * what the last call held back; the returned carry is held until the next chunk, or `final` after a short wait.
 */
export type OutputFilter = (
  o: { id: string; taskId: string },
  data: string,
  carry: string,
  final: boolean,
) => { text: string; carry: string };

type Entry = {
  options: SpawnOptions;
  proc: PtyProcess;
  exited: boolean;
  /** The terminal host went away while it ran: it counts as exited, but its process may be there still. */
  lost: boolean;
  /** The process id the host listed, for one that was taken over from an earlier Shellie. */
  listedPid?: number;
  buffer: string;
  /** The program turned on colour scheme reports (DEC private mode 2031), so a scheme change is pushed to it. */
  schemeReports: boolean;
  /** The last characters of the output, so a mode switch split over two chunks is still seen. */
  tail: string;
  /** Resolves when the process exits, also after the entry was replaced or forgotten. */
  exit: Promise<void>;
  startedAt: number;
  exitedAt?: number;
  /** How it exited (UNKNOWN_EXIT when the code was not known), for a view mounted after the exit (#288). */
  exitCode?: number;
  /** Output the filter held back (the start of what could be a value split over two chunks). */
  carry: string;
  flushTimer?: NodeJS.Timeout;
};

const BUFFER_LIMIT = 200_000;
/** Longer than any `CSI ? … 2031 h` a program sends, so a split one is caught on the next chunk. */
const TAIL = 64;
/** DEC private mode set (h) or reset (l) with 2031 among its parameters. */
// eslint-disable-next-line no-control-regex -- matching the escape character is the point
const MODE_2031 = /\x1b\[\?(?:\d+;)*2031(?:;\d+)*([hl])/g;

/**
 * Whether colour scheme reports (mode 2031, Contour's dark/light notifications, used by Claude Code) are on after
 * `text`, given whether they were on before: the last set or reset in it wins.
 */
export function schemeReportsAfter(on: boolean, text: string): boolean {
  let last: string | undefined;
  for (const m of text.matchAll(MODE_2031)) last = m[1];
  return last === undefined ? on : last === 'h';
}

/** The report of a scheme change: CSI ? 997 ; 1 n for dark, 2 for light. */
export const schemeReport = (s: ColorScheme): string =>
  `\x1b[?997;${s === 'dark' ? 1 : 2}n`;
/**
 * How long kill waits for the exit before giving up (a process that ignores the kill must not block Finish). Longer
 * than a terminal host of v1.225 and v1.226 waits for an exit code (3 s), which it does for a killed one too.
 */
const KILL_WAIT_MS = 5000;
/** How often the process of a terminal that was lost with its host is looked at. */
const LOOK_MS = 100;
/** How long a held-back tail waits for the next chunk before it is shown anyway. */
const FLUSH_MS = 50;

/** The exit code reported when the pty closed before the code was known (node-pty with conpty.dll). */
export const UNKNOWN_EXIT = -1;

export const normaliseExitCode = (code: unknown): number =>
  typeof code === 'number' && Number.isFinite(code) ? code : UNKNOWN_EXIT;

/** One pty per terminal id. Exited terminals stay known (for restart and buffer) until killed. */
/**
 * The process environment with `over` on top. Windows reads names regardless of case, so there an `over` name
 * replaces the inherited one in any case (`Path` for `PATH`, `DB` for `Db`): two spellings in one environment block
 * would leave which value a program sees to the order of the block.
 */
export function mergeEnv(
  base: Record<string, string | undefined>,
  over: Record<string, string>,
  ignoreCase: boolean,
): Record<string, string> {
  const env: Record<string, string> = {};
  const lower = new Set(
    ignoreCase ? Object.keys(over).map((k) => k.toLowerCase()) : [],
  );
  for (const [k, v] of Object.entries(base))
    if (v !== undefined && !(ignoreCase && lower.has(k.toLowerCase())))
      env[k] = v;
  return Object.assign(env, over);
}

export class TerminalManager extends EventEmitter<{
  data: [id: string, data: string];
  exit: [id: string, exitCode: number];
  /** Its process makes way for a new one; no `exit` is said for the old. */
  restart: [id: string];
}> {
  private readonly entries = new Map<string, Entry>();
  /** Terminals that were closed and whose process was not seen to exit, one that was lost with its host included. */
  private readonly leaving = new Set<Entry>();
  /** The last size the view gave each terminal, kept over kill so a respawn starts at it, not 120x30 (#162). */
  private readonly sizes = new Map<
    string,
    { taskId: string; cols: number; rows: number }
  >();
  private readonly killWaitMs: number;
  private readonly now: () => number;
  private readonly flushMs: number;
  private readonly killTreeOf: Platform['killTree'];
  private filter: OutputFilter | null = null;

  /**
   * `host` starts the ptys: the terminal host, a separate process, so a slow spawn never blocks main (#271); it also
   * hands over the terminals it kept running while the app restarted.
   */
  constructor(
    private readonly host: TerminalHost,
    o: {
      killWaitMs?: number;
      now?: () => number;
      flushMs?: number;
      /** This OS's `Platform.killTree` by default (tests inject one). */
      killTree?: Platform['killTree'];
    } = {},
  ) {
    super();
    this.killWaitMs = o.killWaitMs ?? KILL_WAIT_MS;
    this.now = o.now ?? Date.now;
    this.flushMs = o.flushMs ?? FLUSH_MS;
    this.killTreeOf = o.killTree ?? killTree;
  }

  /** Sets the filter that filtered tabs' output goes through. */
  setOutputFilter(filter: OutputFilter | null): void {
    this.filter = filter;
  }

  /**
   * Starts a terminal. The id is known at once (write and resize follow the spawn in order); the promise rejects
   * when the process could not be started, and the terminal is then forgotten again.
   */
  spawn(options: SpawnOptions): Promise<void> {
    if (this.entries.has(options.id))
      throw new Error(`Terminal ${options.id} already exists`);
    const env = mergeEnv(
      process.env,
      options.env ?? {},
      process.platform === 'win32',
    );
    env.TERM = 'xterm-256color';
    // xterm.js draws 24-bit colour; without this, programs started from the Dock or Start menu (no COLORTERM in
    // the environment) fall back to 256 colours, which bends Claude Code's theme colours (as VS Code sets it).
    env.COLORTERM = 'truecolor';
    env.SHELLIE_TASK_ID = options.taskId;
    env.MIAC_TASK_ID = options.taskId; // for scripts written before the rename
    env.SHELLIE_TERMINAL_ID = options.id;
    const size = this.sizes.get(options.id);
    let exitResolve = () => {};
    const exit = new Promise<void>((r) => {
      exitResolve = r;
    });
    // Set right below, before the host can answer.
    let entry!: Entry;
    const { proc, started } = this.host.spawn(
      {
        file: options.command,
        args: options.args,
        cols: size?.cols ?? options.cols ?? 120,
        rows: size?.rows ?? options.rows ?? 30,
        cwd: options.cwd,
        env,
        // The terminal host keeps the options as given (the tab's own environment), to hand them back after a restart.
        meta: options,
      },
      this.ptyListeners(options.id, () => entry, exitResolve),
    );
    entry = {
      options,
      proc,
      exited: false,
      lost: false,
      buffer: '',
      schemeReports: false,
      tail: '',
      exit,
      startedAt: this.now(),
      carry: '',
    };
    this.entries.set(options.id, entry);
    return started.catch((error: unknown) => {
      exitResolve();
      if (this.entries.get(options.id) === entry) {
        this.entries.delete(options.id);
        clearTimeout(entry.flushTimer);
      }
      throw error;
    });
  }

  /**
   * Takes over a terminal the terminal host kept running (or kept after its exit) while the app restarted: its
   * scrollback is shown as output, then its live output follows. The view's last size is not known; it resizes on mount.
   */
  async adopt(t: HostTerminal): Promise<void> {
    const options = t.meta;
    if (this.entries.has(options.id))
      throw new Error(`Terminal ${options.id} already exists`);
    let exitResolve = () => {};
    const exit = new Promise<void>((r) => {
      exitResolve = r;
    });
    let entry!: Entry;
    const on = this.ptyListeners(options.id, () => entry, exitResolve);
    // Live output can arrive before the scrollback is shown: it is held until then, so the order stays.
    let held: (() => void)[] | null = [];
    const { proc, scrollback } = this.host.attach(t.n, {
      data: (data) => (held ? held.push(() => on.data(data)) : on.data(data)),
      exit: (code, hostLost) =>
        held
          ? held.push(() => on.exit(code, hostLost))
          : on.exit(code, hostLost),
    });
    entry = {
      options,
      proc,
      exited: t.exited,
      lost: false,
      listedPid: t.pid,
      buffer: '',
      schemeReports: false,
      tail: '',
      exit,
      startedAt: t.startedAt,
      carry: '',
    };
    if (t.exited) {
      // When it ended is not known: its run time stops at the adoption.
      entry.exitedAt = this.now();
      entry.exitCode = normaliseExitCode(t.exitCode);
      exitResolve();
    }
    this.entries.set(options.id, entry);
    on.data(await scrollback);
    const later = held;
    held = null;
    for (const f of later) f();
  }

  /** Forgets every terminal without killing it, and lets go of the host: they keep running there for the next app. */
  detachAll(): void {
    for (const e of this.entries.values()) clearTimeout(e.flushTimer);
    this.entries.clear();
    this.host.detach();
  }

  /**
   * The tokens running terminals hold in their environment: attention tokens, and `shellie run` tokens with the task
   * they belong to, so a restarted app keeps accepting them.
   */
  heldTokens(): { attention: Set<string>; run: Map<string, string> } {
    const attention = new Set<string>();
    const run = new Map<string, string>();
    for (const e of this.entries.values()) {
      if (e.exited) continue;
      const env = e.options.env ?? {};
      if (env.SHELLIE_ATTENTION_TOKEN)
        attention.add(env.SHELLIE_ATTENTION_TOKEN);
      if (env.SHELLIE_RUN_TOKEN)
        run.set(env.SHELLIE_RUN_TOKEN, e.options.taskId);
    }
    return { attention, run };
  }

  /** What a terminal's output and exit do; `entry` is the terminal's entry (output of a replaced one is dropped). */
  private ptyListeners(
    id: string,
    entry: () => Entry,
    exitResolve: () => void,
  ): PtyListeners {
    return {
      data: (data) => {
        const e = entry();
        if (this.entries.get(id) !== e) return;
        const seen = e.tail + data;
        e.schemeReports = schemeReportsAfter(e.schemeReports, seen);
        e.tail = seen.slice(-TAIL);
        this.deliver(e, this.filtered(e, data, false));
      },
      exit: (exitCode, hostLost = false) => {
        const e = entry();
        if (hostLost) e.lost = true;
        exitResolve();
        if (this.entries.get(id) !== e) return;
        if (e.carry) this.deliver(e, this.filtered(e, '', true));
        e.exited = true;
        e.exitedAt = this.now();
        e.exitCode = normaliseExitCode(exitCode);
        // Tells a lost host from a program that ended, when a tab shows Process ended (#288).
        console.error(
          `[terminals] ${id} ended (code ${e.exitCode === UNKNOWN_EXIT ? 'unknown' : e.exitCode}, host lost: ${hostLost})`,
        );
        this.emit('exit', id, e.exitCode);
      },
    };
  }

  /** Keeps and shows output (already filtered). */
  private deliver(entry: Entry, text: string): void {
    if (text === '') return;
    // Trimmed lazily; buffer() returns only the last BUFFER_LIMIT characters.
    entry.buffer += text;
    if (entry.buffer.length > 2 * BUFFER_LIMIT)
      entry.buffer = entry.buffer.slice(-BUFFER_LIMIT);
    this.emit('data', entry.options.id, text);
  }

  /** The chunk as the tab may show it; a held-back tail is shown after flushMs unless more output comes first. */
  private filtered(entry: Entry, data: string, final: boolean): string {
    clearTimeout(entry.flushTimer);
    entry.flushTimer = undefined;
    const { id, taskId } = entry.options;
    if (!entry.options.filtered || !this.filter) {
      const out = entry.carry + data;
      entry.carry = '';
      return out;
    }
    let r: { text: string; carry: string };
    try {
      // After the exit no next chunk comes (a last chunk can arrive after onExit): nothing is held.
      r = this.filter({ id, taskId }, data, entry.carry, final || entry.exited);
    } catch {
      // Never with the output: it may be what the filter was looking for.
      console.error('[terminals] the output filter failed');
      r = { text: entry.carry + data, carry: '' };
    }
    entry.carry = r.carry;
    if (r.carry)
      entry.flushTimer = setTimeout(() => {
        if (this.entries.get(id) === entry && !entry.exited)
          this.deliver(entry, this.filtered(entry, '', true));
      }, this.flushMs);
    return r.text;
  }

  /** Shows `text` in the terminal as if the program had written it (kept in its buffer); never sent to the program. */
  print(id: string, text: string): void {
    this.deliver(this.get(id), text);
  }

  write(id: string, data: string): void {
    const e = this.get(id);
    if (!e.exited) e.proc.write(data);
  }

  /**
   * Tells the program the colour scheme changed, when it asked for that (mode 2031). The renderer calls this after
   * it re-coloured the terminal, so a program that then asks for the background (OSC 11) gets the new one.
   */
  reportScheme(id: string, scheme: ColorScheme): void {
    const e = this.entries.get(id);
    if (e && !e.exited && e.schemeReports) e.proc.write(schemeReport(scheme));
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.get(id);
    const size = {
      taskId: e.options.taskId,
      cols: Math.max(2, Math.floor(cols)),
      rows: Math.max(1, Math.floor(rows)),
    };
    this.sizes.set(id, size);
    if (!e.exited) e.proc.resize(size.cols, size.rows);
  }

  /**
   * Kills and forgets a terminal. Resolves when the process has exited, or after the fallback wait,
   * so a caller can then remove the folder it ran in (Windows refuses while a process has it as cwd). True when it was
   * seen to exit.
   * Callers that do not need to wait can ignore the promise.
   */
  kill(id: string): Promise<boolean> {
    const e = this.entries.get(id);
    if (!e) return Promise.resolve(false);
    this.entries.delete(id);
    clearTimeout(e.flushTimer);
    try {
      // An exited one is only forgotten by the host.
      e.proc.kill();
    } catch {
      // Already gone; the exit (or the timeout) settles the wait.
    }
    if (!e.exited || e.lost) {
      this.leaving.add(e);
      void e.exit.then(() => {
        if (!e.lost) this.leaving.delete(e);
      });
    }
    if (e.exited) return Promise.resolve(true);
    return withTimeout(
      e.exit.then(() => true),
      this.killWaitMs,
      () => false,
    );
  }

  /**
   * Kills the terminal's process and everything it started (`Platform.killTree`), forgets the terminal, then calls
   * `done`. An exited terminal is only forgotten: its pid may belong to another process by now (Windows' taskkill /T
   * would end that one's tree).
   */
  killTree(id: string, done: () => void = () => {}): void {
    const e = this.entries.get(id);
    this.killTreeOf(
      e && !e.exited ? e.proc.pid : undefined,
      () => void this.kill(id),
      done,
    );
  }

  /**
   * Ends a terminal with everything it started, also what takes no notice of the hang-up that `kill` is on macOS, and
   * forgets it. True when it was seen to exit.
   */
  async end(id: string): Promise<boolean> {
    const e = this.entries.get(id);
    if (!e) return false;
    if (e.exited) return this.kill(id);
    const { pid } = e.proc;
    let gone = Promise.resolve(false);
    await new Promise<void>((resolve) =>
      this.killTreeOf(pid, () => void (gone = this.kill(id)), resolve),
    );
    const isGone = await gone;
    if (!ownGroupSpawn || !pid) return isGone;
    // A terminal's program leads a group of its own, which is there as long as one of its processes is.
    killGroup(
      pid,
      () => undefined,
      () => undefined,
    );
    return (
      isGone ||
      withTimeout(
        e.exit.then(() => true),
        this.killWaitMs,
        () => false,
      )
    );
  }

  /**
   * Ends a terminal as `end` does, and waits until its process is really gone; so too for one that was killed before
   * and is there still. False when it still is after `ms`, or when that cannot be told: it can be asked again. True for
   * one that is not there.
   */
  endFully(id: string, ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    const gone = async (): Promise<boolean> => {
      await this.end(id);
      const seen = await Promise.all(
        [...this.leaving]
          .filter((e) => e.options.id === id)
          .map(async (e) => {
            if (e.lost) return this.lostGone(e, until);
            const { pid } = e.proc;
            // Not seen to exit, so the pid is still its own.
            await new Promise<void>((resolve) =>
              this.killTreeOf(pid, () => undefined, resolve),
            );
            if (ownGroupSpawn && pid && this.leaving.has(e))
              killGroup(
                pid,
                () => undefined,
                () => undefined,
              );
            await e.exit;
            return e.lost ? this.lostGone(e, until) : true;
          }),
      );
      return !seen.includes(false);
    };
    return withTimeout(gone(), ms, () => false);
  }

  /**
   * Whether the process of a terminal that was lost with its host is gone, or goes before `until`. It is only looked
   * at, never killed: nobody saw it since, so its pid may be another's by now.
   */
  private async lostGone(e: Entry, until: number): Promise<boolean> {
    const pid = e.proc.pid ?? e.listedPid;
    if (!pid) return false;
    while (processAlive(pid)) {
      if (Date.now() >= until) return false;
      await sleep(LOOK_MS);
    }
    this.leaving.delete(e);
    return true;
  }

  /** Spawns the terminal again with its options; rejects as spawn does. */
  restart(id: string): Promise<void> {
    const old = this.get(id);
    this.emit('restart', id);
    void this.kill(id);
    // Keep the terminal known (and its scrollback readable) when the respawn fails.
    const keep = () => {
      old.exited = true;
      this.entries.set(id, old);
    };
    let started: Promise<void>;
    try {
      started = this.spawn(old.options);
    } catch (error) {
      keep();
      throw error;
    }
    return started.catch((error: unknown) => {
      if (!this.entries.has(id)) keep();
      throw error;
    });
  }

  /** Kills every terminal of a task. Resolves when they have all exited (see kill). */
  async killAllForTask(taskId: string): Promise<void> {
    const ids = [...this.entries]
      .filter(([, e]) => e.options.taskId === taskId)
      .map(([id]) => id);
    for (const [id, size] of this.sizes)
      if (size.taskId === taskId) this.sizes.delete(id);
    await Promise.all(ids.map((id) => this.kill(id)));
  }

  runningCount(taskId: string): number {
    let n = 0;
    for (const e of this.entries.values())
      if (e.options.taskId === taskId && !e.exited) n++;
    return n;
  }

  isRunning(id: string): boolean {
    const e = this.entries.get(id);
    return Boolean(e && !e.exited);
  }

  /** How the terminal's process exited; null while it runs and for an unknown one. */
  exitCode(id: string): number | null {
    const e = this.entries.get(id);
    return e?.exited ? (e.exitCode ?? UNKNOWN_EXIT) : null;
  }

  /** When the terminal's process ended; null while it runs and for an unknown terminal. */
  exitedAt(id: string): number | null {
    return this.entries.get(id)?.exitedAt ?? null;
  }

  /** How long the terminal's process ran: until its exit, or until now while it runs; 0 for an unknown one. */
  runMs(id: string): number {
    const e = this.entries.get(id);
    return e ? (e.exitedAt ?? this.now()) - e.startedAt : 0;
  }

  /** The terminal's recent output; null for one this process does not know (the app relaunched, #180). */
  buffer(id: string): string | null {
    const e = this.entries.get(id);
    return e ? e.buffer.slice(-BUFFER_LIMIT) : null;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  ids(): string[] {
    return [...this.entries.keys()];
  }

  /** The folders the terminals that still run were started in. */
  cwds(): string[] {
    return [...this.entries.values()]
      .filter((e) => !e.exited)
      .map((e) => e.options.cwd);
  }

  private get(id: string): Entry {
    const e = this.entries.get(id);
    if (!e) throw new Error(`Unknown terminal ${id}`);
    return e;
  }
}
