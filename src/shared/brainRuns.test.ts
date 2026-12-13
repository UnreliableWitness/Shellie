import { describe, expect, it } from 'vitest';
import {
  BrainRunSchema,
  channelOfJob,
  dayStrip,
  sumCounts,
  weekRuns,
  type BrainRun,
  type BrainRunChannel,
  type BrainRunOutcome,
} from './brainRuns';

const now = new Date(2026, 11, 13, 15, 0);
const run = (
  daysAgo: number,
  outcome: BrainRunOutcome,
  channel: BrainRunChannel = 'wiki',
): BrainRun => ({
  id: `${daysAgo}-${outcome}`,
  brainId: 'b',
  channel,
  outcome,
  startedAt: null,
  at: new Date(2026, 11, 13 - daysAgo, 9, 0).toISOString(),
  sessionId: null,
  byHand: false,
  agent: false,
  counts: {},
});

describe('channelOfJob', () => {
  it.each([
    ['capture', false, 'files'],
    ['sync', false, 'files'],
    ['sync', true, 'wiki'],
    ['lessons', false, 'sessions'],
    ['tidy', false, 'tidy'],
    ['lint', false, 'tidy'],
    ['write', false, 'longreads'],
    ['digest', false, 'digest'],
    ['pictures', false, 'pictures'],
    ['settle', false, 'settle'],
    ['retract', false, 'other'],
  ] as const)('%s (after refresh %s) is %s', (kind, after, channel) =>
    expect(channelOfJob(kind, after)).toBe(channel),
  );
});

describe('dayStrip', () => {
  it('has one mark per day, today last', () => {
    const s = dayStrip([run(0, 'changed'), run(2, 'nothing')], 'wiki', now);
    expect(s).toHaveLength(14);
    expect(s.slice(-3)).toEqual(['nothing', 'none', 'changed']);
  });
  it('a day shows its worst news first: failed over changed over nothing', () =>
    expect(
      dayStrip(
        [run(1, 'nothing'), run(1, 'changed'), run(1, 'failed')],
        'wiki',
        now,
      ).at(-2),
    ).toBe('failed'));
  it('waited counts as failed, stopped as nothing', () => {
    expect(dayStrip([run(0, 'waited')], 'wiki', now).at(-1)).toBe('failed');
    expect(dayStrip([run(0, 'stopped')], 'wiki', now).at(-1)).toBe('nothing');
  });
  it('ignores other channels, runs older than the strip and runs dated in the future', () =>
    expect(
      dayStrip(
        [run(0, 'changed', 'azure'), run(20, 'changed'), run(-3, 'changed')],
        'wiki',
        now,
      ).every((m) => m === 'none'),
    ).toBe(true));
  it('a run just after midnight belongs to the new day', () => {
    const r = {
      ...run(0, 'changed'),
      at: new Date(2026, 11, 13, 0, 1).toISOString(),
    };
    expect(dayStrip([r], 'wiki', now).slice(-2)).toEqual(['none', 'changed']);
  });
  it('skips a run whose time does not parse', () =>
    expect(
      dayStrip([{ ...run(0, 'changed'), at: 'not a date' }], 'wiki', now).every(
        (m) => m === 'none',
      ),
    ).toBe(true));
  it('holds across the spring daylight-saving change in Brussels', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Europe/Brussels';
    try {
      // The clocks went forward on 2026-03-29: that day has 23 hours.
      const after = new Date(2026, 2, 30, 12, 0);
      expect(after.getTimezoneOffset()).toBe(-120);
      const at = (d: number, h: number) =>
        new Date(2026, 2, d, h, 30).toISOString();
      const runs: BrainRun[] = [
        { ...run(0, 'changed'), id: 'a', at: at(28, 23) },
        { ...run(0, 'failed'), id: 'b', at: at(29, 0) },
        { ...run(0, 'nothing'), id: 'c', at: at(29, 23) },
        { ...run(0, 'changed'), id: 'd', at: at(30, 0) },
      ];
      expect(dayStrip(runs, 'wiki', after, 4)).toEqual([
        'none',
        'changed',
        'failed',
        'changed',
      ]);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});

describe('sumCounts and weekRuns', () => {
  const base = run(0, 'changed');
  it('adds counts by key', () =>
    expect(
      sumCounts([
        { ...base, counts: { added: 2 } },
        { ...base, counts: { added: 1, removed: 4 } },
      ]),
    ).toEqual({ added: 3, removed: 4 }));
  it('weekRuns keeps today and the six days before it', () =>
    expect(
      weekRuns(
        [run(0, 'changed'), run(6, 'changed'), run(7, 'changed')],
        now,
      ).map((r) => r.id),
    ).toEqual(['0-changed', '6-changed']));
  it('weekRuns leaves out a run dated in the future and one whose time does not parse', () =>
    expect(
      weekRuns(
        [
          run(0, 'changed'),
          run(-1, 'changed'),
          { ...run(1, 'changed'), at: 'not a date' },
        ],
        now,
      ).map((r) => r.id),
    ).toEqual(['0-changed']));
});

describe('BrainRunSchema', () => {
  const minimal = {
    id: 'a',
    brainId: 'b',
    channel: 'wiki',
    outcome: 'nothing',
    at: '2026-12-13T09:00:00.000Z',
  };
  it('fills the defaults; a line written before agent was kept reads as no agent', () =>
    expect(BrainRunSchema.parse(minimal)).toEqual({
      ...minimal,
      startedAt: null,
      sessionId: null,
      byHand: false,
      agent: false,
      counts: {},
    }));
  it('rejects an unknown channel', () =>
    expect(
      BrainRunSchema.safeParse({ ...minimal, channel: 'mail' }).success,
    ).toBe(false));
  it('rejects a count that is not a finite number', () => {
    expect(
      BrainRunSchema.safeParse({ ...minimal, counts: { a: Infinity } }).success,
    ).toBe(false);
    expect(
      BrainRunSchema.safeParse({ ...minimal, counts: { a: 'x' } }).success,
    ).toBe(false);
  });
});
