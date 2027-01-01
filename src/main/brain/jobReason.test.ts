import { describe, expect, it } from 'vitest';
import { whyNoCodex } from '../../shared/agents';
import { ExitError } from '../agents/run';
import { BotCallFailed, BotWentQuiet } from '../bots/opencodeBot';
import { brainJobReason } from './jobReason';
import { opencodeFailure } from './jobs';

/**
 * Claude Code 2.1.352 with an empty config folder (not signed in), `claude -p "hi" --output-format stream-json
 * --verbose`, run 2026-12-21: exit code 1, nothing on stderr, and this result line last.
 */
const CLAUDE_NOT_LOGGED_IN = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: true,
  duration_api_ms: 0,
  result: 'Not logged in · Please run /login',
  stop_reason: 'stop_sequence',
  session_id: '8e825983-15a8-4d7e-99df-a9b3c849c195',
  total_cost_usd: 0,
  terminal_reason: 'api_error',
});
/** What the runner rejects with for that run: the last stderr line (none), the exit code and the output. */
const claudeExit = (resultLine: string) =>
  new ExitError('exited with code 1', 1, `{"type":"system"}\n${resultLine}\n`);

/**
 * OpenCode 1.19.3, `opencode run --format json -m anthropic/nope-model "hi"`, run 2026-12-21: exit code 1 and these
 * events. Run without any credentials, OpenCode printed only the first, and its log said "Model not found" too.
 */
const OPENCODE_MODEL_NOT_FOUND = [
  {
    type: 'error',
    sessionID: 'ses_1',
    error: {
      name: 'UnknownError',
      data: {
        message: 'Unexpected server error. Check server logs for details.',
        ref: 'err_ff67a24f',
      },
    },
  },
  {
    type: 'error',
    sessionID: 'ses_1',
    error: {
      name: 'UnknownError',
      data: { message: 'Model not found: anthropic/nope-model.' },
    },
  },
]
  .map((e) => JSON.stringify(e))
  .join('\n');

const result = (over: Record<string, unknown>) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    ...over,
  });

/** How Codex 0.180.0 says that a plan or its credits are used up, beside its usage limit (its `protocol/src/error.rs`). */
const USED_UP = [
  'exceeded retry limit, last status: 429 Too Many Requests, request id: abc',
  'Your workspace is out of credits. Add credits to continue.',
  'You hit your spend cap set in your workspace. Increase your spend cap to continue.',
  'Quota exceeded. Check your plan and billing details.',
  'Your API key has reached its spend limit.',
  'Your API project has reached its spend limit.',
  'Your API organization has reached its spend limit.',
  "You've reached your spend limit. Contact your administrator for more access.",
  'rate limit exceeded: Rate limit reached for gpt-6.3-astra. Try again in 20s.',
];

