import { execFile, spawn } from 'node:child_process';

/** One program to start; plain data, so it can go to the helper process. */
type Program = {
  command: string;
  args: string[];
  /** Absent: Shellie's own folder. */
  cwd?: string;
  /** The whole environment. */
  env: NodeJS.ProcessEnv;
};

export type ProgramJob = Program &
  (
    | {
        /** Runs to its end and gives its output, as `execFile` does. */
        as: 'exec';
        timeoutMs?: number;
        maxBuffer?: number;
      }
    | {
        /** Its output goes to the hooks as it arrives; an output without a hook is not read. */
        as: 'stream';
        timeoutMs?: number;
        /** A stop and the time limit end what it started too (`Platform.killTree`), and wait for that. */
        wholeTree?: boolean;
        /** Its end is not waited for longer than this after it exits: a helper it left can hold its output open. */
        drainMs?: number;
      }
  );

type Job<K extends ProgramJob['as']> = Omit<
  Extract<ProgramJob, { as: K }>,
  'as'
>;

/** What tells an error of `child_process` apart, as plain data. */
type ProgramError = {
  name: string;
  message: string;
  /** The program's exit code, or the system's or Node's error code (ENOENT). */
  code?: number | string;
  killed?: boolean;
  signal?: string;
};

type ExecEnd = { error: ProgramError | null; stdout: string; stderr: string };

type StreamEnd = {
  /** It could not start. */
  error: ProgramError | null;
  /** Shellie ended it. */
  ended: 'timeout' | 'stopped' | null;
  code: number | null;
  signal: string | null;
};

export type ProgramEnd = ExecEnd | StreamEnd;

export type ProgramHooks = {
  signal?: AbortSignal;
  /** A promise holds back the rest of the output until it settles. */
  onStdout?: (text: string) => void | Promise<void>;
  onStderr?: (text: string) => void;
};

export type ProgramRun = (
  job: ProgramJob,
  hooks?: ProgramHooks,
) => Promise<ProgramEnd>;

/** Starts a program from this process. On Windows that blocks the calling thread, at times for seconds. */
export const runProgramHere: ProgramRun = async (job, hooks = {}) => {
  switch (job.as) {
    case 'exec':
      return execHere(job, hooks);
    case 'stream':
      return streamHere(job, hooks);
  }
};

let runner: ProgramRun = runProgramHere;

/** Where programs are started from now on: main sets the helper process's client. */
export function setProgramRun(run: ProgramRun): void {
  runner = run;
}

/** `execFile` in the helper process. Rejects only when the helper went away, or `signal` was aborted before the start. */
export const execProgram = (job: Job<'exec'>, signal?: AbortSignal) =>
  runner({ ...job, as: 'exec' }, { signal }) as Promise<ExecEnd>;

/** Runs a program in the helper process with its output as it arrives. Rejects only when the helper went away. */
export const streamProgram = (
  job: Job<'stream'>,
  hooks: ProgramHooks,
): Promise<StreamEnd> =>
  hooks.signal?.aborted
    ? Promise.resolve(stopped)
    : (runner({ ...job, as: 'stream' }, hooks) as Promise<StreamEnd>).catch(
        (e: unknown) => {
          // Stopped while it waited for the helper.
          if (hooks.signal?.aborted) return stopped;
          throw e;
        },
      );

const stopped: StreamEnd = {
  error: null,
  ended: 'stopped',
  code: null,
  signal: null,
};

/** The error `child_process` gave, for callers that throw it on. */
export const errorFrom = ({ message, ...rest }: ProgramError): Error =>
  Object.assign(new Error(message), rest);

function plainError(e: Error): ProgramError {
  const { code, killed, signal } = e as {
    code?: unknown;
    killed?: unknown;
    signal?: unknown;
  };
  return {
    name: e.name,
    message: e.message,
    ...(typeof code === 'number' || typeof code === 'string' ? { code } : {}),
    ...(typeof killed === 'boolean' ? { killed } : {}),
    ...(typeof signal === 'string' ? { signal } : {}),
  };
}

function execHere(
  { command, args, cwd, env, timeoutMs, maxBuffer }: Job<'exec'>,
  { signal }: ProgramHooks,
): Promise<ExecEnd> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        env,
        signal,
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        ...(maxBuffer === undefined ? {} : { maxBuffer }),
      },
      (e, stdout, stderr) =>
        resolve({
          error: e && plainError(e),
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        }),
    );
  });
}

function streamHere(
  { command, args, cwd, env, timeoutMs, wholeTree, drainMs }: Job<'stream'>,
  { signal, onStdout, onStderr }: ProgramHooks,
): Promise<StreamEnd> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: [
        'ignore',
        onStdout ? 'pipe' : 'ignore',
        onStderr ? 'pipe' : 'ignore',
      ],
      windowsHide: true,
    });
    let ending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drain: ReturnType<typeof setTimeout> | undefined;
    const settle = (end: Partial<StreamEnd>) => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal?.removeEventListener('abort', onAbort);
      resolve({ error: null, ended: null, code: null, signal: null, ...end });
    };
    const stopReading = () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    };
    const end = (ended: 'timeout' | 'stopped') => {
      if (ending) return;
      ending = true;
      stopReading();
      const kill = () => {
        child.kill();
        settle({ ended });
      };
      if (wholeTree && process.platform === 'win32' && child.pid !== undefined)
        void execHere(taskkill(child.pid), {}).then(kill);
      else kill();
    };
    const onAbort = () => end('stopped');
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      const wait = onStdout?.(text);
      if (!wait) return;
      child.stdout?.pause();
      const go = () => child.stdout?.resume();
      wait.then(go, go);
    });
    child.stderr?.setEncoding('utf8').on('data', (t: string) => onStderr?.(t));
    child.on('error', (e) => {
      if (!ending) settle({ error: plainError(e) });
    });
    child.on('close', (code, signal) => {
      if (!ending) settle({ code, signal });
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (ending || drainMs === undefined) return;
      drain = setTimeout(() => {
        stopReading();
        settle({ code, signal });
      }, drainMs);
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    else if (timeoutMs !== undefined)
      timer = setTimeout(() => end('timeout'), timeoutMs);
  });
}

/** Ends a process with everything it started, on Windows. */
export const taskkill = (pid: number): Job<'exec'> => ({
  command: 'taskkill',
  args: ['/pid', String(pid), '/T', '/F'],
  env: process.env,
});
