import fs from 'node:fs/promises';
import { oneLine } from '../../../shared/text';
import { errorMessage } from '../../../shared/errors';
import path from 'node:path';
import {
  checkAskReply,
  isAskReply,
  type AskReply,
} from '../../../shared/botAsk';
import { real } from '../../agents/opencodeUnattended';
import { BotCallFailed } from '../opencodeBot';
import { readReport, reportSaid } from '../report';
import { WRONG_MODEL } from '../run/driver';
import { askPrompt, type AskAbout } from './prompt';

/** How long an ask may take: it reads nothing but its prompt. */
export const ASK_TIMEOUT_MS = 5 * 60_000;

/** One agent run of an ask: the same locked-down call a bot's run is. */
export type AskCall = (o: {
  work: string;
  out: string;
  prompt: string;
  model: string;
  timeoutMs: number;
  signal: AbortSignal;
  onLine?: (line: string) => void;
}) => Promise<{ others: string[] } | void>;

export type AskEnd = AskReply | { ok: false; reason: string; stopped: true };

/**
 * One ask about a bot: an agent run in an empty folder with everything in its prompt, and its reply checked. The
 * reply is the report file, or the report said as the last message by a model that never writes the file.
 */
export async function askBot(
  d: {
    call: AskCall;
    /** The asks' own folder of the project (`<botsDir>/<project>/ask`). */
    root: string;
  },
  o: AskAbout & { model: string; signal: AbortSignal },
): Promise<AskEnd> {
  const work = path.join(d.root, 'work');
  let out = path.join(d.root, 'out');
  // Nothing of an earlier ask may pass for this one's reply.
  for (const dir of [work, out]) {
    // An agent that was just ended may still hold a file for a moment (Windows).
    await fs.rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
    await fs.mkdir(dir, { recursive: true });
  }
  // As the program names it: the prompt says where the report goes.
  out = real(out);
  // Stopped before the agent started: there is nothing to end.
  if (o.signal.aborted) return { ok: false, reason: 'stopped', stopped: true };
  let said: unknown = null;
  let called: { others: string[] } | void;
  try {
    called = await d.call({
      work,
      out,
      prompt: askPrompt({ ...o, out }),
      model: o.model,
      timeoutMs: ASK_TIMEOUT_MS,
      signal: o.signal,
      onLine: (line) => {
        said = reportSaid(line, isAskReply) ?? said;
      },
    });
  } catch (e) {
    if (e instanceof BotCallFailed && e.reason === 'stopped')
      return { ok: false, reason: 'stopped', stopped: true };
    return {
      ok: false,
      reason: e instanceof BotCallFailed ? e.reason : errorMessage(e),
    };
  }
  // As for a run: what another model wrote is not what the person chose to trust.
  if (called && called.others.length > 0)
    return { ok: false, reason: WRONG_MODEL };
  const reply = checkAskReply((await readReport(out)) ?? said, o.now, o.id);
  // A name typed before a brief stays as it was typed (checked before the ask), whatever the agent named the bot.
  const typed = o.brief ? oneLine(o.now.name) : '';
  return typed && reply.ok && reply.kind === 'changed'
    ? { ...reply, text: { ...reply.text, name: typed } }
    : reply;
}
