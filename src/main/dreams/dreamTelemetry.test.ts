import { describe, expect, it } from 'vitest';
import type { DreamResult } from '../../shared/dreams';
import {
  resultProps,
  runProps,
  toBrainOutcome,
  toBrainProps,
} from './dreamTelemetry';

const proposal = (target: 'repo' | 'brain', dropped = false) =>
  ({ target, dropped }) as DreamResult['proposals'][number];

describe('runProps', () => {
  it('adds the mode and the tasks with code', () => {
    expect(
      runProps({ outcome: 'nothing' }, null, 1200, {
        mode: 'brain-only',
        withCode: 3,
      }),
    ).toMatchObject({
      outcome: 'nothing',
      ms: 1200,
      mode: 'brain-only',
      withCode: 3,
    });
  });
  it('falls back to repo-only with no code when the material was not read', () => {
    expect(runProps({ outcome: 'nothing' }, null, 5)).toMatchObject({
      mode: 'repo-only',
      withCode: 0,
    });
  });
});

describe('resultProps', () => {
  it('counts the brain proposals and the ones kept', () => {
    const r = {
      proposals: [
        proposal('repo'),
        proposal('brain'),
        proposal('brain', true),
        proposal('brain'),
      ],
    } as DreamResult;
    expect(resultProps(r, 1, 3, 'brain')).toEqual({
      kept: 1,
      dropped: 3,
      outcome: 'brain',
      brainProposals: 3,
      brainKept: 2,
    });
  });
});

describe('toBrainProps', () => {
  it('holds counts and an outcome only', () => {
    expect(
      toBrainProps('added', { added: 2, skipped: 1, conflicts: 1 }),
    ).toEqual({
      added: 2,
      skipped: 1,
      conflicts: 1,
      outcome: 'added',
    });
    expect(toBrainProps('busy')).toEqual({
      added: 0,
      skipped: 0,
      conflicts: 0,
      outcome: 'busy',
    });
  });
  it('maps a refusal to its outcome, anything else to failed', () => {
    expect(toBrainOutcome('The brain is busy; try again in a moment')).toBe(
      'busy',
    );
    expect(toBrainOutcome('The brain is not there any more')).toBe('gone');
    expect(toBrainOutcome('The dream note holds a secret')).toBe('secret');
    expect(toBrainOutcome('whatever')).toBe('failed');
  });
});
