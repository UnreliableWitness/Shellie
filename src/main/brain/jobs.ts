import {
  brainAgentOf,
  claudeModelOf,
  CODEX_BOT,
  codexModelOf,
} from '../../shared/agentModel';
import type { BudgetStop } from '../../shared/unattended';
import { OWN_WORK_SHARE } from '../../shared/brain';
import { WORK_OF, type BrainWork } from '../../shared/brainWork';
import { MIRROR_SOURCE } from './pictures';
import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { errorMessage } from '../../shared/errors';
import { checkoutTop } from '../agents/checkout';
import { toRel } from '../paths';
import { dayKey } from '../../shared/time';
import {
  BRAIN_JOB_TITLE,
  brainTaskId,
  isBookJob,
  SOURCE_JOB_KINDS,
  SYNC_TIMEOUT_MS,
  type BrainAgent,
  type BrainJob,
  type BrainJobKind,
  type BrainModel,
  isBrainModel,
  isOpencodeModel,
  opencodeModelArg,
} from '../../shared/brain';
import type { Platform } from '../platform/Platform';
import {
  claudeResultWithSession,
  ExitError,
  type runWithInput,
} from '../agents/run';
import type { AskProgress, AskStep } from '../../shared/askProgress';
import {
  claudeEvent,
  claudeStreamResult,
  codexStep,
  isClaudeResultLine,
  opencodeStep,
  progressLog,
} from '../ask/steps';
import { TOOLS_TOKEN } from '../agents/closedCodex';
import {
  CLAUDE_UNATTENDED,
  closedInClaude,
  PERSON_SETTINGS,
} from '../agents/claudeUnattended';
import type { FolderRules } from '../agents/folderRules';
import { AS_AGENT, rulesOf, unattendedEnv } from '../agents/opencodeUnattended';
import { closedIn, SettingsRefusal } from '../agents/opencodePerson';
import { PluginRefusal, prepareOpencodeRun } from '../agents/opencodeRun';
import { UnguardedRun } from '../agents/opencodeWriteGuard';
import type { CodexHere } from '../bots/codexHere';
import { jobSubject } from './brainCommits';
import { brainCodexCall } from './codexBrain';
import { historyWatch, type HistorySeen } from './historyWatch';
import { brainJobReason } from './jobReason';
import {
  claudeJobSettings,
  claudeServers,
  jobNote,
  opencodeJobConfig,
  pastProxy,
  startJobTools,
  whyLinked,
  whyNoHistory,
  type JobTools,
} from './jobTools';
import { opencodeResultWithSession } from './opencodeResult';
import { acquireLock, readState, releaseLock, writeState } from './state';
import type { RelateInput } from './project/relateAgent';
import { argumentOf, skillText } from './skillText';
import { brainOpencodePermission, opencodeAsk } from './templates';

const MAX_JOBS = 50;
const JOB_TIMEOUT_MS = 600_000;
/** A long read is read from many pages and written in one go: it gets twice the time of another job. */
const WRITE_TIMEOUT_MS = 1_200_000;

/** What a brain job can do by itself: read, search, write and edit files. Shellie does the rest for it (`jobTools.ts`). */
const JOB_TOOLS = 'Read,Glob,Grep,Write,Edit';

function brainJobFlags(model: BrainModel, tools = JOB_TOOLS): string[] {
  return [
    '-p',
    // A stream of events, so the run's steps can be shown while it goes; the result is its last line.
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    '--permission-mode',
    'acceptEdits',
    // The tools a skill uses and no others: every tool a run has is described to the model on each request, and the
    // full set costs about 16,000 tokens a request more than these and Bash (measured 2026-12-16).
    // No tools at all is one argument, `--tools=`: an empty argument of its own is lost on Windows through an npm
    // shim's PowerShell command line (checked with the real CLI on 2026-12-22: `--tools=` gives none).
    ...(tools === '' ? ['--tools='] : ['--tools', tools]),
    '--strict-mcp-config',
    ...PERSON_SETTINGS,
  ];
}

/** The kinds that never run without rights of their own; their input is their skill's whole argument. */
const OWN_RIGHTS: ReadonlySet<BrainJobKind> = new Set([
  'relate',
  'link',
  'ways',
  'steps',
]);
/**
 * The kinds whose run is never put back when it stopped or failed: the agent has no tools, so whatever changed in the
 * brain meanwhile is a person's.
 */
const NOTHING_TO_PUT_BACK: ReadonlySet<BrainJobKind> = new Set([
  'ways',
  'steps',
]);
/** What a ways job says when its agent failed: the agent's own words can hold the person's. */
export const WAYS_RUN_FAILED =
  'The agent stopped before it had an answer. Nothing was kept.';
/** The hook that gives such a job its rights was not wired. */
const NO_RIGHTS = 'This job’s rights were not prepared; nothing ran.';

/** A headless job's own variables on top of the telemetry env: the brain's pseudo task id, as a brain terminal has. */
export function brainJobEnv(
  brainId: string,
  base: Record<string, string>,
): Record<string, string> {
  return {
    ...base,
    SHELLIE_TASK_ID: brainTaskId(brainId),
    SHELLIE_BRAIN_ID: brainId,
  };
}

/** `opencode run` for a job: json events, and the model only when a valid one is set. The prompt goes on stdin, as plain text. */
export function opencodeJobArgs(
  kind: BrainJobKind,
  model: string | null,
): string[] {
  const m = opencodeModelArg(model);
  return [
    'run',
    '--format',
    'json',
    ...AS_AGENT,
    '--title',
    `${BRAIN_JOB_TITLE}: ${kind}`,
    ...(m ? ['-m', m] : []),
  ];
}

/**
 * The brain terminal's env on OpenCode: the brain's own permission rules as the inline config, so an inherited one
 * cannot loosen them; `plugin` (the terminal's attention plugin) is loaded through it too.
 */
export function opencodeTerminalEnv(
  base: Record<string, string>,
  plugin: string | null,
): Record<string, string> {
  return {
    ...base,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      permission: brainOpencodePermission(),
      ...(plugin ? { plugin: [plugin] } : {}),
    }),
  };
}

