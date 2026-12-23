import { describe, expect, it } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import { aBuild, aRound } from '../../test-helpers/build';
import { homesThatFailed, SETUP_REST_MS, setupRest } from './setupFails';

const T = Date.parse('2026-12-23T09:00:00Z');
const HOUR = 3_600_000;
const at = (hours: number) => new Date(T + hours * HOUR).toISOString();
const failed = (hours: number, over: Partial<Build> = {}) =>
  aBuild({
    id: `f${hours}`,
    state: 'failed',
    step: 'task',
    setUp: false,
    reason: `npm ci failed ${hours}`,
    startedAt: at(hours),
    endedAt: at(hours),
    repositories: ['web'],
    setupMark: 'm1',
    rounds: [],
    ...over,
  });
const built = (hours: number) =>
  aBuild({
    id: `ok${hours}`,
    state: 'opened',
    setUp: true,
    repositories: ['web'],
    startedAt: at(hours),
    rounds: [aRound({ startedAt: at(hours) })],
  });
const rest = (
  builds: Build[],
  hours: number,
  mark: string | null = 'm1',
  repository = 'web',
) => setupRest(builds, repository, mark, T + hours * HOUR);

describe('whether a repository rests after its setup failed', () => {
  it('for an hour after the first', () => {
    expect(rest([failed(0)], 0.5)).toEqual({
      build: 'f0',
      repository: 'web',
      reason: 'npm ci failed 0',
      until: T + SETUP_REST_MS,
    });
    expect(rest([failed(0)], 1)).toBeNull();
  });
  it('without end after the second in a row, in whatever order they are kept', () => {
    const two = [failed(0), failed(2)];
    expect(rest(two, 100)).toMatchObject({ build: 'f2', until: null });
    expect(rest(two.toReversed(), 100)).toMatchObject({ build: 'f2' });
  });
  it('counts from the last that was set up', () => {
    expect(rest([failed(0), built(1), failed(2)], 2.5)).toMatchObject({
      until: T + 3 * HOUR,
    });
    expect(rest([failed(0), failed(1), built(2)], 2.5)).toBeNull();
  });
  it('counts one that ended before its first round by its end, not as the newest for ever', () => {
    const letGo = aBuild({
      id: 'gone',
      state: 'let-go',
      setUp: true,
      repositories: ['web'],
      startedAt: at(0),
      endedAt: at(0.1),
      rounds: [],
    });
    expect(rest([letGo, failed(1), failed(2)], 100)).toMatchObject({
      build: 'f2',
      until: null,
    });
    // One that is set up and goes on is the newest.
    const now = { ...letGo, state: 'running' as const, endedAt: undefined };
    expect(rest([now, failed(1), failed(2)], 100)).toBeNull();
  });
  it('not with other settings, nor for another repository', () => {
    const two = [failed(0), failed(2)];
    expect(rest(two, 3, 'm2')).toBeNull();
    expect(rest(two, 3, 'm1', 'api')).toBeNull();
    expect(rest(two, 3, 'm1', 'WEB')).not.toBeNull();
    // Settings that cannot be read now are no change.
    expect(rest(two, 100, null)).toMatchObject({ until: null });
    // The first of the new settings counts from one again.
    expect(
      rest([failed(0), failed(2, { setupMark: 'm2' })], 2.5, 'm2'),
    ).toMatchObject({ until: T + 3 * HOUR });
  });
  it('not for one that was let go of', () => {
    expect(rest([failed(0, { state: 'let-go' })], 0.5)).toBeNull();
  });
  it('names the repositories to look at', () => {
    expect(homesThatFailed([failed(0), failed(2), built(3)])).toEqual(['web']);
  });
});
