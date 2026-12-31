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
 * Codex: a 401, or "Your access token could not be refreshed. Please log out and sign in again." (0.180.0).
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
/** Shellie's own sentence for an agent program that is not there (`runWithInput`, `opencodeFailure`). */
const OWN_NOT_FOUND =
  /(Claude Code \(claude\)|OpenCode \(opencode\)) was not found/;

/** The program is not there: its spawn failed (a file the run needed being gone is not that), or the shell said so. */
function missing(e: unknown): boolean {
  const err = e as NodeJS.ErrnoException | null;
  if (err?.code === 'ENOENT')
    return typeof err.syscall === 'string' && err.syscall.startsWith('spawn');
  return programMissing(e) || OWN_NOT_FOUND.test(errorMessage(e));
}

/** OpenCode's "Model not found: <provider/model>." (1.19.3); Claude Code's "issue with the selected model". */
const MODEL_NOT_OFFERED =
  /model not found|ProviderModelNotFound|issue with the selected model|model .{0,80}(does not exist|is not available)/i;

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
  if (timedOut(e)) return 'timed-out';
  const stdout = (e as { stdout?: unknown } | null)?.stdout;
  const text = [
    errorMessage(e),
    ...(typeof stdout === 'string' ? ownLines(stdout) : []),
  ].join('\n');
  if (MODEL_NOT_OFFERED.test(text)) return 'model-not-offered';
  if (NOT_SIGNED_IN.test(text)) return 'not-signed-in';
  if (OUT_OF_USAGE.test(text)) return 'out-of-usage';
  return 'other';
}
