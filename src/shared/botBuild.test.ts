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
  again,
  answeredFindings,
  BuildSchema,
  failedChecks,
  goOn,
  holdsLane,
  isOpenBuild,
  mustFix,
  uncheckedHere,
  uncommitted,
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

  it('tells whose files are not committed', () => {
    const of = (files: string[], left: string[] | null, moreFiles = 0) =>
      uncommitted({
        checks: [
          aCheck({ what: 'clean', state: 'failed', files, moreFiles }),
          aCheck({ repo: 'shop-web', what: 'clean' }),
        ],
        report:
          left &&
          aDone({
            leftAlone: left.map((file) => ({ repo: 'shop-api', file })),
          }),
      });
    expect(
      uncommitted({ checks: [aCheck({ what: 'clean' })], report: null }),
    ).toBe('none');
    expect(of(['a.ts'], null)).toBe('builder');
    expect(of(['a.ts', 'b.ts'], ['a.ts'])).toBe('builder');
    expect(of(['a.ts', 'n/b.ts', 'n/c/'], ['a.ts', 'n/'])).toBe('left-alone');
    expect(of(['note.ts'], ['not'])).toBe('builder');
    expect(of(['caf\u00e9.ts'], ['cafe\u0301.ts'])).toBe('left-alone');
    // More than are kept: only their folders tell whose they are.
    expect(of(['a.ts'], ['a.ts'], 1)).toBe('builder');
    const many = (moreFolders: string[], leftAlone: string[]) =>
      uncommitted({
        checks: [
          aCheck({
            what: 'clean',
            state: 'failed',
            files: ['out/a'],
            moreFiles: 7,
            moreFolders,
          }),
        ],
        report: aDone({
          leftAlone: leftAlone.map((file) => ({ repo: 'shop-api', file })),
        }),
      });
    expect(many(['out', 'out/deep'], ['out/'])).toBe('left-alone');
    expect(many(['out', 'src'], ['out/'])).toBe('builder');
    expect(many(['out', ''], ['out/'])).toBe('builder');
    // The same name in another repository is another file.
    expect(
      uncommitted({
        checks: [
          aCheck({
            repo: 'shop-web',
            what: 'clean',
            state: 'failed',
            files: ['a.ts'],
          }),
        ],
        report: aDone({ leftAlone: [{ repo: 'shop-api', file: 'a.ts' }] }),
      }),
    ).toBe('builder');
  });

  it('takes a file named without its repository for the only one it can be', () => {
    const of = (...repos: string[]) =>
      uncommitted({
        checks: repos.map((repo) =>
          aCheck({ repo, what: 'clean', state: 'failed', files: ['n/a.ts'] }),
        ),
        report: aDone({ leftAlone: [{ repo: null, file: 'n' }] }),
      });
    expect(of('shop-api')).toBe('left-alone');
    expect(of('shop-api', 'shop-web')).toBe('builder');
  });

  it('keeps the question of a review', () => {
    const review = { ...aReview(), question: 'Which total?' };
    const build = aBuild({ rounds: [aRound({ review })] });
    expect(BuildSchema.parse(build).rounds[0].review?.question).toBe(
      'Which total?',
    );
  });

  it('starts over at the task when it never got further, and else in the task it has', () => {
    const failed = aBuild({
      state: 'failed',
      step: 'task',
      setUp: false,
      started: false,
      reason: 'npm',
      endedAt: 'then',
    });
    expect(again(failed, [])).toEqual(
      aBuild({ step: 'task', taskId: null, setUp: false, started: false }),
    );
    const stuck = aBuild({
      state: 'stuck',
      step: 'review',
      rounds: [aRound()],
      stuck: { reason: 'r', question: null },
      failures: { count: 2, since: 'then' },
      fullLimits: 2,
    });
    expect(again(stuck, ['Yes.'])).toEqual(
      aBuild({ rounds: [aRound()], roundsBefore: 1, replies: ['Yes.'] }),
    );
  });

  it('counts failures anew when a person says go on', () => {
    const waits = aBuild({
      state: 'waiting',
      waitsFor: 'person',
      failures: { count: 3, since: 'then' },
    });
    expect(goOn(waits)).toEqual({ ...waits, failures: null });
  });

  it('reads a build from before it said why it waits', () => {
    const {
      reason,
      setUp,
      started,
      fullLimits,
      roundsBefore,
      replies,
      ...old
    } = aBuild({ setUp: false, started: false });
    expect(BuildSchema.parse(old)).toEqual({
      ...old,
      reason,
      setUp,
      started,
      fullLimits,
      roundsBefore,
      replies,
    });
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
    expect(read.baseline[0]).toMatchObject({
      repoId: null,
      commit: null,
      exitCode: null,
      failing: null,
    });
    expect(
      BuildSchema.parse({ ...aBuild(), before: undefined }).before,
    ).toEqual([]);
    expect(read.rounds[0].checks[0]).toMatchObject({
      computer: false,
      redBefore: false,
      compared: false,
      files: [],
      moreFiles: 0,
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
