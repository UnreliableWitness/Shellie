import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { AgentTool } from '../../shared/agentTools';
import { killGroup, killTree, ownGroupSpawn } from '../platform';
import type { Command } from '../platform/Platform';

type ResultMessage = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: unknown;
  session_id?: unknown;
};

/** The text of `claude -p --output-format json`; throws when the run failed or the output is not that JSON. */
export function claudeResult(stdout: string): string {
  return claudeResultWithSession(stdout).result;
}

/** Like claudeResult, plus the run's session id (null when the JSON has none). */
export function claudeResultWithSession(stdout: string): {
  result: string;
  sessionId: string | null;
} {
  // A login shell's profile may print before Claude Code does: the JSON is the whole output or its last line.
  const lines = stdout.trim().split('\n');
  let parsed: unknown;
  for (const candidate of [stdout.trim(), lines[lines.length - 1]]) {
    try {
      parsed = JSON.parse(candidate);
      break;
    } catch {
      /* try the next */
    }
  }
  if (parsed === undefined) {
    const last = lines[lines.length - 1]?.trim();
    throw new Error(last ? last.slice(0, 200) : 'Claude Code printed nothing');
  }
  const msg = (
    Array.isArray(parsed)
      ? [...(parsed as ResultMessage[])]
          .reverse()
          .find((m) => m?.type === 'result')
      : parsed
  ) as ResultMessage | undefined;
  if (!msg || typeof msg.result !== 'string')
    throw new Error('Claude Code gave no result');
  if (msg.is_error || (msg.subtype && msg.subtype !== 'success'))
    throw new Error(
      `Claude Code stopped (${msg.subtype ?? 'error'})${msg.result ? `: ${msg.result.slice(0, 200)}` : ''}`,
    );
  return {
    result: msg.result,
    sessionId: typeof msg.session_id === 'string' ? msg.session_id : null,
  };
}

/**
 * Whether a failed run means the program is not installed: the spawn found nothing, the login shell said so (exit
 * 127), or Windows PowerShell could not resolve the command. A real error of the program (say, an unknown model) is
 * not.
 */
export function programMissing(e: unknown): boolean {
  if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') return true;
  if (!(e instanceof ExitError)) return false;
  return (
    e.exitCode === 127 ||
    /is not recognized as (the |a )?name of a cmdlet|CommandNotFoundException/i.test(
      e.message,
    )
  );
}

/** Whether a failed run ran out of time: its error says it timed out. */
export const timedOut = (e: unknown): boolean =>
  /timed out/i.test((e as Error | null)?.message ?? '');

/** A run that exited non-zero: the message as before, plus the exit code and what the program printed on stdout. */
export class ExitError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stdout: string,
  ) {
    super(message);
  }
}

/** After a timeout's kill, how long the run waits for its pipes to close before it rejects anyway. */
const KILL_WAIT_MS = 2000;

/** The longest line `onLine` is given, unless `lineMax` says otherwise. */
export const LINE_MAX = 65_536;

/**
 * Cuts text that arrives in pieces into lines; `end` gives an unterminated last one. `giveState` is given each part of
 * a line that ends with a CR, with that CR, as soon as it is there: what a progress bar draws over.
 */
function lineCutter(
  give: (line: string) => void,
  max: number,
  giveState?: (state: string) => void,
) {
  let line = '';
  let state = '';
  /** `isEnd`: the line ends here, so a CR before that is part of its end. */
  const states = (text: string, isEnd: boolean) => {
    if (!giveState) return;
    let from = 0;
    for (
      let at = text.indexOf('\r');
      at !== -1 && !(isEnd && at === text.length - 1);
      at = text.indexOf('\r', from)
    ) {
      giveState(`${(state + text.slice(from, at)).slice(0, max)}\r`);
      state = '';
      from = at + 1;
    }
    state = isEnd ? '' : (state + text.slice(from)).slice(0, max);
  };
  // A line far past the cut is not kept whole in memory.
  const add = (text: string) => {
    if (line.length < max * 2) line += text;
  };
  const flush = () => {
    const whole = line;
    line = '';
    give(whole);
  };
  return {
    take: (text: string) => {
      let from = 0;
      for (
        let at = text.indexOf('\n');
        at !== -1;
        at = text.indexOf('\n', from)
      ) {
        const part = text.slice(from, at);
        states(part, true);
        add(part);
        flush();
        from = at + 1;
      }
      const part = text.slice(from);
      states(part, false);
      add(part);
    },
    end: () => {
      if (line !== '') flush();
    },
  };
}

/** Whose hours a run is: the run of an agent, which `agentClock` times. A test or a setup command has none. */
export type AgentRunOf = {
  tool: AgentTool;
  /** The session, for an agent that does not say it in what it prints. */
  session?: () => string | null;
  build?: { id: string; bot: string; project: string; taskId: string };
  /** A person waits for the answer. */
  asked?: boolean;
};

/**
 * Runs a command with `input` on stdin and resolves to its stdout. A non-zero exit rejects with the last line of
 * stderr; exit 127 (the login shell found no such program) says the program is missing; past `timeoutMs` the
 * process tree is killed and the run rejects, at most `KILL_WAIT_MS` later even when a process the kill missed keeps
 * the pipes open (an npm shim's PowerShell on Windows, a child on macOS).
 */
