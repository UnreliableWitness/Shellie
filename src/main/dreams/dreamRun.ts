/**
 * A dream's agent runs: the one call every run is (`dreamCall`, on Claude Code or OpenCode), waiting on a run that was
 * stopped, telling why a run failed in a fixed phrase, finding the run's session, and naming the task a report's
 * evidence points at.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { botAgentOf, claudeModelOf } from '../../shared/agentModel';
import { withTimeout } from '../async';
import {
  claudeLineOf,
  claudeRunOf,
  messageMeter,
  usedOf,
} from '../bots/claudeBot';
import { opencodeResultWithSession } from '../brain/opencodeResult';
import type { Platform } from '../platform/Platform';
import {
  programMissing,
  timedOut,
  type runWithInput,
} from '../services/prSummary';
import {
  CLAUDE_DREAM_ENV,
  claudeDreamArgs,
  claudeDreamSettings,
  clearStaged,
  placeStaged,
  stagedNote,
} from './claudeDream';
import type { TaskSessions } from './material';
import { dreamArgs, dreamEnv, otherModels } from './opencodeDream';

/** How long a stopped run may take to end before its folders are removed or rebuilt anyway. */
export const RUN_GRACE_MS = 10_000;

/** A dream failed for this reason: a fixed phrase, never session text, a path or a program's output. */
export class DreamFailed extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** The run was stopped through its signal. */
export class DreamStopped extends Error {
  constructor() {
    super('stopped');
  }
}

/** Rejects with `stopped` once `signal` aborts, without waiting for `p`. */
export const abortable = <T>(p: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('stopped'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });

/** Resolves once `p` settles, or after `ms` when it does not. */
export function settledWithin(p: Promise<unknown>, ms: number): Promise<void> {
  const done = (): void => undefined;
  return withTimeout(p.then(done, done), ms, done);
}

/** Why a run failed, as a fixed phrase: never the program's own output. */
export function runReason(
  e: unknown,
  timeoutMs: number,
  agent = 'OpenCode',
): string {
  if (programMissing(e))
    return agent === 'OpenCode'
      ? 'OpenCode (opencode) was not found'
      : `${agent} was not found`;
  if (timedOut(e)) return `timed out after ${timeoutMs / 60_000} min`;
  return `${agent} stopped`;
}

/** The run's session id, null when no event names one; throws `DreamFailed` for a run that printed an error. */
export function sessionOf(stdout: string): string | null {
  try {
    return opencodeResultWithSession(stdout).sessionId;
  } catch (e) {
    if ((e as Error).message.startsWith('OpenCode stopped'))
      throw new DreamFailed('OpenCode stopped');
  }
  // No answer text: the session is still named by its events.
  for (const line of stdout.split('\n')) {
    try {
      const id = (JSON.parse(line) as { sessionID?: unknown } | null)
        ?.sessionID;
      if (typeof id === 'string') return id;
    } catch {
      // not an event
    }
  }
  return null;
}

/** What a run used, as Claude Code itself reports it (OpenCode's use is read from its database). */
export type DreamUsed = { tokens: number; eur: number | null };

export type DreamCallDeps = {
  platform: Pick<Platform, 'opencodeCommand' | 'claudeCommand'>;
  /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
  run: typeof runWithInput;
  sessionModels: (sessionId: string) => string[] | Promise<string[]>;
  /** What a Claude Code run used so far, with every message it prints; `done` once, when it ended, well or not. */
  onUsed?: (project: string, used: DreamUsed, done: boolean) => void;
  /** Another command line than plain `claude` (a fake in tests). */
  claudeBase?: string;
};

export type DreamCall = {
  /** `claude-code:<model>`, or OpenCode's `provider/model`. */
  model: string;
  what: 'propose' | 'check' | 'adjust';
  project: string;
  worktree: string;
  dataDir: string;
  /** The check run: edits only in the data folder. */
  readOnlyWorktree?: boolean;
  /** The dream's brain worktree, when it dreams into a brain (`dreamEnv`). */
  brainWorktree?: string;
  /** An ask about a brain proposal: only the brain's pages may be written (`dreamEnv`). */
  brainPagesOnly?: boolean;
  prompt: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** Given each line the agent prints as it arrives (its events), to show what it is doing. */
  onLine?: (line: string) => void;
};

/** The process of a run: its output, `DreamStopped` when it was stopped, `DreamFailed` for any other failure. */
async function dreamProcess(
  d: DreamCallDeps,
  cmd: Parameters<typeof runWithInput>[0],
  env: Record<string, string>,
  agent: string,
  o: Pick<DreamCall, 'worktree' | 'prompt' | 'timeoutMs' | 'signal' | 'onLine'>,
): Promise<string> {
  const running = d.run(
    { ...cmd, env },
    {
      cwd: o.worktree,
      input: o.prompt,
      timeoutMs: o.timeoutMs,
      env,
      signal: o.signal,
      agent: { tool: agent === 'OpenCode' ? 'opencode' : 'claude-code' },
      ...(o.onLine ? { onLine: o.onLine } : {}),
    },
  );
  let stdout: string;
  try {
    stdout = await abortable(running, o.signal);
  } catch (e) {
    if (o.signal.aborted) {
      // Stopped: give the process time to end before its folders go or are rebuilt.
      await settledWithin(running, RUN_GRACE_MS);
      throw new DreamStopped();
    }
    throw new DreamFailed(runReason(e, o.timeoutMs, agent));
  }
  if (o.signal.aborted) throw new DreamStopped();
  return stdout;
}