/**
 * Why an OpenCode run failed: the error event it printed, or that the program is missing. The output is kept on the
 * error (an ExitError's), so `brainJobReason` can read OpenCode's later error events too.
 */
export function opencodeFailure(e: unknown): Error {
  if (
    e instanceof UnguardedRun ||
    e instanceof SettingsRefusal ||
    e instanceof PluginRefusal
  )
    return e;
  const code = (e as NodeJS.ErrnoException).code;
  const exit = e instanceof ExitError ? e : null;
  const failure = (message: string) =>
    exit
      ? new ExitError(message, exit.exitCode, exit.stdout)
      : new Error(message);
  if (code === 'ENOENT' || exit?.exitCode === 127)
    return failure('OpenCode (opencode) was not found');
  if (exit && exit.stdout.trim()) {
    try {
      opencodeResultWithSession(exit.stdout);
    } catch (parsed) {
      if ((parsed as Error).message.startsWith('OpenCode stopped'))
        return failure((parsed as Error).message);
    }
  }
  return failure(`OpenCode stopped (${errorMessage(e)})`);
}

/**
 * The same, and that the chosen model is not there: OpenCode (1.19.3) then says no more than "Unexpected server error", so
 * its list is asked.
 */
export async function opencodeFailureOf(
  d: Pick<BrainJobDeps, 'platform' | 'run'>,
  dir: string,
  model: string | null,
  e: unknown,
): Promise<Error> {
  const failure = opencodeFailure(e);
  if (!model || !failure.message.includes('Unexpected server error'))
    return failure;
  const list = await d
    .run(d.platform.opencodeCommand(undefined, ['models']), {
      cwd: dir,
      input: '',
      timeoutMs: 15_000,
      env: unattendedEnv(dir),
    })
    .catch(() => '');
  const models = list.split(/\r?\n/).map((l) => l.trim());
  return !models.some(isOpencodeModel) || models.includes(model)
    ? failure
    : new Error(
        `Model not found: ${model}. Add it to your own OpenCode settings: those of the brain's folder do not count here.`,
      );
}

/**
 * Why a Claude Code run failed: the error its result line gave (a run that is not signed in exits 1 with nothing on
 * stderr, so the runner's own message says only the exit code), else what the runner threw. The output stays on it.
 */
function claudeFailure(e: unknown, resultLine: string | null): unknown {
  if (!resultLine || !(e instanceof ExitError)) return e;
  try {
    claudeResultWithSession(resultLine);
  } catch (parsed) {
    return new ExitError((parsed as Error).message, e.exitCode, e.stdout);
  }
  return e;
}

/** What OpenCode gets on stdin: which skill to follow, with the prompt without its leading `/<kind>` as the argument. */
const opencodeInput = (kind: string, input: string): string =>
  opencodeAsk(kind, argumentOf(kind, input));

/** Whether a job is about what changed since an earlier commit, so it is of no use without git's history. */
const needsHistory = (job: BrainJob, input: string): boolean =>
  (job.kind === 'sync' && !isBookJob(job)) ||
  (job.kind === 'write' && input.startsWith('/write update '));

/** Its answer rests on less than it needed, so what it wrote is put back. */
class NotKept extends Error {}
const NOT_FOUND =
  'The agent could not reach Shellie’s tools for this job, so nothing was kept.';
const NOT_ASKED =
  'The agent did not look at what changed, so nothing was kept.';

/** Whether a line of the agent's output shows that it began without the tools of the job. */
function beganWithout(line: string, tools: JobTools): boolean {
  const isClaude = line.includes('"mcp_servers"');
  if (!isClaude && !line.includes('"step_start"')) return false;
  let e: { type?: unknown; subtype?: unknown; mcp_servers?: unknown };
  try {
    e = JSON.parse(line) as typeof e;
  } catch {
    return false;
  }
  // OpenCode says nothing of its servers, but asks for the tools before its first step.
  if (e.type === 'step_start') return !tools.wasFound();
  return (
    e.type === 'system' &&
    e.subtype === 'init' &&
    Array.isArray(e.mcp_servers) &&
    !e.mcp_servers.some(
      (x: { name?: unknown; status?: unknown }) =>
        x?.name === 'shellie' &&
        (x.status === 'connected' || x.status === 'pending'),
    )
  );
}

/** A job's own rights: Claude Code's tools, extra flags, settings and model, OpenCode's permission. */
export type JobRights = {
  claudeTools: string;
  claudeFlags: string[];
  /**
   * Claude Code settings for this run (its permission rules), handed over in a file (`--settings`), so the command
   * line stays short however many rules there are: Windows cuts a command line through a `.cmd` shim at 8,191
   * characters. The file is in a temporary folder of its own, removed after the run.
   */
  claudeSettings?: { permissions: { deny: string[] } };
  opencodePermission: object;
  /** The repositories a relate job reads beside the brain, for Codex: all else there follows from the kind. */
  repositories?: RelateInput;
};

const SETTINGS_PREFIX = 'shellie-job-';
const DAY_MS = 86_400_000;

/**
 * Removes settings folders of earlier runs older than a day: a run Shellie was killed during (a crash, a forced quit)
 * never removed its own. Best effort: a folder that cannot be read or removed is left.
 */
export async function sweepSettingsFolders(base = tmpdir()): Promise<void> {
  const names = await readdir(base).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((n) => n.startsWith(SETTINGS_PREFIX))
      .map(async (n) => {
        const dir = path.join(base, n);
        const st = await stat(dir).catch(() => null);
        if (st?.isDirectory() && Date.now() - st.mtimeMs > DAY_MS)
          await rm(dir, { recursive: true, force: true }).catch(
            () => undefined,
          );
      }),
  );
}

/** What Claude Code gets in a file for one of its flags. */
type FlagFiles = { '--settings': object; '--mcp-config'?: object };

/**
 * Runs `use` with a file for each of the flags, holding its value; their folder is removed after. The settings get what
 * every run without a person has.
 */
