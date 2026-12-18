import { describe, expect, it } from 'vitest';
import { TrackerError } from '../TrackerError';
import { notYet } from './notYet';

describe('notYet', () => {
  it('rejects on any property call and on a direct call', async () => {
    const stub = notYet<{ anything(): Promise<void> }>('The wiki', 'comes');
    await expect(stub.anything()).rejects.toBeInstanceOf(TrackerError);
    await expect(stub.anything()).rejects.toThrow(
      'The wiki for GitHub projects comes in a later release.',
    );
    await expect((stub as unknown as () => Promise<void>)()).rejects.toThrow(
      /later release/,
    );
  });

  it('is not mistaken for a promise', async () => {
    const stub = notYet<object>('The wiki', 'comes');
    expect(await Promise.resolve(stub)).toBe(stub);
  });
});
