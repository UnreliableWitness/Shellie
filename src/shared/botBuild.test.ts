import { describe, expect, it } from 'vitest';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aSteer,
  aTidy,
} from '../main/test-helpers/build';
import {
  again,
  answeredFindings,
  backAsWas,
  BuildSchema,
  failedChecks,
  goOn,
  handedBack,
  holdsLane,
  isOpenBuild,
  mustFix,
  directionsOwed,
  owesDirection,
  personHas,
  steerOver,
  steersOf,
  tidyWords,
  uncheckedHere,
  uncommitted,
  type Build,
  type BuildState,
  type CheckOutcome,
  type Tidy,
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

describe('a build a person took over for a while', () => {
  const AT = '2026-12-23T10:20:00.000Z';
  const nothing = { note: null, commits: [], files: [], changed: false };
  /** The build as it is while a person has it. */
  const taken = (b: Build, now: Partial<Build> = {}): Build => ({
    ...b,
    ...now,
    steers: [
      aSteer({
        was: {
          state: b.state as 'waiting' | 'stuck' | 'ready',
          waitsFor: b.waitsFor,
          reason: b.reason,
        },
      }),
    ],
  });
  const HAS = {
    state: 'waiting',
    waitsFor: 'person',
    reason: 'You have it.',
  } as const;

  it('goes on in new rounds with what the person said and changed', () => {
    const asked = [
      {
        at: 'then',
        asks: [],
        end: null,
        reason: null,
        tries: 0,
        seen: false,
        taken: false,
      },
    ];
    const over = aRound({ endedAt: 'then' });
    const b = taken(
      aBuild({
        state: 'waiting',
        waitsFor: 'restart',
        step: 'review',
        rounds: [over, aRound({ session: 's1' })],
        replies: ['Yes.'],
        tidy: aTidy({ round: 2 }),
        asked,
      }),
      HAS,
    );
    const did = {
      note: 'Use the old exporter.',
      commits: ['shop-api: Use the old exporter'],
      files: ['shop-api/src/export.ts'],
      changed: true,
    };
    const back = handedBack(b, did, AT);
    expect(back).toEqual({
      ...b,
      state: 'running',
      step: 'build',
      waitsFor: null,
      reason: null,
      rounds: [over, aRound({ session: 's1', endedAt: AT })],
      roundsBefore: 2,
      replies: [],
      tidy: aTidy({ round: 2, at: 'over' }),
      steers: [{ ...b.steers![0], ...did, until: AT, told: false }],
    });
    expect(back.asked).toEqual(asked);
    expect(personHas(b)).toEqual(b.steers![0]);
    expect(personHas(back)).toBeNull();
    expect(owesDirection(b)).toBeNull();
    expect(owesDirection(back)).toEqual(back.steers![0]);
  });

  it('is no longer stuck, and stays in the task it has', () => {
    const b = taken(
      aBuild({
        state: 'stuck',
        step: 'task',
        stuck: { reason: 'r', question: 'q' },
        endedAt: 'then',
      }),
    );
    expect(handedBack(b, nothing, AT)).toMatchObject({
      state: 'running',
      step: 'build',
      taskId: 't1',
      setUp: true,
      stuck: null,
      endedAt: null,
    });
  });

  it('is built, checked and reviewed again when it was ready', () => {
    const b = taken(
      aBuild({ state: 'ready', step: 'pull-request', rounds: [aRound()] }),
    );
    expect(handedBack(b, nothing, AT)).toMatchObject({
      state: 'running',
      step: 'build',
      roundsBefore: 1,
    });
  });

  const kept = {
    repo: 'shop-api',
    repoId: 'r1',
    ref: 'refs/shellie/aside/b1/r1',
    commit: 'c9',
    files: ['a.ts'],
    gone: [],
    more: 0,
    loose: 0,
  };
  const inTidy = (tidy: Tidy) =>
    taken(
      aBuild({
        state: 'waiting',
        waitsFor: 'restart',
        step: 'review',
        rounds: [aRound()],
        tidy,
      }),
      HAS,
    );
  it.each<[string, Partial<Tidy>]>([
    ['while the agent works', { at: 'working' }],
    ['while it is checked', { at: 'check' }],
    ['before anything is put back', { at: 'back', came: 'tests' }],
    // What was kept in git stays there, so a person can still get it back.
    ['while it is put back', { at: 'back', came: 'time', aside: [kept] }],
  ])('says of a tidying up only that it was stopped: %s', (_, over) => {
    const tidy = aTidy(over);
    const back = handedBack(inTidy(tidy), nothing, AT);
    expect(back.tidy).toEqual({ ...tidy, at: 'over', came: null });
    expect(tidyWords(back.tidy!)).toBe(
      'Tidying up was stopped before it was done',
    );
  });

  it.each<Partial<Tidy>>([
    { came: 'tidied', files: 2 },
    { came: 'nothing' },
    { came: 'tests', aside: [kept] },
    { came: 'limit', stayed: 'somebody worked here', free: true },
  ])('keeps what a tidying up that was over came to: %o', (over) => {
    const tidy = aTidy({ at: 'over', ...over });
    expect(handedBack(inTidy(tidy), nothing, AT).tidy).toEqual(tidy);
  });

  it('says that there was nothing to tidy only when that was found', () => {
    expect(tidyWords(aTidy({ came: 'nothing' }))).toBe(
      'Tidied up: nothing to change',
    );
  });

  it.each<[string, Build, Partial<Build>]>([
    [
      'ready',
      aBuild({ state: 'ready', step: 'pull-request', endedAt: 'then' }),
      {},
    ],
    [
      'stuck',
      aBuild({
        state: 'stuck',
        stuck: { reason: 'r', question: null },
        endedAt: 'then',
      }),
      {},
    ],
    [
      'cut off in a round',
      aBuild({
        state: 'waiting',
        waitsFor: 'restart',
        rounds: [aRound({ session: 's1' })],
      }),
      HAS,
    ],
    [
      'waiting for a person',
      aBuild({
        state: 'waiting',
        waitsFor: 'person',
        reason: 'Install the program.',
      }),
      HAS,
    ],
  ])('is as it was when nothing happened: %s', (_, before, now) => {
    const b = taken(before, now);
    const back = backAsWas(b, AT);
    const steers = [{ ...b.steers![0], until: AT, told: true, changed: false }];
    expect(back).toEqual({ ...before, steers });
    expect(personHas(back)).toBeNull();
    expect(owesDirection(back)).toBeNull();
    expect(steersOf(back)).toEqual([]);
  });

  it('closes the entry only, for a build the bot does not go on with', () => {
    const b = taken(aBuild({ state: 'ready' }));
    const over = steerOver(b, AT);
    expect(over).toEqual({
      ...b,
      steers: [{ ...b.steers![0], until: AT, told: true }],
    });
    expect(steersOf(over)).toEqual([]);
    // What is over stays as it is, and so does a build nobody took.
    expect(steerOver(over, 'later')).toEqual(over);
    expect(backAsWas(over, 'later')).toEqual(over);
    expect(steerOver(aBuild(), AT)).toEqual(aBuild());
    expect(backAsWas(aBuild(), AT)).toEqual(aBuild());
  });

  it('was steered by a direction, a note or a change, once it is over', () => {
    const over = { until: AT, told: true };
    const steers = [
      aSteer({ ...over, direction: 'The old exporter.' }),
      aSteer({ ...over, note: 'Not the new one.' }),
      aSteer({ ...over, changed: true }),
    ];
    expect(
      steersOf({ steers: [...steers, aSteer(over), aSteer({ note: 'n' })] }),
    ).toEqual(steers);
    expect(steersOf({})).toEqual([]);
  });

  it('owes one direction, of the last time, however many were not written down yet', () => {
    const first = aSteer({ until: 'a', note: '1' });
    const second = aSteer({ until: 'b', note: '2' });
    expect(owesDirection({ steers: [first, second] })).toEqual(second);
    expect(
      owesDirection({ steers: [first, { ...second, told: true }] }),
    ).toEqual(first);
    expect(directionsOwed({ steers: [first, second] })).toEqual([
      first,
      second,
    ]);
  });

  it('is read back as it was kept, and without what cannot be read', () => {
    const left = [
      { repoId: 'r1', head: 'c1', branch: 'b', tip: 'c1', files: [] },
    ];
    const b = aBuild({ steers: [aSteer({ left, note: 'n'.repeat(3000) })] });
    expect(BuildSchema.parse(b)).toEqual(b);
    const read = BuildSchema.parse({ ...aBuild(), steers: [{ from: 1 }] });
    expect(read.steers).toBeUndefined();
    expect(read).toEqual(aBuild());
  });
});
