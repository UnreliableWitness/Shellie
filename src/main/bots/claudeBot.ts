import fs from 'node:fs';
import path from 'node:path';
import { BOT_AGENT_LABELS } from '../../shared/bots';
import { tokensOf, type BudgetTokens } from '../../shared/budget';
import { folderPaths } from '../paths';
import type { Platform } from '../platform/Platform';
import { eurOf, sizeOf, withTold, type Sized } from '../pricing/requests';
import type { runWithInput } from '../services/prSummary';
import { BotCallFailed, botProcess } from './opencodeBot';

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

/**
 * What the run may do, as Claude Code's settings: read the run's two folders, write in `out`, nothing else. There
 * is no rule for Glob or Grep on purpose: a search inside the run's folders needs none, and a rule that names only
 * the tool lets it search the whole disk (seen for real, 2026-12-05: with `"Grep"` allowed it printed a file outside).
 */
export function claudeBotSettings(
  work: string,
  out: string,
  /** The run may change the files in `work` too (a fix in a worktree): all but git's own and Claude Code's. */
  edit = false,
): { permissions: { allow: string[]; deny?: string[] } } {
  const outs = rulePaths(out);
  const works = rulePaths(work);
  return {
    permissions: {
      allow: [
        ...[...works, ...outs].map((p) => `Read(${p}/**)`),
        // `Edit` is the rule that governs writing a file.
        ...outs.map((p) => `Edit(${p}/**)`),
        ...(edit ? works.map((p) => `Edit(${p}/**)`) : []),
      ],
      ...(edit
        ? {
            // A worktree's `.git` says where its repository is, and `.claude` what Claude Code may do.
            deny: works.flatMap((p) =>
              ['.git', '.git/**', '**/.git', '**/.git/**', '.claude/**'].map(
                (f) => `Edit(${p}/${f})`,
              ),
            ),
          }
        : {}),
    },
  };
}

/** `settingsFile` holds `claudeBotSettings`: a file, so no shell has to carry JSON. */
export function claudeBotFlags(
  model: string,
  out: string,
  settingsFile: string,
  edit = false,
): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    // Whatever is not allowed in the settings file is refused, not asked.
    '--permission-mode',
    'dontAsk',
    // The only tools there are: no Bash, no web, no sub-agents.
    '--tools',
    edit ? 'Read,Glob,Grep,Write,Edit' : 'Read,Glob,Grep,Write',
    '--strict-mcp-config',
    '--disable-slash-commands',
    // None of the person's own settings, hooks or allow rules, and not the project's: only `.claude/settings.local.json`
    // of the run's own folder, which `claudeBotCall` makes sure is not there. (An empty value would say "none", but
    // an empty argument does not survive every Windows shell.)
    '--setting-sources',
    'local',
    '--add-dir',
    out,
    '--settings',
    settingsFile,
  ];
}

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
): { tokens: number; eur: number | null } {
  const all = withTold(requests, told);
  return {
    // A part that was spread is no whole number.
    tokens: Math.round(all.reduce((n, r) => n + tokensOf(r.t), 0)),
    eur: eurOf(all),
  };
}

/**
 * One Claude Code run of a bot, held to what an OpenCode run of a bot is held to: it reads the run's folder and writes
 * only in `out`. No shell, no web, no sub-agents, no MCP servers, no skills or commands, none of the person's own
 * settings, hooks or allowed tools. Seen for real on 2026-12-05 (Claude Code 2.1.337): a write in the work folder
 * and a read, a grep and a glob outside the run's folders were refused, and the shell and web tools were not there
 * to ask for.
 */
export async function claudeBotCall(
  d: {
    platform: Pick<Platform, 'claudeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    /** Another command line than plain `claude` (a fake in tests). */
    base?: string;
    /** What the run used, said once when it ends, well or not. */
    onUsed?: (used: { tokens: number; eur: number | null }) => void;
    /** What the run used so far, said with every message it prints. */
    onUsing?: (used: { tokens: number; eur: number | null }) => void;
  },
  o: {
    /** One of Claude Code's own names for its models. */
    model: string;
    work: string;
    out: string;
    prompt: string;
    timeoutMs: number;
    quietMs?: number;
    signal: AbortSignal;
    onLine?: (line: string) => void;
    /** `work` is a worktree the run may change. */
    edit?: boolean;
    /** It is the Security auditor's: what the agent said of the code goes in no reason, only in the run's log. */
    apart?: boolean;
  },
): Promise<{
  sessionId: string | null;
  /** The models that took part beside the chosen one. */
  others: string[];
}> {
  // The one settings source left on is the run folder's own, and it must not hold any. `prepareRun` empties the
  // folder before a run, so this is for a folder something else made.
  // A repository may have a `.claude` folder of its own; the one file the run would read from it is the local
  // settings, which no checkout holds unless it was committed.
  if (
    fs.existsSync(
      o.edit
        ? path.join(o.work, '.claude', 'settings.local.json')
        : path.join(o.work, '.claude'),
    )
  )
    throw new BotCallFailed('The run folder holds Claude Code settings');
  const settingsFile = path.join(path.dirname(o.out), 'claude-bot.json');
  await fs.promises.writeFile(
    settingsFile,
    JSON.stringify(claudeBotSettings(o.work, o.out, o.edit === true)),
  );
  const cmd = d.platform.claudeCommand(
    null,
    claudeBotFlags(o.model, o.out, settingsFile, o.edit === true),
    d.base,
  );
  // Counted as it comes, so a run that is stopped or runs out of time still says what it used.
  const meter = messageMeter();
  let stdout: string;
  try {
    stdout = await botProcess(d.run, cmd, cmd.env ?? {}, NAME, {
      ...o,
      onLine: (line) => {
        if (line.includes('"assistant"')) {
          const e = claudeLineOf(line);
          if (e) {
            meter.add(e);
            d.onUsing?.(usedOf(meter.requests()));
          }
        }
        o.onLine?.(line);
      },
    });
  } catch (e) {
    d.onUsed?.(usedOf(meter.requests()));
    throw e;
  }
  const r = claudeRunOf(stdout);
  d.onUsed?.(usedOf(r.requests, r.byModel));
  if (r.failed)
    throw new BotCallFailed(
      o.apart && r.quotesAgent
        ? `${NAME} stopped. What it said is in the log of this run`
        : r.failed,
    );
  return {
    sessionId: r.sessionId,
    // A model's full name carries its family: `claude-sonnet-5-5` is the chosen `sonnet`.
    others: Object.keys(r.byModel).filter((m) => !m.includes(o.model)),
  };
}

/**
 * One small call with the model, in the same locked-down setup a run gets: null when the chosen model alone
 * answered, else why not in plain words. `root` gets a `work` and an `out` folder of its own.
 */
export async function testClaudeBot(
  d: Parameters<typeof claudeBotCall>[0],
  model: string,
  root: string,
  timeoutMs = 120_000,
): Promise<{ message: string } | null> {
  const work = path.join(root, 'work');
  const out = path.join(root, 'out');
  try {
    await Promise.all(
      [work, out].map((dir) => fs.promises.mkdir(dir, { recursive: true })),
    );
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
