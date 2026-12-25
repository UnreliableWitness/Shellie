import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BOT_AGENT_LABELS, claudeModelOf } from '../../../shared/bots';
import { errorMessage } from '../../../shared/errors';
import type { Task } from '../../../shared/types';
import { clip, oneLine } from '../../../shared/text';
import { activeWorkspaces } from '../../../shared/workspaces';
import { OUT_OF_USAGE } from '../../brain/jobReason';
import { isOpencodeModel } from '../../../shared/brain';
import { abortable, RUN_GRACE_MS, settledWithin } from '../../dreams/dreamRun';
import { isInside } from '../../paths';
import type { Platform } from '../../platform/Platform';
import type { endMarked } from '../../platform';
import { watchGroups } from '../../platform/leftovers';
import {
  ExitError,
  programMissing,
  timedOut,
  type runWithInput,
} from '../../services/prSummary';
import type { AgentLaunch } from '../../tasks/agentLaunch';
import { BotCallFailed, BotLimitReached } from '../opencodeBot';
import type { RunLogs } from '../runLog';
import {
  reportKind,
  type BuildAgentCall,
  type BuildCli,
  type Started,
} from './buildCli';
import { holdsWhatWasRead } from '../look/look';
import { LOOK_MS } from '../../../shared/botLook';
import { claudeCli, NO_ACTIVE_TIME } from './claudeCli';
import { opencodeCli } from './opencodeCli';
import { REVIEW_MS, type AgentEnd } from './pipeline';

export { pushNowhere, type BuildAgentCall } from './buildCli';
export { BUILDER_DENY } from './claudeCli';

/**
 * The builder and the reviewer as they really run: an agent program without a screen, with the limits it is held to and
 * how it ended. What differs by program is in `claudeCli.ts`.
 */

const MINUTE = 60_000;

export const BUILD_TIMES = {
  /** The most a review may take. A build gets what is left of its round. */
  review: REVIEW_MS,
  look: LOOK_MS,
  /** How long an agent may say nothing while no tool of it runs. */
  quiet: 10 * MINUTE,
  /** How long it may take to end after its last word. */
  after: MINUTE,
  /**
   * The same while a command of it still runs in the background: it goes on when that ends, a server never does. Below
   * the ten minutes after which Claude Code itself stops waiting.
   */
  background: 8 * MINUTE,
};

/** A line can hold a whole file, and is only understood whole. */
const LINE_MAX = 16 * 1024 * 1024;
const LOG_LINE_MAX = 50_000;
const REASON_MAX = 300;
/** Between two looks at what an agent says beside its output. */
const FOLLOW_MS = 300;

/** Each process the agent starts inherits it, so what is left of them can be found (`endMarked`). */
export const CALL_MARK = 'SHELLIE_BUILD_CALL';

/** `telemetryEnv` without the active time, which would become hours on the task. */
function withoutActiveTime(env: Record<string, string>) {
  const {
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: _,
    OTEL_METRIC_EXPORT_INTERVAL: __,
    ...rest
  } = env;
  return { ...rest, ...NO_ACTIVE_TIME };
}

/** Whether Shellie ended it at its time limit. A time-out the program itself speaks of is a failure of the network. */
const isTimeUp = (e: unknown): boolean =>
  timedOut(e) && !(e instanceof ExitError);

/** Masks a line as the values were before they were written as JSON: a quote or a line break in one is escaped there. */
function maskLine(line: string, mask: (text: string) => string): string {
  const deep = (v: unknown): unknown =>
    typeof v === 'string'
      ? mask(v)
      : Array.isArray(v)
        ? v.map(deep)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]))
          : v;
  let read: unknown;
  try {
    read = JSON.parse(line);
  } catch {
    return mask(line);
  }
  return mask(JSON.stringify(deep(read)));
}

