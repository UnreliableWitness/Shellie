import type { Command } from '../platform/Platform';
import { ExitError, type runWithInput } from '../services/prSummary';
import type { FromHost, ToHost } from './protocol';

/** A started host: takes messages; its own messages and its exit go to the callbacks given to the starter. */
type HostChannel = { post(m: ToHost): void };
export type HostStarter = (on: {
  message(m: FromHost): void;
  exit(): void;
}) => HostChannel;

type Run = {
  resolve(stdout: string): void;
  reject(e: Error): void;
  /** Given the run's lines as the host sends them. */
  onLine?: (line: string) => void;
};

/**
 * Main's side of the pty host (#271): starts the host on first use, relays headless runs to it, and routes its
 * answers back. When the host goes away, every pending run fails, and the next run starts a new host.
 */
export class PtyHostClient {
  private channel: HostChannel | null = null;
  private next = 1;
  private readonly runs = new Map<number, Run>();

  constructor(private readonly start: HostStarter) {}

  /**
   * runWithInput, run by the host: same result, same errors (ExitError for a non-zero exit, `code` kept). `signal`
   * stops it as runWithInput's does: the host kills the process tree and the run rejects with `stopped`.
   */
  run(
    { command, args, env }: Command,
    o: Parameters<typeof runWithInput>[1],
  ): Promise<string> {
    const n = this.next++;
    const { signal } = o;
    return new Promise<string>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('stopped'));
      const onAbort = () => {
        if (this.runs.has(n)) this.channel?.post({ t: 'cancelRun', n });
      };
      const settled = () => signal?.removeEventListener('abort', onAbort);
      this.runs.set(n, {
        onLine: o.onLine,
        resolve: (stdout) => {
          settled();
          resolve(stdout);
        },
        reject: (e) => {
          settled();
          reject(e);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.host().post({
        t: 'run',
        n,
        command,
        args,
        cwd: o.cwd,
        input: o.input,
        timeoutMs: o.timeoutMs,
        env: definedEnv({ ...process.env, ...o.env, ...env }),
        ...(o.onLine ? { lines: true as const } : {}),
        ...(o.lineMax === undefined ? {} : { lineMax: o.lineMax }),
        ...(o.bothOutputs ? { bothOutputs: true } : {}),
        ...(o.lineStates ? { lineStates: true } : {}),
        ...(o.ownGroup ? { ownGroup: true } : {}),
      });
    });
  }

  private host(): HostChannel {
    if (this.channel) return this.channel;
    // Callbacks of a host that was replaced (or disposed) are ignored.
    let channel: HostChannel | null = null;
    channel = this.start({
      message: (m) => {
        if (this.channel === channel) this.receive(m);
      },
      exit: () => {
        if (this.channel === channel) this.gone();
      },
    });
    this.channel = channel;
    return channel;
  }

  private receive(m: FromHost): void {
    if (m.t === 'runLines') {
      // A run that has settled takes no more lines.
      const onLine = this.runs.get(m.n)?.onLine;
      if (onLine) for (const line of m.lines) onLine(line);
      return;
    }
    const r = this.runs.get(m.n);
    if (!r) return;
    this.runs.delete(m.n);
    if (m.t === 'ran') return r.resolve(m.stdout);
    const e = m.exit
      ? new ExitError(m.message, m.exit.exitCode, m.exit.stdout)
      : new Error(m.message);
    if (m.code) (e as NodeJS.ErrnoException).code = m.code;
    return r.reject(e);
  }

  /** The host is gone: fails its pending runs, so the next run starts a new one. */
  private gone(): void {
    this.channel = null;
    const runs = [...this.runs.values()];
    this.runs.clear();
    for (const r of runs) r.reject(new Error('The terminal host stopped'));
  }
}

/** process.env without its unset names: a structured-clone message holds strings only. */
export function definedEnv(
  env: Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  return out;
}
