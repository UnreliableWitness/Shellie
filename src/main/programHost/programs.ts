import {
  type ProgramEnd,
  type ProgramJob,
  type ProgramRun,
  runProgramHere,
} from '../platform/program';
import { HostClient, type Starter } from './client';

/** Main's side of the helper that starts every program but git and the headless agents. */
export const programHost = (o: {
  start: Starter<ProgramJob, ProgramEnd>;
  /** Starting a program blocked the helper for `ms`. */
  onSlowStart?: (command: string, ms: number) => void;
  runHere?: ProgramRun;
  readyTimeoutMs?: number;
}): HostClient<ProgramJob, ProgramEnd> =>
  new HostClient({
    start: o.start,
    readyTimeoutMs: o.readyTimeoutMs,
    name: 'program',
    runHere: o.runHere ?? runProgramHere,
    // As `execFile` says it.
    aborted: () =>
      Object.assign(new Error('The operation was aborted'), {
        name: 'AbortError',
        code: 'ABORT_ERR',
      }),
    onSlowStart: (job, ms) => o.onSlowStart?.(job.command, ms),
  });
