import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { whyNoCodex } from '../../shared/agents';
import { BOT_AGENT_LABELS } from '../../shared/bots';
import type { Used } from '../../shared/dayLimit';
import { usedOf } from '../agents/claudeOutput';
import { CLAUDE_PROTECTED } from '../../shared/claudeProtected';
import { closedCodex } from '../agents/closedCodex';
import type { FolderRules } from '../agents/folderRules';
import type { runWithInput } from '../agents/run';
import type { Platform } from '../platform/Platform';
import type { CodexHere } from './codexHere';
import { BotCallFailed } from './opencodeBot';

const NAME = BOT_AGENT_LABELS.codex;

type Deps = {
  platform: Pick<Platform, 'codexCommand'>;
  /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
  run: typeof runWithInput;
  codex: CodexHere;
  /** What the run used, said once when it ends, well or not. */
  onUsed?: (used: Used) => void;
  /** What the run used so far, said now and then. */
  onUsing?: (used: Used) => void;
};
type Options = {
  /** Codex's own name for the model. */
  model: string;
  work: string;
  out: string;
  prompt: string;
  timeoutMs: number;
  quietMs?: number;
  signal: AbortSignal;
  onLine?: (line: string) => void;
  /** The session, as soon as Codex names it: a run that fails has a cost too. */
  onSession?: (id: string) => void;
  /** `work` is a worktree the run may change. */
  edit?: boolean;
};

/** All that Claude Code protects, and the settings of the other agents. */
const NEVER_WRITE = [...CLAUDE_PROTECTED, '.codex', '.opencode', '.agents'];

/**
 * What a bot may touch on Codex: the folders it has on Claude Code (`claudeBotSettings`), without the files that
 * Claude Code refuses to change by itself. It may read those, as there.
 */
export const codexBotRules = (
  work: string,
  out: string,
  edit: boolean,
): FolderRules => ({
  base: work,
  read: [work],
  write: edit ? [out, work] : [out],
  neverWrite: NEVER_WRITE,
});

async function call(d: Deps, o: Options) {
  const why = whyNoCodex(await d.codex.find());
  if (why !== null) throw new BotCallFailed(why);
  if (o.signal.aborted) throw new BotCallFailed('stopped');
  let used = usedOf([]);
  try {
    const r = await closedCodex(
      { platform: d.platform, run: d.run, home: d.codex.home },
      {
        model: o.model,
        rules: codexBotRules(o.work, o.out, o.edit === true),
        cwd: o.work,
        prompt: o.prompt,
        timeoutMs: o.timeoutMs,
        quietMs: o.quietMs,
        signal: o.signal,
        onLine: o.onLine,
        onSession: o.onSession,
        // Also how a run that fails tells what it used.
        onUsing: (requests) => {
          used = usedOf(requests);
          d.onUsing?.(used);
        },
      },
    );
    // Nobody can say then who answered or what it cost: not a run to post.
    if (r.requests.length === 0)
      throw new BotCallFailed(`${NAME} did not say which model answered`);
    // The cheaper lane has prices of its own and is the same model.
    const isAsked = (m: string) => m === o.model || m === `${o.model}-flex`;
    const others = r.requests.map((q) => q.model).filter((m) => !isAsked(m));
    return {
      sessionId: r.sessionId,
      text: r.text,
      others: [...new Set(others)],
    };
  } finally {
    d.onUsed?.(used);
  }
}

/**
 * One Codex run of a bot, held to what a Claude Code run of a bot is held to: it has only Shellie's file tools, reads
 * the run's folder and writes only in `out`.
 */
export async function codexBotCall(
  d: Deps,
  o: Options,
): Promise<{ sessionId: string | null; others: string[] }> {
  const { sessionId, others } = await call(d, o);
  return { sessionId, others };
}

/**
 * One small call with the model in the setup a run gets: null when the chosen model alone answered and could read a
 * file, else why not in plain words. It runs in a folder of its own in `root`, since two tests can run at once.
 */
export async function testCodexBot(
  d: Deps,
  model: string,
  root: string,
): Promise<{ message: string } | null> {
  const word = randomBytes(6).toString('hex');
  let own: string | null = null;
  try {
    await fs.mkdir(root, { recursive: true });
    own = await fs.mkdtemp(path.join(root, 'codex-'));
    const work = path.join(own, 'work');
    const out = path.join(own, 'out');
    await fs.mkdir(work);
    await fs.mkdir(out);
    await fs.writeFile(path.join(work, 'word.txt'), word);
    const r = await call(d, {
      model,
      work,
      out,
      prompt:
        'Read the file word.txt in your folder. Answer with the one word that is in it.',
      timeoutMs: 120_000,
      signal: new AbortController().signal,
    });
    if (r.others.length > 0)
      return {
        message: `Another model answered as well: ${r.others.join(', ')}`,
      };
    return r.text.includes(word)
      ? null
      : {
          message: `${NAME} answered, but did not read a file with Shellie’s tools`,
        };
  } catch (e) {
    return {
      message:
        e instanceof BotCallFailed ? e.reason : `${NAME} could not be started`,
    };
  } finally {
    // Windows can hold a folder for a moment after the run. What stays harms no other test.
    if (own !== null)
      await fs
        .rm(own, { recursive: true, force: true, maxRetries: 5 })
        .catch(() => undefined);
  }
}
