import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { BOT_AGENT_LABELS, claudeModelOf } from '../../../shared/bots';
import type { BrainModel } from '../../../shared/brain';
import type { BudgetTokens } from '../../../shared/budget';
import { errorMessage } from '../../../shared/errors';
import { clip, oneLine } from '../../../shared/text';
import type { Task } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import { OUT_OF_USAGE } from '../../brain/jobReason';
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
import { claudeConfigDir } from '../../services/claudeSessions';
import {
  terminalWorkspace,
  type AgentLaunch,
  type LaunchDef,
} from '../../tasks/agentLaunch';
import {
  claudeLineOf,
  messageMeter,
  rulePaths,
  tokensFrom,
  usedOf,
  type ClaudeLine,
} from '../claudeBot';
import { BotCallFailed, BotLimitReached } from '../opencodeBot';
import { obj, saidIn } from '../report';
import type { RunLogs } from '../runLog';
import { REVIEW_MS, type AgentEnd, type Heard } from './pipeline';

/**
 * The builder and the reviewer as they really run: Claude Code without a screen.
 *
 * The builder is an agent of the task as one in a tab is, with the person's own settings and hooks, but nobody answers it: it is
 * asked nothing and may do everything its deny rules do not name. The reviewer gets nothing of the person or the
 * repository: it stands in a folder of its own, where Claude Code finds no settings, reads the worktrees from there,
 * and writes only its report.
 */

const NAME = BOT_AGENT_LABELS.claude;
const MINUTE = 60_000;

export const BUILD_TIMES = {
  /** The most a review may take. A build gets what is left of its round. */
  review: REVIEW_MS,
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

/** Each process the agent starts inherits it, so what is left of them can be found (`endMarked`). */
export const CALL_MARK = 'SHELLIE_BUILD_CALL';

/**
 * What the builder is denied beside what a tab is. The rules match how a command begins; a push written in another way
 * stops at the address `pushNowhere` gives. The tools ask a person something, leave the task's worktree, reach the person
or their other sessions, or go on after the call.
 */
const PUSHES = [
  'git push',
  'git.exe push',
  'git send-pack',
  'git subtree push',
  'git lfs push',
  'gh pr create',
  'gh pr merge',
  'az repos pr create',
];
export const BUILDER_DENY = [
  ...['Bash', 'PowerShell'].flatMap((tool) =>
    PUSHES.map((c) => `${tool}(${c}:*)`),
  ),
  'AskUserQuestion',
  'EnterPlanMode',
  'EnterWorktree',
  'SendMessage',
  'PushNotification',
  'RemoteTrigger',
  'CronCreate',
  'ScheduleWakeup',
  'SavePlugin',
];

const START =
  'You work on it by yourself: nobody watches or answers. The first message says what to do.';

/** Said on every call: one JSON line for each thing the agent does. */
const headless = (model: BrainModel, mode: string): string[] => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--model',
  model,
  '--permission-mode',
  mode,
];

type Env = Record<string, unknown>;

/**
 * Gives `origin` a push address that does not work, after what any of `envs` already tells git. The empty one first
 * clears a push address of the clone's own.
 */
export function pushNowhere(...envs: Env[]): Record<string, string> {
  const at = Math.max(
    0,
    ...envs
      .map((e) => Number(e.GIT_CONFIG_COUNT ?? 0))
      .filter(Number.isSafeInteger),
  );
  return {
    GIT_CONFIG_COUNT: String(at + 2),
    [`GIT_CONFIG_KEY_${at}`]: 'remote.origin.pushurl',
    [`GIT_CONFIG_VALUE_${at}`]: '',
    [`GIT_CONFIG_KEY_${at + 1}`]: 'remote.origin.pushurl',
    [`GIT_CONFIG_VALUE_${at + 1}`]: 'shellie-does-the-pushing://no',
  };
}

/** The main checkout of a worktree; null when `folder` is no worktree of one. */
async function mainCheckout(folder: string): Promise<string | null> {
  try {
    const file = await fs.readFile(path.join(folder, '.git'), 'utf8');
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(file)?.[1];
    if (!named) return null;
    const gitDir = path.resolve(folder, named);
    const common = path.resolve(
      gitDir,
      (await fs.readFile(path.join(gitDir, 'commondir'), 'utf8')).trim(),
    );
    return path.basename(common) === '.git' ? path.dirname(common) : null;
  } catch {
    return null;
  }
}

