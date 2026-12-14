import { describe, expect, it } from 'vitest';
import { AdoError } from '../services/AdoClient';
import type { BrainJob } from '../../shared/brain';
import {
  joinOutcome,
  ontologyAcceptProps,
  ontologyJobProps,
} from './brainTelemetry';
import { NoConnectionError } from './share/join';

describe('joinOutcome', () => {
  it('names a missing connection, a refused access and anything else', () => {
    expect(joinOutcome(new NoConnectionError('Acme'))).toBe('noConnection');
    expect(joinOutcome(new AdoError('unauthorized', 'clone', 'no', 401))).toBe(
      'denied',
    );
    expect(joinOutcome(new AdoError('not-found', 'x', 'gone', 404))).toBe(
      'failed',
    );
    expect(joinOutcome(new Error('boom'))).toBe('failed');
  });
});

describe('brain.ontology', () => {
  it('counts what an accept added and what it did not, with no names', () => {
    expect(
      ontologyAcceptProps(
        { vendor: 'keep', service: 'keep', dup: 'same', old: 'drop' },
        [
          {
            name: 'service',
            reason: 'A type of that name is already defined.',
          },
        ],
      ),
    ).toEqual({ action: 'accepted', kept: 1, dropped: 3 });
  });

  it('names a finished proposal and a finished batch with its page count; nothing else', () => {
    const job = (over: Partial<BrainJob>) =>
      ({ kind: 'ontology', status: 'done', ...over }) as BrainJob;
    expect(ontologyJobProps(job({ target: 'propose' }))).toEqual({
      action: 'proposed',
    });
    expect(
      ontologyJobProps(
        job({ target: 'apply', input: '["wiki/a.md","wiki/b.md"]' }),
      ),
    ).toEqual({ action: 'applied', pages: 2 });
    expect(ontologyJobProps(job({ status: 'failed' }))).toBeNull();
    expect(ontologyJobProps(job({ kind: 'tidy' }))).toBeNull();
  });
});
