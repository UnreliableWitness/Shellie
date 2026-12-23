import { describe, expect, it } from 'vitest';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
} from '../main/test-helpers/build';
import {
  answeredFindings,
  BuildSchema,
  failedChecks,
  holdsLane,
  isOpenBuild,
  mustFix,
  uncheckedHere,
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
    const check = (state: CheckOutcome['state']) =>
      aCheck({ state, says: state });
    const checks = (['ok', 'failed', 'as-before', 'skipped'] as const).map(
      check,
    );
    expect(failedChecks({ checks })).toEqual([check('failed')]);
  });

  it('waits for the computer for what could not be checked here', () => {
    const waits = aCheck({ state: 'skipped', computer: true });
    const checks = [aCheck({ state: 'skipped' }), waits];
    expect(uncheckedHere({ checks })).toEqual([waits]);
    expect(failedChecks({ checks })).toEqual([]);
  });

  it('reads tests and checks from before they said how they compare', () => {
    const test = {
      repo: 'shop-api',
      command: 'npm test',
      result: 'failed',
      passed: 1,
      failed: 1,
      output: '',
    };
    const check = { repo: 'shop-api', what: 'tests', state: 'failed' };
    const read = BuildSchema.parse({
      ...aBuild(),
      baseline: [test],
      rounds: [{ ...aRound(), checks: [{ ...check, says: '', test }] }],
    });
    expect(read.baseline[0]).toMatchObject({ exitCode: null, failing: null });
    expect(read.rounds[0].checks[0]).toMatchObject({
      computer: false,
      redBefore: false,
      compared: false,
    });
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

  it('gives only the latest answer to a finding', () => {
    const answer = (reason: string) =>
      aRound({ report: aDone({ answers: [{ finding: 'r1-1', reason }] }) });
    const rounds = [
      aRound({ review: aReview([aFinding()]) }),
      answer('first'),
      answer('second'),
    ];
    expect(answeredFindings(rounds).map((a) => a.reason)).toEqual(['second']);
  });
});
