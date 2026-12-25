import type { RunSeconds } from '../../shared/costReport';
import { LEVEL_RANK, type CostRecord } from '../../shared/ledger';
import { clip, totalMs } from '../../shared/time';
import type { AgentRun } from '../time/AgentRuns';

/** The seconds that agents worked by themselves in one session, with a request of it that says whose they are. */
export type RunWork = {
  record: CostRecord;
  seconds: number;
  /** The part of them in which a person waited for the answer. */
  askedSeconds: number;
};

export const noRuns = (): RunSeconds => ({
  bot: 0,
  dream: 0,
  brain: 0,
  asked: 0,
});

/** What one session worked, as a kind's. */
export const runsOf = (
  kind: 'bot' | 'dream' | 'brain',
  w: RunWork,
): RunSeconds => ({
  ...noRuns(),
  [kind]: w.seconds,
  asked: w.askedSeconds,
});

export const addRuns = (to: RunSeconds, r: RunSeconds): void => {
  to.bot += r.bot;
  to.dream += r.dream;
  to.brain += r.brain;
  to.asked += r.asked;
};

/**
 * The hours of the runs in a period, each with a request of its session: where the cost of a session is counted, its
 * hours are too. A run without a request is nobody's and is left out. `records` is the whole ledger, not the period's:
 * a run can work on the first of a month on what it asked for on the last of the one before.
 */
export function runWork(
  records: Iterable<CostRecord>,
  o: {
    runs: readonly AgentRun[];
    sessionOf: (recordId: string) => string | null;
    fromMs: number;
    toMs: number;
  },
): RunWork[] {
  const bySession = new Map<
    string,
    { ms: number; askedMs: number; record?: CostRecord }
  >();
  for (const run of o.runs) {
    const ms = totalMs(clip(run.at, o.fromMs, o.toMs));
    if (ms === 0) continue;
    const s = bySession.get(run.session);
    const askedMs = run.asked ? ms : 0;
    if (s) {
      s.ms += ms;
      s.askedMs += askedMs;
    } else bySession.set(run.session, { ms, askedMs });
  }
  if (bySession.size === 0) return [];
  for (const r of records) {
    const s = bySession.get(o.sessionOf(r.id) ?? '');
    if (!s) continue;
    const was = s.record;
    const more = was
      ? LEVEL_RANK[r.attribution.level] - LEVEL_RANK[was.attribution.level]
      : 1;
    // The first of them: a person can go on in the session of a build.
    if (more > 0 || (more === 0 && r.at < was!.at)) s.record = r;
  }
  return [...bySession.values()].flatMap(({ ms, askedMs, record }) =>
    record
      ? [
          {
            record,
            seconds: Math.round(ms / 1000),
            askedSeconds: Math.round(askedMs / 1000),
          },
        ]
      : [],
  );
}
