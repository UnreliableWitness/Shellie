import {
  claudePlaces,
  copiesIn,
  denyRules,
  isShut,
  shutNote,
} from '../agents/closedPlaces';
import { CLAUDE_UNATTENDED } from '../agents/claudeUnattended';
import fs from 'node:fs';
import path from 'node:path';
import { BOT_AGENT_LABELS } from '../../shared/bots';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../agents/run';
import { BotCallFailed, botProcess } from './opencodeBot';
import {
  claudeLineOf,
  claudeRunOf,
  messageMeter,
  rulePaths,
  usedOf,
} from '../agents/claudeOutput';

const NAME = BOT_AGENT_LABELS.claude;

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
  /** What others close in `work`. */
  closed: string[] = [],
): {
  env: Record<string, string>;
  permissions: { allow: string[]; deny?: string[] };
} {
  const outs = rulePaths(out);
  const works = rulePaths(work);
  return {
    env: CLAUDE_UNATTENDED,
    permissions: {
      allow: [
        ...[...works, ...outs].map((p) => `Read(${p}/**)`),
        // `Edit` is the rule that governs writing a file.
        ...outs.map((p) => `Edit(${p}/**)`),
        ...(edit ? works.map((p) => `Edit(${p}/**)`) : []),
      ],
      ...(edit || closed.length > 0
        ? {
            deny: [
              // A worktree's `.git` says where its repository is, and `.claude` what Claude Code may do.
              ...(edit ? works : []).flatMap((p) =>
                ['.git', '.git/**', '**/.git', '**/.git/**', '.claude/**'].map(
                  (f) => `Edit(${p}/${f})`,
                ),
              ),
              ...closed,
            ],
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
    // None of the person's own settings, hooks or allow rules, and not the project's: what they close is in Shellie's
    // file. Only `.claude/settings.local.json` of the run's own folder, which `claudeBotCall` makes sure is not there.
    // (An empty value would say "none", but an empty argument does not survive every Windows shell.)
    '--setting-sources',
    'local',
    '--add-dir',
    out,
    '--settings',
    settingsFile,
  ];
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
  const copies = await copiesIn(o.work, o.edit);
  const closed = await claudePlaces([o.work, ...copies]);
  if (isShut(closed, o.work, o.edit ? 'write' : 'read'))
    throw new BotCallFailed(
      `Settings for ${NAME} on this computer close the folder this works in`,
    );
  const note = shutNote(
    o.work,
    copies.filter((f) => isShut(closed, f, 'read')),
  );
  if (note) o.onLine?.(note);
  const settingsFile = path.join(path.dirname(o.out), 'claude-bot.json');
  await fs.promises.writeFile(
    settingsFile,
    JSON.stringify(
      claudeBotSettings(o.work, o.out, o.edit === true, denyRules(closed)),
    ),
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
    const env = { ...cmd.env, ...CLAUDE_UNATTENDED };
    stdout = await botProcess(d.run, cmd, env, 'claude', {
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
      timeoutMs: 120_000,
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