/** `env` of the settings files Claude Code reads for a tab in `folder`: it lays them over its environment. */
async function settingsEnvs(
  folder: string,
  processEnv: NodeJS.ProcessEnv,
): Promise<Env[]> {
  const main = await mainCheckout(folder);
  const files = [
    path.join(claudeConfigDir(processEnv), 'settings.json'),
    path.join(folder, '.claude', 'settings.json'),
    path.join(folder, '.claude', 'settings.local.json'),
    ...(main ? [path.join(main, '.claude', 'settings.local.json')] : []),
  ];
  return Promise.all(
    files.map(async (file) => {
      try {
        const text = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
        return obj(obj(JSON.parse(text))?.env) ?? {};
      } catch {
        // Not there, or not one Claude Code can read either.
        return {};
      }
    }),
  );
}

const NO_ACTIVE_TIME = { OTEL_METRICS_EXPORTER: 'none' };

/** `telemetryEnv` without the active time, which would become hours on the task. */
function withoutActiveTime(env: Record<string, string>) {
  const {
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: _,
    OTEL_METRIC_EXPORT_INTERVAL: __,
    ...rest
  } = env;
  return { ...rest, ...NO_ACTIVE_TIME };
}

/** What the reviewer may do, as Claude Code's settings: read `read`, write in `out`. */
export function reviewSettings(o: {
  read: string[];
  out: string;
  worktrees: string[];
  deny: string[];
}) {
  const inside = (folder: string) => rulePaths(folder).map((p) => `${p}/**`);
  return {
    disableAllHooks: true,
    permissions: {
      allow: [
        ...[...o.read, o.out].flatMap(inside).map((p) => `Read(${p})`),
        // `Edit` is the rule that governs writing a file.
        ...inside(o.out).map((p) => `Edit(${p})`),
      ],
      deny: [
        ...o.deny,
        ...o.worktrees.flatMap(inside).map((p) => `Edit(${p})`),
        // The task's brief and what the builder may have noted there: a reviewer judges without them.
        ...o.worktrees
          .flatMap((w) => inside(path.join(w, '.shellie')))
          .map((p) => `Read(${p})`),
      ],
      additionalDirectories: [...o.read, o.out],
    },
  };
}

const rows = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.map(obj).filter((x) => x !== null) : [];

/** The fenced blocks of a text, whatever language they name. */
function fencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  let open: { fence: string; lines: string[] } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (fence) open = { fence: fence[1], lines: [] };
    } else if (fence?.[1].startsWith(open.fence) && fence[2].trim() === '') {
      blocks.push(open.lines.join('\n'));
      open = null;
    } else open.lines.push(line);
  }
  return blocks;
}

/** The last JSON in a text that looks like the report of this kind of call: fenced, else the whole of the text. */
function lastReport(text: string, kind: 'build' | 'review'): string | null {
  const whole = text.slice(
    Math.max(text.indexOf('{'), 0),
    text.lastIndexOf('}') + 1,
  );
  return (
    [whole, ...fencedBlocks(text)].findLast((c) => {
      try {
        const r = obj(JSON.parse(c));
        return r !== null && (kind === 'build' ? 'result' : 'criteria') in r;
      } catch {
        return false;
      }
    }) ?? null
  );
}

type ByModel = Record<string, BudgetTokens>;

/** Two counts of the same use, each of which can miss a part: the most of either. */
function mostOf(a: ByModel, b: ByModel): ByModel {
  const all = { ...a };
  for (const [model, t] of Object.entries(b)) {
    const most = { ...(all[model] ?? t) };
    for (const k of Object.keys(t) as (keyof BudgetTokens)[])
      most[k] = Math.max(most[k], t[k]);
    all[model] = most;
  }
  return all;
}

/** The model of a message Claude Code wrote itself, as at a limit: it used nothing and has no price. */
const SYNTHETIC = '<synthetic>';

