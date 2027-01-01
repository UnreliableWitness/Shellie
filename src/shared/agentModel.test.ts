import { describe, expect, it } from 'vitest';
import {
  botAgentOf,
  botModelLabel,
  botModelName,
  brainAgentOf,
  brainModelString,
  codexModelOf,
  isBotModel,
  ownNameFor,
  WORKER_AGENTS,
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
  it('is one a brain can take', () => {
    expect(brainAgentOf(model)).toBe('codex');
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

  it('names Codex and its model, and is null without one', () => {
    const on = (codexModel?: string) =>
      brainModelString({
        agent: 'codex',
        model: 'opus',
        opencodeModel: 'zai/glm-5',
        codexModel,
      });
    expect(on('gpt-6.3-astra')).toBe('codex:gpt-6.3-astra');
    expect(on()).toBeNull();
    // What is no name never reaches a command line.
    expect(on('x y')).toBeNull();
    expect(brainAgentOf('codex:gpt-6.3-astra')).toBe('codex');
    expect(brainAgentOf('codex:x y')).toBeNull();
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

describe('ownNameFor', () => {
  it.each([
    ['opus', 'claude'],
    ['zai/glm-5', 'opencode'],
    ['gpt-5.6-luna', 'codex'],
  ] as const)('keeps %s for %s alone', (model, agent) => {
    for (const a of WORKER_AGENTS)
      expect(ownNameFor(a, model)).toBe(a === agent ? model : null);
  });
});
