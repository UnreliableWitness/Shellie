import type { BrainRun, BrainRunView } from '../../shared/brainRuns';
import type { CostRecord } from '../../shared/ledger';
import { tokensOf } from '../../shared/budget';

/** A record may reach the ledger this long after the run that made it ended. */
const LATE_MS = 2 * 60_000;

type Window = { i: number; from: number; to: number };

const timeOf = (iso: string | null): number =>
  iso === null ? NaN : Date.parse(iso);

/**
 * The runs with the tokens and euros of the ledger records that belong to them, each record to at most one run.
 * A run with a session gets the brain's records of that session; when several runs share a session (an Ask resumes
 * its thread's agent), a record goes to the run that started last at or before it, or to the earliest run when it
 * lies before every start. A run with a start and no record of its session gets the records no session claimed that
 * lie between its start and two minutes after its end; a record in the windows of two runs goes to the run that
 * started last. Only a run whose agent ran (`agent`, not `waited`) takes records; any other run gets 0, whatever its
 * channel. A record no run takes stays unassigned.
 */
export function withTokens(
  runs: BrainRun[],
  records: Iterable<CostRecord>,
  sessionOf: (recordId: string) => string | null,
): BrainRunView[] {
  const totals = runs.map(() => ({ tokens: 0, costEur: 0 }));
  const gotSessionRecord = runs.map(() => false);
  const add = (i: number, r: CostRecord) => {
    totals[i].tokens += tokensOf(r);
    totals[i].costEur += r.costEur ?? 0;
  };

  // Only a run whose agent ran takes records (a waited line is never one, also an old one).
  const ran = (run: BrainRun) => run.agent && run.outcome !== 'waited';

  // The runs of one session in one brain, by brain id and session (a brain id is a plain name, without a space).
  const groupKey = (brainId: string, session: string) =>
    `${brainId} ${session}`;
  const sessionGroups = new Map<string, number[]>();
  runs.forEach((run, i) => {
    if (!run.sessionId || !ran(run)) return;
    const key = groupKey(run.brainId, run.sessionId);
    const group = sessionGroups.get(key);
    if (group) group.push(i);
    else sessionGroups.set(key, [i]);
  });

  const ownerInGroup = (group: number[], t: number): number => {
    let best = -1;
    let bestStart = -Infinity;
    for (const i of group) {
      const start = timeOf(runs[i].startedAt);
      if (start <= t && start > bestStart) {
        best = i;
        bestStart = start;
      }
    }
    if (best >= 0) return best;
    // Before every start, or none has one: the earliest run by its end.
    return group.reduce((a, b) =>
      timeOf(runs[b].at) < timeOf(runs[a].at) ? b : a,
    );
  };

  // A record of a brain with no run here goes to none: its session is not looked up.
  const brains = new Set(runs.map((run) => run.brainId));
  const unclaimed: CostRecord[] = [];
  for (const r of records) {
    if (r.attribution.level !== 'brain' || !brains.has(r.attribution.brainId))
      continue;
    const session = sessionOf(r.id);
    const group = session
      ? sessionGroups.get(groupKey(r.attribution.brainId, session))
      : undefined;
    if (!group) {
      unclaimed.push(r);
      continue;
    }
    const owner = ownerInGroup(group, Date.parse(r.at));
    add(owner, r);
    gotSessionRecord[owner] = true;
  }

  // Window runs per brain: an agent ran, a start, and no record of their session. Sorted by start, with the longest
  // end so far.
  const windows = new Map<string, Window[]>();
  runs.forEach((run, i) => {
    if (gotSessionRecord[i] || !run.startedAt) return;
    if (!ran(run)) return;
    const from = Date.parse(run.startedAt);
    const to = Date.parse(run.at) + LATE_MS;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return;
    const list = windows.get(run.brainId) ?? [];
    list.push({ i, from, to });
    windows.set(run.brainId, list);
  });
  const maxEnd = new Map<string, number[]>();
  for (const [brainId, list] of windows) {
    list.sort((a, b) => a.from - b.from);
    let m = -Infinity;
    maxEnd.set(
      brainId,
      list.map((w) => (m = Math.max(m, w.to))),
    );
  }

  for (const r of unclaimed) {
    if (r.attribution.level !== 'brain') continue;
    const list = windows.get(r.attribution.brainId);
    const t = Date.parse(r.at);
    if (!list || !Number.isFinite(t)) continue;
    const ends = maxEnd.get(r.attribution.brainId) as number[];
    // The last window that started at or before the record, then back while an earlier one could still hold it.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].from <= t) lo = mid + 1;
      else hi = mid;
    }
    for (let j = lo - 1; j >= 0 && ends[j] >= t; j--) {
      if (t <= list[j].to) {
        add(list[j].i, r);
        break;
      }
    }
  }

  return runs.map((run, i) => ({ ...run, ...totals[i] }));
}
