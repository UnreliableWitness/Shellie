import type { BrainRun, BrainRunView } from '../../shared/brainRuns';
import type { CostRecord } from '../../shared/ledger';
import { recordTokens } from './health';

/** A record may reach the ledger this long after the run that made it ended. */
const LATE_MS = 2 * 60_000;

/**
 * The runs with the tokens and euros of the ledger records that belong to them, each record to at most one run.
 * A run with a session gets the brain's records of that session. A run with a start and no such record gets the
 * records no session claimed that lie between its start and two minutes after its end; a record in the windows of
 * two runs goes to the run that started last. A run with neither gets 0.
 */
export function withTokens(
  runs: BrainRun[],
  records: Iterable<CostRecord>,
  sessionOf: (recordId: string) => string | null,
): BrainRunView[] {
  const totals = runs.map(() => ({ tokens: 0, costEur: 0 }));
  const add = (i: number, r: CostRecord) => {
    totals[i].tokens += recordTokens(r);
    totals[i].costEur += r.costEur ?? 0;
  };

  const bySession = new Map<string, number[]>();
  runs.forEach((run, i) => {
    if (!run.sessionId) return;
    const list = bySession.get(run.sessionId) ?? [];
    list.push(i);
    bySession.set(run.sessionId, list);
  });

  const brainRecords: Record<string, CostRecord[]> = {};
  for (const r of records) {
    if (r.attribution.level !== 'brain') continue;
    (brainRecords[r.attribution.brainId] ??= []).push(r);
  }

  const claimed = new Set<string>();
  const hasSessionRecord = runs.map(() => false);
  const unclaimed: CostRecord[] = [];
  for (const list of Object.values(brainRecords)) {
    for (const r of list) {
      const session = sessionOf(r.id);
      const owners = session ? bySession.get(session) : undefined;
      let taken = false;
      for (const i of owners ?? []) {
        if (runs[i].brainId !== (r.attribution as { brainId: string }).brainId)
          continue;
        add(i, r);
        hasSessionRecord[i] = true;
        taken = true;
      }
      if (taken) claimed.add(r.id);
      else unclaimed.push(r);
    }
  }

  // Window runs: a start, and no record of their session.
  const windows = runs.flatMap((run, i) => {
    if (hasSessionRecord[i] || !run.startedAt) return [];
    const from = Date.parse(run.startedAt);
    const to = Date.parse(run.at) + LATE_MS;
    return Number.isFinite(from) && Number.isFinite(to)
      ? [{ i, from, to, brainId: run.brainId }]
      : [];
  });
  for (const r of unclaimed) {
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || r.attribution.level !== 'brain') continue;
    let best: { i: number; from: number } | null = null;
    for (const w of windows) {
      if (w.brainId !== r.attribution.brainId || t < w.from || t > w.to)
        continue;
      if (!best || w.from > best.from) best = w;
    }
    if (best) add(best.i, r);
  }

  return runs.map((run, i) => ({ ...run, ...totals[i] }));
}