export function runWithInput(
  { command, args, env }: Command,
  o: {
    cwd: string;
    input: string;
    timeoutMs: number;
    env?: Record<string, string>;
    /** Stops the run: the process is killed and the promise rejects with `stopped`. */
    signal?: AbortSignal;
    /**
     * Called for each whole line of standard output as it arrives (without its line end, cut at
     * `lineMax` characters), and for an unterminated last line when the run ends. For showing what a run is
     * doing; the promise still resolves to the whole output.
     */
    onLine?: (line: string) => void;
    /** For lines that must stay whole to be read (JSON); `LINE_MAX` when left out. */
    lineMax?: number;
    /** `onLine` is given the lines of standard error too, as they arrive between the others. */
    bothOutputs?: boolean;
    /**
     * `onLine` is also given what a line shows before it is whole, each time a progress bar goes back to its start: a
     * text that ends with a CR, which no whole line does then. The whole line comes too, as always.
     */
    lineStates?: boolean;
    /**
     * For a command that starts others (a test run): what it started is ended with it, on a stop and at the time
     * limit; on macOS also when it ends by itself. What it leaves behind on Windows then is not waited for.
     */
    ownGroup?: boolean;
    /** Not for this function: who starts agents through `agentClock` has their time written down. */
    agent?: AgentRunOf;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Error('stopped'));
    const child = spawn(command, args, {
      cwd: o.cwd,
      env: { ...process.env, ...o.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: o.ownGroup === true && ownGroupSpawn,
    });
    const kill = o.ownGroup ? killGroup : killTree;
    let out = '';
    let err = '';
    let timedOut = false;
    let stopped = false;
    let done = false;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    let leftBehind: ReturnType<typeof setTimeout> | undefined;
    const timedOutError = () =>
      new Error(`timed out after ${Math.round(o.timeoutMs / 1000)} s`);
    const timer = setTimeout(() => {
      timedOut = true;
      // The whole tree, as on Stop: the program's own children would keep the pipes open.
      kill(
        child.pid,
        () => child.kill(),
        () => {
          giveUp = setTimeout(() => {
            if (done) return;
            done = true;
            o.signal?.removeEventListener('abort', onAbort);
            child.stdout.destroy();
            child.stderr.destroy();
            reject(timedOutError());
          }, KILL_WAIT_MS);
        },
      );
    }, o.timeoutMs);
    const onAbort = () => {
      stopped = true;
      // The whole tree: on Windows an agent's helpers would outlive it and keep its worktree locked.
      kill(
        child.pid,
        () => child.kill(),
        () => undefined,
      );
    };
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const lineMax = o.lineMax ?? LINE_MAX;
    const handOn = (line: string) => {
      try {
        o.onLine?.(line);
      } catch (e) {
        console.error('[run] a line could not be handled', e);
      }
    };
    const giveLine = (line: string) => {
      const whole = o.lineStates
        ? line.slice(0, lineMax).replace(/\r+$/, '')
        : line.endsWith('\r')
          ? line.slice(0, -1)
          : line;
      handOn(whole.slice(0, lineMax));
    };
    const giveState = o.lineStates ? handOn : undefined;
    // Chunks end anywhere, also inside a character: decoded as a stream, then cut into lines.
    const outText = new StringDecoder('utf8');
    const outLines = lineCutter(giveLine, lineMax, giveState);
    const errText = new StringDecoder('utf8');
    const errLines = lineCutter(giveLine, lineMax, giveState);
    const take = (text: string) => {
      if (out.length < 4_000_000) out += text;
      if (o.onLine) outLines.take(text);
    };
    const takeErr = (text: string) => {
      if (o.onLine && o.bothOutputs) errLines.take(text);
    };
    child.stdout.on('data', (d: Buffer) => take(outText.write(d)));
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-4000);
      takeErr(errText.write(d));
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      clearTimeout(giveUp);
      o.signal?.removeEventListener('abort', onAbort);
      if (done) return;
      done = true;
      reject(e);
    });
    // The group outlives the command that began it. Windows has no groups: with the command gone its number may be
    // another program's by now, so there nothing is ended.
    const endGroup = () => {
      if (o.ownGroup && ownGroupSpawn)
        killGroup(
          child.pid,
          () => undefined,
          () => undefined,
        );
    };
    if (o.ownGroup)
      child.on('exit', () => {
        leftBehind = setTimeout(() => {
          endGroup();
          child.stdout.destroy();
          child.stderr.destroy();
        }, KILL_WAIT_MS);
      });
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(leftBehind);
      clearTimeout(giveUp);
      o.signal?.removeEventListener('abort', onAbort);
      if (done) return;
      done = true;
      endGroup();
      take(outText.end());
      outLines.end();
      takeErr(errText.end());
      errLines.end();
      if (stopped) return reject(new Error('stopped'));
      if (timedOut) return reject(timedOutError());
      if (code === 0) return resolve(out);
      if (code === 127)
        return reject(
          new ExitError('Claude Code (claude) was not found', code, out),
        );
      const last = err.trim().split('\n').pop()?.trim();
      reject(new ExitError(last || `exited with code ${code}`, code, out));
    });
    // A program that never reads stdin closes it early; that is not an error here.
    child.stdin.on('error', () => undefined);
    child.stdin.end(o.input);
  });
}
