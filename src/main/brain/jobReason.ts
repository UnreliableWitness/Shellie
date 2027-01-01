/**
 * The one place that tells why a brain job failed (`BrainJobReason`), from what its run threw. Only what the agent
 * program said about itself counts: the error's message, Claude Code's error result lines and OpenCode's error
 * events. What the agent wrote as it worked (its text, the files it read) is never read here.
 */
import type { BrainJobReason } from '../../shared/brainJobReason';
import { errorMessage } from '../../shared/errors';
import { programMissing, timedOut } from '../agents/run';

/**
 * Claude Code not signed in: "Not logged in · Please run /login" (2.1.352, 2026-12-21, with an empty config folder),
 * "Invalid API key · Please run /login", an expired OAuth token, an API 401. OpenCode: a provider without its key.
 * Codex has a sentence of Shellie's own (`codexListener`): it can quote a 401 of something else.
 */
export const NOT_SIGNED_IN =
  /not logged in|sign in again|please run \/login|invalid api key|oauth token (has )?expired|authentication_error|authentication_failed|\b401\b|unauthori[sz]ed|api key is missing|LoadAPIKeyError|ProviderAuthError/i;
/**
 * "Claude AI usage limit reached|<time>", a session, weekly or 5-hour limit, "You've hit your limit" or "your 5-hour limit", out of extra usage,
 * a rate limit or an API 429, OpenCode's "Free usage limit reached". Not a context limit ("Context limit reached") or a
 * credit balance that is too low: waiting does not help those, so they are `other`.
 */
export const OUT_OF_USAGE =
  /usage limit|rate limit|rate_limit|(session|weekly|5-hour|daily|opus|sonnet) limit reached|hit your ((?!context)[\w'-]+ ){0,3}limit|out of (extra )?usage|"api_error_status":\s*429/i;
/**
 * How Codex begins when a plan, its credits or a spend limit are used up, or a rate limit outlasts its retries
 * (0.180.0, `codex-rs/protocol/src/error.rs` and `codex-rs/codex-api/src/api_bridge.rs`).
 * Another model may still have room, so each is a limit. Only the beginning counts: the rest can quote what a server
 * said of something else.
 */
export const CODEX_USED_UP =
  /^(you['’]ve hit your usage limit\b|exceeded retry limit, last status: 429\b|your workspace is out of credits|you hit your spend cap|quota exceeded\b|your api (key|project|organization) has reached its spend limit|you['’]ve reached your spend limit\b|rate limit exceeded: )/i;
/**
 * Shellie's own sentence for an agent program that is not there (`runWithInput`, `opencodeFailure`), or for a Codex
 * that cannot work without a person (`whyNoCodex`).
 */
const OWN_NOT_FOUND =
  /(Claude Code \(claude\)|OpenCode \(opencode\)) was not found|^Codex (was not found|is not on this computer)|^This needs Codex \d/;
/** `BotWentQuiet`: it only guesses at the usage, so it is no limit. */
const WENT_QUIET = /^Codex went quiet:/;

/** The program is not there: its spawn failed (a file the run needed being gone is not that), or the shell said so. */
function missing(e: unknown): boolean {
  const err = e as NodeJS.ErrnoException | null;
  if (err?.code === 'ENOENT')
    return typeof err.syscall === 'string' && err.syscall.startsWith('spawn');
  return programMissing(e) || OWN_NOT_FOUND.test(errorMessage(e));
}

/**
 * OpenCode's "Model not found: <provider/model>." (1.19.3); Claude Code's "issue with the selected model"; Codex's
 * "The '<model>' model is not supported when using Codex with a ChatGPT account.", and a name that cannot be one.
 */
const MODEL_NOT_OFFERED =
  /model not found|ProviderModelNotFound|issue with the selected model|model is not supported when using Codex|^Not a Codex model|model .{0,80}(does not exist|is not available)/i;

/** The lines of a run's output the program wrote about itself: error results and error events, never the agent's text. */
function ownLines(stdout: string): string[] {
  const said: string[] = [];
  for (const raw of stdout.split('\n')) {
    if (!raw.includes('"error"') && !raw.includes('"result"')) continue;
    let e: unknown;
    try {
      e = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!e || typeof e !== 'object') continue;
    const o = e as {
      type?: unknown;
      is_error?: unknown;
      result?: unknown;
      api_error_status?: unknown;
      error?: { name?: unknown; data?: { message?: unknown } };
    };
    if (o.type === 'result' && o.is_error === true) {
      if (typeof o.result === 'string') said.push(o.result);
      if (o.api_error_status === 429) said.push('"api_error_status":429');
    } else if (o.type === 'error') {
      for (const v of [o.error?.name, o.error?.data?.message])
        if (typeof v === 'string') said.push(v);
    }
  }
  return said;
}

/** Why a brain job's run failed. `e` is what the runner caught; an ExitError's output is read for the program's own lines. */
export function brainJobReason(e: unknown): BrainJobReason {
  if (missing(e)) return 'not-installed';
  if (timedOut(e) || WENT_QUIET.test(errorMessage(e))) return 'timed-out';
  const stdout = (e as { stdout?: unknown } | null)?.stdout;
  const text = [
    errorMessage(e),
    ...(typeof stdout === 'string' ? ownLines(stdout) : []),
  ].join('\n');
  if (MODEL_NOT_OFFERED.test(text)) return 'model-not-offered';
  const codex = /^Codex (?:stopped: )?([^]*)/.exec(text)?.[1];
  const isSignedOut =
    codex === undefined
      ? NOT_SIGNED_IN.test(text)
      : codex.startsWith('is not signed in on this computer');
  if (isSignedOut) return 'not-signed-in';
  const isUsedUp =
    codex === undefined ? OUT_OF_USAGE.test(text) : CODEX_USED_UP.test(codex);
  if (isUsedUp) return 'out-of-usage';
  return 'other';
}
