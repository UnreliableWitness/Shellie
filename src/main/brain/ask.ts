import { promises as fs } from 'node:fs';
import { errorMessage } from '../../shared/errors';
import os from 'node:os';
import path from 'node:path';
import {
  askPrompt,
  BRAIN_JOB_TITLE,
  opencodeModelArg,
  type BrainAgent,
  type BrainModel,
} from '../../shared/brain';
import {
  ASK_CAP_MESSAGE,
  ASK_STOPPED,
  ASK_TIMEOUT_MS,
  type AskOutcome,
} from '../../shared/brainAsk';
import { NO_PROGRESS, type AskProgress } from '../../shared/askProgress';
import type { BrainRunOutcome } from '../../shared/brainRuns';
import {
  claudeEvent,
  claudeStreamResult,
  isClaudeResultLine,
  opencodeStep,
  progressLog,
} from '../ask/steps';
import { parseJsonc } from '../jsonc';
import { programMissing } from '../agents/run';
import {
  CLAUDE_UNATTENDED,
  denyRulesIn,
  PERSON_SETTINGS,
} from '../agents/claudeUnattended';
import { UNATTENDED, unattendedEnv } from '../agents/opencodeUnattended';
import { pluginRefusal } from '../bots/implement/opencodePlugins';
import { askGiven } from './askGiven';
import {
  claudeSkillInput,
  opencodeFailureOf,
  withSettingsFile,
  type BrainJobDeps,
} from './jobs';
import { opencodeResultWithSession } from './opencodeResult';
import { recordRun, type RunRecorder } from './runRecorder';
import { brainOpencodePermission } from './templates';

/** The only tools an ask run has on Claude Code: it can read the brain and nothing else. */
const ASK_TOOLS = 'Read,Glob,Grep';

/**
 * Claude Code's flags for a question: headless, a stream of events (what it does as it goes, the text in pieces,
 * the answer last), and only the reading tools, so the run cannot write, edit or run a command whatever the skill
 * or a page says. `resume` continues that session (a follow-up).
 */
export function askClaudeFlags(
  model: BrainModel,
  resume: string | null,
): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    model,
    '--tools',
    ASK_TOOLS,
    '--strict-mcp-config',
    ...PERSON_SETTINGS,
    ...(resume ? ['--resume', resume] : []),
  ];
}

/**
 * `opencode run` for a question: a plain message under a job's title (so the brain terminal never adopts the
 * session). Never `--command ask`: OpenCode puts a command's argument through its template, where !`…` in the
 * question or the work item's title runs in the shell and `@path` attaches a file, whatever the permissions say
 * (seen on 1.19.3). A plain message is only text.
 */
export function askOpencodeArgs(
  model: string | null,
  resume: string | null,
): string[] {
  const m = opencodeModelArg(model);
  return [
    'run',
    '--format',
    'json',
    '--title',
    `${BRAIN_JOB_TITLE}: ask`,
    ...(m ? ['-m', m] : []),
    ...(resume ? ['--session', resume] : []),
  ];
}

type RulePatterns = { edit: string[]; bash: string[] };

/**
 * A question's rules on OpenCode: nothing is edited, no command runs, and the tools that reach outside the brain
 * (web, subagents) are taken away. OpenCode merges this with every other config it loads, where a rule for a
 * narrower pattern (`git status*`: allow) wins over `*`, so every pattern those rules name is denied by name too:
 * Shellie's own (brainOpencodePermission) and `own`, the ones found in the configs (opencodeRulePatterns).
 * Verified on OpenCode 1.19.3: with `*` alone `git status` still ran; `tools: false` changes nothing.
 */
export function askOpencodePermission(
  own: RulePatterns = { edit: [], bash: [] },
): {
  edit: Record<string, 'deny'>;
  bash: Record<string, 'deny'>;
  webfetch: 'deny';
  websearch: 'deny';
  codesearch: 'deny';
  task: 'deny';
} {
  const brain = brainOpencodePermission();
  const denied = (patterns: string[]): Record<string, 'deny'> =>
    Object.fromEntries(['*', ...patterns].map((p) => [p, 'deny' as const]));
  return {
    edit: denied([...Object.keys(brain.edit), ...own.edit]),
    bash: denied([...Object.keys(brain.bash), ...own.bash]),
    webfetch: 'deny',
    websearch: 'deny',
    codesearch: 'deny',
    task: 'deny',
  };
}

/** Every config file an OpenCode run in the brain's folder loads: the brain's own, then the person's. */
export function opencodeConfigFiles(
  brainDir: string,
  env: Record<string, string | undefined> = process.env,
  home: string = os.homedir(),
): string[] {
  const global = path.join(
    env.XDG_CONFIG_HOME || path.join(home, '.config'),
    'opencode',
  );
  return [
    path.join(brainDir, 'opencode.json'),
    path.join(brainDir, 'opencode.jsonc'),
    path.join(brainDir, '.opencode', 'opencode.json'),
    path.join(brainDir, '.opencode', 'opencode.jsonc'),
    path.join(global, 'opencode.json'),
    path.join(global, 'opencode.jsonc'),
    ...(env.OPENCODE_CONFIG ? [env.OPENCODE_CONFIG] : []),
  ];
}

