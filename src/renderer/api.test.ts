import { describe, expect, it, vi } from 'vitest';
import { tryInvoke } from './api';

describe('tryInvoke', () => {
  it('says the raw failure when the caller names nothing', async () => {
    const notify = vi.fn();
    await tryInvoke(() => Promise.reject(new Error('Not found')), notify);
    expect(notify).toHaveBeenCalledWith('error', 'Not found');
  });

  it('says what was being done, with the raw text as details', async () => {
    const notify = vi.fn();
    const out = await tryInvoke(
      () => Promise.reject(new Error('EACCES x')),
      notify,
      'The page could not be saved.',
    );
    expect(out).toBeUndefined();
    expect(notify).toHaveBeenCalledWith(
      'error',
      'The page could not be saved.',
      undefined,
      'EACCES x',
    );
  });
});
