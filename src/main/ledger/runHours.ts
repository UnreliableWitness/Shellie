import type { RunSeconds } from '../../shared/costReport';
import { LEVEL_RANK, type CostRecord } from '../../shared/ledger';
import { clip, totalMs } from '../../shared/time';
import type { AgentRun } from '../time/AgentRuns';

/** The seconds that agents worked by themselves in one session, with a request of it that says whose they are. */
export type RunWork = { record: CostRecord; seconds: number };

export const noRuns = (): RunSeconds => ({ bot: 0, dream: 0, brain: 0 });

export const addRuns = (to: RunSeconds, r: RunSeconds): void => {
  to.bot += r.bot;
  to.dream += r.dream;
  to.brain += r.brain;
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
  const bySession = new Map<string, { ms: number; record?: CostRecord }>();
  for (const run of o.runs) {
    const ms = totalMs(clip(run.at, o.fromMs, o.toMs));
    if (ms === 0) continue;
    const s = bySession.get(run.session);
    if (s) s.ms += ms;
    else bySession.set(run.session, { ms });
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
  return [...bySession.values()].flatMap(({ ms, record }) =>
    record ? [{ record, seconds: Math.round(ms / 1000) }] : [],
  );
}
