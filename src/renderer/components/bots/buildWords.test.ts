import { describe, expect, it } from 'vitest';
import type { BuildState } from '../../../shared/botBuild';
import { NEW_CONVERSATION, type BuildView } from '../../../shared/buildView';
import {
  BUILD_SAMPLES,
  sampleBuild,
  sampleWork,
  BUILD_TASK,
  type BuildSample,
} from '../../test-helpers/buildFixtures';
import {
  buildButtons,
  buildHead,
  buildStepRows,
  buttonWords,
  criterionRow,
  finishWaits,
  finishWaitsWords,
  handBackWords,
  keepWords,
  leftOpenLines,
  letGoWords,
  millions,
  minutesShort,
  minutesWords,
  pullsToOpen,
  steeredWhen,
  type BuildButton,
} from './buildWords';

const rowOf = (name: BuildSample, key: string) =>
  buildStepRows(sampleBuild(name)).find((r) => r.key === key)!;

describe('where a build stands', () => {
  // Head, main button, beside it, top of the page.
  const STATES: Record<
    BuildSample,
    [string, BuildButton | null, BuildButton[], BuildButton[]]
  > = {
    building: ['Building', null, [], ['task', 'takeOver', 'stop']],
    understanding: [
      'Finding out what is going on',
      null,
      [],
      ['task', 'takeOver', 'stop'],
    ],
    settingUp: ['Making the task', null, [], ['task', 'keep', 'stop']],
    settingUpAgain: ['Making the task', null, [], ['task', 'keep', 'stop']],
    testingBefore: ['Making the task', null, [], ['task', 'keep', 'stop']],
    checking: ['Building', null, [], ['task', 'takeOver', 'stop']],
    tidying: ['Building', null, [], ['task', 'takeOver', 'stop']],
    tidiedBack: ['Reviewing', null, [], ['task', 'takeOver', 'stop']],
    reviewing: ['Reviewing', null, [], ['task', 'takeOver', 'stop']],
    secondTry: ['Building', null, [], ['task', 'takeOver', 'stop']],
    steered: ['Building', null, [], ['task', 'takeOver', 'stop']],
    youHaveIt: [
      'You have #1423',
      'handBack',
      ['keep', 'openTab'],
      ['task', 'letGo'],
    ],
    youHaveReady: [
      'You have #1423',
      'handBack',
      ['keep', 'openTab'],
      ['task', 'letGo'],
    ],
    ready: [
      'Built and reviewed. Open the pull request?',
      'openPulls',
      ['changes'],
      ['task', 'takeOver'],
    ],
    practising: [
      'Built and reviewed. Open the pull request?',
      'openPulls',
      ['changes'],
      ['task', 'takeOver'],
    ],
    noTestCommand: [
      'Built and reviewed. Open the pull request?',
      'openPulls',
      ['changes'],
      ['task', 'takeOver'],
    ],
    redBefore: [
      'Built and reviewed. Open the pull request?',
      'openPulls',
      ['changes'],
      ['task', 'takeOver'],
    ],
    halfOpened: [
      '1 of 2 pull requests is made',
      'openPulls',
      ['changes'],
      ['task', 'takeOver'],
    ],
    stuck: [
      'Stuck after three rounds',
      'takeOver',
      ['tryAgain'],
      ['task', 'letGo'],
    ],
    stuckUntold: [
      'Stuck after three rounds',
      'takeOver',
      ['tryAgain'],
      ['task', 'letGo'],
    ],
    stuckOnReview: [
      'Stuck after three rounds',
      'takeOver',
      ['tryAgain'],
      ['task', 'letGo'],
    ],
    reviewNotDone: [
      'Stuck after two rounds',
      'takeOver',
      ['tryAgain'],
      ['task', 'letGo'],
    ],
    readyNoTask: ['Built, but its task is gone', null, [], ['letGo']],
    stuckNoTask: ['Stuck after three rounds', null, [], ['letGo']],
    oneMerged: ['1 of 2 pull requests is still open', null, [], ['task']],
    waitsForLimit: [
      'Waiting for its limit',
      null,
      [],
      ['task', 'takeOver', 'stop'],
    ],
    waitsPaused: ['Paused', null, [], ['task', 'takeOver', 'letGo']],
    waitsOff: ['Paused', null, [], ['task', 'takeOver', 'letGo']],
    waitsPractising: [
      'Waiting for you',
      null,
      [],
      ['task', 'takeOver', 'letGo'],
    ],
    waitsForConnection: [
      'Waiting for the connection',
      null,
      [],
      ['task', 'takeOver', 'stop'],
    ],
    waitsForComputer: ['Waiting', null, [], ['task', 'takeOver', 'stop']],
    waitsForPerson: [
      'Waiting for you',
      'goOn',
      [],
      ['task', 'takeOver', 'letGo'],
    ],
    stopped: ['You stopped it', 'goOn', [], ['task', 'takeOver', 'letGo']],
    opened: ['2 pull requests are open', null, [], ['task']],
    takenOver: ['Taken over', 'openTab', [], ['task']],
    letGo: ['Let go', null, [], []],
    failed: ['The task could not be made', 'tryAgain', [], ['letGo']],
    failedAgain: ['The task could not be made', 'tryAgain', [], ['letGo']],
  };

  it.each(BUILD_SAMPLES)('%s has its words and its buttons', (name) => {
    const b = sampleBuild(name);
    const { main, beside, top } = buildButtons(b);
    expect([buildHead(b).head, main, beside, top]).toEqual(STATES[name]);
  });

  it('has a sample of every state', () => {
    const all: Record<BuildState, true> = {
      running: true,
      waiting: true,
      ready: true,
      stuck: true,
      opened: true,
      'taken-over': true,
      'let-go': true,
      failed: true,
    };
    expect(new Set(BUILD_SAMPLES.map((n) => sampleBuild(n).state))).toEqual(
      new Set(Object.keys(all)),
    );
  });

  it('offers only what the build allows', () => {
    const none = {
      canOpenPulls: false,
      canTakeOver: false,
      canStop: false,
      canTryAgain: false,
      canLetGo: false,
      canGoOn: false,
      canOpenTab: false,
      canHandBack: false,
      canKeep: false,
      taskId: null,
    };
    for (const name of BUILD_SAMPLES)
      expect(buildButtons(sampleBuild(name, none))).toEqual({
        main: null,
        beside: [],
        top: [],
      });
  });

  it('leaves a way out when the task of a ready build is gone', () => {
    for (const practising of [false, true]) {
      const b = sampleBuild('readyNoTask', { practising });
      expect(buildButtons(b)).toMatchObject({ main: null, top: ['letGo'] });
      const { head, words } = buildHead(b);
      expect(words).toEqual([
        'Let it go, and the bot can take the item again.',
      ]);
      expect(`${head} ${words.join(' ')}`).not.toMatch(/pull request/);
    }
    expect(rowOf('readyNoTask', 'pullRequest').says).toBe(
      'There is nothing to open',
    );
  });

  it('says what the pull requests still are', () => {
    expect(buttonWords(sampleBuild('ready'), 'openPulls')).toBe(
      'Open 2 pull requests',
    );
    expect(buttonWords(sampleBuild('noTestCommand'), 'openPulls')).toBe(
      'Open the pull request',
    );
    const half = sampleBuild('halfOpened');
    expect(buttonWords(half, 'openPulls')).toBe('Open the other pull request');
    expect(pullsToOpen(half)).toBe(1);
    expect(buildHead(half).words).toContain('The connection was lost.');
    expect(buildHead(half).words.join(' ')).not.toContain('Nothing has left');
  });

  it('says that the pull requests are merged', () => {
    const b = sampleBuild('opened');
    const merged = (n: number) => ({
      ...b,
      pulls: b.pulls.map((p, i) =>
        i < n ? { ...p, status: 'completed' as const } : p,
      ),
    });
    expect(buildHead(merged(1)).head).toBe(
      '1 of 2 pull requests is still open',
    );
    expect(buildHead(merged(2)).head).toBe('2 pull requests are merged');
    const closed = (n: number) => ({
      ...b,
      pulls: merged(n).pulls.map((p) =>
        p.status === 'active' ? { ...p, status: 'abandoned' as const } : p,
      ),
    });
    expect(buildHead(closed(1)).head).toBe('1 of 2 pull requests is merged');
    expect(buildHead(closed(0)).head).toBe('2 pull requests are closed');
  });

  it('says that the work is in the task only while there is one', () => {
    const says = 'What it did so far is in its task.';
    expect(buildHead(sampleBuild('stopped')).words).toContain(says);
    expect(
      buildHead(sampleBuild('stopped', { taskId: null })).words,
    ).not.toContain(says);
  });

  it('says what waits on a bot that is off or practising', () => {
    const off = buildHead(sampleBuild('waitsOff'));
    expect(off.tone).toBe('warn');
    expect(off.words.join(' ')).toMatch(
      /bots are off .*Nothing else is built on this computer until it goes on/,
    );
    expect(buildHead(sampleBuild('waitsPractising')).words[0]).toContain(
      'back to practising',
    );
  });

  it('says that nothing is built in a repository whose setup keeps failing', () => {
    const says = 'Nothing is built in shop-api until you try this one again';
    expect(buildHead(sampleBuild('failedAgain')).words.join(' ')).toContain(
      says,
    );
    expect(buildHead(sampleBuild('failed')).words.join(' ')).not.toContain(
      says,
    );
  });

  it('says why the task of a build that was let go is still there', () => {
    const says = (taskAfter: BuildView['taskAfter']) =>
      buildHead(sampleBuild('letGo', { taskAfter })).words.join(' ');
    expect(says('stays')).toContain('so the task stayed');
    expect(says('later')).toContain('goes by itself');
    expect(says('finished')).toContain('was finished');
    expect(says(null)).not.toContain('task');
  });

  it('says what keeping the task costs with a build that practises, and nothing of the kind of Take over', () => {
    const says = 'counts for the customer from then on';
    // Take over is for a while now: it marks nothing and makes nothing count.
    expect(buildHead(sampleBuild('practising')).note).toBeNull();
    expect(
      buildHead(sampleBuild('building', { practising: true })).note,
    ).toBeNull();
    expect(buildHead(sampleBuild('settingUp', { practising: true })).note).toBe(
      `Keep the task marks the item as yours, so no bot builds it, and what this build cost ${says}.`,
    );
    expect(buildHead(sampleBuild('settingUp')).note).toBeNull();
    expect(buildHead(sampleBuild('practising')).words.join(' ')).toContain(
      'until you open the pull request or keep the task.',
    );
  });

  it('says that you have it, what waits, and whose hours count', () => {
    const own =
      'Your own hours count for the customer now; what the bot did counts once it is used.';
    expect(buildHead(sampleBuild('youHaveIt')).words).toEqual([
      'The bot waits.',
      'Nothing else is built on this computer.',
    ]);
    expect(buildHead(sampleBuild('youHaveReady')).words).toEqual([
      'The bot waits.',
    ]);
    expect(
      buildHead(sampleBuild('youHaveIt', { practising: true })).words,
    ).toContain(own);
    expect(buildHead(sampleBuild('youHaveIt')).note).toContain(
      'goes on in the bot’s conversation',
    );
  });

  it('says what a stuck one that you have was stuck on', () => {
    const stuck = sampleBuild('stuck');
    const b = {
      ...sampleBuild('youHaveReady'),
      state: stuck.state,
      stuck: stuck.stuck,
    };
    expect(buildHead(b)).toMatchObject({
      head: 'You have #1423',
      question: stuck.stuck!.question,
    });
    expect(buildHead(b).words).toContain(stuck.stuck!.reason);
  });

  it('says that its task is gone when it is, also while you have it', () => {
    const b = sampleBuild('youHaveReady', {
      taskId: null,
      canHandBack: false,
      canKeep: false,
      canOpenTab: false,
    });
    expect(buildHead(b).head).toBe('Built, but its task is gone');
    expect(buildButtons(b).top).toEqual(['letGo']);
  });

  it('names the buttons of a build you have', () => {
    const b = sampleBuild('youHaveIt');
    expect(
      (['handBack', 'keep', 'openTab'] as const).map((x) => buttonWords(b, x)),
    ).toEqual(['Hand back', 'Keep it', 'Open the terminal']);
    expect(buttonWords(sampleBuild('settingUp'), 'keep')).toBe('Keep the task');
    expect(buttonWords(sampleBuild('takenOver'), 'openTab')).toBe(
      'Open the task’s tab',
    );
  });

  it('says what keeping it means, by the build', () => {
    const b = sampleBuild('youHaveIt');
    const done =
      'The bot is done with it and the task is yours. It counts as taken over.';
    const costs =
      'The item is marked as yours, so no bot builds it, and what this build cost counts for the customer from now on.';
    expect(keepWords(b)).toEqual([done]);
    expect(keepWords({ ...b, practising: true })).toEqual([done, costs]);
    expect(
      keepWords({
        ...b,
        asked: { state: 'working', round: 1, comments: 2, reason: null },
      }),
    ).toEqual([
      'The bot is done with it and the task is yours. The pull request stays as it is now, and the bot leaves it alone.',
    ]);
  });

  it('says that the bot hears nothing of a conversation of your own', () => {
    const b = sampleBuild('youHaveIt');
    expect(handBackWords(b)).toBe(
      'It goes on in the same conversation, with what you said and changed there.',
    );
    expect(handBackWords({ ...b, tabNote: NEW_CONVERSATION })).toBe(
      'It sees what you changed, but not what you said in the terminal, as that is a conversation of its own. Write that below.',
    );
  });

  it('says when it was steered and for how long', () => {
    const at = new Date(2026, 11, 23, 14, 20);
    const s = { at: at.toISOString(), ms: 12 * 60_000 };
    expect(steeredWhen(s, new Date(2026, 11, 23, 18))).toBe(
      'You steered it · 14:20, for 12 min',
    );
    expect(steeredWhen(s, new Date(2026, 11, 24, 9))).toBe(
      'You steered it · yesterday 14:20, for 12 min',
    );
  });

  it('does not say that nothing left, as the item was written on', () => {
    expect(buildHead(sampleBuild('ready')).words.join(' ')).toContain(
      'No code has left this computer yet.',
    );
  });

  it('tells a practising build apart, and lets go of it in other words', () => {
    const b = sampleBuild('practising');
    expect(buildHead(b).words.join(' ')).toContain('The bot is practising');
    expect(letGoWords(b)[0]).toContain('was practising');
    expect(letGoWords(sampleBuild('stuck'))[0]).toContain('tags come off');
  });
});