/** The log of one round's builder or reviewer. A call that goes on in the round adds to it. */
export const buildLogId = (
  buildId: string,
  kind: 'build' | 'review',
  round: number,
): string => `${buildId}-${kind}-${round}`;

export type BuildAgentDeps = {
  /** The very one people's tabs start with. */
  launch: Pick<AgentLaunch, 'prepare' | 'build' | 'readOnly'>;
  platform: Pick<Platform, 'claudeCommand'>;
  /** It MUST end the process when `signal` aborts (`runWithInput` does). */
  run: typeof runWithInput;
  endMarked: typeof endMarked;
  /** Whether Claude Code still has the session, as tabs ask it. */
  sessionExists: (id: string) => boolean;
  /** Left out, OpenCode cannot build or review. */
  opencode?: Omit<Parameters<typeof opencodeCli>[0], 'env' | 'remotes'>;
  /** The names of the remotes a worktree has. */
  remotes: (folder: string) => Promise<string[]>;
  logs: Pick<RunLogs, 'start' | 'add' | 'end'>;
  /** Tests only. */
  newId?: () => string;
  env?: NodeJS.ProcessEnv;
  times?: Partial<typeof BUILD_TIMES>;
};

/** The program a bot's model belongs to; null when none here can build with it. */
type CliOf = (model: string) => BuildCli | null;

/** The mark of a call begins with it when it reads a log. */
export const LOOK_MARK = 'look-';

