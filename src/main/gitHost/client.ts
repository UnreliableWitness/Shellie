import {
  aborted,
  GitAbortedError,
  GitTimeoutError,
  runGitHere,
  type GitHooks,
  type GitJob,
  type GitRun,
} from '../services/gitRun';
import { gitOperation, type PerfStats } from '../telemetry/perf';
import type { FromGitHost, ToGitHost } from './protocol';

/** A started host: takes messages; its own messages and its exit go to the callbacks given to the starter. */
export type GitHostStarter = (on: {
  message(m: FromGitHost): void;
  exit(): void;
}) => { post(m: ToGitHost): void; kill(): void };

/** A host that has not loaded by then is given up on. */
const READY_TIMEOUT_MS = 20_000;
/** After this many lost hosts in one session, main runs git itself. */
const MAX_LOST = 3;

type Pending = {
  job: GitJob;
  hooks: GitHooks;
  /** When `run` was called. */
  asked: number;
  resolve(stdout: string): void;
  reject(e: Error): void;
};

/**
 * Main's side of the git host. Commands wait until the host has loaded, so one that never loads has run none of them
 * and main can run them itself: git keeps working without a host. When a loaded host goes away its commands fail (they
 * may have done their work, so they are not run again), and the next command starts a new host.
 */
export class GitHostClient {
  private host: ReturnType<GitHostStarter> | null = null;
  /** Names the host in use; null when there is none. */
  private current: object | null = null;
  private ready = false;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Main runs git itself for the rest of the session. */
  private here = false;
  private lost = 0;
  private next = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(
    private readonly o: {
      start: GitHostStarter;
      /** Starting a git process blocked the host for `ms`. */
      onSlowStart?: (args: string[], ms: number) => void;
      runHere?: GitRun;
      readyTimeoutMs?: number;
      /** Gets `git.wait.ms` (from `run` until the host started the process) and `git.start.ms` (the start itself). */
      stats?: PerfStats;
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

  readonly run: GitRun = (job, hooks = {}) => {
    const { signal } = hooks;
    if (signal?.aborted) return Promise.reject(aborted(job.args));
    this.warm();
    if (this.here) return this.runHere(job, hooks);
    const n = this.next++;
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        if (this.ready) return this.host?.post({ t: 'cancel', n });
        // Not sent yet: nothing to stop.
        this.take(n)?.reject(aborted(job.args));
      };
      const settled = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(n, {
        job,
        hooks,
        asked: this.now(),
        resolve: (stdout) => {
          settled();
          resolve(stdout);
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

  private runHere(job: GitJob, hooks: GitHooks): Promise<string> {
    return (this.o.runHere ?? runGitHere)(job, hooks);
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
      console.error('[git] the git host could not start', e);
      return this.giveUp();
    }
    this.readyTimer = setTimeout(() => {
      if (this.current !== token || this.ready) return;
      console.error('[git] the git host did not load in time');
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
        ...(p.hooks.onStderr ? { stderr: true as const } : {}),
      });
    } catch (e) {
      this.take(n)?.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  private receive(m: FromGitHost): void {
    switch (m.t) {
      case 'ready':
        clearTimeout(this.readyTimer);
        this.ready = true;
        // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a `send` that fails deletes from the map
        for (const n of [...this.pending.keys()]) this.send(n);
        return;
      case 'started': {
        const p = this.pending.get(m.n);
        if (!p || !this.o.stats) return;
        // The wait holds the host's load and every start queued before this one.
        const op = gitOperation(p.job.args);
        this.o.stats.record('git.wait.ms', op, this.now() - p.asked);
        this.o.stats.record('git.start.ms', op, m.ms);
        return;
      }
      case 'slowStart': {
        const p = this.pending.get(m.n);
        if (p) this.o.onSlowStart?.(p.job.args, m.ms);
        return;
      }
      case 'stderr':
        this.pending.get(m.n)?.hooks.onStderr?.(m.text);
        return;
      case 'done':
        this.take(m.n)?.resolve(m.stdout);
        return;
      case 'failed':
        this.take(m.n)?.reject(errorOf(m));
        return;
    }
  }

  private take(n: number): Pending | undefined {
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
    for (const p of lost) p.reject(new Error('The git helper stopped'));
  }

  /** The host never loaded, so it ran nothing: main runs what waits, and all that comes. */
  private giveUp(): void {
    this.reset();
    this.here = true;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting)
      this.runHere(p.job, p.hooks).then(p.resolve, p.reject);
  }

  private reset(): void {
    clearTimeout(this.readyTimer);
    this.current = null;
    this.host = null;
    this.ready = false;
  }
}

function errorOf(m: Extract<FromGitHost, { t: 'failed' }>): Error {
  if (m.kind === 'timeout') return new GitTimeoutError(m.message);
  if (m.kind === 'aborted') return new GitAbortedError(m.message);
  return Object.assign(new Error(m.message), {
    ...(m.code === undefined ? {} : { code: m.code }),
    ...(m.stderr === undefined ? {} : { stderr: m.stderr }),
  });
}

const definedOnly = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