describe('Finish', () => {
  it.each(BUILD_SAMPLES)('waits for %s only while the bot has it', (name) => {
    const b = sampleBuild(name);
    const work = sampleWork(name)[BUILD_TASK];
    expect(finishWaits(work, b)).toBe(
      b.state === 'running' || b.state === 'waiting' || b.has !== null,
    );
  });
  it('goes by the task’s own sign until the build is read', () => {
    expect(finishWaits(sampleWork('building')[BUILD_TASK], null)).toBe(true);
    expect(finishWaits(sampleWork('ready')[BUILD_TASK], null)).toBe(false);
    expect(finishWaits(undefined, null)).toBe(false);
  });
  it('calls only a build that runs working', () => {
    const says = (b: Parameters<typeof finishWaitsWords>[1]) =>
      finishWaitsWords('Implementer', b);
    expect(says(sampleBuild('building'))).toContain('is working here.');
    expect(says(null)).toContain('is working here. Take the task over first');
    expect(says(sampleBuild('building'))).toContain('Take the task over first');
    // Its button then is Keep the task.
    expect(says(sampleBuild('settingUp'))).toBe(
      'The Implementer is working here. Keep the task first, or wait until it is done.',
    );
    expect(says(sampleBuild('stopped'))).toBe(
      'The Implementer is not done here. Take the task over, or let go of the item, first.',
    );
    expect(says({ ...sampleBuild('stopped'), canKeep: true })).toBe(
      'The Implementer is not done here. Keep the task, or let go of the item, first.',
    );
    for (const name of ['youHaveIt', 'youHaveReady'] as const)
      expect(says(sampleBuild(name))).toBe(
        'You have this build. Hand it back or keep it first.',
      );
  });
});