describe('brainJobReason', () => {
  it('reads Claude Code not signed in from its result line', () => {
    expect(brainJobReason(claudeExit(CLAUDE_NOT_LOGGED_IN))).toBe(
      'not-signed-in',
    );
    // As the runner rethrows it from the result line.
    expect(
      brainJobReason(
        new Error(
          'Claude Code stopped (success): Not logged in · Please run /login',
        ),
      ),
    ).toBe('not-signed-in');
  });

  it('reads the other sign-in wordings, in any case', () => {
    for (const text of [
      'Invalid API key · Please run /login',
      'NOT LOGGED IN',
      'OAuth token has expired. Please obtain a new token or refresh your existing token.',
      'API Error: 401 {"type":"error","error":{"type":"authentication_error"}}',
    ])
      expect(brainJobReason(claudeExit(result({ result: text })))).toBe(
        'not-signed-in',
      );
    expect(
      brainJobReason(
        new Error('OpenCode stopped (AI_LoadAPIKeyError: API key is missing)'),
      ),
    ).toBe('not-signed-in');
  });

  it('reads a program that is not there', () => {
    const enoent = Object.assign(new Error('spawn claude ENOENT'), {
      code: 'ENOENT',
      syscall: 'spawn claude',
    });
    expect(brainJobReason(enoent)).toBe('not-installed');
    expect(
      brainJobReason(
        new ExitError('Claude Code (claude) was not found', 127, ''),
      ),
    ).toBe('not-installed');
    expect(
      brainJobReason(
        new ExitError(
          "The term 'claude' is not recognized as a name of a cmdlet, function, script file, or executable program.",
          1,
          '',
        ),
      ),
    ).toBe('not-installed');
    expect(brainJobReason(opencodeFailure(Object.assign(enoent)))).toBe(
      'not-installed',
    );
  });

  it('reads a usage or rate limit', () => {
    for (const r of [
      result({ result: 'Claude AI usage limit reached|1765800000' }),
      result({ result: "You've hit your limit · resets 3pm" }),
      result({ result: "You've hit your 5-hour limit · resets 3pm" }),
      result({ result: 'API Error', api_error_status: 429 }),
    ])
      expect(brainJobReason(claudeExit(r))).toBe('out-of-usage');
    expect(
      brainJobReason(new Error('OpenCode stopped (Free usage limit reached)')),
    ).toBe('out-of-usage');
  });

  it('reads a model OpenCode does not offer, from any of its error events', () => {
    const e = opencodeFailure(
      new ExitError('exited with code 1', 1, OPENCODE_MODEL_NOT_FOUND),
    );
    // The raw error stays what OpenCode said first.
    expect(e.message).toBe(
      'OpenCode stopped (Unexpected server error. Check server logs for details.)',
    );
    expect(brainJobReason(e)).toBe('model-not-offered');
  });

  it('a missing file is not a missing program: only a failed spawn, or Shellie’s own sentence', () => {
    const gone = Object.assign(
      new Error(
        "ENOENT: no such file or directory, mkdtemp '/tmp/shellie-job-XXXXXX'",
      ),
      { code: 'ENOENT', syscall: 'mkdtemp' },
    );
    expect(brainJobReason(gone)).toBe('other');
    expect(
      brainJobReason(
        new Error('Claude Code stopped (success): Path /x was not found'),
      ),
    ).toBe('other');
    expect(brainJobReason(new Error('OpenCode (opencode) was not found'))).toBe(
      'not-installed',
    );
  });

  it('a context limit or a credit balance is not a usage limit: waiting does not help', () => {
    for (const text of [
      'Context limit reached · /compact or /clear to continue',
      "You've hit your context limit",
      "You've hit your model's context window limit",
      'Credit balance is too low',
      'Prompt is too long',
    ])
      expect(brainJobReason(claudeExit(result({ result: text })))).toBe(
        'other',
      );
    for (const text of [
      'Session limit reached ∙ resets 3pm',
      'Weekly limit reached ∙ resets Mon 9am',
      '5-hour limit reached ∙ resets 3pm',
      'API Error: Rate limit exceeded',
    ])
      expect(brainJobReason(claudeExit(result({ result: text })))).toBe(
        'out-of-usage',
      );
  });

  it('reads a run that ran out of time', () => {
    expect(brainJobReason(new Error('timed out after 600 s'))).toBe(
      'timed-out',
    );
  });

  it('reads why Codex could not do it', () => {
    const of = (said: string) => brainJobReason(new BotCallFailed(said));
    expect(of('Codex is not signed in on this computer')).toBe('not-signed-in');
    for (const probe of [
      { found: false, version: null, path: null },
      { found: true, version: '0.170.0', path: '/bin/codex' },
      { found: true, version: null, path: '/bin/codex' },
    ])
      expect(of(whyNoCodex(probe)!)).toBe('not-installed');
    expect(of('Codex was not found')).toBe('not-installed');
    expect(
      of(
        'Codex stopped: You’ve hit your usage limit. Upgrade to Pro or try again at 9:53 AM.',
      ),
    ).toBe('out-of-usage');
    for (const said of USED_UP)
      expect(of(`Codex stopped: ${said}`), said).toBe('out-of-usage');
    // Only how Codex begins says it: the rest can quote a limit of something else.
    for (const said of [
      'unexpected status 400 Bad Request: the rate limit of the API',
      'Rate limit reached for tokens per minute. Please try again in 2s.',
    ])
      expect(of(`Codex stopped: ${said}`), said).toBe('other');
    // Only Shellie's own sentence says it: Codex can quote a 401 of something else.
    expect(of('Codex stopped: unexpected status 403: req 401 abc')).toBe(
      'other',
    );
    // Its words name the usage too, and nobody knows that it was that.
    expect(brainJobReason(new BotWentQuiet('Codex'))).toBe('timed-out');
    expect(of('timed out after 10 min')).toBe('timed-out');
    for (const said of [
      "Codex stopped: The 'gpt-5.4' model is not supported when using Codex with a ChatGPT account.",
      'Codex stopped: The model `gpt-5-codex` does not exist or you do not have access to it.',
      'Not a Codex model',
    ])
      expect(of(said)).toBe('model-not-offered');
    expect(of('Codex could not reach OpenAI')).toBe('other');
    // Another agent's words of the same kind stay what they were.
    expect(brainJobReason(new Error(`OpenCode stopped (${USED_UP[3]})`))).toBe(
      'other',
    );
  });

  it('anything else is other, and the agent’s own text never counts', () => {
    expect(brainJobReason(new Error('exited with code 3'))).toBe('other');
    expect(
      brainJobReason(
        new ExitError(
          'Unexpected server error. Check server logs for details.',
          1,
          '',
        ),
      ),
    ).toBe('other');
    // What the agent wrote as it worked is in the output too: a page about logins is no sign-in problem.
    const said = JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'Not logged in · usage limit reached' },
        ],
      },
    });
    expect(
      brainJobReason(new ExitError('exited with code 2', 2, `${said}\n`)),
    ).toBe('other');
  });
});
