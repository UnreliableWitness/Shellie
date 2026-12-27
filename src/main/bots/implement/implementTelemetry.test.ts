import { describe, expect, it, vi } from 'vitest';
import type { ImplementResult } from '../../../shared/botImplement';
import type { BotRun } from '../BotStore';
import {
  aBuild,
  aCheck,
  aDone,
  aReview,
  aRound,
  aSteer,
  aTidy,
  anUnderstanding,
} from '../../test-helpers/build';
import { checkProps, countSteered, stepCounter } from './implementTelemetry';

const said = (
  result: ImplementResult['result'],
  round: number,
): ImplementResult => ({
  result,
  criteria: [{ text: 'SECRET criterion', from: 'SECRET page' }],
  repositories: ['SECRET-repo'],
  approach: 'SECRET approach',
  questions: [{ question: 'SECRET?', why: 'SECRET', otherwise: 'SECRET' }],
  round,
  asked: false,
});
const run = (over: Partial<BotRun> = {}): BotRun => ({
  id: 'SECRET-run',
  botId: 'implementer',
  botName: 'SECRET bot',
  kind: 'implementer',
  itemId: 1423,
  repo: 'SECRET-repo',
  itemTitle: 'SECRET title',
  startedAt: '2026-12-22T12:00:00.000Z',
  endedAt: '2026-12-22T12:01:30.000Z',
  outcome: 'posted',
  reason: null,
  sessionId: 'SECRET-session',
  model: 'claude-code:haiku',
  tokens: 84_000,
  eur: 0.06,
  report: null,
  comment: 'SECRET comment',
  notes: ['SECRET note'],
  read: [],
  posted: true,
  feedback: null,
  ...over,
});

describe('checkProps', () => {
  it('says that a person started it, and nothing of the start', () => {
    expect(checkProps(run({ wish: 'SECRET' }))).toMatchObject({ person: true });
    expect(checkProps(run({ wish: 'SECRET' }))).not.toMatchObject({
      wish: expect.anything(),
    });
    expect(checkProps(run({}))).not.toHaveProperty('person');
  });

  it('says of a question that could not be posted that the check failed', () => {
    expect(
      checkProps(run({ outcome: 'failed', implement: said('asked', 1) })),
    ).toMatchObject({ outcome: 'failed' });
  });

  it.each<[ImplementResult['result'], number]>([
    ['clear', 0],
    ['asked', 2],
    ['feature', 0],
    ['too-big', 1],
    ['person', 0],
    ['gave-up', 0],
  ])(
    'says what a check came to: %s, and nothing of the item',
    (result, round) => {
      const props = checkProps(run({ implement: said(result, round) }));
      expect(props).toEqual({
        step: 'clear',
        mode: 'live',
        outcome: result,
        round,
        ms: 90_000,
        tokens: 84_000,
      });
      expect(JSON.stringify(props)).not.toMatch(/SECRET|1423|haiku/);
    },
  );

  it.each<BotRun['outcome']>(['failed', 'lost-claim', 'stopped'])(
    'says how a run ended that came to nothing: %s, without its reason',
    (outcome) => {
      expect(
        checkProps(run({ outcome, reason: 'SECRET reason', tokens: null })),
      ).toEqual({ step: 'clear', mode: 'live', outcome, ms: 90_000 });
    },
  );

  it.each<[string, Partial<BotRun>]>([
    ['live', {}],
    ['practice', { shadow: true, outcome: 'tried' }],
    ['try', { try: true, outcome: 'tried' }],
  ])('says whose check it was: %s', (mode, over) => {
    expect(checkProps(run(over)).mode).toBe(mode);
  });

  it('counts the ways of working the approach follows, and names none', () => {
    const page = 'wiki/way-SECRET.md';
    const ways = [
      { page, when: 'SECRET when' },
      { page: 'wiki/way-SECRET-2.md', when: 'SECRET too' },
    ];
    const props = checkProps(run({ implement: { ...said('clear', 0), ways } }));
    expect(props).toMatchObject({ outcome: 'clear', ways: 2 });
    expect(JSON.stringify(props)).not.toContain('SECRET');
    expect(
      checkProps(run({ implement: { ...said('clear', 0), ways: [] } })),
    ).toMatchObject({ ways: 0 });
  });

  it('sends no tokens and no time that are not known', () => {
    expect(
      checkProps(
        run({ endedAt: null, tokens: null, implement: said('clear', 0) }),
      ),
    ).toEqual({ step: 'clear', mode: 'live', outcome: 'clear', round: 0 });
  });
});

