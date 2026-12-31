import { describe, expect, it } from 'vitest';
import { isBotModel } from './agentModel';
import { AppSettingsSchema } from './usage';

describe('AppSettingsSchema', () => {
  it('keeps bots with a model this Shellie cannot run', () => {
    const model = 'agent-next:gpt-6.3-astra';
    const s = AppSettingsSchema.parse({
      version: 1,
      receiverPort: 4318,
      bots: { projects: { c1: { enabled: true, model } } },
    });
    expect(s.bots.projects.c1).toMatchObject({ enabled: true, model });
    expect(isBotModel(model)).toBe(false);
  });
  it('terminalsOnQuit defaults to ask', () => {
    expect(
      AppSettingsSchema.parse({ version: 1, receiverPort: 4318 })
        .terminalsOnQuit,
    ).toBe('ask');
  });
});
