import { describe, expect, it } from 'vitest';
import {
  botAgentOf,
  botModelLabel,
  botModelName,
  brainAgentOf,
  brainModelString,
  codexModelOf,
  isBotModel,
} from './agentModel';

describe('a Codex model of a bot', () => {
  const model = 'codex:gpt-6.3-astra';
  it('is one string, as every bot’s model', () => {
    expect(botAgentOf(model)).toBe('codex');
    expect(codexModelOf(model)).toBe('gpt-6.3-astra');
    expect(isBotModel(model)).toBe(true);
    expect(botModelName(model)).toBe('gpt-6.3-astra');
    expect(botModelLabel(model)).toBe('Codex · gpt-6.3-astra');
  });
  it('is nothing that could be more than a name on a command line', () => {
    for (const odd of ['codex:', 'codex:gpt 6', 'codex:-m', "codex:a'b"]) {
      expect(isBotModel(odd), odd).toBe(false);
      expect(codexModelOf(odd), odd).toBeNull();
    }
    expect(codexModelOf('openai/gpt-6')).toBeNull();
    expect(codexModelOf(null)).toBeNull();
  });
  it('is not one a brain can take yet', () => {
    expect(brainAgentOf(model)).toBeNull();
    expect(brainAgentOf('claude-code:opus')).toBe('claude');
    expect(brainAgentOf('zai/glm-5')).toBe('opencode');
    expect(brainAgentOf('claude-code:nope')).toBeNull();
  });
});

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
