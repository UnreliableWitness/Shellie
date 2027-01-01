import { errorMessage } from '../../shared/errors';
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
import {
  NO_PROGRESS,
  type AskProgress,
  type AskStep,
} from '../../shared/askProgress';
import type { BrainRunOutcome } from '../../shared/brainRuns';
import {
  claudeEvent,
  claudeStreamResult,
  codexStep,
  isClaudeResultLine,
  opencodeStep,
  progressLog,
} from '../ask/steps';
import { programMissing } from '../agents/run';
import {
  CLAUDE_UNATTENDED,
  denyRulesIn,
  PERSON_SETTINGS,
} from '../agents/claudeUnattended';
import { prepareOpencodeRun } from '../agents/opencodeRun';
import { AS_AGENT, onlyTools } from '../agents/opencodeUnattended';
import { askGiven } from './askGiven';
import {
  claudeSkillInput,
  opencodeFailure,
  opencodeFailureOf,
  withSettingsFile,
  type BrainJobDeps,
} from './jobs';
import { brainCodexCall } from './codexBrain';
import { opencodeResultWithSession } from './opencodeResult';
import { recordRun, type RunRecorder } from './runRecorder';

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
    ...AS_AGENT,
    '--title',
    `${BRAIN_JOB_TITLE}: ask`,
    ...(m ? ['-m', m] : []),
    ...(resume ? ['--session', resume] : []),
  ];
}

/**
 * A question's rules on OpenCode: nothing is edited, no command runs, and the tools that reach outside the brain
 * (web, subagents) are taken away.
 */
export const askOpencodePermission = () => ({
  edit: 'deny' as const,
  bash: 'deny' as const,
  webfetch: 'deny' as const,
  websearch: 'deny' as const,
  codesearch: 'deny' as const,
  task: 'deny' as const,
});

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
  | 'codex'
  | 'codexModel'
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
  /** Told what the run is doing while it is under way (`ask:progress`). */
  progress?: (key: string, p: AskProgress) => void;
  /** The folder's state (its commit and uncommitted changes) as one string, to tell whether a question left it as it was. */
  snapshot: (brainDir: string) => Promise<string>;
  /** The brain's run log (createRunRecorder); absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  /** What a conversation's first question is given before the agent starts (askGiven); tests pass their own. */
  given?: (brainDir: string) => Promise<string>;
};

/** One question to a brain's agent. */
type AskRun = {
  brainId: string;
  cwd: string;
  /** The question, with what is given beside it. */
  asked: string;
  resume: string | null;
  signal: AbortSignal;
  step: (step: AskStep | null | undefined) => void;
  text: (text: string) => void;
  resetText: () => void;
  /** The session, for an agent that names it before its answer. */
  session: (id: string) => void;
};
type AskFound = { result: string; sessionId: string | null };

const askRun = ({ cwd, signal }: AskRun) => ({
  cwd,
  timeoutMs: ASK_TIMEOUT_MS,
  signal,
});

async function onClaude(d: BrainAsksDeps, r: AskRun): Promise<AskFound> {
  const { brainId, cwd, asked, resume } = r;
  let resultLine: string | null = null;
  const input = await claudeSkillInput(cwd, askPrompt('claude', asked));
  const stdout = await withSettingsFile(
    { permissions: { deny: await denyRulesIn(cwd, d.env(brainId)) } },
    (settings) =>
      d.run(
        d.platform.claudeCommand(null, [
          ...askClaudeFlags(d.model(brainId, 'questions'), resume),
          '--settings',
          settings,
        ]),
        {
          ...askRun(r),
          agent: { tool: 'claude-code', asked: true },
          onLine: (line) => {
            // Kept as it passes: a long run prints more than the runner collects, and the result comes last.
            if (isClaudeResultLine(line)) resultLine = line;
            const e = claudeEvent(line, cwd);
            if (!e) return;
            if (e.reset) r.resetText();
            r.step(e.step);
            if (e.text) r.text(e.text);
          },
          input,
          env: { ...d.env(brainId), ...CLAUDE_UNATTENDED },
        },
      ),
  );
  return claudeStreamResult(
    resultLine === null ? stdout : `${stdout}\n${resultLine}`,
  );
}

