import { expect, it } from 'vitest';
import {
  AgentModelsSchema,
  stepLabel,
  taskModelName,
  TaskStepSchema,
} from './taskOrder';

it('names a model as a person reads it', () => {
  expect(taskModelName('codex', 'gpt-6.3-astra')).toBe('GPT-6.3-Astra');
  expect(taskModelName('opencode', 'openai/gpt-6')).toBe('openai/gpt-6');
  expect(stepLabel({ agent: 'claude', model: 'opus' })).toBe(
    'Claude Code · Opus',
  );
  expect(stepLabel({ agent: 'claude', model: null })).toBe('Claude Code');
});

it.each(['--danger', 'a b', 'a;b', '$(x)', '"x', ''])(
  'never keeps %j as a model: it goes on a command line',
  (model) => {
    expect(TaskStepSchema.parse({ agent: 'codex', model }).model).toBeNull();
    expect(AgentModelsSchema.safeParse({ codex: model }).success).toBe(false);
  },
);
