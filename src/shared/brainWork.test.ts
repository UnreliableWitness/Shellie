import { describe, expect, it } from 'vitest';
import { BRAIN_JOB_KINDS, BrainOptionsSchema } from './brain';
import {
  BRAIN_WORK,
  brainModelPatch,
  brainModels,
  claudeWorkModel,
  codexWorkModel,
  opencodeWorkModel,
  paidWorkModel,
  WORK_OF,
  workModel,
} from './brainWork';
import { vendorOfModel } from './unattended';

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

  it('on Codex all of it follows the brain, connections too', () => {
    const o = options({
      agent: 'codex',
      codexModel: 'gpt-6.3-astra',
      workModels: { reading: 'claude-code:haiku', wiki: 'codex:gpt-5.6-luna' },
    });
    expect(codexWorkModel(o, 'connections')).toBe('gpt-6.3-astra');
    expect(codexWorkModel(o, 'reading')).toBe('gpt-6.3-astra');
    expect(codexWorkModel(o, 'wiki')).toBe('gpt-5.6-luna');
    expect(codexWorkModel(options({ agent: 'codex' }), 'reading')).toBeNull();
    // What a second model on Codex stands in for has its own.
    expect(codexWorkModel(options({}), 'reading')).toBeNull();
    expect(brainModelPatch(options(), null, 'codex:gpt-6.3-astra')).toEqual({
      agent: 'codex',
      codexModel: 'gpt-6.3-astra',
    });
    expect(brainModelPatch(o, null, 'codex:x y')).toEqual({});
  });

  it('on Codex it is paid to OpenAI, also when no model is chosen', () => {
    const o = options({ agent: 'codex' });
    expect(brainModels(o).map(vendorOfModel)).toEqual(['openai']);
    expect(vendorOfModel(paidWorkModel(o, 'reading'))).toBe('openai');
    expect(paidWorkModel(options({ agent: 'opencode' }), 'reading')).toBeNull();
    expect(paidWorkModel(options(), 'reading')).toBe('claude-code:sonnet');
    expect(
      paidWorkModel(options({ agent: 'codex-next' }), 'reading'),
    ).toBeNull();
  });
});
