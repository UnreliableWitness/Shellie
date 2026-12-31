import { describe, expect, it } from 'vitest';
import { botModelLabel, brainModelString } from './agentModel';

describe('brainModelString', () => {
  it('is the agent and model a brain runs on, as bots and dreams name them', () => {
    const claude = brainModelString({
      agent: 'claude',
      model: 'opus',
      opencodeModel: 'zai/glm-5',
    });
    expect(claude).toBe('claude-code:opus');
    expect(botModelLabel(claude!)).toBe('Claude Code · Opus');
    expect(
      brainModelString({
        agent: 'opencode',
        model: 'opus',
        opencodeModel: 'zai/glm-5',
      }),
    ).toBe('zai/glm-5');
  });

  it('is null while the brain is on an agent only a newer Shellie knows', () => {
    expect(
      brainModelString({
        agent: 'claude',
        model: 'sonnet',
        opencodeModel: null,
        newerAgent: 'codex-next',
      }),
    ).toBeNull();
  });

  it('is null while the model is left to OpenCode', () => {
    expect(
      brainModelString({ agent: 'opencode', model: 'opus', opencodeModel: '' }),
    ).toBeNull();
  });
});
