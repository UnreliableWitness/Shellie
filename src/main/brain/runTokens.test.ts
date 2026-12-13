import { describe, expect, it } from 'vitest';
import { withTokens } from './runTokens';
import { ledgerToday } from './health';
import type { CostRecord } from '../../shared/ledger';
import type { BrainRun } from '../../shared/brainRuns';

const MIN = 60_000;
const T0 = Date.parse('2026-11-03T10:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const rec = (id: string, at: number, over: Partial<CostRecord> = {}) =>
  ({
    id,
    at: iso(at),
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 100,
    cacheWrite5mTokens: 1,
    cacheWrite1hTokens: 2,
    costEur: 0.5,
    attribution: {
      level: 'brain',
      brainId: 'b1',
      organization: 'o',
      project: 'p',
    },
    ...over,
  }) as CostRecord;

const run = (id: string, over: Partial<BrainRun> = {}): BrainRun => ({
  id,
  brainId: 'b1',
  channel: 'wiki',
  outcome: 'changed',
  startedAt: null,
  at: iso(T0 + 5 * MIN),
  sessionId: null,
  byHand: false,
  counts: {},
  ...over,
});

const PER = 118;
const noSession = () => null;

describe('withTokens', () => {
  it('matches by session when the ledger knows the session', () => {
    const sessions: Record<string, string> = { a: 's1', b: 's1', c: 's2' };
    const out = withTokens(
      [run('r1', { sessionId: 's1' }), run('r2', { sessionId: 's2' })],
      [rec('a', T0), rec('b', T0), rec('c', T0, { costEur: null })],
      (id) => sessions[id] ?? null,
    );
    expect(out[0].tokens).toBe(2 * PER);
    expect(out[0].costEur).toBe(1);
    expect(out[1].tokens).toBe(PER);
    expect(out[1].costEur).toBe(0);
  });

  it('falls back to the time window when no record carries the session', () => {
    const out = withTokens(
      [run('r1', { sessionId: 's1', startedAt: iso(T0) })],
      [rec('a', T0 + MIN), rec('b', T0 - MIN)],
      noSession,
    );
    expect(out[0].tokens).toBe(PER);
  });

  it('does not use the window when a record carries the session', () => {
    const out = withTokens(
      [run('r1', { sessionId: 's1', startedAt: iso(T0) })],
      [rec('a', T0 + 4 * MIN), rec('b', T0 + MIN)],
      (id) => (id === 'a' ? 's1' : null),
    );
    expect(out[0].tokens).toBe(PER);
  });

  it('counts a record that arrived up to two minutes after the run ended', () => {
    const r = run('r1', { startedAt: iso(T0) }); // ends T0 + 5 min
    const out = withTokens(
      [r],
      [rec('a', T0 + 5 * MIN + 90_000), rec('b', T0 + 8 * MIN)],
      noSession,
    );
    expect(out[0].tokens).toBe(PER);
  });

  it('never counts a record twice when windows overlap', () => {
    const r1 = run('r1', { startedAt: iso(T0), at: iso(T0 + 5 * MIN) });
    const r2 = run('r2', {
      startedAt: iso(T0 + 4 * MIN),
      at: iso(T0 + 9 * MIN),
    });
    const records = [
      rec('a', T0 + MIN),
      rec('b', T0 + 4.5 * MIN),
      rec('c', T0 + 6 * MIN),
    ];
    const out = withTokens([r1, r2], records, noSession);
    expect(out[0].tokens + out[1].tokens).toBe(3 * PER);
    // b lies in both windows and goes to the run that started last
    expect(out[0].tokens).toBe(PER);
    expect(out[1].tokens).toBe(2 * PER);
  });

  it("ignores another brain's records and task-level records", () => {
    const task = {
      level: 'task',
      taskId: 't',
      organization: 'o',
      project: 'p',
      workItemId: 1,
      workItemTitle: null,
      workItemType: null,
      repo: 'r',
    } as const;
    const out = withTokens(
      [run('r1', { sessionId: 's1', startedAt: iso(T0) })],
      [
        rec('a', T0 + MIN, {
          attribution: {
            level: 'brain',
            brainId: 'b2',
            organization: 'o',
            project: 'p',
          },
        }),
        rec('b', T0 + MIN, { attribution: task }),
        rec('c', T0 + MIN),
      ],
      (id) => (id === 'c' ? null : 's1'),
    );
    expect(out[0].tokens).toBe(PER);
  });

  it('a run with no agent has 0 tokens and 0 cost', () => {
    const out = withTokens([run('r1')], [rec('a', T0 + MIN)], noSession);
    expect(out[0].tokens).toBe(0);
    expect(out[0].costEur).toBe(0);
  });

  it('uses the same token sum as ledgerToday', () => {
    const r = rec('a', T0);
    const out = withTokens([run('r1', { sessionId: 's1' })], [r], () => 's1');
    const day = new Date(r.at);
    expect(out[0].tokens).toBe(ledgerToday([r], 'b1', day).tokens);
  });

  it('gives a shared session to one run: the latest start at or before the record', () => {
    const r1 = run('r1', {
      sessionId: 's1',
      startedAt: iso(T0),
      at: iso(T0 + 2 * MIN),
    });
    const r2 = run('r2', {
      sessionId: 's1',
      startedAt: iso(T0 + 10 * MIN),
      at: iso(T0 + 12 * MIN),
    });
    const records = [
      rec('a', T0 + MIN),
      rec('b', T0 + 5 * MIN),
      rec('c', T0 + 11 * MIN),
    ];
    const out = withTokens([r2, r1], records, () => 's1');
    expect(out[0].tokens).toBe(PER); // r2: c
    expect(out[1].tokens).toBe(2 * PER); // r1: a and the one between
    expect(out[0].tokens + out[1].tokens).toBe(3 * PER);
  });

  it('gives a record before every start, or with no start at all, to the earliest run of the session', () => {
    const early = run('r1', { sessionId: 's1', at: iso(T0 + MIN) });
    const late = run('r2', { sessionId: 's1', at: iso(T0 + 9 * MIN) });
    const out = withTokens([late, early], [rec('a', T0)], () => 's1');
    expect(out[0].tokens).toBe(0);
    expect(out[1].tokens).toBe(PER);

    const started = run('r3', {
      sessionId: 's1',
      startedAt: iso(T0 + 5 * MIN),
    });
    const other = run('r4', {
      sessionId: 's1',
      startedAt: iso(T0 + 6 * MIN),
      at: iso(T0 + 9 * MIN),
    });
    const out2 = withTokens([other, started], [rec('b', T0)], () => 's1');
    expect(out2[0].tokens + out2[1].tokens).toBe(PER);
    expect(out2[1].tokens).toBe(PER); // earliest by `at`
  });

  it('counts every record once for a mix of session and window runs', () => {
    const s1 = run('r1', { sessionId: 's1', startedAt: iso(T0) });
    const s2 = run('r2', {
      sessionId: 's1',
      startedAt: iso(T0 + 20 * MIN),
      at: iso(T0 + 25 * MIN),
    });
    // a window run whose session the ledger does not know
    const w = run('r3', {
      sessionId: 's9',
      startedAt: iso(T0 + 40 * MIN),
      at: iso(T0 + 45 * MIN),
    });
    const sessions: Record<string, string> = { a: 's1', b: 's1', c: 's1' };
    const records = [
      rec('a', T0 + MIN),
      rec('b', T0 + 21 * MIN),
      rec('c', T0 + 22 * MIN),
      rec('d', T0 + 41 * MIN),
      rec('e', T0 + 60 * MIN),
    ];
    const out = withTokens([s1, s2, w], records, (id) => sessions[id] ?? null);
    expect(out.map((r) => r.tokens)).toEqual([PER, 2 * PER, PER]);
  });
});
