import { describe, expect, it } from 'vitest';
import {
  aBuild,
  aDone,
  aFinding,
  aReview,
  aRound,
} from '../main/test-helpers/build';
import {
  answeredFindings,
  failedChecks,
  holdsLane,
  isOpenBuild,
  mustFix,
  type BuildState,
  type CheckOutcome,
} from './botBuild';

describe('a build', () => {
  it.each<[BuildState, boolean, boolean]>([
    ['running', true, true],
    ['waiting', true, true],
    ['ready', false, true],
    ['stuck', false, true],
    ['opened', false, false],
    ['taken-over', false, false],
    ['let-go', false, false],
    ['failed', false, false],
  ])('that is %s: holds the lane %s, is open %s', (state, lane, open) => {
    expect(holdsLane(aBuild({ state }))).toBe(lane);
    expect(isOpenBuild(aBuild({ state }))).toBe(open);
  });

  it('goes round again for a must-fix and a failed check only', () => {
    const fix = aFinding();
    expect(
      mustFix(aReview([aFinding({ id: 'n', kind: 'note' }), fix])),
    ).toEqual([fix]);
    const check = (state: CheckOutcome['state']): CheckOutcome => ({
      repo: 'shop-api',
      what: 'tests',
      state,
      says: state,
      test: null,
    });
    const checks = (['ok', 'failed', 'as-before', 'skipped'] as const).map(
      check,
    );
    expect(failedChecks({ checks })).toEqual([check('failed')]);
  });

  it('matches answers to earlier findings only, by their id', () => {
    const first = aFinding();
    const second = aFinding({ id: 'r2-1' });
    const rounds = [
      aRound({
        // It cannot know the finding of the review that follows it.
        report: aDone({ answers: [{ finding: 'r1-1', reason: 'too early' }] }),
        review: aReview([first]),
      }),
      aRound({
        report: aDone({
          answers: [
            { finding: 'r1-1', reason: 'It cannot be empty.' },
            { finding: 'r9-9', reason: 'nothing' },
          ],
        }),
        review: aReview([second]),
      }),
      aRound({
        report: aDone({ answers: [{ finding: 'r2-1', reason: 'As agreed.' }] }),
      }),
    ];
    expect(answeredFindings(rounds)).toEqual([
      { finding: first, reason: 'It cannot be empty.' },
      { finding: second, reason: 'As agreed.' },
    ]);
  });
});