/**
 * The edit and bash patterns that the given OpenCode configs have rules for, their agents' rules included; a
 * missing file has none. A file that is there but cannot be read throws: a question must not run on rules Shellie
 * could not see.
 */
export async function opencodeRulePatterns(
  files: string[],
): Promise<RulePatterns> {
  const edit = new Set<string>();
  const bash = new Set<string>();
  const take = (permission: unknown) => {
    if (!permission || typeof permission !== 'object') return;
    const p = permission as { edit?: unknown; bash?: unknown };
    if (p.edit && typeof p.edit === 'object')
      for (const k of Object.keys(p.edit)) edit.add(k);
    if (p.bash && typeof p.bash === 'object')
      for (const k of Object.keys(p.bash)) bash.add(k);
  };
  for (const file of files) {
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw unreadable(file);
    }
    let config: unknown;
    try {
      config = parseJsonc(text);
    } catch {
      throw unreadable(file);
    }
    if (!config || typeof config !== 'object') continue;
    const c = config as { permission?: unknown; agent?: unknown };
    take(c.permission);
    if (c.agent && typeof c.agent === 'object')
      for (const a of Object.values(c.agent))
        take((a as { permission?: unknown } | null)?.permission);
  }
  return { edit: [...edit], bash: [...bash] };
}

const unreadable = (file: string) =>
  new Error(
    `Shellie could not read ${file}, so it cannot make sure a question only reads. Fix the file, or ask in the brain's terminal.`,
  );

/** What a brain run needs from the job queue's deps: main builds it once for the queue and for questions. */
export type BrainRunDeps = Pick<
  BrainJobDeps,
  | 'platform'
  | 'run'
  | 'env'
  | 'usedToday'
  | 'readUsed'
  | 'cap'
  | 'brainDir'
  | 'model'
  | 'agent'
  | 'opencodeModel'
  | 'ready'
>;

export type BrainAsksDeps = BrainRunDeps & {
  now: () => number;
  /** Why the brain's jobs are held, in words for the person. */
  heldReason: (brainId: string) => string;
  /** What the run cost, from the ledger; null while it has no record of it. */
  costOf: (
    brainId: string,
    sessionId: string | null,
    since: number,
  ) => number | null;
  /** The patterns the OpenCode configs of a run in the folder name (opencodeRulePatterns); tests pass their own. */
  rulePatterns?: (brainDir: string) => Promise<RulePatterns>;
  /** Told what the run is doing while it is under way (`ask:progress`). */
  progress?: (key: string, p: AskProgress) => void;
  /** The folder's state (its commit and uncommitted changes) as one string, to tell whether a question left it as it was. */
  snapshot: (brainDir: string) => Promise<string>;
  /** The brain's run log (createRunRecorder); absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  /** What a conversation's first question is given before the agent starts (askGiven); tests pass their own. */
  given?: (brainDir: string) => Promise<string>;
};

/**
 * Questions asked from a task's Brain tab: a headless, read-only run of the brain's agent in the brain's folder.
 * Outside the job queue and without the brain's lock (it only reads), so a question never waits behind a capture.
 * One run per asker (`key`, the task's id).
 */
