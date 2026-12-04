import { describe, expect, it } from 'vitest';
import { AppSettingsSchema } from './usage';

describe('AppSettingsSchema', () => {
  it('terminalsOnQuit defaults to ask', () => {
    expect(
      AppSettingsSchema.parse({ version: 1, receiverPort: 4318 })
        .terminalsOnQuit,
    ).toBe('ask');
  });
});
