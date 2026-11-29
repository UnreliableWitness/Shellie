import { describe, expect, it } from 'vitest';
import { plainRemoteMessage } from './errors';

describe('plainRemoteMessage', () => {
  it('drops Electron’s wrapper and the error class name, keeping the words for a person', () => {
    expect(
      plainRemoteMessage(
        "Error invoking remote method 'workItems:sprint': AdoError: Could not reach https://dev.azure.com/x: fetch failed",
      ),
    ).toBe('Could not reach https://dev.azure.com/x: fetch failed');
    expect(
      plainRemoteMessage("Error invoking remote method 'x': Error: Not found"),
    ).toBe('Not found');
    expect(plainRemoteMessage('Plain words')).toBe('Plain words');
  });
});
