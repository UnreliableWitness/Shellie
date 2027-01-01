import { AGENTS } from '../../shared/agents';
import { BOT_JOB_TITLE } from '../../shared/bots';
import {
  CLAUDE_PROTECTED_FILES,
  CLAUDE_PROTECTED_FOLDERS,
} from '../../shared/claudeProtected';
import { AS_AGENT, denyFiles, denyNames } from '../agents/opencodeUnattended';
import { SettingsRefusal } from '../agents/opencodePerson';
import { PluginRefusal, prepareOpencodeRun } from '../agents/opencodeRun';
import { errorMessage } from '../../shared/errors';
import { isOpencodeModel } from '../../shared/brain';
import { DreamFailed, sessionOf } from '../dreams/dreamRun';
import {
  abortable,
  RUN_GRACE_MS,
  runReason,
  settledWithin,
} from '../agents/endRun';
import { dreamEnv, otherModels } from '../dreams/opencodeDream';
import type { Platform } from '../platform/Platform';
import { programMissing, type runWithInput } from '../agents/run';

/**
 * One OpenCode run of a bot. It borrows the locked-down setup dreams run in (`dreamEnv` with a read-only worktree):
 * read, search and list only, no shell, no web, no sub-agents, edits only in the `out` folder, the chosen model pinned
 * on every agent. Its session carries the bot title, so its usage is counted apart from dreams, brain jobs and tasks.
 */
export const botTitlePrefix = (project: string): string =>
  `${BOT_JOB_TITLE} ${project}:`;

/**
 * The title of a Security auditor's session: its use is counted apart from the project's other bots. A project id
 * holds no space, so neither prefix ever fits a title of the other.
 */
export const auditTitlePrefix = (project: string): string =>
  `${BOT_JOB_TITLE} audit ${project}:`;

export function botArgs(
  model: string,
  project: string,
  apart = false,
): string[] {
  if (!isOpencodeModel(model)) throw new Error('Not a provider/model');
  // The project goes into the title the usage is found by.
  if (!/^[\w-]+$/.test(project)) throw new Error('Not a project id');
  return [
    'run',
    '--format',
    'json',
    ...AS_AGENT,
    '--title',
    apart
      ? `${auditTitlePrefix(project)} audit`
      : `${botTitlePrefix(project)} triage`,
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
const QUIET_MS = 4 * 60_000;

/** A bot run that did not end well: `stopped` when it was told to stop, else a plain reason. */
export class BotCallFailed extends Error {
  constructor(
    readonly reason: string,
    /** What the process itself said when it ended, for the run's log; never shown as the reason. */
    readonly detail?: string,
  ) {
    super(reason);
  }
}

/** The agent said nothing for too long, so it was ended. */
export class BotWentQuiet extends BotCallFailed {
  constructor(agent: string) {
    super(`${agent} went quiet: the model may be unreachable or out of usage`);
  }
}

/** The agent has nothing left of its plan, its credits or its spend cap. */
export class BotUsedUp extends BotCallFailed {}

/** A limit of the day ended the run, or left it no room to start (`withCeiling`). */
export class BotLimitReached extends BotCallFailed {
  constructor(
    reason: string,
    /** What the run had of that limit: `nothing` (it did not start), the `rest` of the day's, or the `whole` day's. */
    readonly had: 'nothing' | 'rest' | 'whole' = 'rest',
  ) {
    super(reason);
  }
}

/**
 * One agent process of a bot run, whichever agent: ended when told to stop, when it runs out of time, and when it
 * says nothing for `quietMs`. Gives its output, or throws `BotCallFailed` (`stopped` when it was told to stop).
 */
export async function botProcess(
  /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
  run: typeof runWithInput,
  cmd: Parameters<typeof runWithInput>[0],
  env: Record<string, string>,
  agent: 'claude' | 'opencode' | 'codex',
  o: {
    work: string;
    prompt: string;
    timeoutMs: number;
    quietMs?: number;
    signal: AbortSignal;
    onLine?: (line: string) => void;
    /** Asked after each line: false when that line is no sign of life. */
    isAlive?: () => boolean;
    /** As `runWithInput`'s. */
    lineMax?: number;
    /** The session, for an agent whose output does not name it as the others do. */
    session?: () => string | null;
  },
): Promise<string> {
  const { tool, tab: name } = AGENTS[agent];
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
  const running = run(
    { ...cmd, env },
    {
      cwd: o.work,
      input: o.prompt,
      timeoutMs: o.timeoutMs,
      env,
      signal: ending.signal,
      agent: { tool, session: o.session },
      lineMax: o.lineMax,
      onLine: (line) => {
        try {
          o.onLine?.(line);
        } finally {
          if (o.isAlive?.() ?? true) heard();
        }
      },
    },
  );
  let stdout: string;
  try {
    stdout = await abortable(running, ending.signal);
  } catch (e) {
    if (wentQuiet && !o.signal.aborted) {
      await settledWithin(running, RUN_GRACE_MS);
      throw new BotWentQuiet(name);
    }
    if (o.signal.aborted) {
      // Give the process time to end before its folder is used again.
      await settledWithin(running, RUN_GRACE_MS);
      throw new BotCallFailed('stopped');
    }
    throw new BotCallFailed(runReason(e, o.timeoutMs, name), errorMessage(e));
  } finally {
    clearTimeout(quiet);
    o.signal.removeEventListener('abort', stop);
  }
  if (o.signal.aborted) throw new BotCallFailed('stopped');
  return stdout;
}

export async function botCall(
  d: {
    platform: Pick<Platform, 'opencodeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    sessionModels: (sessionId: string) => string[] | Promise<string[]>;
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
    /** `work` is a git worktree the run may change, as a dream's is. */
    edit?: boolean;
    /** It is the Security auditor's, which is counted apart. */
    apart?: boolean;
    signal: AbortSignal;
    onLine?: (line: string) => void;
  },
): Promise<{ sessionId: string | null; others: string[] }> {
  const cmd = d.platform.opencodeCommand(
    undefined,
    botArgs(o.model, o.project, o.apart),
  );
  let env: Record<string, string>;
  let run: typeof runWithInput;
  try {
    const base = cmd.env ?? {};
    const prepared = await prepareOpencodeRun(d, {
      cwd: o.work,
      baseEnv: base,
      signal: o.signal,
      guarded: true,
    });
    const { person } = prepared;
    run = prepared.run;
    env = dreamEnv(base, {
      person,
      model: o.model,
      worktree: o.work,
      dataDir: o.out,
      readOnlyWorktree: o.edit !== true,
      plainFolder: o.edit !== true,
      // Claude Code refuses these by itself.
      ...(o.edit === true
        ? {
            neverWrite: {
              // Every run has the rules for `.git`.
              ...denyNames(
                CLAUDE_PROTECTED_FOLDERS.filter((n) => n !== '.git'),
              ),
              ...denyFiles(CLAUDE_PROTECTED_FILES),
            },
          }
        : {}),
    });
  } catch (e) {
    // Said as it is, also when stopped.
    if (e instanceof PluginRefusal) throw new BotCallFailed(e.message);
    if (o.signal.aborted) throw new BotCallFailed('stopped');
    if (e instanceof SettingsRefusal || programMissing(e))
      throw new BotCallFailed(runReason(e, o.timeoutMs, 'OpenCode'));
    throw e;
  }
  const stdout = await botProcess(run, cmd, env, 'opencode', o);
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
    others: otherModels(
      sessionId ? await d.sessionModels(sessionId) : [],
      o.model,
    ),
  };
}