describe('the steps', () => {
  it('says of a steered build what its plan is, whatever the first look came to', () => {
    const b = sampleBuild('ready');
    const says = (over: Partial<NonNullable<BuildView['understanding']>>) =>
      buildStepRows({
        ...b,
        understanding: { ...b.understanding!, cause: null, saw: [], ...over },
      }).find((r) => r.key === 'understand')!.says;
    expect(says({})).toBe('Its plan after you handed it back');
    expect(says({ plan: [] })).toBe(
      'It went on to build after you handed it back',
    );
    expect(says({ came: 'time' })).toBe(
      'Not done in its time, so it went on to build · it has a plan since you handed it back',
    );
    expect(says({ came: 'refused' })).toBe(
      'It did not say what it found, so it went on to build · it has a plan since you handed it back',
    );
    expect(says({ came: 'time', plan: [] })).toBe(
      'Not done in its time, so it went on to build',
    );
  });
  it('says how far a build that runs is', () => {
    expect(
      buildStepRows(sampleBuild('building')).map((r) => [
        r.name,
        r.state,
        r.says,
      ]),
    ).toEqual([
      ['Clear', 'done', '3 points to check · shop-api, shop-web'],
      [
        'Task made',
        'done',
        'fix/1423-discount-lost · tests were green before the change',
      ],
      ['Building', 'busy', 'Round 1 of at most 3'],
      ['Review', 'todo', 'By a fresh agent that did not write the code'],
      ['Pull request', 'todo', 'You open it'],
    ]);
  });

  it('says that the change is tidied up, in the row of the building', () => {
    expect(rowOf('tidying', 'build')).toMatchObject({
      name: 'Building',
      state: 'busy',
      says: 'Round 1 of at most 3 · Tidying up the change',
    });
    expect(rowOf('tidying', 'review').state).toBe('todo');
    expect(buildStepRows(sampleBuild('tidying'))).toHaveLength(5);
  });

  it('says what came of a build that is ready', () => {
    expect(
      buildStepRows(sampleBuild('ready')).map((r) => [r.name, r.says]),
    ).toEqual([
      ['Clear', '3 points to check · shop-api, shop-web'],
      ['Task made', 'fix/1423-discount-lost'],
      [
        'Understood',
        'Editing a line makes a new basket, and its code is not copied.',
      ],
      ['Built', '2 rounds · 502 tests pass'],
      ['Reviewed', '1 thing to fix in round 1, fixed · 1 note left'],
      ['Pull request', 'Waiting for you'],
    ]);
  });

  it('says why it is stuck, and nothing of what comes no more', () => {
    expect(rowOf('stuck', 'build')).toMatchObject({
      name: 'Built',
      state: 'failed',
      says: '3 rounds · 1 of 414 tests fails in shop-api',
    });
    expect(rowOf('stuck', 'review').says).toBe('');
    expect(rowOf('stuck', 'pullRequest').says).toBe('');
  });

  it('is stuck on its review when only that had something to fix', () => {
    expect(rowOf('stuckOnReview', 'build')).toMatchObject({
      name: 'Built',
      state: 'done',
      says: '3 rounds · 502 tests pass',
    });
    expect(rowOf('stuckOnReview', 'review')).toMatchObject({
      name: 'Reviewed',
      state: 'failed',
      // Nothing came of the rounds before: no later review was content.
      says: '1 thing to fix in round 1 · 1 thing to fix in round 2 · 1 thing still to fix',
    });
  });

  it('says that the last review was not done', () => {
    expect(rowOf('reviewNotDone', 'build').state).toBe('done');
    expect(rowOf('reviewNotDone', 'review')).toMatchObject({
      name: 'Review',
      state: 'failed',
      says: 'The review was not done · 1 thing to fix in round 1',
    });
  });

  it('always says that there is no test command or that tests were red', () => {
    expect(rowOf('noTestCommand', 'task').says).toContain('no test command');
    expect(rowOf('noTestCommand', 'build').says).toContain('no test command');
    expect(rowOf('redBefore', 'task').says).toContain(
      'tests were red before the change',
    );
    expect(rowOf('redBefore', 'build').says).toContain(
      '1 of 414 tests fails, red before the change too',
    );
  });

  it('counts the pull requests', () => {
    expect(rowOf('halfOpened', 'pullRequest').says).toBe('1 of 2 made');
    expect(rowOf('oneMerged', 'pullRequest').says).toBe('1 of 2 still open');
    expect(rowOf('opened', 'pullRequest').says).toBe('Open');
  });
});

