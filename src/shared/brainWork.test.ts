import { describe, expect, it } from 'vitest';
import { BRAIN_JOB_KINDS, BrainOptionsSchema } from './brain';
import {
  BRAIN_WORK,
  brainModelPatch,
  brainModels,
  claudeWorkModel,
  opencodeWorkModel,
  WORK_OF,
  workModel,
} from './brainWork';

const options = (over: object = {}) => BrainOptionsSchema.parse(over);

describe('a model for each kind of brain work', () => {
  it('every job has one kind of work', () => {
    for (const k of BRAIN_JOB_KINDS) expect(BRAIN_WORK).toContain(WORK_OF[k]);
  });

  it('is the brain’s own until one is chosen, and Haiku for connections on Claude Code', () => {
    const o = options({ model: 'opus' });
    expect(workModel(o, 'reading')).toBe('claude-code:opus');
    expect(workModel(o, 'connections')).toBe('claude-code:haiku');
    const chosen = options({
      model: 'opus',
      workModels: { reading: 'claude-code:sonnet' },
    });
    expect(claudeWorkModel(chosen, 'reading')).toBe('sonnet');
    expect(claudeWorkModel(chosen, 'wiki')).toBe('opus');
    expect(brainModels(chosen)).toEqual([
      'claude-code:opus',
      'claude-code:sonnet',
      'claude-code:haiku',
    ]);
  });

  it('on OpenCode all of it follows the brain, and a choice for the other agent waits', () => {
    const o = options({
      agent: 'opencode',
      opencodeModel: 'zai/glm-5',
      workModels: { reading: 'claude-code:haiku', wiki: 'zai/glm-5-air' },
    });
    expect(opencodeWorkModel(o, 'connections')).toBe('zai/glm-5');
    expect(opencodeWorkModel(o, 'reading')).toBe('zai/glm-5');
    expect(opencodeWorkModel(o, 'wiki')).toBe('zai/glm-5-air');
    expect(
      opencodeWorkModel({ ...o, opencodeModel: null }, 'reading'),
    ).toBeNull();
  });

  it('a choice changes only what it is for', () => {
    const o = options({ workModels: { wiki: 'claude-code:haiku' } });
    expect(brainModelPatch(o, 'reading', 'claude-code:opus')).toEqual({
      workModels: { wiki: 'claude-code:haiku', reading: 'claude-code:opus' },
    });
    expect(brainModelPatch(o, 'wiki', null)).toEqual({ workModels: {} });
    expect(brainModelPatch(o, null, 'claude-code:opus')).toEqual({
      agent: 'claude',
      model: 'opus',
    });
    expect(brainModelPatch(o, null, 'zai/glm-5')).toEqual({
      agent: 'opencode',
      opencodeModel: 'zai/glm-5',
    });
  });

  it('a brain cannot take a Codex model yet', () => {
    const o = options({ model: 'opus' });
    expect(brainModelPatch(o, null, 'codex:gpt-6.3-astra')).toEqual({});
  });
});