/** What an agent's output says as it comes. */
function listener(kind: 'build' | 'review', resumed: boolean) {
  const meter = messageMeter();
  /** What the results say was used. */
  let told: ByModel = {};
  let model = '';
  /** The tool calls without an answer yet. */
  const open = new Set<unknown>();
  let background = 0;
  /** What it waited for in the background has ended after its result: it goes on, unless it was made to stop. */
  let turnDue = false;
  let message: unknown = null;
  /** What the last message of the agent itself says, and the result after it. */
  let lastSaid: string[] = [];
  let resultSaid: string[] = [];

  /**
   * The messages tell the output only in part, the results all of it. `modelUsage` is of every model, over the whole
   * session: of one that goes on it holds the earlier calls too (seen with 2.1.356). There `usage` is taken, which is
   * of the one result.
   */
  const count = (e: ClaudeLine): void => {
    if (!resumed) {
      for (const [m, u] of Object.entries(e.modelUsage ?? {}))
        if (m !== SYNTHETIC) told[m] = tokensFrom(u);
      return;
    }
    const usage = obj(e.usage);
    if (!usage || !model) return;
    const own = tokensFrom(usage);
    const sum = (told[model] ??= tokensFrom({}));
    for (const k of Object.keys(own) as (keyof BudgetTokens)[])
      sum[k] += own[k];
  };

  const newTurn = (): void => {
    heard.result = null;
    turnDue = false;
    lastSaid = [];
    resultSaid = [];
  };

  const heard = {
    session: null as string | null,
    /**
     * How the agent says its last turn ended: null while it did not, `failed` null when it ended well. While a command
     * runs in the background it can go on after it and end again.
     */
    result: null as { failed: string | null; limit: boolean } | null,
    /** The report when it said it, at the very end, instead of writing the file. */
    said: () =>
      lastReport(resultSaid.join('\n'), kind) ??
      lastReport(lastSaid.join('\n'), kind),
    toolRuns: () => open.size > 0,
    inBackground: () => background > 0,
    /** Its last word was that it waits for a command in the background. */
    leftRunning: () =>
      turnDue || (heard.result?.failed === null && background > 0),
    used: () => usedOf(mostOf(meter.byModel(), told)),
    take(e: ClaudeLine, line: string): void {
      if (typeof e.session_id === 'string' && e.session_id)
        heard.session = e.session_id;
      if (e.type === 'system' && e.subtype === 'init') newTurn();
      if (e.type === 'system' && e.subtype === 'background_tasks_changed') {
        const now = Array.isArray(e.tasks) ? e.tasks.length : 0;
        if (background > 0 && now === 0 && heard.result?.failed === null) {
          newTurn();
          turnDue = true;
        }
        background = now;
      }
      const main = typeof e.parent_tool_use_id !== 'string';
      const content = rows(e.message?.content);
      if (e.type === 'assistant') {
        const real = e.message?.model !== SYNTHETIC;
        if (real) meter.add(e);
        // The agent only goes on when every tool it called has answered.
        if (main && e.message?.id !== message) {
          message = e.message?.id;
          if (real) model = String(e.message?.model);
          open.clear();
          newTurn();
        }
        for (const c of content) if (c.type === 'tool_use') open.add(c.id);
        if (main) lastSaid.push(...saidIn(line));
      }
      if (e.type === 'user')
        for (const c of content)
          if (c.type === 'tool_result') open.delete(c.tool_use_id);
      if (e.type !== 'result') return;
      open.clear();
      turnDue = false;
      resultSaid = saidIn(line);
      count(e);
      if (e.is_error !== true && e.subtype === 'success') {
        heard.result = { failed: null, limit: false };
        return;
      }
      const why = [e.result, ...(Array.isArray(e.errors) ? e.errors : [])]
        .filter((x): x is string => typeof x === 'string' && x !== '')
        .join(' ');
      heard.result = {
        failed: why || String(e.subtype ?? 'without a reason'),
        limit: e.api_error_status === 429 || OUT_OF_USAGE.test(why),
      };
    },
  };
  return heard;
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
  logs: Pick<RunLogs, 'start' | 'add' | 'end'>;
  /** Tests only. */
  newId?: () => string;
  env?: NodeJS.ProcessEnv;
  times?: Partial<typeof BUILD_TIMES>;
};

