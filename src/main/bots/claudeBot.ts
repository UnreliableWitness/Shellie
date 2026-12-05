import fs from 'node:fs';
import { BOT_AGENT_LABELS } from '../../shared/bots';
import type { BrainModel } from '../../shared/brain';
import { tokensOf, type BudgetTokens } from '../../shared/budget';
import { priceDreamEur } from '../dreams/limit';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../services/prSummary';
import { BotCallFailed, botProcess } from './opencodeBot';

/**
 * One Claude Code run of a bot, held to what an OpenCode run of a bot is held to: it reads the run's folder and writes
 * only in `out`. No shell, no web, no sub-agents, no MCP servers, no skills or commands, none of the person's own
 * settings, hooks or allowed tools. Seen for real on 2026-12-05 (Claude Code 2.1.337): a write in the work folder and
 * a read of `/etc/hosts` were refused, and the shell and web tools were not there to ask for.
 */
const NAME = BOT_AGENT_LABELS.claude;

/** A folder as a permission rule names it: absolute, so with a second slash in front. */
function rulePath(folder: string): string {
  const p = folder.replaceAll('\\', '/').replace(/\/+$/, '');
  return p.startsWith('/') ? `/${p}` : `//${p}`;
}

/** The folder as given and as its real path: a rule is matched against the real one. */
function bothPaths(folder: string): string[] {
  let real = folder;
  try {
    real = fs.realpathSync.native(folder);
  } catch {
    // Not there: the given path is all there is.
  }
  return real === folder ? [folder] : [folder, real];
}

export function claudeBotFlags(
  model: BrainModel,
  work: string,
  out: string,
): string[] {
  const settings = {
    permissions: {
      allow: [
        ...bothPaths(work).map((p) => `Read(${rulePath(p)}/**)`),
        ...bothPaths(out).map((p) => `Read(${rulePath(p)}/**)`),
        'Glob',
        'Grep',
        // `Edit` is the rule that governs writing a file.
        ...bothPaths(out).map((p) => `Edit(${rulePath(p)}/**)`),
      ],
    },
  };
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    // Whatever is not allowed below is refused, not asked.
    '--permission-mode',
    'dontAsk',
    // The only tools there are: no Bash, no web, no sub-agents.
    '--tools',
    'Read,Glob,Grep,Write',
    '--strict-mcp-config',
    '--disable-slash-commands',
    // None of the person's own settings, hooks or allow rules.
    '--setting-sources',
    '',
    '--add-dir',
    out,
    '--settings',
    JSON.stringify(settings),
  ];
}

type Line = {
  type?: unknown;
  subtype?: unknown;
  session_id?: unknown;
  is_error?: unknown;
  result?: unknown;
  modelUsage?: Record<string, Record<string, unknown>>;
};

const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

/** What a run's output says: its session, what each model used, and why it failed if it did. */
export function claudeRunOf(stdout: string): {
  sessionId: string | null;
  byModel: Record<string, BudgetTokens>;
  /** Null when the run ended well; without a result line it did not. */
  failed: string | null;
} {
  let sessionId: string | null = null;
  let byModel: Record<string, BudgetTokens> = {};
  let failed: string | null = `${NAME} stopped`;
  for (const raw of stdout.split('\n')) {
    if (!raw.startsWith('{')) continue;
    let e: Line;
    try {
      e = JSON.parse(raw) as Line;
    } catch {
      continue;
    }
    if (typeof e.session_id === 'string' && e.session_id)
      sessionId = e.session_id;
    if (e.type !== 'result') continue;
    byModel = {};
    for (const [model, u] of Object.entries(e.modelUsage ?? {})) {
      const h1 = num(u.cacheCreationEphemeral1hInputTokens);
      byModel[model] = {
        inputTokens: num(u.inputTokens),
        outputTokens: num(u.outputTokens),
        cacheReadTokens: num(u.cacheReadInputTokens),
        cacheWrite5mTokens: Math.max(0, num(u.cacheCreationInputTokens) - h1),
        cacheWrite1hTokens: h1,
      };
    }
    failed =
      e.is_error === true || e.subtype !== 'success'
        ? `${NAME} stopped${typeof e.result === 'string' && e.result ? `: ${e.result.slice(0, 200)}` : ''}`
        : null;
  }
  return { sessionId, byModel, failed };
}

/** What the models of a run used together, priced as the ledger prices a record. */
export function usedOf(byModel: Record<string, BudgetTokens>): {
  tokens: number;
  eur: number | null;
} {
  let tokens = 0;
  let eur: number | null = 0;
  for (const [model, t] of Object.entries(byModel)) {
    tokens += tokensOf(t);
    const p = priceDreamEur(model, t);
    eur = eur === null || p === null ? null : eur + p;
  }
  return { tokens, eur };
}

export async function claudeBotCall(
  d: {
    platform: Pick<Platform, 'claudeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    /** Another command line than plain `claude` (a fake in tests). */
    base?: string;
  },
  o: {
    model: BrainModel;
    work: string;
    out: string;
    prompt: string;
    timeoutMs: number;
    quietMs?: number;
    signal: AbortSignal;
    onLine?: (line: string) => void;
  },
): Promise<{
  sessionId: string | null;
  /** The models that took part beside the chosen one. */
  others: string[];
  used: { tokens: number; eur: number | null };
}> {
  const cmd = d.platform.claudeCommand(
    null,
    claudeBotFlags(o.model, o.work, o.out),
    d.base,
  );
  const stdout = await botProcess(d.run, cmd, cmd.env ?? {}, NAME, o);
  const r = claudeRunOf(stdout);
  if (r.failed) throw new BotCallFailed(r.failed);
  return {
    sessionId: r.sessionId,
    // A model's full name carries its family: `claude-sonnet-5-5` is the chosen `sonnet`.
    others: Object.keys(r.byModel).filter((m) => !m.includes(o.model)),
    used: usedOf(r.byModel),
  };
}

/**
 * One small call with the model, in the same locked-down setup a run gets: null when the chosen model alone
 * answered, else why not in plain words. `root` gets a `work` and an `out` folder of its own.
 */
export async function testClaudeBot(
  d: Parameters<typeof claudeBotCall>[0],
  model: BrainModel,
  root: string,
  timeoutMs = 120_000,
): Promise<{ message: string } | null> {
  const work = `${root}/work`;
  const out = `${root}/out`;
  try {
    await fs.promises.mkdir(work, { recursive: true });
    await fs.promises.mkdir(out, { recursive: true });
    const r = await claudeBotCall(d, {
      model,
      work,
      out,
      prompt: 'Answer with the one word: ok',
      timeoutMs,
      signal: new AbortController().signal,
    });
    return r.others.length > 0
      ? { message: `Another model answered as well: ${r.others.join(', ')}` }
      : null;
  } catch (e) {
    return {
      message:
        e instanceof BotCallFailed ? e.reason : `${NAME} could not be started`,
    };
  }
}