describe('stepCounter', () => {
  it('does not count the call after a hand back as looking for the cause', () => {
    const sent: Record<string, unknown>[] = [];
    const steps = stepCounter({
      event: (_name, props) => void sent.push(props),
      now: () => 0,
    });
    const steer = aSteer({ until: 'x', note: 'SECRET note' });
    const working = anUnderstanding({ at: 'working', came: null });
    const was = aBuild({
      understanding: working,
      steers: [steer],
      rounds: [aRound()],
    });
    const steers = [{ ...steer, told: true, direction: 'SECRET direction' }];
    steps.saved(was, { ...was, steers, understanding: anUnderstanding() });
    expect(sent).toEqual([]);
    const report = {
      result: 'stuck' as const,
      reason: 'SECRET',
      tried: null,
      question: null,
      leftAlone: [],
    };
    steps.saved(was, { ...was, rounds: [aRound({ report })] });
    expect(sent).toMatchObject([{ step: 'build', outcome: 'stuck' }]);
    expect(JSON.stringify(sent)).not.toContain('SECRET');
  });

  it('counts neither the tidying up as a check, nor its tokens as the review’s', () => {
    const sent: Record<string, unknown>[] = [];
    let now = 0;
    const steps = stepCounter({
      event: (_name, props) => void sent.push(props),
      now: () => now,
    });
    const round = aRound({ report: aDone(), checks: [aCheck()], tokens: 10 });
    const at = (tidy: ReturnType<typeof aTidy>, over = {}) =>
      aBuild({ step: 'review', tidy, rounds: [{ ...round, ...over }] });
    const working = at(aTidy());
    steps.begin(working);
    now = 5000;
    const over = at(aTidy({ at: 'over', came: 'tidied' }), {
      tokens: 40,
      checks: [aCheck({ says: 'Again.' })],
    });
    steps.saved(working, over);
    expect(sent).toEqual([]);
    now = 7000;
    const [r] = over.rounds;
    steps.saved(over, {
      ...over,
      rounds: [{ ...r, tokens: 45, review: aReview() }],
    });
    expect(sent).toMatchObject([{ step: 'review', ms: 2000, tokens: 5 }]);
  });
});

describe('countSteered', () => {
  const steer = (state: 'waiting' | 'stuck' | 'ready') =>
    aSteer({
      from: '2026-12-23T10:00:00.000Z',
      was: { state, waitsFor: null, reason: 'SECRET reason' },
      note: 'SECRET note',
      direction: 'SECRET direction',
      commits: ['SECRET: commit'],
      files: ['SECRET/file'],
    });
  const now = Date.parse('2026-12-23T10:12:00.000Z');

  it.each([
    ['taken', 'waiting', 'going', false, 'live'],
    ['back', 'stuck', 'stuck', false, 'live'],
    ['as-was', 'ready', 'ready', true, 'practice'],
    ['kept', 'waiting', 'going', true, 'practice'],
  ] as const)(
    'says %s, of a build that was %s, and none of its words',
    (outcome, state, from, practising, mode) => {
      const event = vi.fn();
      const s = steer(state);
      countSteered(
        { event, now: () => now },
        aBuild({ practising }),
        s,
        outcome,
      );
      expect(event.mock.calls).toEqual([
        [
          'bot.steered',
          {
            outcome,
            from,
            mode,
            ...(outcome === 'taken' ? {} : { ms: 720_000 }),
          },
        ],
      ]);
      expect(JSON.stringify(event.mock.calls)).not.toContain('SECRET');
    },
  );

  it('never stops what the person does', () => {
    const event = () => {
      throw new Error('no client');
    };
    const o = { event, now: () => now };
    expect(() =>
      countSteered(o, aBuild(), steer('ready'), 'back'),
    ).not.toThrow();
  });
});