/**
 * One agent run of a dream in its worktree, as every dream run is made, on the agent its model names: the dream's
 * own rules, the prompt on stdin. Returns the models other than `model` that answered (empty: the model rule held).
 * Throws `DreamStopped` when `signal` aborted (after giving the process `RUN_GRACE_MS` to end), `DreamFailed` with a
 * fixed phrase for any other failure of the run.
 */
export const dreamCall = (d: DreamCallDeps, o: DreamCall): Promise<string[]> =>
  botAgentOf(o.model) === 'claude' ? claudeCall(d, o) : opencodeCall(d, o);

/** On OpenCode: its environment is applied last, as spawning spreads process.env, then the env given, then the command's own. */
async function opencodeCall(d: DreamCallDeps, o: DreamCall): Promise<string[]> {
  const cmd = d.platform.opencodeCommand(
    undefined,
    dreamArgs(o.model, o.what, o.project),
  );
  const env = dreamEnv(cmd.env ?? {}, {
    model: o.model,
    worktree: o.worktree,
    dataDir: o.dataDir,
    readOnlyWorktree: o.readOnlyWorktree === true,
    ...(o.brainWorktree === undefined
      ? {}
      : { brainWorktree: o.brainWorktree }),
    ...(o.brainPagesOnly ? { brainPagesOnly: true } : {}),
  });
  const stdout = await dreamProcess(d, cmd, env, 'OpenCode', o);
  const session = sessionOf(stdout);
  return otherModels(session ? await d.sessionModels(session) : [], o.model);
}

/** On Claude Code (`claudeDream.ts`): what it used is said as it goes, so the day's limit stops a run under way. */
async function claudeCall(d: DreamCallDeps, o: DreamCall): Promise<string[]> {
  const model = claudeModelOf(o.model);
  if (!model) throw new DreamFailed('Not a model of Claude Code');
  // Beside the data folder, where the run itself cannot write.
  const settingsFile = path.join(path.dirname(o.dataDir), 'claude-dream.json');
  await clearStaged(o.dataDir);
  await fs.writeFile(settingsFile, JSON.stringify(claudeDreamSettings(o)));
  const cmd = d.platform.claudeCommand(
    null,
    claudeDreamArgs(model, settingsFile, o),
    d.claudeBase,
  );
  const meter = messageMeter();
  let stdout: string;
  try {
    stdout = await dreamProcess(
      d,
      cmd,
      { ...cmd.env, ...CLAUDE_DREAM_ENV },
      'Claude Code',
      {
        ...o,
        prompt: o.prompt + stagedNote(o),
        onLine: (line) => {
          if (line.includes('"assistant"')) {
            const e = claudeLineOf(line);
            if (e) {
              meter.add(e);
              d.onUsed?.(o.project, usedOf(meter.requests()), false);
            }
          }
          o.onLine?.(line);
        },
      },
    );
  } catch (e) {
    d.onUsed?.(o.project, usedOf(meter.requests()), true);
    throw e;
  }
  const r = claudeRunOf(stdout);
  d.onUsed?.(o.project, usedOf(r.requests, r.byModel), true);
  // Never the program's own words: they can hold the sessions'.
  if (r.failed) throw new DreamFailed('Claude Code stopped');
  await placeStaged(o);
  // A model's full name carries its family: `claude-sonnet-5-5` is the chosen `sonnet`.
  return Object.keys(r.byModel).filter((m) => !m.includes(model));
}

/** The task a report names: by id (or its digest file, `tasks/<id>.md`), else by label, else the name as given. */
export function taskRef(
  ref: string,
  tasks: Pick<TaskSessions, 'taskId' | 'label'>[],
): { taskId: string; label: string } {
  const file = ref.replace(/^tasks[\\/]/, '').replace(/\.md$/, '');
  const byId =
    tasks.find((t) => t.taskId === ref) ?? tasks.find((t) => t.taskId === file);
  if (byId) return { taskId: byId.taskId, label: byId.label };
  const want = ref.trim().toLowerCase();
  const byLabel =
    tasks.find((t) => t.label.toLowerCase() === want) ??
    (want
      ? tasks
          .filter((t) => {
            const l = t.label.toLowerCase();
            return l !== '' && (l.includes(want) || want.includes(l));
          })
          .sort((a, b) => b.label.length - a.label.length)[0]
      : undefined);
  return byLabel
    ? { taskId: byLabel.taskId, label: byLabel.label }
    : { taskId: ref, label: ref };
}
