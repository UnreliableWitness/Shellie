import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Build, BuildRound } from '../../../shared/botBuild';
import { aBuild, aCheck, aRound, aTidy } from '../../test-helpers/build';
import { TELL_USE_MS, tellChanges } from './tellChanges';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const told = () => {
  const changed = vi.fn();
  return {
    changed,
    calls: () => changed.mock.calls.length,
    ...tellChanges(changed),
  };
};
const at = (round: Partial<BuildRound>, over: Partial<Build> = {}) =>
  aBuild({ rounds: [aRound(round)], ...over });

it('tells tokens at once and then at most every so often, with the last ones too', () => {
  const t = told();
  let was = at({ tokens: 0 });
  const use = (tokens: number) => {
    const next = at({
      tokens,
      eur: tokens / 100,
      reviewTokens: tokens,
      reviewEur: tokens / 100,
      stretches: [[0, tokens]],
    });
    t.saved(was, next);
    was = next;
  };
  use(1);
  expect(t.calls()).toBe(1);
  for (let n = 2; n < 50; n += 1) use(n);
  expect(t.calls()).toBe(1);
  vi.advanceTimersByTime(TELL_USE_MS - 1);
  expect(t.calls()).toBe(1);
  vi.advanceTimersByTime(1);
  expect(t.calls()).toBe(2);
  // Nothing more was used.
  vi.advanceTimersByTime(TELL_USE_MS * 3);
  expect(t.calls()).toBe(2);
  use(60);
  expect(t.calls()).toBe(3);
});

it.each<[string, Build]>([
  ['state', at({}, { state: 'waiting' })],
  ['step', at({}, { step: 'review' })],
  ['waitsFor', at({}, { waitsFor: 'limit' })],
  ['rounds', aBuild({ rounds: [aRound(), aRound()] })],
  ['report', at({ report: { result: 'stuck' } as never })],
  ['checks', at({ checks: [aCheck()] })],
  ['review', at({ review: {} as never })],
  ['tidy', at({}, { tidy: aTidy() })],
  ['pulls', at({}, { pulls: [{ id: 5 } as never] })],
  ['callAt', at({ callAt: '2026-12-23T09:00:00.000Z' })],
])('tells a change of %s at once, also right after tokens', (_what, next) => {
  const t = told();
  t.saved(at({}), at({ tokens: 1 }));
  t.saved(at({ tokens: 1 }), at({ tokens: 2 }));
  expect(t.calls()).toBe(1);
  t.saved(at({}), next);
  expect(t.calls()).toBe(2);
  // The tokens before it were told with it.
  vi.advanceTimersByTime(TELL_USE_MS * 2);
  expect(t.calls()).toBe(2);
});

it('tells a new build at once, and leaves nothing pending when it ends', () => {
  const t = told();
  t.saved(null, at({}));
  expect(t.calls()).toBe(1);
  t.saved(at({}), at({ tokens: 1 }));
  t.end();
  expect(vi.getTimerCount()).toBe(0);
  t.saved(at({ tokens: 1 }), at({ tokens: 2 }));
  t.now();
  expect(vi.getTimerCount()).toBe(0);
});