describe('what is not checked or left open', () => {
  it('names the note and what the builder could not check', () => {
    expect(leftOpenLines(sampleBuild('ready'))).toEqual([
      'The message for an expired code was not looked at in a browser.',
      'Note from the review: The same rounding is written twice. (src/totals.ts:31)',
    ]);
  });
  it('names a repository without a test command', () => {
    expect(leftOpenLines(sampleBuild('noTestCommand'))[0]).toBe(
      'Shellie knows no test command in shop-api, so it ran no tests there.',
    );
  });
  it('names tests that were red before, and whether that was compared', () => {
    const b = sampleBuild('redBefore');
    expect(leftOpenLines(b)[0]).toBe(
      'The tests in shop-api were red before the change, and fail in the same way now. checkout > an order with two codes.',
    );
    const found = b.rounds[0].check.found.map((c) => ({
      ...c,
      compared: false,
    }));
    const unsure = {
      ...b,
      rounds: [{ ...b.rounds[0], check: { ...b.rounds[0].check, found } }],
    };
    expect(leftOpenLines(unsure)[0]).toContain('Shellie cannot tell');
  });
  it('names a finding the builder answered, with its reason', () => {
    const b = sampleBuild('ready');
    const lines = leftOpenLines({
      ...b,
      leftOpen: [
        { ...b.leftOpen[0], kind: 'must-fix', answer: 'It is meant so.' },
      ],
    });
    expect(lines.at(-1)).toBe(
      'The review wanted this fixed and the builder did not follow it: The same rounding is written twice. (src/totals.ts:31) Its reason: It is meant so.',
    );
  });
  it('names a person’s files that are not in the pull request', () => {
    const b = sampleBuild('noTestCommand');
    const clean = {
      ...b.rounds[0].check.found[0],
      what: 'clean' as const,
      came: 'failed' as const,
      mustFix: true,
      files: ['notes.txt'],
    };
    const lines = leftOpenLines({
      ...b,
      rounds: [
        {
          ...b.rounds[0],
          check: { ...b.rounds[0].check, found: [clean] },
        },
      ],
    });
    expect(lines[0]).toBe(
      '1 file in shop-api is not committed, so not in the pull request: notes.txt.',
    );
  });
});

