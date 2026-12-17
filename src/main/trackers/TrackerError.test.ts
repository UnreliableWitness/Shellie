import { describe, expect, it } from 'vitest';
import { AdoError } from '../services/AdoClient';
import { TrackerError } from './TrackerError';

describe('TrackerError', () => {
  it('carries kind, message and status', () => {
    const e = new TrackerError('unauthorized', 'no', 401);
    expect(e).toBeInstanceOf(Error);
    expect(e).toMatchObject({
      kind: 'unauthorized',
      message: 'no',
      status: 401,
    });
  });
  it('is the base of AdoError, which keeps its path', () => {
    const e = new AdoError('unauthorized', '/x', 'm', 401);
    expect(e).toBeInstanceOf(TrackerError);
    expect(e).toBeInstanceOf(AdoError);
    expect(e).toMatchObject({ kind: 'unauthorized', path: '/x', status: 401 });
    expect(e.name).toBe('AdoError');
  });
});
