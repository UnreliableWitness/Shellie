import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  botFigures,
  botJudged,
  eurWords,
  isTry,
  isUnpostedTry,
  type FigureRun,
} from './botFigures';

const saved = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Brussels';
});
afterAll(() => {
  if (saved === undefined) delete process.env.TZ;
  else process.env.TZ = saved;
});

const now = () => new Date(2026, 11, 21, 12, 0).getTime();
const at = (date: number, h = 9, month = 11) =>
  new Date(2026, month, date, h, 30).toISOString();
const run = (over: Partial<FigureRun> = {}): FigureRun => ({
  startedAt: at(21),
  outcome: 'posted',
  tokens: 1000,
  eur: 0.5,
  ...over,
});

describe('a bot’s figures', () => {
  it('nothing ran: seven empty days, today last', () => {
    const f = botFigures([], now());
    expect(f.days.map((d) => d.key)).toEqual([
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
    ]);
    expect(f.days.every((d) => d.done === 0 && d.failed === 0)).toBe(true);
    expect(f).toMatchObject({
      runs: 0,
      failed: 0,
      eur: null,
      unpriced: 0,
      averageEur: null,
      tokens: 0,
    });
    expect(eurWords(f)).toBe('No runs yet');
  });

  it('counts the seven days from their first minute, and nothing before or after them', () => {
    const f = botFigures(
      [
        run({ startedAt: new Date(2026, 11, 22, 0, 0).toISOString() }),
        run({ startedAt: new Date(2026, 11, 15, 0, 0).toISOString() }),
        run({ startedAt: new Date(2026, 11, 14, 23, 59).toISOString() }),
        run({ startedAt: 'no time' }),
      ],
      now(),
    );
    expect(f.runs).toBe(1);
    expect(f.eur).toBe(0.5);
    expect(f.days[0]).toEqual({ key: '2026-12-15', done: 1, failed: 0 });
  });

  it.each([
    // The day of 29 March has 23 hours: half past midnight on the 30th, minus 24 hours, is still the 28th.
    ['summer time begins', 2, 30, 0],
    // The day of 25 October has 25: half past eleven at night, minus 24 hours, is the same day.
    ['summer time ends', 9, 25, 23],
  ])('%s: still seven different days', (_name, month, date, hour) => {
    const t = new Date(2026, month, date, hour, 30).getTime();
    const f = botFigures(
      [
        run({ startedAt: at(date, 0, month) }),
        run({ startedAt: at(date - 1, 0, month) }),
        run({ startedAt: at(date - 1, 23, month) }),
        run({ startedAt: at(date - 6, 0, month) }),
      ],
      t,
    );
    expect(f.days.map((d) => Number(d.key.slice(-2)))).toEqual(
      [6, 5, 4, 3, 2, 1, 0].map((n) => date - n),
    );
    expect(f.days.map((d) => d.done)).toEqual([1, 0, 0, 0, 0, 2, 1]);
  });

  it('a try and a failure cost money too; a try is no run of the bot, a practice run is', () => {
    const f = botFigures(
      [
        run({ eur: 1 }),
        run({ outcome: 'tried', eur: 0.2 }),
        run({ outcome: 'failed', try: true, eur: 0.3 }),
        run({ outcome: 'tried', shadow: true, eur: 0.1 }),
        run({ outcome: 'failed', shadow: true, eur: 0.4 }),
        run({ outcome: 'failed', eur: 0.6 }),
      ],
      now(),
    );
    expect(f).toMatchObject({ runs: 4, failed: 2, tokens: 6000 });
    expect(f.days.at(-1)).toEqual({ key: '2026-12-21', done: 2, failed: 2 });
    expect(f.eur).toBeCloseTo(2.6);
    expect(f.averageEur).toBeCloseTo(2.6 / 6);
  });

  it('a run without a price is said beside the sum, and is not in the average', () => {
    const priced = run({ eur: 1.76 });
    const one = botFigures([priced, run({ eur: null })], now());
    expect(one).toMatchObject({
      runs: 2,
      eur: 1.76,
      unpriced: 1,
      averageEur: 1.76,
      tokens: 2000,
    });
    expect(eurWords(one)).toBe('€1.76 and 1 run without a known cost');
    expect(
      eurWords(
        botFigures([priced, run({ eur: null }), run({ eur: null })], now()),
      ),
    ).toBe('€1.76 and 2 runs without a known cost');
    expect(eurWords(botFigures([priced], now()))).toBe('€1.76');
    const none = botFigures([run({ eur: null })], now());
    expect(none).toMatchObject({ eur: null, unpriced: 1, averageEur: null });
    expect(eurWords(none)).toBe('1 run without a known cost');
  });

  it('an item a keeper skipped used no agent: a run, without a cost or a share in the average', () => {
    const skipped = [run({ tokens: 0, eur: 0 }), run({ tokens: 0, eur: 0 })];
    const f = botFigures([...skipped, run({ eur: 0.8 })], now());
    expect(f).toMatchObject({
      runs: 3,
      eur: 0.8,
      unpriced: 0,
      averageEur: 0.8,
    });
    const only = botFigures(skipped, now());
    expect(only).toMatchObject({ runs: 2, eur: 0, averageEur: null });
    expect(eurWords(only)).toBe('€0.00');
  });

  it('a run that a quit cut off may have cost something: its cost is not known, never nothing', () => {
    const cut = run({ outcome: 'stopped', tokens: null, eur: null });
    const alone = botFigures([cut], now());
    expect(alone).toMatchObject({
      runs: 1,
      eur: null,
      unpriced: 1,
      averageEur: null,
      tokens: 0,
    });
    expect(eurWords(alone)).toBe('1 run without a known cost');
    const beside = botFigures([cut, run({ eur: 1.76 })], now());
    expect(beside).toMatchObject({
      runs: 2,
      eur: 1.76,
      unpriced: 1,
      averageEur: 1.76,
      tokens: 1000,
    });
    expect(eurWords(beside)).toBe('€1.76 and 1 run without a known cost');
    // Nor beside a run that is known to have cost nothing.
    expect(
      eurWords(botFigures([cut, cut, run({ tokens: 0, eur: 0 })], now())),
    ).toBe('2 runs without a known cost');
  });

  it('a run that is going counts when it has ended; only tries still say what they cost', () => {
    expect(
      botFigures([run({ outcome: 'running', tokens: null, eur: null })], now())
        .runs,
    ).toBe(0);
    const tries = botFigures([run({ outcome: 'tried' })], now());
    expect(tries.runs).toBe(0);
    expect(eurWords(tries)).toBe('€0.50');
  });

  it('a try that was posted is the bot’s run', () => {
    expect(isTry(run({ outcome: 'posted', try: true }))).toBe(false);
    expect(isTry(run({ outcome: 'stopped', try: true }))).toBe(true);
    expect(isTry(run({ outcome: 'failed', draft: true }))).toBe(true);
    expect(isTry(run({ outcome: 'failed' }))).toBe(false);
  });

  it('a try nobody posted is one by a person or a practice run, however it ended', () => {
    for (const outcome of ['running', 'tried', 'failed', 'stopped'] as const)
      for (const by of [{ try: true }, { draft: true }, { shadow: true }])
        expect(isUnpostedTry(run({ outcome, ...by }))).toBe(true);
    // From before `try` was kept.
    expect(isUnpostedTry(run({ outcome: 'tried' }))).toBe(true);
    for (const by of [{ try: true }, { shadow: true }])
      expect(isUnpostedTry(run({ outcome: 'posted', ...by }))).toBe(false);
    for (const outcome of ['running', 'failed', 'stopped'] as const)
      expect(isUnpostedTry(run({ outcome }))).toBe(false);
  });
});

describe('what was said of practice runs', () => {
  const practice = (id: string, over: object = {}) => ({
    ...run({ outcome: 'tried', shadow: true }),
    id,
    feedback: null as { right: boolean } | null,
    ...over,
  });
  it('counts the ones that came to something; the open ones newest first', () => {
    expect(
      botJudged([
        practice('going', { outcome: 'running' }),
        practice('new'),
        practice('good', { feedback: { right: true } }),
        practice('posted', { outcome: 'posted', feedback: { right: true } }),
        practice('bad', { feedback: { right: false } }),
        practice('broke', { outcome: 'failed' }),
        practice('stopped', { outcome: 'stopped' }),
        practice('live', { shadow: undefined, feedback: { right: true } }),
        practice('old'),
      ]),
    ).toEqual({ runs: 5, right: 2, wrong: 1, open: ['new', 'old'] });
  });
});
