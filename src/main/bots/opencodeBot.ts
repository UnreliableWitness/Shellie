import { BOT_JOB_TITLE } from '../../shared/bots';
import { isOpencodeModel } from '../../shared/brain';
import {
  abortable,
  DreamFailed,
  RUN_GRACE_MS,
  runReason,
  sessionOf,
  settledWithin,
} from '../dreams/dreamRun';
import { dreamEnv, otherModels } from '../dreams/opencodeDream';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../services/prSummary';

/**
 * One OpenCode run of a bot. It borrows the locked-down setup dreams run in (`dreamEnv` with a read-only worktree):
 * read, search and list only, no shell, no web, no sub-agents, edits only in the `out` folder, the chosen model pinned
 * on every agent. Its session carries the bot title, so its usage is counted apart from dreams, brain jobs and tasks.
 */
export const botTitlePrefix = (project: string): string =>
  `${BOT_JOB_TITLE} ${project}:`;

export function botArgs(model: string, project: string): string[] {
  if (!isOpencodeModel(model)) throw new Error('Not a provider/model');
  // The project goes into the title the usage is found by.
  if (!/^[\w-]+$/.test(project)) throw new Error('Not a project id');
  return [
    'run',
    '--format',
    'json',
    '--title',
    `${botTitlePrefix(project)} triage`,
    '-m',
    model,
  ];
}

/**
 * How long a run may say nothing before it is ended. OpenCode prints a line per step, tool call and piece of text;
 * when the model cannot be reached or is out of usage it prints nothing and does not exit (seen 2026-12-05 with
 * "Free usage limit reached", which is only in OpenCode's own log). Without this the run held its item for the
 * whole `timeoutMs` and the item took the blame.
 */
export const QUIET_MS = 4 * 60_000;
export const WENT_QUIET =
  'OpenCode went quiet: the model may be unreachable or out of usage';

/** A bot run that did not end well: `stopped` when it was told to stop, else a plain reason. */
export class BotCallFailed extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export async function botCall(
  d: {
    platform: Pick<Platform, 'opencodeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    sessionModels: (sessionId: string) => string[];
  },
  o: {
    model: string;
    /** The connection id: one project. */
    project: string;
    work: string;
    out: string;
    prompt: string;
    timeoutMs: number;
    /** How long the run may say nothing; `QUIET_MS` when left out. */
    quietMs?: number;
    signal: AbortSignal;
    onLine?: (line: string) => void;
  },
): Promise<{ sessionId: string | null; others: string[] }> {
  const cmd = d.platform.opencodeCommand(
    undefined,
    botArgs(o.model, o.project),
  );
  const env = dreamEnv(cmd.env ?? {}, {
    model: o.model,
    worktree: o.work,
    dataDir: o.out,
    readOnlyWorktree: true,
  });
  // Told to stop, or quiet for too long: either ends the process.
  const ending = new AbortController();
  const stop = () => ending.abort();
  o.signal.addEventListener('abort', stop, { once: true });
  if (o.signal.aborted) stop();
  let wentQuiet = false;
  const quietMs = o.quietMs ?? QUIET_MS;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      wentQuiet = true;
      stop();
    }, quietMs);
  };
  heard();
  const running = d.run(
    { ...cmd, env },
    {
      cwd: o.work,
      input: o.prompt,
      timeoutMs: o.timeoutMs,
      env,
      signal: ending.signal,
      onLine: (line) => {
        heard();
        o.onLine?.(line);
      },
    },
  );
  let stdout: string;
  try {
    stdout = await abortable(running, ending.signal);
  } catch (e) {
    if (wentQuiet && !o.signal.aborted) {
      await settledWithin(running, RUN_GRACE_MS);
      throw new BotCallFailed(WENT_QUIET);
    }
    if (o.signal.aborted) {
      // Give the process time to end before its folder is used again.
      await settledWithin(running, RUN_GRACE_MS);
      throw new BotCallFailed('stopped');
    }
    throw new BotCallFailed(runReason(e, o.timeoutMs));
  } finally {
    clearTimeout(quiet);
    o.signal.removeEventListener('abort', stop);
  }
  if (o.signal.aborted) throw new BotCallFailed('stopped');
  let sessionId: string | null;
  try {
    sessionId = sessionOf(stdout);
  } catch (e) {
    throw new BotCallFailed(
      e instanceof DreamFailed ? e.reason : 'OpenCode stopped',
    );
  }
  return {
    sessionId,
    others: otherModels(sessionId ? d.sessionModels(sessionId) : [], o.model),
  };
}