export class BrainAsks {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly deps: BrainAsksDeps) {}

  async ask(
    key: string,
    brainId: string,
    question: string,
    resume: string | null,
    /** The agent that held the session `resume` names; unknown for an answer of before it was kept. */
    resumeAgent?: BrainAgent | null,
  ): Promise<AskOutcome> {
    const d = this.deps;
    if (this.running.has(key)) throw new Error('A question is already running');
    // Held is not a run: the brain is not ready to be asked at all.
    if (!d.ready(brainId))
      return { ok: false, refused: 'held', message: d.heldReason(brainId) };
    const since = d.now();
    /** A question in the brain's run log: it only reads, so an answer changed nothing. */
    const logRun = (outcome: BrainRunOutcome, sessionId: string | null) =>
      recordRun(d.runs, {
        brainId,
        channel: 'ask',
        outcome,
        startedAt: new Date(since).toISOString(),
        sessionId,
        byHand: true,
        // Refused at the budget, the agent never started.
        agent: outcome !== 'waited',
      });
    // Taken before the first wait: a second question of the same asker is refused meanwhile.
    const stop = new AbortController();
    this.running.set(key, stop);
    let full = true;
    try {
      await d.readUsed?.(brainId).catch(() => undefined);
      full = d.usedToday(brainId) >= d.cap(brainId);
    } finally {
      // Over the limit, or the limit could not be read: nothing runs.
      if (full) this.running.delete(key);
    }
    if (full) {
      logRun('waited', null);
      return { ok: false, refused: 'cap', message: ASK_CAP_MESSAGE };
    }
    const agent = d.agent(brainId);
    const opencode = agent === 'opencode';
    // A session is the agent's own: after the brain changed agents the follow-up is a new conversation.
    const restarted = resume !== null && !!resumeAgent && resumeAgent !== agent;
    if (restarted) resume = null;
    let quiet = () => undefined as void;
    try {
      const cwd = d.brainDir(brainId);
      // Read before anything runs: an OpenCode question never starts on rules Shellie could not see.
      const own = opencode
        ? await (
            d.rulePatterns ??
            ((dir: string) => opencodeRulePatterns(opencodeConfigFiles(dir)))
          )(cwd)
        : null;
      const before = await d.snapshot(cwd).catch(() => null);
      // Stop pressed while the rules and the folder were read: nothing is started.
      if (stop.signal.aborted) throw new Error('stopped');
      // An empty one first: what an earlier run of this asker left is not this run's.
      d.progress?.(key, NO_PROGRESS);
      const log = progressLog((p) => d.progress?.(key, p));
      quiet = () => log.stop();
      // The index, read here: a conversation's first question need not spend a round trip on it.
      const given = resume ? '' : await (d.given ?? askGiven)(cwd);
      if (stop.signal.aborted) throw new Error('stopped');
      if (given) log.step({ kind: 'read', label: 'index.md' });
      const asked = given ? `${question}\n\n${given}` : question;
      let resultLine: string | null = null;
      const onLine = (line: string) => {
        // After Stop nothing more is said of the run.
        if (stop.signal.aborted) return;
        if (opencode) {
          const step = opencodeStep(line, cwd);
          if (step) log.step(step);
          return;
        }
        // Kept as it passes: a long run prints more than the runner collects, and the result comes last.
        if (isClaudeResultLine(line)) resultLine = line;
        const e = claudeEvent(line, cwd);
        if (!e) return;
        if (e.reset) log.resetText();
        if (e.step) log.step(e.step);
        if (e.text) log.text(e.text);
      };
      const o = {
        cwd,
        timeoutMs: ASK_TIMEOUT_MS,
        signal: stop.signal,
        onLine,
        agent: {
          tool: opencode ? ('opencode' as const) : ('claude-code' as const),
          asked: true,
        },
      };
      let found: { result: string; sessionId: string | null };
      if (opencode) {
        const refusal = await pluginRefusal(cwd);
        if (refusal) throw new Error(refusal);
        const stdout = await d
          .run(
            d.platform.opencodeCommand(
              undefined,
              askOpencodeArgs(d.opencodeModel(brainId, 'questions'), resume),
            ),
            {
              ...o,
              input: askPrompt('opencode', asked),
              env: {
                ...unattendedEnv(cwd, d.env(brainId)),
                OPENCODE_CONFIG_CONTENT: JSON.stringify({
                  permission: askOpencodePermission(own ?? undefined),
                  ...UNATTENDED,
                }),
              },
            },
          )
          .catch(async (e: unknown) => {
            if (stop.signal.aborted) throw e;
            throw await opencodeFailureOf(
              d,
              cwd,
              d.opencodeModel(brainId, 'questions'),
              e,
            );
          });
        found = opencodeResultWithSession(stdout);
      } else {
        const input = await claudeSkillInput(cwd, askPrompt('claude', asked));
        const stdout = await withSettingsFile(
          { permissions: { deny: await denyRulesIn(cwd) } },
          (settings) =>
            d.run(
              d.platform.claudeCommand(null, [
                ...askClaudeFlags(d.model(brainId, 'questions'), resume),
                '--settings',
                settings,
              ]),
              {
                ...o,
                input,
                env: { ...d.env(brainId), ...CLAUDE_UNATTENDED },
              },
            ),
        );
        found = claudeStreamResult(
          resultLine === null ? stdout : `${stdout}\n${resultLine}`,
        );
      }
      log.flush();
      const { steps } = log.snapshot();
      const read = new Set(
        steps.filter((s) => s.kind === 'read').map((s) => s.label),
      ).size;
      let costEur: number | null = null;
      try {
        costEur = d.costOf(brainId, found.sessionId, since);
      } catch {
        costEur = null;
      }
      const after = await d.snapshot(cwd).catch(() => null);
      logRun('nothing', found.sessionId);
      return {
        ok: true,
        answer: {
          changed: before === null || after !== before,
          sessionId: found.sessionId,
          answer: found.result,
          durationMs: d.now() - since,
          costEur,
          steps,
          ...(steps.length > 0 ? { pagesRead: read } : {}),
          agent,
          ...(restarted ? { restarted: true as const } : {}),
        },
      };
    } catch (e) {
      // The session it continued, if any: what the failed run cost is on it.
      logRun(stop.signal.aborted ? 'stopped' : 'failed', resume);
      if (stop.signal.aborted)
        return {
          ok: false,
          refused: null,
          message: ASK_STOPPED,
          stopped: true,
        };
      if (!opencode && programMissing(e))
        return {
          ok: false,
          refused: null,
          message: 'Claude Code was not found',
        };
      return { ok: false, refused: null, message: errorMessage(e) };
    } finally {
      // Whatever the run still had to say is not said after its end.
      quiet();
      this.running.delete(key);
    }
  }

  /** Stops the asker's running question; nothing when none runs. */
  stop(key: string): void {
    this.running.get(key)?.abort();
  }
}