export type BuildAgentCall = {
  task: Task;
  /** The bot's model (`claude-code:sonnet`). */
  model: string;
  prompt: string;
  /**
   * The folder the prompt names for the report, for this call only: it is emptied first. Outside every worktree, and
   * for a reviewer outside the bots' folder too, or the ledger counts it as the bot's and not as the task's.
   */
  out: string;
  /** Its hours do not count (`isUnbilled`). */
  practising: boolean;
  log: { project: string; id: string };
  /** Takes secret values out of a text (`LeakWatch.mask`). */
  mask: (text: string) => string;
  heard: Heard;
  /** Aborted with a `BotLimitReached` as its reason, the call ended at a limit. */
  signal: AbortSignal;
  /** Each line the agent prints, masked (`buildStepOf`). */
  onLine?: (line: string) => void;
} & (
  | {
      kind: 'build';
      resume: string | null;
      /** `BuildAsk.timeLeftMs`: the call's time limit. */
      timeLeftMs: number;
    }
  /** `work`: where the reviewer stands, a sibling of `out` that holds the item and the diffs. Always a new session. */
  | { kind: 'review'; work: string }
);

type Started = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
};

export function buildAgent(d: BuildAgentDeps) {
  const times = { ...BUILD_TIMES, ...d.times };
  const newId = d.newId ?? randomUUID;
  const processEnv = d.env ?? process.env;

  async function builder(
    o: Extract<BuildAgentCall, { kind: 'build' }>,
    model: BrainModel,
    session: string,
  ): Promise<Started> {
    const def: LaunchDef = {
      kind: 'claude',
      label: 'Implementer',
      sessionId: session,
    };
    const prepared = await d.launch.prepare(o.task, def);
    const folder = terminalWorkspace(o.task, def).worktreePath;
    // In the settings file too: `env` in the settings of the person or the repository goes over the process's own.
    const noPush = pushNowhere(
      processEnv,
      ...(await settingsEnvs(folder, processEnv)),
    );
    const start = d.launch.build(o.task, def, prepared, {
      resume: o.resume !== null,
      claude: {
        // No MCP servers: a tab asks before it uses a tool of one. This agent would not, and the person's servers
        // can write to the tracker and send mail.
        flags: [...headless(model, 'bypassPermissions'), '--strict-mcp-config'],
        deny: BUILDER_DENY,
        start: START,
        env: { ...noPush, ...(o.practising ? NO_ACTIVE_TIME : {}) },
      },
    });
    return {
      ...start,
      env: {
        ...start.env,
        // As a tab has them. It has no tab: one that Shellie itself was started in is not its own.
        SHELLIE_TASK_ID: o.task.id,
        MIAC_TASK_ID: o.task.id,
        SHELLIE_TERMINAL_ID: '',
        ...noPush,
      },
    };
  }

  async function reviewer(
    o: Extract<BuildAgentCall, { kind: 'review' }>,
    model: BrainModel,
    session: string,
  ): Promise<Started> {
    // The one place it still reads settings from.
    if (existsSync(path.join(o.work, '.claude')))
      throw new Error('The folder of the review holds Claude Code settings');
    const prepared = await d.launch.prepare(o.task, {
      kind: 'claude',
      label: 'Implementer',
    });
    const { read, deny, env } = d.launch.readOnly(o.task, prepared);
    const file = path.join(path.dirname(o.out), 'review-settings.json');
    await fs.writeFile(
      file,
      JSON.stringify(
        reviewSettings({
          read: [...read, o.work],
          out: o.out,
          worktrees: activeWorkspaces(o.task).map((w) => w.worktreePath),
          deny,
        }),
      ),
    );
    const cmd = d.platform.claudeCommand(null, [
      ...headless(model, 'dontAsk'),
      '--session-id',
      session,
      '--tools',
      'Read,Glob,Grep,Write',
      '--strict-mcp-config',
      '--disable-slash-commands',
      // Only `.claude/settings.local.json` of the folder it stands in, which is not there.
      '--setting-sources',
      'local',
      '--settings',
      file,
    ]);
    return {
      command: cmd.command,
      args: cmd.args,
      cwd: o.work,
      env: {
        ...env,
        ...cmd.env,
        // The repository's instructions are for it to read, not to follow: the builder may have changed them.
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      },
    };
  }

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

  async function run(o: BuildAgentCall): Promise<AgentEnd> {
    const model = claudeModelOf(o.model);
    if (!model)
      return { end: 'failed', reason: `Only ${NAME} can build and review` };
    const resume = o.kind === 'build' ? o.resume : null;
    if (resume !== null && !d.sessionExists(resume))
      return { end: 'session-gone' };
    const timeoutMs = o.kind === 'build' ? o.timeLeftMs : times.review;
    if (timeoutMs <= 0) return { end: 'timeout' };
    const session = resume ?? newId();
    let start: Started;
    try {
      await emptyOut(o);
      start = await (o.kind === 'build'
        ? builder(o, model, session)
        : reviewer(o, model, session));
    } catch (e) {
      return { end: 'failed', reason: o.mask(errorMessage(e)) };
    }
    // Before the process is there: whatever happens to Shellie then, the session is known.
    if (resume === null) await o.heard.session(session);
    if (o.signal.aborted) return stopped(o.signal);
    // Before it too: what a crash of Shellie leaves running is found by this alone.
    const mark = newId();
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
        `model: ${o.model}\nsession: ${session}${resume === null ? '' : ' (goes on)'}\nprompt:\n${o.prompt}`,
      ),
      { goesOn: true },
    );
    let error: string | undefined;
    try {
      const end = await converse(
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
    o: BuildAgentCall,
    start: Started,
    session: string,
    resumed: boolean,
    timeoutMs: number,
  ): Promise<AgentEnd> {
    const agent = listener(o.kind, resumed);
    /** What was told, one after the other; the last is awaited before the call ends. */
    let telling: Promise<void> = Promise.resolve();
    const tell = (say: () => Promise<void>) => {
      telling = telling.then(say).catch(() => undefined);
    };
    let known = session;
    let told = '';
    const tellNews = () => {
      const { session: now } = agent;
      if (now !== null && now !== known) {
        known = now;
        tell(() => o.heard.session(now));
      }
      const used = agent.used();
      if (used.tokens === 0 || JSON.stringify(used) === told) return;
      told = JSON.stringify(used);
      tell(() => o.heard.used(used));
    };

    const ending = new AbortController();
    // The session is in the command, and no two calls run in one.
    const started = watchGroups(session);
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
        lineMax: LINE_MAX,
        onLine: (line) => {
          const e = claudeLineOf(line);
          if (e) agent.take(e, line);
          waitForMore();
          if (e?.type === 'result') void started.look();
          else if (agent.toolRuns() || agent.inBackground()) started.soon();
          tellNews();
          const masked = clip(maskLine(line, o.mask), LOG_LINE_MAX);
          d.logs.add(o.log.project, o.log.id, masked);
          o.onLine?.(masked);
        },
      },
    );
    try {
      await abortable(running, ending.signal);
    } catch (e) {
      failure = e;
      // The process needs a moment to end before its folder is used again.
      if (ending.signal.aborted) await settledWithin(running, RUN_GRACE_MS);
    } finally {
      clearTimeout(timer);
      o.signal.removeEventListener('abort', stop);
      await started.end();
      await telling;
    }

    const { result } = agent;
    // Cut off by Shellie, or by Claude Code, which does not wait for ever either.
    const leftRunning = agent.leftRunning();
    if (result?.failed === null && !leftRunning)
      return { end: 'report', text: await reportOf(o, agent.said()) };
    if (o.signal.aborted) return stopped(o.signal);
    const why = result ? result.failed : failure ? errorMessage(failure) : '';
    if (result?.limit || (!result && OUT_OF_USAGE.test(why ?? '')))
      return { end: 'limit', unused: false };
    if (quiet)
      return {
        end: 'failed',
        reason: `${NAME} went quiet: the model may be unreachable`,
      };
    if (isTimeUp(failure) && (!result || leftRunning))
      return { end: 'timeout' };
    if (leftRunning)
      return {
        end: 'failed',
        reason: `${NAME} was cut off: it waited for a command it had left running in the background`,
      };
    if (programMissing(failure))
      return { end: 'failed', reason: `${NAME} (claude) was not found` };
    if (resumed && why && /no conversation found/i.test(why))
      return { end: 'session-gone' };
    return {
      end: 'failed',
      reason: clip(
        `${NAME} stopped${why ? `: ${oneLine(o.mask(why))}` : ' before it was done'}`,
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
