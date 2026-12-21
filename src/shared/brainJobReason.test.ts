import { describe, expect, it } from 'vitest';
import { agentSetupReason, jobReasonWords } from './brainJobReason';
import type { SetupReport } from './setup';

describe('jobReasonWords', () => {
  it('one plain sentence per reason, with its fix', () => {
    expect(
      jobReasonWords({ reason: 'not-signed-in', agent: 'claude' }),
    ).toEqual({
      text: 'Claude Code is not signed in on this computer.',
      fix: 'sign-in',
      details: false,
    });
    expect(
      jobReasonWords({ reason: 'not-signed-in', agent: 'opencode' }).text,
    ).toBe('OpenCode is not signed in to its model provider on this computer.');
    expect(
      jobReasonWords({ reason: 'not-installed', agent: 'claude' }),
    ).toEqual({
      text: 'Claude Code is not installed on this computer.',
      fix: 'install',
      details: false,
    });
    expect(jobReasonWords({ reason: 'out-of-usage', agent: 'claude' })).toEqual(
      {
        text: 'Claude Code has reached its usage limit. Try again later.',
        fix: null,
        details: false,
      },
    );
    expect(
      jobReasonWords({ reason: 'model-not-offered', agent: 'opencode' }),
    ).toEqual({
      text: 'The model this job runs on is not offered by OpenCode on this computer. Pick another in Settings › brain.',
      fix: 'brain-settings',
      details: false,
    });
    expect(jobReasonWords({ reason: 'timed-out', agent: 'claude' }).text).toBe(
      'The agent did not answer in time.',
    );
    expect(
      jobReasonWords({ reason: 'other', agent: 'claude', failedIn: 'agent' }),
    ).toEqual({
      text: 'The agent stopped before it answered.',
      fix: null,
      details: true,
    });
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
  const report = (state: string): SetupReport =>
    ({
      checkedAt: 'x',
      checks: [{ id: 'claude', state, detail: null, needed: true }],
    }) as SetupReport;

  it('reads a missing or signed-out agent from the last report, nothing else', () => {
    expect(agentSetupReason(report('missing'), 'claude')).toBe('not-installed');
    expect(agentSetupReason(report('signed-out'), 'claude')).toBe(
      'not-signed-in',
    );
    expect(agentSetupReason(report('ok'), 'claude')).toBeNull();
    expect(agentSetupReason(report('unknown'), 'claude')).toBeNull();
    expect(agentSetupReason(report('missing'), 'opencode')).toBeNull();
    expect(agentSetupReason(null, 'claude')).toBeNull();
  });
});