export function buildAgent(d: BuildAgentDeps) {
  const times = { ...BUILD_TIMES, ...d.times };
  const newId = d.newId ?? randomUUID;
  const remotes = async (task: Task) =>
    (
      await Promise.all(
        activeWorkspaces(task).map((w) => d.remotes(w.worktreePath)),
      )
    ).flat();
  const claude = claudeCli({
    launch: d.launch,
    platform: d.platform,
    sessionExists: d.sessionExists,
    remotes,
    newId,
    env: d.env ?? process.env,
  });
  const opencode = d.opencode
    ? opencodeCli({ ...d.opencode, remotes, env: d.env ?? process.env })
    : null;
  const cliOf: CliOf = (model) =>
    claudeModelOf(model) ? claude : isOpencodeModel(model) ? opencode : null;

  /** Empties the call's folder. A wrong path here would delete someone's work. */
  async function emptyOut(o: BuildAgentCall): Promise<void> {
    const folders = o.kind === 'review' ? [o.out, o.work] : [o.out];
    for (const { worktreePath: w } of activeWorkspaces(o.task))
      if (folders.some((f) => isInside(w, f) || isInside(f, w)))
        throw new Error('The folder for the report is in the task’s worktree');
    if (o.kind === 'review' && isInside(o.out, o.work))
      throw new Error('The folder for the report holds what is to be read');
    await fs.rm(o.out, { recursive: true, force: true, maxRetries: 5 });
    await fs.mkdir(o.out, { recursive: true });
  }

  /** A stop is thrown, so that who holds the call to a limit (`withCeiling`) can say which one it was. */
  function stopped(signal: AbortSignal): AgentEnd {
    const why: unknown = signal.reason;
    if (why instanceof BotLimitReached)
      return why.had === 'nothing'
        ? { end: 'no-room' }
        : { end: 'limit', unused: why.had === 'whole' };
    throw new BotCallFailed('stopped');
  }

  async function run(asked: BuildAgentCall): Promise<AgentEnd> {
    let o = asked;
    const cli = cliOf(o.model);
    if (!cli)
      return {
        end: 'failed',
        reason: `Only ${BOT_AGENT_LABELS.claude} can build and review`,
      };
    const resume = o.kind === 'build' ? o.resume : null;
    if (resume !== null && !(await cli.sessionExists(resume, o)))
      return { end: 'session-gone' };
    const timeoutMs =
      o.kind === 'build' ? o.timeLeftMs : o.look ? times.look : times.review;
    if (timeoutMs <= 0) return { end: 'timeout' };
    const session = resume ?? cli.newSession();
    // What a crash of Shellie leaves running is found by this alone.
    const mark = `${reportKind(o) === 'look' ? LOOK_MARK : ''}${newId()}`;
    let start: Started;
    try {
      await emptyOut(o);
      start = await cli.start(o, session, mark);
    } catch (e) {
      return { end: 'failed', reason: o.mask(errorMessage(e)) };
    }
    const { secrets = [] } = start;
    if (secrets.length > 0)
      o = {
        ...o,
        mask: (text) =>
          asked.mask(secrets.reduce((t, s) => t.replaceAll(s, '[key]'), text)),
      };
    try {
      return await begun(cli, o, start, { session, resume, mark, timeoutMs });
    } finally {
      await cli.clean?.(o);
    }
  }

  async function begun(
    cli: BuildCli,
    o: BuildAgentCall,
    start: Started,
    c: {
      session: string | null;
      resume: string | null;
      mark: string;
      timeoutMs: number;
    },
  ): Promise<AgentEnd> {
    const { session, resume, mark, timeoutMs } = c;
    // Before the process is there: whatever happens to Shellie then, the session is known.
    if (resume === null && session !== null) await o.heard.session(session);
    if (o.signal.aborted) return stopped(o.signal);
    await o.heard.mark(mark);
    if (o.signal.aborted) return stopped(o.signal);
    const env = {
      ...(o.practising ? withoutActiveTime(start.env) : start.env),
      [CALL_MARK]: mark,
    };
    const { project, id } = o.log;
    d.logs.start(
      project,
      id,
      o.mask(
        `model: ${o.model}\nsession: ${session ?? 'a new one'}${resume === null ? '' : ' (goes on)'}\nprompt:\n${o.prompt}`,
      ),
      { goesOn: true },
    );
    let error: string | undefined;
    try {
      const end = await converse(
        cli,
        o,
        { ...start, env },
        session,
        resume !== null,
        timeoutMs,
      );
      if (end.end !== 'report')
        error = end.end === 'failed' ? end.reason : end.end;
      return end;
    } catch (e) {
      error = errorMessage(e);
      throw e;
    } finally {
      await d.endMarked(CALL_MARK, mark);
      await d.logs.end(project, id, {
        out: o.out,
        error,
        mask: (text) => maskLine(text, o.mask),
      });
    }
  }

  /** Runs the process to its end and says how that was. */
  async function converse(
    cli: BuildCli,
    o: BuildAgentCall,
    start: Started,
    session: string | null,
    resumed: boolean,
    timeoutMs: number,
  ): Promise<AgentEnd> {
    const agent = cli.listen(o, resumed, start);
    const isLook = reportKind(o) === 'look';
    /** What was told, one after the other; the last is awaited before the call ends. */
    let telling: Promise<void> = Promise.resolve();
    const tell = (say: () => Promise<void>) => {
      telling = telling.then(say).catch(() => undefined);
    };
    let known = session;
    let told = '';
    const helpers = new Set<string>();
    const tellNews = () => {
      const { session: now } = agent;
      if (now !== null && now !== known) {
        known = now;
        tell(() => o.heard.session(now));
      }
      for (const id of agent.helpers?.() ?? [])
        if (!helpers.has(id)) {
          helpers.add(id);
          tell(async () => o.heard.helper?.(id));
        }
      const used = agent.used();
      if (used.tokens === 0 || JSON.stringify(used) === told) return;
      told = JSON.stringify(used);
      tell(() => o.heard.used(used));
    };

    const ending = new AbortController();
    const started = watchGroups(start.named);
    // While it is there: what it started is not known as its own afterwards.
    const stop = () => void started.look().then(() => ending.abort());
    o.signal.addEventListener('abort', stop, { once: true });
    if (o.signal.aborted) ending.abort();
    let quiet = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitForMore = () => {
      clearTimeout(timer);
      if (agent.result)
        timer = setTimeout(
          stop,
          agent.inBackground() ? times.background : times.after,
        );
      else if (!agent.toolRuns())
        timer = setTimeout(() => {
          quiet = true;
          stop();
        }, times.quiet);
    };
    waitForMore();
    const take = (line: string) => {
      const before = agent.result;
      const goesOn = agent.take(line) !== false;
      if (agent.over?.()) stop();
      else if (goesOn) waitForMore();
      if (agent.result && agent.result !== before) void started.look();
      else if (agent.toolRuns() || agent.inBackground()) started.soon();
      tellNews();
      if (isLook && holdsWhatWasRead(line)) return;
      const kept = cli.tidy?.(line) ?? line;
      const masked = maskLine(kept, o.mask);
      d.logs.add(o.log.project, o.log.id, clip(masked, LOG_LINE_MAX));
      // Whole: one that is cut cannot be read.
      o.onLine?.(masked, agent.result || agent.toolRuns() ? null : times.quiet);
    };
    const follow = () => start.follow?.().forEach(take);
    const following = start.follow && setInterval(follow, FOLLOW_MS);
    let failure: unknown = null;
    const running = d.run(
      { command: start.command, args: start.args },
      {
        cwd: start.cwd,
        input: o.prompt,
        timeoutMs,
        env: start.env,
        signal: ending.signal,
        ownGroup: true,
        agent: {
          tool: claudeModelOf(o.model) ? 'claude-code' : 'opencode',
          session: () => agent.session ?? session,
          build: { ...o.build, project: o.log.project, taskId: o.task.id },
        },
        lineMax: LINE_MAX,
        onLine: take,
      },
    );
    try {
      await abortable(running, ending.signal);
    } catch (e) {
      failure = e;
      // The process needs a moment to end before its folder is used again.
      if (ending.signal.aborted) await settledWithin(running, RUN_GRACE_MS);
    } finally {
      clearInterval(following);
      follow();
      clearTimeout(timer);
      o.signal.removeEventListener('abort', stop);
      await started.end();
      await telling;
    }

    const { result } = agent;
    // Cut off by Shellie, or by Claude Code, which does not wait for ever either.
    const leftRunning = agent.leftRunning();
    if (result?.failed === null && !leftRunning) {
      const text = await reportOf(o, agent.said());
      if (text || !agent.silent?.()) return { end: 'report', text };
    }
    if (o.signal.aborted) return stopped(o.signal);
    const why = result ? result.failed : failure ? errorMessage(failure) : '';
    if (result?.limit || (!result && OUT_OF_USAGE.test(why ?? '')))
      return { end: 'limit', unused: false };
    if (quiet)
      return {
        end: 'failed',
        reason: `${cli.name} went quiet: the model may be unreachable`,
      };
    if (isTimeUp(failure) && (!result || leftRunning))
      return { end: 'timeout' };
    if (leftRunning)
      return {
        end: 'failed',
        reason: `${cli.name} was cut off: it waited for a command it had left running in the background`,
      };
    if (programMissing(failure))
      return {
        end: 'failed',
        reason: `${cli.name} (${cli.program}) was not found`,
      };
    if (resumed && why && cli.saysGone(why)) return { end: 'session-gone' };
    return {
      end: 'failed',
      reason: clip(
        `${cli.name} stopped${why ? `: ${oneLine(o.mask(why))}` : ' before it was done'}`,
        REASON_MAX,
      ),
    };
  }

  /** The report file, else the report as the agent said it; empty when there is neither. */
  async function reportOf(
    o: BuildAgentCall,
    said: string | null,
  ): Promise<string> {
    const written = await fs
      .readFile(path.join(o.out, 'report.json'), 'utf8')
      .catch(() => '');
    return maskLine(written.trim() || (said ?? ''), o.mask);
  }

  return { run };
}