describe('a point of what done means', () => {
  it('goes from where it stands to what shows it', () => {
    expect(criterionRow(sampleBuild('building').criteria[0])).toEqual({
      tone: 'calm',
      said: 'to do',
      shows: ['the item'],
    });
    expect(criterionRow(sampleBuild('reviewing').criteria[0]).tone).toBe(
      'calm',
    );
    const [first, , third] = sampleBuild('ready').criteria;
    expect(criterionRow(first)).toMatchObject({
      tone: 'on',
      shows: ['New test in basket.test.ts'],
    });
    expect(criterionRow(third)).toMatchObject({
      tone: 'warn',
      shows: [
        'Read in the code, no test',
        'The review found no line that shows it.',
      ],
    });
  });
  it('says that one is not met', () => {
    const c = sampleBuild('ready').criteria[0];
    expect(
      criterionRow({
        ...c,
        reviewed: { met: false, says: 'It rounds.', shows: [], noLines: true },
      }),
    ).toMatchObject({ tone: 'bad', shows: ['Not met: It rounds.'] });
  });
});

it('says minutes and tokens as a person does', () => {
  expect(minutesWords(26 * 60_000)).toBe('26 minutes');
  expect(minutesWords(79 * 60_000)).toBe('1 hour 19 minutes');
  expect(minutesWords(120 * 60_000)).toBe('2 hours');
  expect(minutesWords(0)).toBe('Under a minute');
  expect(minutesShort(79 * 60_000)).toBe('1 h 19 min');
  expect(minutesShort(1000)).toBe('under 1 min');
  expect(millions(20_000_000)).toBe('20M');
  expect(millions(18_100_000)).toBe('18.1M');
  expect(millions(-5)).toBe('0M');
});

it('calls the setup done only when it is: one that was cut off has a time too', () => {
  expect(rowOf('settingUpAgain', 'task')).toMatchObject({
    state: 'busy',
    says: 'A worktree, and the project’s own setup',
    took: null,
  });
  expect(rowOf('testingBefore', 'task')).toMatchObject({
    says: 'The tests before the change',
    took: 'worktree and setup 7 min',
  });
});

it('says on a finished step how long it took, and nothing for a build that does not know', () => {
  const tookOf = (b: BuildView) =>
    Object.fromEntries(buildStepRows(b).map((r) => [r.key, r.took]));
  expect(tookOf(sampleBuild('ready'))).toEqual({
    clear: null,
    task: null,
    understand: null,
    build: 'built 38 min',
    review: 'reviewed 10 min',
    pullRequest: null,
  });
  expect(tookOf(sampleBuild('checking'))).toMatchObject({
    task: 'worktree and setup 7 min, tests before the change 4 min',
    // It goes on: its minutes are beside it.
    build: null,
  });
});
