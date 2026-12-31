import { execFile, spawn, type ExecFileOptions } from 'node:child_process';
import { promisify } from 'node:util';
import { killGroup, killTree, ownGroupSpawn } from '../platform';

const execFileAsync = promisify(execFile);

/** git ran past its time limit and was killed. */
export class GitTimeoutError extends Error {}

/** git was stopped by its caller's signal (Shellie quits), or never started for it. */
export class GitAbortedError extends Error {}

/** One git command, as `GitClient.run` made it; plain data, so it can go to the git host. */
export type GitJob = {
  command: string;
  args: string[];
  cwd: string;
  /** The whole environment. */
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Only with `timeoutMs`. */
  ownGroup?: boolean;
  /** Only with `timeoutMs` and without `ownGroup`: the output is cut at this many bytes and git is ended there. */
  outputMax?: number;
  /** Only without `timeoutMs`. */
  input?: string;
  /** Only without `timeoutMs`. */
  encoding?: 'latin1';
};

type GitHooks = {
  /** Only with `timeoutMs`. */
  onStderr?: (text: string) => void;
  /** Only with `timeoutMs`. */
  signal?: AbortSignal;
};

/** Runs a command and gives its output; a failure has git's exit code (or the system's error code) and stderr. */
export type GitRun = (job: GitJob, hooks?: GitHooks) => Promise<string>;

/** Runs git from this process. On Windows starting it blocks the caller's thread, at times for seconds. */
export const runGitHere: GitRun = async (job, { onStderr, signal } = {}) => {
  const { command, args, cwd, env, timeoutMs } = job;
  const options = {
    cwd,
    env,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  };
  if (timeoutMs === undefined) {
    const encoding = job.encoding ?? 'utf8';
    const run = execFileAsync(command, args, {
      ...options,
      windowsHide: true,
      encoding,
      ...(job.encoding && { maxBuffer: 32 * 1024 * 1024 }),
    });
    if (job.input !== undefined) {
      // a git that ends without reading it all says why with its exit code
      run.child.stdin?.on('error', () => undefined);
      run.child.stdin?.end(job.input, encoding);
    }
    return (await run).stdout;
  }
  return job.ownGroup && ownGroupSpawn
    ? spawnInGroup(command, args, options, timeoutMs, onStderr, signal)
    : execWithTimeout(
        command,
        args,
        options,
        timeoutMs,
        onStderr,
        signal,
        job.outputMax,
      );
};

let runner: GitRun = runGitHere;

/** Every `GitClient` runs its commands through `run` from now on (main sets the git host's). */
export function setGitRun(run: GitRun): void {
  runner = run;
}

export const runGitJob: GitRun = (job, hooks) => runner(job, hooks);

/**
 * execFile with a deadline. On timeout it kills git and stops reading its pipes at once: a helper git
 * started (a credential prompt, ssh, a hook) can keep the pipes open long after git itself is gone.
 */
function execWithTimeout(
  command: string,
  args: string[],
  options: ExecFileOptions,
  timeoutMs: number,
  onStderr?: (text: string) => void,
  signal?: AbortSignal,
  outputMax?: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted(args));
    let killed = false;
    const child = execFile(
      command,
      args,
      {
        ...options,
        windowsHide: true,
        ...(outputMax !== undefined && { maxBuffer: outputMax }),
      },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (killed) return;
        const isCut =
          outputMax !== undefined &&
          err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' &&
          err.message.startsWith('stdout');
        if (err && !isCut)
          reject(Object.assign(err, { stderr: String(stderr) }));
        else resolve(String(stdout));
      },
    );
    if (onStderr) child.stderr?.on('data', (d) => onStderr(String(d)));
    const stop = (why: Error) => {
      if (killed) return;
      killed = true;
      child.stdout?.destroy();
      child.stderr?.destroy();
      killTree(
        child.pid,
        () => child.kill(),
        () => reject(why),
      );
    };
    const timer = setTimeout(
      () => stop(new GitTimeoutError(`git ${args[0]} timed out`)),
      timeoutMs,
    );
    const onAbort = () => {
      clearTimeout(timer);
      stop(aborted(args));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const aborted = (args: string[]) =>
  new GitAbortedError(`git ${args[0]} was stopped`);

/**
 * `execWithTimeout` with git in a process group of its own (execFile cannot start one): the time limit kills the
 * whole group. A failure carries git's exit code and stderr as execFile's does, so `GitClient` reads both alike.
 */
function spawnInGroup(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
  timeoutMs: number,
  onStderr?: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted(args));
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => {
      err.push(d);
      onStderr?.(String(d));
    });
    child.on('error', (e) => settle(() => reject(e)));
    child.on('close', (code, signal) =>
      settle(() => {
        if (code === 0) resolve(Buffer.concat(out).toString());
        else
          reject(
            Object.assign(new Error(`git ${args[0]} failed`), {
              code: code ?? signal,
              stderr: Buffer.concat(err).toString(),
            }),
          );
      }),
    );
    const stop = (why: Error) =>
      settle(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        killGroup(
          child.pid,
          () => child.kill('SIGKILL'),
          () => reject(why),
        );
      });
    const timer = setTimeout(
      () => stop(new GitTimeoutError(`git ${args[0]} timed out`)),
      timeoutMs,
    );
    const onAbort = () => stop(aborted(args));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
