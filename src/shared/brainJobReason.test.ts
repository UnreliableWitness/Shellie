import { describe, expect, it } from 'vitest';
import {
  agentSetupReason,
  jobReasonWords,
  reasonSentence,
  type BrainJobReason,
} from './brainJobReason';
import type { SetupReport } from './setup';

describe('jobReasonWords', () => {
  it('one plain sentence per reason, with its fix', () => {
    expect(
      jobReasonWords({ reason: 'not-signed-in', agent: 'claude' }),
    ).toEqual({
      text: 'Claude Code is not signed in on this computer.',
      fixes: ['sign-in'],
      details: false,
    });
    expect(
      jobReasonWords({ reason: 'not-signed-in', agent: 'opencode' }).text,
    ).toBe('OpenCode is not signed in to its model provider on this computer.');
    expect(
      jobReasonWords({ reason: 'not-installed', agent: 'claude' }),
    ).toEqual({
      text: 'Claude Code is not installed on this computer.',
      fixes: ['install'],
      details: false,
    });
    expect(jobReasonWords({ reason: 'out-of-usage', agent: 'claude' })).toEqual(
      {
        text: 'Claude Code has reached its usage limit. Try again later.',
        fixes: [],
        details: false,
      },
    );
    expect(
      jobReasonWords({ reason: 'model-not-offered', agent: 'opencode' }),
    ).toEqual({
      text: "OpenCode on this computer could not use the model this job runs on: it may not be signed in to that model's provider, or it may not offer the model.",
      fixes: ['sign-in', 'models'],
      details: false,
    });
    expect(jobReasonWords({ reason: 'timed-out', agent: 'claude' }).text).toBe(
      'The agent did not answer in time.',
    );
    expect(
      jobReasonWords({ reason: 'other', agent: 'claude', failedIn: 'agent' }),
    ).toEqual({
      text: 'The agent stopped before it answered.',
      fixes: [],
      details: true,
    });
  });

  it('has words for Codex, and keeps the sentence that names the version it needs', () => {
    const said = (reason: BrainJobReason, c = {}) =>
      reasonSentence(reason, 'codex', c);
    expect(said('not-signed-in')).toBe(
      'Codex is not signed in on this computer.',
    );
    expect(said('not-installed')).toBe(
      'Codex is not installed on this computer.',
    );
    expect(said('out-of-usage')).toBe(
      'Codex has reached its usage limit. Try again later.',
    );
    expect(said('model-not-offered', { model: 'gpt-5.4' })).toBe(
      'Codex on this computer does not offer gpt-5.4, which this job runs on.',
    );
    const error =
      'This needs Codex 0.180.0 or later, and this computer has 0.170.0.';
    expect(said('not-installed', { error })).toBe(error);
    // That sentence is about this computer only.
    expect(said('not-installed', { error, elsewhere: true })).toBe(
      'Codex was not installed on the computer that ran it.',
    );
    expect(
      jobReasonWords({ reason: 'not-installed', agent: 'claude', error }).text,
    ).toBe(error);
  });

  it('a model that is not offered is named, with where another is chosen', () => {
    expect(
      jobReasonWords({
        reason: 'model-not-offered',
        agent: 'claude',
        kind: 'relate',
        ranOn: 'haiku',
      }),
    ).toEqual({
      text: 'Claude Code on this computer does not offer Haiku, which this job runs on.',
      fixes: ['models'],
      details: false,
    });
  });

  it('a job another computer ran says where it ran, and offers no fix here', () => {
    expect(
      jobReasonWords(
        { reason: 'not-signed-in', agent: 'claude' },
        { elsewhere: true },
      ),
    ).toEqual({
      text: 'Claude Code was not signed in on the computer that ran it.',
      fixes: [],
      details: false,
    });
    expect(
      jobReasonWords(
        { reason: 'not-installed', agent: 'opencode' },
        { elsewhere: true },
      ).text,
    ).toBe('OpenCode was not installed on the computer that ran it.');
    expect(
      jobReasonWords(
        { reason: 'out-of-usage', agent: 'claude' },
        { elsewhere: true },
      ).text,
    ).toBe(
      'Claude Code had reached its usage limit on the computer that ran it.',
    );
  });

  it('a job from before reasons reads as other', () => {
    expect(jobReasonWords({ agent: 'claude', failedIn: 'agent' }).text).toBe(
      'The agent stopped before it answered.',
    );
    expect(jobReasonWords({ agent: 'claude', failedIn: 'start' }).text).toBe(
      'The job could not start.',
    );
  });
});

describe('agentSetupReason', () => {
  const report = (
    state: string,
    id = 'claude',
    detail: string | null = null,
  ): SetupReport =>
    ({
      checkedAt: 'x',
      checks: [{ id, state, detail, needed: true }],
    }) as SetupReport;

  it('reads a missing or signed-out agent from the last report, nothing else', () => {
    expect(agentSetupReason(report('missing'), 'claude')).toEqual({
      reason: 'not-installed',
    });
    expect(agentSetupReason(report('signed-out'), 'claude')).toEqual({
      reason: 'not-signed-in',
    });
    expect(agentSetupReason(report('ok'), 'claude')).toBeNull();
    expect(agentSetupReason(report('unknown'), 'claude')).toBeNull();
    expect(agentSetupReason(report('missing'), 'opencode')).toBeNull();
    expect(agentSetupReason(null, 'claude')).toBeNull();
  });

  it('knows a Codex that is too old, signed in or not', () => {
    const of = (state: string, detail: string | null) =>
      agentSetupReason(report(state, 'codex', detail), 'codex');
    for (const state of ['ok', 'signed-out', 'unknown'])
      expect(of(state, '0.179.0')).toEqual({
        reason: 'not-installed',
        error:
          'This needs Codex 0.180.0 or later, and this computer has 0.179.0.',
      });
    expect(of('ok', '0.180.0')).toBeNull();
    expect(of('signed-out', '0.180.0')).toEqual({ reason: 'not-signed-in' });
    // Here, and its version could not be read.
    expect(of('unknown', 'installed')?.error).toBe(
      'This needs Codex 0.180.0 or later, and Shellie cannot tell which version is on this computer.',
    );
    expect(of('missing', null)).toEqual({ reason: 'not-installed' });
    expect(of('unknown', null)).toBeNull();
  });
});
