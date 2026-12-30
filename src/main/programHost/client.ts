import type { FromHost, Hooks, Run, ToHost } from './protocol';

/** A started host: takes messages; its own messages and its exit go to the callbacks given to the starter. */
export type Starter<J, R> = (on: {
  message(m: FromHost<R>): void;
  exit(): void;
}) => { post(m: ToHost<J>): void; kill(): void };

/** A host that has not loaded by then is given up on. */
const READY_TIMEOUT_MS = 20_000;
/** After this many lost hosts in one session, main runs the commands itself. */
const MAX_LOST = 3;

type Pending<J, R> = {
  job: J;
  hooks: Hooks;
  /** When `run` was called. */
  asked: number;
  resolve(result: R): void;
  reject(e: Error): void;
};

type Failed = Extract<FromHost<unknown>, { t: 'failed' }>;

/**
 * Main's side of a helper process that starts programs. Commands wait until it has loaded, so one that never loads has
 * run none of them and main can run them itself: everything keeps working without a helper. When a loaded host goes
 * away its commands fail (they may have done their work, so they are not run again), and the next command starts a new
 * host.
 */
export class HostClient<J extends { env: NodeJS.ProcessEnv }, R> {
  private host: ReturnType<Starter<J, R>> | null = null;
  /** Names the host in use; null when there is none. */
  private current: object | null = null;
  private ready = false;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Main runs the commands itself for the rest of the session. */
  private here = false;
  private lost = 0;
  private next = 1;
  private readonly pending = new Map<number, Pending<J, R>>();

  constructor(
    private readonly o: {
      /** For the log and errors: `git`. */
      name: string;
      start: Starter<J, R>;
      runHere: Run<J, R>;
      /** The error of a command stopped before it was sent. */
      aborted: (job: J) => Error;
      errorOf?: (m: Failed) => Error;
      /** `waitMs` from `run` until the host started the process, `startMs` for the start itself. */
      onStarted?: (job: J, waitMs: number, startMs: number) => void;
      /** Starting a process blocked the host for `ms`. */
      onSlowStart?: (job: J, ms: number) => void;
      readyTimeoutMs?: number;
      now?: () => number;
    },
  ) {}

  /** Whether a loaded host runs the commands now. */
  get inHost(): boolean {
    return this.ready;
  }

  /** Starts the host ahead of the first command. */
  warm(): void {
    if (!this.host && !this.here) this.startHost();
  }

  readonly run: Run<J, R> = (job, hooks = {}) => {
    const { signal } = hooks;
    if (signal?.aborted) return Promise.reject(this.o.aborted(job));
    this.warm();
    if (this.here) return this.o.runHere(job, hooks);
    const n = this.next++;
    return new Promise<R>((resolve, reject) => {
      const onAbort = () => {
        if (this.ready) return this.host?.post({ t: 'cancel', n });
        // Not sent yet: nothing to stop.
        this.take(n)?.reject(this.o.aborted(job));
      };
      const settled = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(n, {
        job,
        hooks,
        asked: this.now(),
        resolve: (result) => {
          settled();
          resolve(result);
        },
        reject: (e) => {
          settled();
          reject(e);
        },
      });
      if (this.ready) this.send(n);
    });
  };

  private now(): number {
    return (this.o.now ?? performance.now.bind(performance))();
  }

  private startHost(): void {
    // Callbacks of a host that was given up on are ignored.
    const token = {};
    this.current = token;
    try {
      this.host = this.o.start({
        message: (m) => {
          if (this.current === token) this.receive(m);
        },
        exit: () => {
          if (this.current === token) this.gone();
        },
      });
    } catch (e) {
      console.error(`[${this.o.name}] the helper could not start`, e);
      return this.giveUp();
    }
    this.readyTimer = setTimeout(() => {
      if (this.current !== token || this.ready) return;
      console.error(`[${this.o.name}] the helper did not load in time`);
      const host = this.host;
      this.giveUp();
      host?.kill();
    }, this.o.readyTimeoutMs ?? READY_TIMEOUT_MS);
    this.readyTimer.unref?.();
  }

  private send(n: number): void {
    const p = this.pending.get(n);
    if (!p) return;
    try {
      this.host?.post({
        t: 'run',
        n,
        // A message holds no unset names.
        job: { ...p.job, env: definedOnly(p.job.env) },
        ...(p.hooks.onStdout ? { stdout: true as const } : {}),
        ...(p.hooks.onStderr ? { stderr: true as const } : {}),
      });
    } catch (e) {
      this.take(n)?.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  private receive(m: FromHost<R>): void {
    switch (m.t) {
      case 'ready':
        clearTimeout(this.readyTimer);
        this.ready = true;
        // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a `send` that fails deletes from the map
        for (const n of [...this.pending.keys()]) this.send(n);
        return;
      case 'started': {
        const p = this.pending.get(m.n);
        // The wait holds the host's load and every start queued before this one.
        if (p) this.o.onStarted?.(p.job, this.now() - p.asked, m.ms);
        return;
      }
      case 'slowStart': {
        const p = this.pending.get(m.n);
        if (p) this.o.onSlowStart?.(p.job, m.ms);
        return;
      }
      case 'stdout':
        try {
          void this.pending.get(m.n)?.hooks.onStdout?.(m.text);
        } finally {
          this.host?.post({ t: 'read', n: m.n });
        }
        return;
      case 'stderr':
        this.pending.get(m.n)?.hooks.onStderr?.(m.text);
        return;
      case 'done':
        this.take(m.n)?.resolve(m.result);
        return;
      case 'failed':
        this.take(m.n)?.reject((this.o.errorOf ?? errorOf)(m));
        return;
    }
  }

  private take(n: number): Pending<J, R> | undefined {
    const p = this.pending.get(n);
    this.pending.delete(n);
    return p;
  }

  private gone(): void {
    if (!this.ready) return this.giveUp();
    this.reset();
    // The next command is run by main from here on.
    if (++this.lost >= MAX_LOST) this.here = true;
    const lost = [...this.pending.values()];
    this.pending.clear();
    for (const p of lost)
      p.reject(new Error(`The ${this.o.name} helper stopped`));
  }

  /** The host never loaded, so it ran nothing: main runs what waits, and all that comes. */
  private giveUp(): void {
    this.reset();
    this.here = true;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting)
      this.o.runHere(p.job, p.hooks).then(p.resolve, p.reject);
  }

  private reset(): void {
    clearTimeout(this.readyTimer);
    this.current = null;
    this.host = null;
    this.ready = false;
  }
}

/** The error with its exit or system code and stderr, as the host's process had it. */
export const errorOf = (m: Failed): Error =>
  Object.assign(new Error(m.message), {
    ...(m.code === undefined ? {} : { code: m.code }),
    ...(m.stderr === undefined ? {} : { stderr: m.stderr }),
  });

const definedOnly = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