async function onOpencode(d: BrainAsksDeps, r: AskRun): Promise<AskFound> {
  const { brainId, cwd, asked, resume, signal } = r;
  const { env, person } = await prepareOpencodeRun(d, {
    cwd,
    baseEnv: d.env(brainId),
    signal,
    guarded: false,
  }).catch((e: unknown) => {
    throw signal.aborted ? e : opencodeFailure(e);
  });
  const stdout = await d
    .run(
      d.platform.opencodeCommand(
        undefined,
        askOpencodeArgs(d.opencodeModel(brainId, 'questions'), resume),
      ),
      {
        ...askRun(r),
        agent: { tool: 'opencode', asked: true },
        onLine: (line) => r.step(opencodeStep(line, cwd)),
        input: askPrompt('opencode', asked),
        env: {
          ...env,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(
            onlyTools(askOpencodePermission(), person),
          ),
        },
        ownGroup: true,
      },
    )
    .catch(async (e: unknown) => {
      if (signal.aborted) throw e;
      throw await opencodeFailureOf(
        d,
        cwd,
        d.opencodeModel(brainId, 'questions'),
        e,
      );
    });
  return opencodeResultWithSession(stdout);
}

async function onCodex(d: BrainAsksDeps, r: AskRun): Promise<AskFound> {
  const { brainId, cwd, asked, resume, signal } = r;
  return brainCodexCall(
    {
      ...d,
      run: (cmd, o) =>
        d.run(cmd, { ...o, agent: { tool: 'codex', asked: true } }),
    },
    {
      dir: cwd,
      kind: 'ask',
      model: d.codexModel(brainId, 'questions'),
      input: askPrompt('codex', asked),
      timeoutMs: ASK_TIMEOUT_MS,
      resume,
      signal,
      onLine: (line) => r.step(codexStep(line, cwd)),
      onSession: r.session,
    },
  );
}

/** How each agent answers. */
const ON_AGENT: Record<
  BrainAgent,
  (d: BrainAsksDeps, r: AskRun) => Promise<AskFound>
> = { claude: onClaude, opencode: onOpencode, codex: onCodex };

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
    // A session is the agent's own: after the brain changed agents the follow-up is a new conversation.
    // One whose agent is not known is never Codex's: that is kept with every answer of it.
    const restarted =
      resume !== null &&
      (resumeAgent ? resumeAgent !== agent : agent === 'codex');
    if (restarted) resume = null;
    let session = resume;
    let quiet = () => undefined as void;
    try {
      const cwd = d.brainDir(brainId);
      const before = await d.snapshot(cwd).catch(() => null);
      // Stop pressed while the folder was read: nothing is started.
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
      /** After Stop nothing more is said of the run. */
      const unlessStopped =
        <T extends unknown[]>(say: (...x: T) => void) =>
        (...x: T) => {
          if (!stop.signal.aborted) say(...x);
        };
      const found = await ON_AGENT[agent](d, {
        brainId,
        cwd,
        asked,
        resume,
        signal: stop.signal,
        step: unlessStopped((step) => {
          if (step) log.step(step);
        }),
        text: unlessStopped((t) => log.text(t)),
        resetText: unlessStopped(() => log.resetText()),
        session: (id) => {
          session = id;
        },
      });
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
      // The session it continued or began, if known: what the failed run cost is on it.
      logRun(stop.signal.aborted ? 'stopped' : 'failed', session);
      if (stop.signal.aborted)
        return {
          ok: false,
          refused: null,
          message: ASK_STOPPED,
          stopped: true,
        };
      if (agent === 'claude' && programMissing(e))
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
