import type { RunCommand } from './Platform';
import { execProgram, type ProgramEnd, runProgramHere } from './program';

const answer = (r: ProgramEnd | null): Awaited<ReturnType<RunCommand>> => {
  if (r === null || !('stdout' in r)) return { code: -1, stdout: '' };
  const code = r.error?.code;
  return {
    code: r.error === null ? 0 : typeof code === 'number' ? code : -1,
    stdout: r.stdout,
  };
};

const jobOf = (command: string, args: string[], timeoutMs: number) => ({
  command,
  args,
  env: process.env,
  timeoutMs,
});

/** The default `RunCommand`: `execFile` with a time limit, started by the helper process; no window on Windows. */
export const run: RunCommand = (command, args, o) =>
  execProgram(jobOf(command, args, o.timeoutMs)).then(answer, () =>
    answer(null),
  );

/** `run` from this process: Windows lets only what the window's own process started come to the front. */
export const runHere: RunCommand = (command, args, o) =>
  runProgramHere({ ...jobOf(command, args, o.timeoutMs), as: 'exec' }).then(
    answer,
    () => answer(null),
  );