async function withFlagFiles<T>(
  files: FlagFiles,
  use: (flags: string[]) => Promise<T>,
): Promise<T> {
  await sweepSettingsFolders();
  const dir = await mkdtemp(path.join(tmpdir(), SETTINGS_PREFIX));
  try {
    const flags: string[] = [];
    for (const [flag, value] of Object.entries({
      ...files,
      '--settings': { ...files['--settings'], env: CLAUDE_UNATTENDED },
    })) {
      const file = path.join(dir, `${flag.replace(/^-+/, '')}.json`);
      await writeFile(file, JSON.stringify(value));
      flags.push(flag, file);
    }
    return await use(flags);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The same with a settings file only. */
export const withSettingsFile = <T>(
  settings: object,
  use: (file: string) => Promise<T>,
): Promise<T> =>
  withFlagFiles({ '--settings': settings }, ([, file]) => use(file!));

/**
 * What Claude Code gets on stdin for a brain's skill, given as `/<skill> <argument>`: the skill's own text, then the
 * argument, as Claude Code itself gives them. The run does not load what the brain's folder has for Claude Code
 * (`PERSON_SETTINGS`), and the skills are a part of that.
 */
export async function claudeSkillInput(
  dir: string,
  input: string,
): Promise<string> {
  const [, kind, argument = ''] = /^\/([a-z]+)(?: ([^]*))?$/.exec(input) ?? [];
  if (!kind) return input;
  const skill = await skillText(dir, kind, argument);
  // Jobs wait while a brain's skills are not there: Claude Code says it when one is gone all the same.
  if (skill === null) return input;
  const after = argument && !skill.isFilled ? `\n\nARGUMENTS: ${argument}` : '';
  return `Follow the \`${kind}\` skill of this brain exactly. Base directory for this skill: ${skill.folder}\n\n${skill.text}${after}`;
}

/** What a hook's `promptFor` answers: the default prompt (undefined), its own, or a text for a job with nothing to do. */
export type JobPrompt = string | { skip: string } | undefined;

export type BrainJobDeps = {
  platform: Pick<
    Platform,
    'claudeCommand' | 'opencodeCommand' | 'codexCommand'
  >;
  run: typeof runWithInput;
  codex: CodexHere;
  /** The full environment of the spawned process. */
  env: (brainId: string) => Record<string, string>;
  usedToday: (brainId: string) => number;
  /** Fetches what `usedToday` needs without holding up the window; `usedToday` reads it itself when this failed. */
  readUsed?: (brainId: string) => Promise<unknown>;
  cap: (brainId: string) => number;
  brainDir: (brainId: string) => string;
  /** The Claude Code model for a kind of work. */
  model: (brainId: string, work: BrainWork) => BrainModel;
  /** The agent a job of the brain runs on. */
  agent: (brainId: string) => BrainAgent;
  /** The OpenCode model (`provider/model`); null is OpenCode's own default. */
  opencodeModel: (brainId: string, work: BrainWork) => string | null;
  /** The Codex model, by Codex's own name; null is the first that Codex lists. */
  codexModel: (brainId: string, work: BrainWork) => string | null;
  /** False while the brain's skills are too old for its agent: its jobs wait (no run, no timer) until release. */
  ready: (brainId: string) => boolean;
  /** Whether the monthly budget the brain's agent is paid from stops work: what no person asked for waits in the queue. */
  budgetStops?: (brainId: string, work: BrainWork) => BudgetStop | null;
  /** An agent said that it is out of usage: resolves once that is known, so the jobs behind it wait for the reset. */
  outOfUsage?: () => Promise<void>;
  /** The brain's second model, while it may run: its skills fit that agent and no budget holds it. */
  second?: (
    brainId: string,
    work: BrainWork,
  ) => { of: string | null; by: string } | null;
  /** An archived brain, or one that is gone: a queue paused at the cap stays paused on a new day. */
  asleep?: (brainId: string) => boolean;
  onChange: (brainId: string, jobs: BrainJob[]) => void;
  /** Commits the job's output (wiki/, index.md, log.md, state); a throw fails the job. */
  commit: (brainId: string, message: string, job: BrainJob) => Promise<void>;
  /**
   * Runs with the lock held, before the skill: commits edits made outside a job (so the job's commit never sweeps
   * them in). A throw fails the job.
   */
  beforeJob: (brainId: string) => Promise<void>;
  /**
   * Runs with the lock held, after beforeJob: undefined keeps the default prompt, a string replaces it, `{ skip }` ends
   * the job done with that text as its result, without running the agent. A throw fails the job.
   */
  promptFor?: (job: BrainJob) => Promise<JobPrompt>;
  /**
   * The rights a job runs with in place of a brain job's (a relate job's: reading only), asked after `promptFor`;
   * undefined: the brain's. A relate job without them never runs.
   */
  rights?: (job: BrainJob) => JobRights | undefined;
  /**
   * True for a job that runs unattended and whose changes can be taken back: when it fails after its agent started,
   * its folder is put back (`discard`). Absent: no job is.
   */
  unattended?: (job: BrainJob) => boolean;
  /** Called once per finished job (done or failed); a throw is logged, never breaks the queue. */
  afterJob?: (job: BrainJob) => void;
  /** Called each time a job is paused at the daily limit, or waits for tomorrow; a throw is logged, never breaks the queue. */
  waited?: (job: BrainJob) => void;
  /** Called when a finished job is turned to failed (`fail`); a throw is logged. */
  failedAfter?: (job: BrainJob) => void;
  /**
   * Puts the brain's folder back as its last commit left it: what a stopped job had written is not kept (the next
   * job's beforeJob would otherwise commit it as an outside edit). Runs with the lock held. Absent: nothing is done.
   */
  discard?: (brainId: string) => Promise<void>;
  /**
   * Before the agent of a job that writes starts, and once what it wrote is committed, put back or left to a person:
   * between the two, a Shellie that is killed leaves half a job's work behind (`cutOff.ts`). Absent: nothing is noted.
   */
  began?: (brainId: string) => Promise<void>;
  ended?: (brainId: string) => Promise<void>;
  /** In place of `ended`, when what the job wrote could not be put back. */
  leftBehind?: (brainId: string) => Promise<void>;
  /** What a running job's agent is doing (its steps), at most once a second; absent: not told. */
  progress?: (brainId: string, jobId: string, p: AskProgress) => void;
  /** Called when a held lock arms the retry timer (tests wait for it). */
  onLockRetry?: (brainId: string) => void;
  timeoutMs?: number;
  lockRetryMs?: number;
  now?: () => Date;
};

type Lane = {
  /** Newest first, for display. */
  list: BrainJob[];
  /** Execution order. */
  queue: BrainJob[];
  busy: boolean;
  /** The job being executed (its status may still read queued until the lock is taken). */
  current: BrainJob | null;
  /** The local day the queue paused at the daily cap; null while it is not paused. */
  pausedOn: string | null;
  /** Queued jobs wait for Update skills. */
  held: boolean;
  retry: ReturnType<typeof setTimeout> | null;
  /** Stops the run of the job being executed (Stop). */
  stop: AbortController | null;
  /** Settles once the job being executed has ended, its output committed or put back. */
  ending: Promise<void> | null;
};

const prompt = (j: BrainJob) =>
  isBookJob(j)
    ? '/sync book'
    : j.kind === 'ontology'
      ? `/ontology ${j.target ?? 'propose'}${j.input ? ` ${j.input}` : ''}`
      : OWN_RIGHTS.has(j.kind)
        ? `/${j.kind} ${j.input ?? ''}`.trim()
        : j.source
          ? `/${j.kind} ${j.source}`
          : `/${j.kind}`;

/** Whether Shellie started the job by itself. One that follows from what a person added is theirs. */
const byItself = (j: BrainJob): boolean =>
  !j.byHand &&
  (j.background ||
    j.cause === 'refresh' ||
    j.kind === 'digest' ||
    (j.kind === 'pictures' && j.source === MIRROR_SOURCE));

/** One run of a job's agent, as the runner asks for it. */
type JobRun = {
  brainId: string;
  dir: string;
  job: BrainJob;
  /** `/<kind> <argument>`. */
  input: string;
  rights: JobRights | undefined;
  env: Record<string, string>;
  timeoutMs: number;
  signal: AbortSignal;
  /** Starts Shellie's tools, held to what the agent's own rules close; null for a job with rights of its own. */
  start: (
    closed: Pick<FolderRules, 'closed' | 'isClosed'>,
  ) => Promise<JobTools | null>;
  /** Told each line the agent prints. */
  line: (line: string) => void;
  step: (step: AskStep | null | undefined) => void;
};
type JobAnswer = {
  result: string;
  sessionId: string | null;
  /** What came of its look at the history, when Shellie's tools are not started through `start`. */
  history?: HistorySeen;
};

async function onOpencode(d: BrainJobDeps, r: JobRun): Promise<JobAnswer> {
  const { brainId, dir, job, input, rights, env, timeoutMs, signal, start } = r;
  const model =
    opencodeModelArg(job.instead?.by ?? job.model) ??
    d.opencodeModel(brainId, WORK_OF[job.kind]);
  if (model) job.ranOn = model;
  const {
    env: jobEnv,
    person,
    run,
  } = await prepareOpencodeRun(d, {
    cwd: dir,
    baseEnv: env,
    signal,
    guarded: true,
  }).catch((e: unknown) => {
    throw opencodeFailure(e);
  });
  const configOf = (t: JobTools | null) =>
    opencodeJobConfig(t, rights?.opencodePermission, person);
  const at = await realpath(dir);
  const top = (await checkoutTop(at)) ?? at;
  const tools = await start({
    isClosed: closedIn(rulesOf(configOf(null)), toRel(top, at)),
  });
  const config = configOf(tools);
  const stdout = await run(
    d.platform.opencodeCommand(undefined, opencodeJobArgs(job.kind, model)),
    {
      cwd: dir,
      input: [
        ...(tools ? [jobNote('opencode')] : []),
        opencodeInput(job.kind, input),
      ].join('\n\n'),
      timeoutMs,
      env: {
        ...jobEnv,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      },
      signal,
      agent: { tool: 'opencode' },
      ownGroup: true,
      onLine: (line) => {
        r.line(line);
        r.step(opencodeStep(line, dir));
      },
    },
  ).catch(async (e: unknown) => {
    throw await opencodeFailureOf(d, dir, model, e);
  });
  return opencodeResultWithSession(stdout);
}

async function onClaude(d: BrainJobDeps, r: JobRun): Promise<JobAnswer> {
  const { brainId, dir, job, input, rights, env, timeoutMs, signal, start } = r;
  let resultLine: string | null = null;
  const own =
    (job.instead && claudeModelOf(job.instead.by)) ??
    d.model(brainId, WORK_OF[job.kind]);
  const model =
    !job.instead && job.model && isBrainModel(job.model) ? job.model : own;
  job.ranOn = model;
  const asked = await claudeSkillInput(dir, input);
  const servers = await start({ closed: await closedInClaude(dir, env) });
  const stdout = await withFlagFiles(
    {
      '--settings': await claudeJobSettings(dir, rights?.claudeSettings, env),
      ...(servers && { '--mcp-config': claudeServers(servers) }),
    },
    (files) =>
      d
        .run(
          d.platform.claudeCommand(servers ? jobNote('claude') : null, [
            ...brainJobFlags(model, rights?.claudeTools),
            ...(rights?.claudeFlags ?? []),
            ...files,
          ]),
          {
            cwd: dir,
            input: asked,
            timeoutMs,
            env: {
              ...env,
              ...CLAUDE_UNATTENDED,
              ...(servers && { [TOOLS_TOKEN]: servers.token }),
            },
            signal,
            agent: { tool: 'claude-code' },
            onLine: (line) => {
              // Kept as it passes: a long run prints more than the runner collects, and the result comes last.
              if (isClaudeResultLine(line)) resultLine = line;
              r.line(line);
              r.step(claudeEvent(line, dir)?.step);
            },
          },
        )
        .catch((e: unknown) => {
          throw claudeFailure(e, resultLine);
        }),
  );
  return resultLine
    ? claudeResultWithSession(resultLine)
    : claudeStreamResult(stdout);
}

async function onCodex(d: BrainJobDeps, r: JobRun): Promise<JobAnswer> {
  const { brainId, dir, job, input, rights, timeoutMs, signal } = r;
  // A job can have waited since the brain ran on another agent, with a model of that one.
  const own = job.model && !isBrainModel(job.model) ? job.model : '';
  const model =
    codexModelOf(job.instead?.by ?? `${CODEX_BOT}${own}`) ??
    d.codexModel(brainId, WORK_OF[job.kind]);
  if (model) job.ranOn = model;
  const { on, ...history } = historyWatch();
  const { ranOn, ...answer } = await brainCodexCall(d, {
    dir,
    kind: job.kind,
    model,
    repositories: rights?.repositories,
    input,
    timeoutMs,
    watch: on,
    signal,
    onLine: (line) => r.step(codexStep(line, dir)),
    // A run that fails has a cost too.
    onSession: (id) => {
      job.sessionId = id;
    },
  });
  job.ranOn = ranOn;
  return { ...answer, history };
}

/** How each agent does a job. Each says on the job which model it runs on. */
const ON_AGENT: Record<
  BrainAgent,
  (d: BrainJobDeps, r: JobRun) => Promise<JobAnswer>
> = { claude: onClaude, opencode: onOpencode, codex: onCodex };

/** Runs the brain's skills headless, one job at a time per brain (brains in parallel). */
export class BrainJobRunner {
  private lanes = new Map<string, Lane>();
  private stopped = false;
  private seq = 0;

  constructor(private deps: BrainJobDeps) {}

  private lane(id: string): Lane {
    let l = this.lanes.get(id);
    if (!l) {
      l = {
        list: [],
        queue: [],
        busy: false,
        current: null,
        pausedOn: null,
        held: false,
        retry: null,
        stop: null,
        ending: null,
      };
      this.lanes.set(id, l);
    }
    return l;
  }

  private now = () => (this.deps.now ?? (() => new Date()))();

  private make(
    brainId: string,
    kind: BrainJobKind,
    source: string | null,
    background = false,
    model: string | null = null,
  ): BrainJob {
    return {
      id: `${brainId}:${randomUUID()}:${++this.seq}`,
      brainId,
      kind,
      source,
      status: 'queued',
      startedAt: null,
      endedAt: null,
      sessionId: null,
      result: null,
      error: null,
      background,
      agent: this.agentOf(brainId),
      model,
      replays: 0,
    };
  }

  /** The brain's agent; Claude when the brain is gone (the job then fails on its folder, as before). */
  private agentOf(brainId: string): BrainAgent {
    try {
      return this.deps.agent(brainId);
    } catch {
      return 'claude';
    }
  }

  /** Whether the brain's jobs may run; a throw (a brain that is gone) lets the job start and fail as before. */
  private isReady(brainId: string): boolean {
    try {
      return this.deps.ready(brainId);
    } catch {
      return true;
    }
  }

  private changed(brainId: string) {
    try {
      this.deps.onChange(brainId, [...this.lane(brainId).list]);
    } catch (e) {
      // A listener (an IPC send to a closed window) must never break the queue.
      console.error('brain onChange failed', e);
    }
  }

  private finished(job: BrainJob) {
    // Ended by the quit and not by a person: nobody is told that it was stopped.
    if (this.stopped && job.status === 'stopped') return;
    try {
      this.deps.afterJob?.(job);
    } catch (e) {
      console.error('brain afterJob failed', e);
    }
  }

  enqueue(
    brainId: string,
    kind: BrainJobKind,
    source: string | null = null,
    opts?: {
      background?: boolean;
      model?: string | null;
      conflict?: string;
      /** What a write job writes about (`writeTarget`); an ontology job's mode (`propose`, `apply`). */
      target?: string;
      /** An ontology job's argument after its mode (`BrainJob.input`). */
      input?: string;
      /** Runs before every job already queued (a job run again after a clash with a colleague's change). */
      front?: boolean;
      /** How many times this job has run again after a clash. */
      replays?: number;
      /** Why it was queued (`BrainJob.cause`). */
      cause?: 'refresh';
      /** A person's own action queued it (`BrainJob.byHand`); left out, Shellie did. */
      byHand?: boolean;
    },
  ): BrainJob {
    const withSource = SOURCE_JOB_KINDS.has(kind);
    if (withSource && !source) throw new Error(`A ${kind} needs a source file`);
    const l = this.lane(brainId);
    const job = this.make(
      brainId,
      kind,
      withSource ? source : null,
      opts?.background ?? false,
      opts?.model ?? null,
    );
    if (opts?.conflict) job.conflict = opts.conflict;
    if (opts?.target) job.target = opts.target;
    if (opts?.input) job.input = opts.input;
    if (opts?.replays) job.replays = opts.replays;
    if (opts?.cause) job.cause = opts.cause;
    if (opts?.byHand) job.byHand = true;
    // A pictures job queued by hand replaces a background one still waiting for the same source: one run, not two.
    if (kind === 'pictures' && !job.background) {
      const gone = l.queue.filter(
        (j) =>
          j.background &&
          j.kind === 'pictures' &&
          j.source === job.source &&
          (j.status === 'queued' || j.status === 'paused') &&
          j !== l.current,
      );
      l.queue = l.queue.filter((j) => !gone.includes(j));
      l.list = l.list.filter((j) => !gone.includes(j));
    }
    if (opts?.front) l.queue.unshift(job);
    else l.queue.push(job);
    this.add(l, job);
    this.changed(brainId);
    this.pump(brainId);
    return job;
  }

  /**
   * Stops a job: a waiting one leaves the queue, the running one's process is ended (its output is not kept).
   * Either reads `stopped`. False when the job is not waiting or running (done, failed, stopped, or not there).
   */
  stopJob(brainId: string, jobId: string): boolean {
    const l = this.lane(brainId);
    const job = l.list.find((j) => j.id === jobId);
    if (!job) return false;
    if (job === l.current) {
      if (!l.stop || l.stop.signal.aborted) return false;
      l.stop.abort();
      return true;
    }
    if (job.status !== 'queued' && job.status !== 'paused') return false;
    l.queue = l.queue.filter((j) => j !== job);
    job.status = 'stopped';
    job.endedAt = this.now().toISOString();
    if (!l.queue.some((j) => j.status === 'queued')) l.held = false;
    // The last job paused at the cap is gone: the queue is not paused any more.
    if (!l.queue.some((j) => j.status === 'paused')) l.pausedOn = null;
    this.trim(l);
    this.changed(brainId);
    this.finished(job);
    this.pump(brainId);
    return true;
  }

  /**
   * Marks a waiting or running job by hand (`BrainJob.byHand`): a person asked for a job that was already pending, so
   * nothing new was queued. False when the job is not waiting or running.
   */
  markByHand(brainId: string, jobId: string): boolean {
    const job = this.lane(brainId).list.find((j) => j.id === jobId);
    if (
      !job ||
      (job.status !== 'queued' &&
        job.status !== 'paused' &&
        job.status !== 'running')
    )
      return false;
    job.byHand = true;
    // It may have waited for tomorrow.
    this.pump(brainId);
    return true;
  }

  /** Marks a finished job failed with `error` (a job that clashed too often to run again); false when it is not one. */
  fail(brainId: string, jobId: string, error: string): boolean {
    const job = this.lane(brainId).list.find((j) => j.id === jobId);
    if (!job || (job.status !== 'done' && job.status !== 'failed'))
      return false;
    job.status = 'failed';
    job.error = error;
    job.reason = 'other';
    this.changed(brainId);
    try {
      this.deps.failedAfter?.(job);
    } catch (e) {
      console.error('brain failedAfter failed', e);
    }
    return true;
  }

  private add(l: Lane, job: BrainJob) {
    l.list.unshift(job);
    this.trim(l);
  }

  /** Drops the oldest finished jobs beyond the limit. */
  private trim(l: Lane) {
    while (l.list.length > MAX_JOBS) {
      const i = l.list.findLastIndex(
        (j) =>
          j.status === 'done' ||
          j.status === 'failed' ||
          j.status === 'stopped',
      );
      if (i < 0) break;
      l.list.splice(i, 1);
    }
  }

  jobs(brainId: string): BrainJob[] {
    return [...this.lane(brainId).list];
  }

  /** Forgets the queued (not running) jobs on a source that is being removed; returns how many. */
  dropQueued(brainId: string, source: string): number {
    const l = this.lane(brainId);
    const gone = l.queue.filter(
      (j) =>
        (j.status === 'queued' || j.status === 'paused') &&
        j.source === source &&
        j !== l.current,
    );
    if (!gone.length) return 0;
    l.queue = l.queue.filter((j) => !gone.includes(j));
    l.list = l.list.filter((j) => !gone.includes(j));
    // Nothing left to wait for Update skills.
    if (!l.queue.some((j) => j.status === 'queued')) l.held = false;
    this.changed(brainId);
    return gone.length;
  }

  running(brainId: string): boolean {
    return this.lane(brainId).busy;
  }

  /** Whether queued jobs wait for Update skills (an OpenCode brain on skills older than v7). */
  held(brainId: string): boolean {
    return this.lane(brainId).held;
  }

  /** Lets held jobs start once the skills or the agent changed; they stay held while the brain is still not ready. */
  release(brainId: string): void {
    const l = this.lane(brainId);
    if (!l.held) return;
    l.held = false;
    this.changed(brainId);
    this.pump(brainId);
  }

  resume(brainId: string): void {
    const l = this.lane(brainId);
    if (l.pausedOn === null) return;
    this.unpause(l);
    this.changed(brainId);
    this.pump(brainId);
  }

  /**
   * Lets every queue go on that paused at the cap on an earlier local day: the count of today's tokens started again
   * at midnight. Asked on a tick, not by a timer set for midnight, so a computer that slept through it goes on too.
   */
  resumeNewDay(): void {
    for (const [brainId, l] of this.lanes)
      if (this.pausedEarlier(brainId, l)) this.resume(brainId);
    this.roomChanged();
  }

  /** Lets the jobs go on that waited for a budget or the day's limit, when there is room again or a person let them. */
  roomChanged(): void {
    for (const [brainId, l] of this.lanes)
      if (l.queue.some((j) => j.waitsFor)) this.pump(brainId);
  }

  /**
   * Marks the queued jobs Shellie started by itself that must wait: for the monthly budget, or for tomorrow once the
   * day's share for them is used (`OWN_WORK_SHARE`). Whether any mark changed.
   */
  private markWaiting(brainId: string, l: Lane): boolean {
    const d = this.deps;
    let changed = false;
    let used: boolean | null = null;
    /** A brain that is gone fails its job when that starts, as before. */
    const shareUsed = (): boolean => {
      if (used !== null) return used;
      try {
        used = d.usedToday(brainId) >= d.cap(brainId) * OWN_WORK_SHARE;
      } catch {
        used = false;
      }
      return used;
    };
    for (const j of l.queue) {
      if (j.status !== 'queued') continue;
      const stop =
        byItself(j) && !this.insteadOf(brainId, j)
          ? d.budgetStops?.(brainId, WORK_OF[j.kind])
          : null;
      const waits = !byItself(j)
        ? undefined
        : stop
          ? stop === 'month'
            ? 'budget'
            : stop
          : shareUsed()
            ? 'limit'
            : undefined;
      if (waits === j.waitsFor) continue;
      if (waits) j.waitsFor = waits;
      else delete j.waitsFor;
      changed = true;
      if (waits === 'limit') this.tellWaited(j);
    }
    return changed;
  }

  /**
   * What a job Shellie started by itself runs on while a budget holds its model: null when that is the brain's own.
   * Not for pictures: the second model may not see them.
   */
  private insteadOf(brainId: string, j: BrainJob): BrainJob['instead'] | null {
    const work = WORK_OF[j.kind];
    if (!byItself(j) || work === 'pictures') return null;
    const why = this.deps.budgetStops?.(brainId, work);
    const second = why ? this.deps.second?.(brainId, work) : null;
    return why && second ? { ...second, why } : null;
  }

  private tellWaited(job: BrainJob): void {
    try {
      this.deps.waited?.(job);
    } catch (e) {
      console.error('brain waited failed', e);
    }
  }

  private pausedEarlier(brainId: string, l: Lane): boolean {
    return (
      l.pausedOn !== null &&
      l.pausedOn !== dayKey(this.now()) &&
      !this.deps.asleep?.(brainId)
    );
  }

  private unpause(l: Lane): void {
    l.pausedOn = null;
    for (const j of l.list) if (j.status === 'paused') j.status = 'queued';
  }

  stop(): void {
    this.stopped = true;
    for (const l of this.lanes.values()) {
      if (l.retry) clearTimeout(l.retry);
      l.retry = null;
    }
  }

  /**
   * As the app quits: nothing starts any more, and the running jobs end as with Stop, so no half of one stays behind.
   * Settles once they have; null when none runs.
   */
  quit(): Promise<void> | null {
    this.stop();
    const ending: Promise<void>[] = [];
    for (const l of this.lanes.values()) {
      // One whose result is being kept has no Stop any more: it ends by itself.
      l.stop?.abort();
      if (l.ending) ending.push(l.ending);
    }
    return ending.length ? Promise.all(ending).then(() => undefined) : null;
  }

  private pump(brainId: string): void {
    const l = this.lane(brainId);
    if (this.pausedEarlier(brainId, l)) this.unpause(l);
    if (this.stopped || l.busy || l.pausedOn !== null || l.retry) return;
    if (this.markWaiting(brainId, l)) this.changed(brainId);
    // Background jobs wait until nothing else is queued.
    const next = l.queue.filter((j) => j.status === 'queued' && !j.waitsFor);
    const job = next.find((j) => !j.background) ?? next[0];
    if (!job) return;
    if (!this.isReady(brainId)) {
      // Held, not failed: no timer; release starts the queue again.
      if (!l.held) {
        l.held = true;
        this.changed(brainId);
      }
      return;
    }
    if (l.held) {
      l.held = false;
      this.changed(brainId);
    }
    // The job runs on the agent the brain has now (it may have switched while the job waited).
    const instead = this.insteadOf(brainId, job);
    if (instead) job.instead = instead;
    else delete job.instead;
    job.agent = (instead && brainAgentOf(instead.by)) ?? this.agentOf(brainId);
    l.busy = true;
    l.current = job;
    // From now on Stop reaches the job, also while it waits for the brain's lock.
    l.stop = new AbortController();
    l.ending = this.execute(brainId, l, job, l.stop).finally(() => {
      l.ending = null;
      l.busy = false;
      l.current = null;
      l.stop = null;
      this.pump(brainId);
    });
  }

  private async execute(
    brainId: string,
    l: Lane,
    job: BrainJob,
    stop: AbortController,
  ): Promise<void> {
    const d = this.deps;
    const done = () => {
      l.queue = l.queue.filter((j) => j !== job);
    };
    let dir: string;
    try {
      dir = d.brainDir(brainId);
      await d.readUsed?.(brainId).catch(() => undefined);
      // Stopped while that was read: it ends stopped below, not paused.
      if (!stop.signal.aborted && d.usedToday(brainId) >= d.cap(brainId)) {
        job.status = 'paused';
        l.pausedOn = dayKey(this.now());
        this.changed(brainId);
        this.tellWaited(job);
        return;
      }
    } catch (e) {
      job.status = 'failed';
      job.error = errorMessage(e);
      job.failedIn = 'start';
      job.reason = 'other';
      job.endedAt = this.now().toISOString();
      done();
      this.changed(brainId);
      this.finished(job);
      return;
    }
    let locked = false;
    try {
      locked = await acquireLock(dir, process.pid, d.now);
    } catch {
      locked = false;
    }
    // Stopped before it began: it ends here, nothing ran.
    if (stop.signal.aborted) {
      if (locked) await releaseLock(dir).catch(() => undefined);
      job.status = 'stopped';
      job.endedAt = this.now().toISOString();
      done();
      this.changed(brainId);
      this.finished(job);
      return;
    }
    if (!locked) {
      l.retry = setTimeout(() => {
        l.retry = null;
        this.pump(brainId);
      }, d.lockRetryMs ?? 5000);
      d.onLockRetry?.(brainId);
      return;
    }
    // The brain stopped being ready during beforeJob (a pull brought skills newer than this Shellie): the job waits.
    let heldBack = false;
    // The agent was started: from here the folder can hold its work.
    let agentRan = false;
    // Its run ended and its output is being kept (the commit and its checks).
    let keeping = false;
    // `ended` is still to be told, or `leftBehind`.
    let noted = false;
    let isLeft = false;
    const putBack = async (what: string) => {
      try {
        await d.discard?.(brainId);
      } catch (err) {
        console.error(`[brain] a ${what}’s output could not be put back`, err);
        isLeft = true;
      }
    };
    let tools = null as JobTools | null;
    try {
      job.status = 'running';
      job.startedAt = this.now().toISOString();
      this.changed(brainId);
      await d.beforeJob(brainId);
      if (!this.isReady(brainId)) {
        // Stopped meanwhile: it ends stopped, it does not wait to come back.
        if (stop.signal.aborted) throw new Error('stopped');
        heldBack = true;
      } else {
        const input = await d.promptFor?.(job);
        if (typeof input === 'object') {
          // Nothing for the agent to do: nothing changed, so there is nothing to commit.
          job.result = input.skip;
        } else {
          const asked = input ?? prompt(job);
          const ownRights = d.rights?.(job);
          if (OWN_RIGHTS.has(job.kind) && !ownRights)
            throw new Error(NO_RIGHTS);
          if (!ownRights) {
            const why =
              (await whyLinked(dir)) ??
              (needsHistory(job, asked) ? await whyNoHistory(dir) : null);
            if (why) throw new Error(why);
          }
          if (!NOTHING_TO_PUT_BACK.has(job.kind)) {
            noted = true;
            await d
              .began?.(brainId)
              .catch((err: unknown) =>
                console.error('[brain] a job’s start was not noted', err),
              );
          }
          agentRan = true;
          await this.runSkill(
            brainId,
            dir,
            job,
            asked,
            ownRights,
            async (closed) => {
              if (ownRights) return null;
              agentRan = false;
              tools = await startJobTools(dir, stop.signal, closed);
              agentRan = true;
              return tools;
            },
            stop.signal,
            // Its result is being kept from here: a Stop now would say nothing was changed while it was.
            () => {
              l.stop = null;
              keeping = true;
            },
          );
        }
        if (stop.signal.aborted) throw new Error('stopped');
        job.status = 'done';
      }
    } catch (e) {
      // Before anything is put back: a call that is under way could still change a file.
      await tools?.close();
      if (stop.signal.aborted) {
        // Stopped by the person: not a failure, and nothing it wrote is kept.
        job.status = 'stopped';
        job.error = null;
        if (!NOTHING_TO_PUT_BACK.has(job.kind)) await putBack('stopped job');
      } else {
        job.status = 'failed';
        job.failedIn = keeping ? 'output' : agentRan ? 'agent' : 'start';
        job.error =
          job.kind === 'ways' && job.failedIn === 'agent'
            ? WAYS_RUN_FAILED
            : errorMessage(e);
        // Only the agent's run can say why the agent failed: anything before or after it is Shellie's own.
        job.reason = job.failedIn === 'agent' ? brainJobReason(e) : 'other';
        if (job.reason === 'out-of-usage')
          await d
            .outOfUsage?.()
            .catch((err: unknown) =>
              console.error('[brain] the usage could not be read', err),
            );
        // An unattended job's changes can be taken back: half of one would instead be committed by the next job as a
        // hand edit, with no Take back.
        if (
          agentRan &&
          (d.unattended?.(job) || e instanceof NotKept) &&
          !NOTHING_TO_PUT_BACK.has(job.kind)
        )
          await putBack(`failed ${job.kind}`);
      }
    } finally {
      await tools?.close();
      l.stop = null;
      if (!heldBack) job.endedAt = this.now().toISOString();
      if (noted)
        await (isLeft ? d.leftBehind : d.ended)?.(brainId).catch(
          (err: unknown) =>
            console.error('[brain] a job’s end was not noted', err),
        );
      await releaseLock(dir).catch(() => undefined);
      if (!heldBack) done();
    }
    if (heldBack) {
      // Back in the queue where it was, held like a job that never started; release starts it again.
      job.status = 'queued';
      job.startedAt = null;
      l.held = true;
      this.changed(brainId);
      return;
    }
    if (job.kind === 'capture' && job.status === 'done') {
      const lint = this.make(brainId, 'lint', null);
      l.queue.unshift(lint);
      this.add(l, lint);
    }
    this.trim(l);
    this.changed(brainId);
    this.finished(job);
  }

  /** Runs the skill headless, records a capture, and commits the output; a throw fails the job. */
  private async runSkill(
    brainId: string,
    dir: string,
    job: BrainJob,
    input: string,
    ownRights: JobRights | undefined,
    /** Starts Shellie's tools, held to what the agent's own rules close; null for a job with rights of its own. */
    start: (
      closed: Pick<FolderRules, 'closed' | 'isClosed'>,
    ) => Promise<JobTools | null>,
    stop: AbortSignal,
    keeping: () => void,
  ): Promise<void> {
    const d = this.deps;
    const timeoutMs =
      d.timeoutMs ??
      (job.kind === 'write'
        ? WRITE_TIMEOUT_MS
        : job.kind === 'sync'
          ? SYNC_TIMEOUT_MS
          : JOB_TIMEOUT_MS);
    let tools = null as JobTools | null;
    const without = new AbortController();
    const signal = AbortSignal.any([stop, without.signal]);
    const look = (line: string) => {
      if (tools && beganWithout(line, tools)) without.abort();
    };
    const syncedTo = async () =>
      (await readState(dir)).state?.lastSyncCommit ?? null;
    const before = await syncedTo();
    let answer: JobAnswer;
    // The steps only: what the agent writes as it thinks is not shown.
    const env = ownRights
      ? d.env(brainId)
      : { ...d.env(brainId), ...pastProxy(d.env(brainId)) };
    const log = progressLog((p) => d.progress?.(brainId, job.id, p), {
      everyMs: 1000,
    });
    try {
      answer = await ON_AGENT[job.agent](d, {
        brainId,
        dir,
        job,
        input,
        rights: ownRights,
        env,
        timeoutMs,
        signal,
        start: async (closed) => (tools = await start(closed)),
        line: look,
        step: (step) => {
          if (step) log.step(step);
        },
      });
    } catch (e) {
      throw without.signal.aborted ? new NotKept(NOT_FOUND) : e;
    } finally {
      log.stop();
    }
    // Stopped as the run ended: nothing of it is kept.
    if (stop.aborted) throw new Error('stopped');
    const { result, sessionId } = answer;
    const history = answer.history ?? tools;
    if (history && needsHistory(job, input)) {
      const why = history.whyNothing();
      if (why) throw new NotKept(why);
      if (!history.toldChanges() && (await syncedTo()) !== before)
        throw new NotKept(NOT_ASKED);
    }
    keeping();
    job.result = result;
    job.sessionId = sessionId;
    // A capture and a lessons run both fold a source into the wiki: the source is captured.
    if ((job.kind === 'capture' || job.kind === 'lessons') && job.source) {
      const source = job.source;
      const at = this.now().toISOString();
      await writeState(dir, (s) => ({
        ...s,
        captured: { ...s.captured, [source]: { at, sessionId } },
      }));
    }
    await d.commit(
      brainId,
      // parseJobSubject reads this back to run the job again after a clash.
      jobSubject(job),
      job,
    );
  }
}
