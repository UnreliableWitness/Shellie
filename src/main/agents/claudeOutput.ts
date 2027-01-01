import { BOT_AGENT_LABELS } from '../../shared/bots';
import { newTokensOf, tokensOf, type BudgetTokens } from '../../shared/budget';
import { folderPaths } from '../paths';
import { eurOf, sizeOf, withTold, type Sized } from '../pricing/requests';

const NAME = BOT_AGENT_LABELS.claude;

/**
 * A folder as a permission rule names it: absolute, so with a second slash in front. A Windows folder gets two
 * forms: `//c/Users/…`, the POSIX form Claude Code's documentation says it matches against, and `//C:/Users/…` as
 * it is written. Both name the same folder, so the second opens nothing more.
 */
function rulePath(folder: string): string[] {
  const p = folder.replaceAll('\\', '/').replace(/\/+$/, '');
  if (p.startsWith('/')) return [`/${p}`];
  const drive = /^([A-Za-z]):(\/.*)?$/.exec(p);
  return drive
    ? [`//${drive[1].toLowerCase()}${drive[2] ?? ''}`, `//${p}`]
    : [`//${p}`];
}
/** A folder's rule paths, as given and as its real path: a rule is matched against the real one. */
export const rulePaths = (folder: string) =>
  folderPaths(folder).flatMap(rulePath);

export type ClaudeLine = {
  type?: unknown;
  message?: {
    id?: unknown;
    model?: unknown;
    usage?: Record<string, unknown>;
    content?: unknown;
  };
  /** The tool call of the main conversation that a sub-agent's line belongs to. */
  parent_tool_use_id?: unknown;
  subtype?: unknown;
  session_id?: unknown;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
  api_error_status?: unknown;
  usage?: unknown;
  /** What runs in the background, on `background_tasks_changed`. */
  tasks?: unknown;
  modelUsage?: Record<string, Record<string, unknown>>;
};

const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

export const tokensFrom = (u: Record<string, unknown>): BudgetTokens => {
  const h1 = num(
    u.cacheCreationEphemeral1hInputTokens ??
      (u.cache_creation as Record<string, unknown> | undefined)
        ?.ephemeral_1h_input_tokens,
  );
  return {
    inputTokens: num(u.inputTokens ?? u.input_tokens),
    outputTokens: num(u.outputTokens ?? u.output_tokens),
    cacheReadTokens: num(u.cacheReadInputTokens ?? u.cache_read_input_tokens),
    cacheWrite5mTokens: Math.max(
      0,
      num(u.cacheCreationInputTokens ?? u.cache_creation_input_tokens) - h1,
    ),
    cacheWrite1hTokens: h1,
  };
};

/** A line of `stream-json`; null for anything else a login shell or the agent prints. */
export const claudeLineOf = (raw: string): ClaudeLine | null => {
  const text = raw.trim();
  if (!text.startsWith('{')) return null;
  try {
    return JSON.parse(text) as ClaudeLine;
  } catch {
    return null;
  }
};

/** The model of a message Claude Code wrote itself, as at a limit: it used nothing and has no price. */
export const SYNTHETIC = '<synthetic>';

/**
 * What the messages a run printed used, each message one request. A message is printed once per piece of its
 * content, each time with its use so far: the last one counts.
 */
export function messageMeter() {
  const messages = new Map<string, Sized>();
  return {
    add(e: ClaudeLine): void {
      if (
        e.type === 'assistant' &&
        typeof e.message?.id === 'string' &&
        typeof e.message.model === 'string' &&
        e.message.model !== SYNTHETIC &&
        e.message.usage
      ) {
        const t = tokensFrom(e.message.usage);
        messages.set(e.message.id, {
          model: e.message.model,
          t,
          size: sizeOf(t),
        });
      }
    },
    requests: (): Sized[] => [...messages.values()],
  };
}

/**
 * What a run's output says: its session, what each model used, and why it failed if it did. The use is the result
 * line's; a run that never got to one (stopped, out of time) is counted from the messages it did print.
 */
export function claudeRunOf(stdout: string): {
  sessionId: string | null;
  /** The requests its messages tell of. */
  requests: Sized[];
  /** What the result says each model used; empty without one. */
  byModel: Record<string, BudgetTokens>;
  /** Null when the run ended well; without a result line it did not. */
  failed: string | null;
  /** `failed` quotes the agent: its words are not a message Claude Code wrote itself, as at a limit. */
  quotesAgent: boolean;
} {
  let sessionId: string | null = null;
  let result: Record<string, BudgetTokens> = {};
  const meter = messageMeter();
  let failed: string | null = `${NAME} stopped`;
  let quotesAgent = false;
  /** What Claude Code wrote itself, as JSON. */
  let own = '';
  for (const raw of stdout.split('\n')) {
    const e = claudeLineOf(raw);
    if (!e) continue;
    if (typeof e.session_id === 'string' && e.session_id)
      sessionId = e.session_id;
    meter.add(e);
    if (e.message?.model === SYNTHETIC)
      own += JSON.stringify(e.message.content);
    if (e.type !== 'result') continue;
    result = {};
    for (const [model, u] of Object.entries(e.modelUsage ?? {}))
      if (model !== SYNTHETIC) result[model] = tokensFrom(u);
    const says = typeof e.result === 'string' ? e.result : '';
    const isError = e.is_error === true || e.subtype !== 'success';
    quotesAgent = isError && says !== '' && !own.includes(JSON.stringify(says));
    failed = isError
      ? `${NAME} stopped${says && `: ${says.slice(0, 200)}`}`
      : // Without the models of the run nobody can say which one answered or what it cost: not a run to post.
        Object.keys(result).length === 0
        ? `${NAME} did not say which model answered`
        : null;
  }
  return {
    sessionId,
    requests: meter.requests(),
    byModel: result,
    failed,
    quotesAgent,
  };
}

/** What a run used, every request priced as the ledger prices a record. `told`: what its result says, by model. */
export function usedOf(
  requests: Sized[],
  told: Record<string, BudgetTokens> = {},
): { tokens: number; newTokens: number; eur: number | null } {
  const all = withTold(requests, told);
  return {
    // A part that was spread is no whole number.
    tokens: Math.round(all.reduce((n, r) => n + tokensOf(r.t), 0)),
    newTokens: Math.round(all.reduce((n, r) => n + newTokensOf(r.t), 0)),
    eur: eurOf(all),
  };
}
