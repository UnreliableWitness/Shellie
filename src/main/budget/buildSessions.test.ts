import { describe, expect, it } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import { aBuild, aRound, aSteer } from '../test-helpers/build';
import { buildOfRecords, practisedRecords } from './buildSessions';

const rec = (id: string, level: string, at = '2026-12-23T10:00:00.000Z') =>
  ({
    id,
    at,
    attribution: { level },
  }) as unknown as CostRecord;

it('knows a request of a build by its session, and what a person did in the same task is theirs', () => {
  const session: Record<string, string> = {
    builder: 's-build',
    mine: 's-mine',
    ask: 's-build',
  };
  const of = buildOfRecords({
    tasks: [
      { botBuild: 'b1', botSessions: ['s-build'] },
      { botSessions: ['s-mine'] },
      { botBuild: 'gone', botSessions: ['s-old'] },
    ],
    builds: [aBuild()],
    sessionOf: (id) => session[id] ?? null,
  });
  expect(of(rec('builder', 'task'))).toEqual({
    id: 'b1',
    bot: 'implementer',
    project: 'p1',
  });
  // A task without a connection.
  expect(of(rec('builder', 'repo'))).not.toBeNull();
  expect(of(rec('mine', 'task'))).toBeNull();
  expect(of(rec('unknown', 'task'))).toBeNull();
  // A bot's run is known as one already.
  expect(of(rec('ask', 'bot'))).toBeNull();
});

describe('while a person has the build', () => {
  const at = (time: string) => `2026-12-23T${time}:00.000Z`;
  const rounds = [
    aRound({ session: 's1', reviewSession: 's2' }),
    aRound({ session: 's3' }),
  ];
  const [first, second] = [
    aSteer({ from: at('10:00'), until: at('10:30') }),
    aSteer({ from: at('12:00'), until: at('12:30') }),
  ];
  /** Whether a request of the session, at that time, is the build's. */
  const isBuilds =
    (o: Parameters<typeof aBuild>[0], more: { parent?: boolean } = {}) =>
    (time: string, session = 's1') =>
      buildOfRecords({
        tasks: [{ botBuild: 'b1', botSessions: ['s0'] }],
        builds: [aBuild({ rounds, ...o })],
        sessionOf: () => (more.parent ? 'helper' : session),
        parentOf: () => (more.parent ? session : null),
      })(rec('x', 'task', at(time))) !== null;

  it.each(['s0', 's1', 's2', 's3'])(
    'what is asked in its session %s is theirs, and the build’s before and after',
    (session) => {
      const is = isBuilds({ steers: [first, second] });
      const times = ['09:59', '10:00', '10:29', '10:30', '12:10', '12:31'];
      expect(times.map((t) => is(t, session))).toEqual([
        true,
        false,
        false,
        true,
        false,
        true,
      ]);
    },
  );

  it('so is what a helper asks that was begun there', () => {
    const is = isBuilds({ steers: [first] }, { parent: true });
    expect([is('09:59'), is('10:10')]).toEqual([true, false]);
  });

  it('it is theirs for as long as they have it', () => {
    const is = isBuilds({ steers: [aSteer({ from: at('10:00') })] });
    expect([is('09:59'), is('10:10'), is('23:00')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('and stays theirs from the first minute when they keep it', () => {
    const is = isBuilds({
      state: 'taken-over',
      endedAt: at('10:30'),
      steers: [first],
    });
    expect([is('09:59'), is('10:10'), is('10:31')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('is told by the runs of the build when that is no longer kept', () => {
    const run = (from: string, to: string) => ({
      id: from,
      tool: 'claude-code' as const,
      session: 's1',
      at: [[Date.parse(at(from)), Date.parse(at(to))]] as [number, number][],
      build: { id: 'b1', bot: 'implementer', project: 'p1', taskId: 't1' },
    });
    const of = buildOfRecords({
      tasks: [],
      builds: [],
      // Not in the order of their time.
      runs: [run('10:30', '11:00'), run('09:00', '10:00')],
      sessionOf: () => 's1',
    });
    const is = (time: string) => of(rec('x', 'task', at(time))) !== null;
    expect(
      ['09:30', '10:00', '10:15', '10:45', '11:01', '11:10'].map(is),
    ).toEqual([true, true, false, true, true, false]);
  });
});

it('knows the conversations of a build that costs nothing yet, whoever wrote there', () => {
  const session: Record<string, string> = { a: 's1', b: 's0', c: 'mine' };
  const of = (over: Parameters<typeof aBuild>[0]) => {
    const is = practisedRecords({
      tasks: [{ botBuild: 'b1', botSessions: ['s0'] }],
      builds: [
        aBuild({
          rounds: [aRound({ session: 's1' })],
          steers: [aSteer({ from: '2026-12-23T09:00:00.000Z' })],
          ...over,
        }),
      ],
      sessionOf: (id) => session[id] ?? null,
    });
    return ['a', 'b', 'c'].map((id) => is(rec(id, 'task')));
  };
  expect(of({ practising: true })).toEqual([true, true, false]);
  expect(of({ unbilled: true })).toEqual([true, true, false]);
  expect(of({})).toEqual([false, false, false]);
});
