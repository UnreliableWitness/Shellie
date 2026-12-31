import { z } from 'zod';
import type { BrainJobKind } from './brain';
import { dayStart } from './time';

/** Where a run came from, as the person sees it in the brain's run log. */
const BRAIN_RUN_CHANNELS = [
  'wiki',
  'files',
  'dreams',
  'team',
  'sessions',
  'keeper',
  'azure',
  'tidy',
  'longreads',
  'digest',
  'pictures',
  'ask',
  'settle',
  'other',
] as const;
export type BrainRunChannel = (typeof BRAIN_RUN_CHANNELS)[number];

/** How a run ended: `waited` stopped at the daily limit, `stopped` by the person. */
const BRAIN_RUN_OUTCOMES = [
  'changed',
  'nothing',
  'failed',
  'waited',
  'stopped',
] as const;
export type BrainRunOutcome = (typeof BRAIN_RUN_OUTCOMES)[number];

export const BrainRunSchema = z.object({
  id: z.string(),
  brainId: z.string(),
  channel: z.enum(BRAIN_RUN_CHANNELS),
  outcome: z.enum(BRAIN_RUN_OUTCOMES),
  startedAt: z.string().nullable().default(null),
  at: z.string(),
  sessionId: z.string().nullable().default(null),
  byHand: z.boolean().default(false),
  /**
   * An AI agent ran (a brain job, a question asked): only such a run may take the ledger's records by session or time.
   * False for a refresh, an Azure read, a sync, a dream, a keeper answer and a wait at the budget.
   */
  agent: z.boolean().default(false),
  counts: z.record(z.string(), z.number().finite()).default({}),
});
export type BrainRun = z.infer<typeof BrainRunSchema>;

/** A run with what it cost, read from the cost ledger. */
export type BrainRunView = BrainRun & { tokens: number; costEur: number };
/** `since`: the oldest run's `at`, null when there are none. */
export type BrainRunsView = { since: string | null; runs: BrainRunView[] };

/** The channel a brain job belongs to; `sync` is the wiki when it follows a refresh. */
export function channelOfJob(
  kind: BrainJobKind,
  afterRefresh: boolean,
): BrainRunChannel {
  switch (kind) {
    case 'capture':
      return 'files';
    case 'sync':
      return afterRefresh ? 'wiki' : 'files';
    case 'lessons':
    case 'ways':
      return 'sessions';
    case 'tidy':
    case 'lint':
      return 'tidy';
    case 'write':
      return 'longreads';
    case 'digest':
      return 'digest';
    case 'pictures':
      return 'pictures';
    case 'settle':
      return 'settle';
    case 'retract':
    case 'ontology':
    case 'relate':
    case 'link':
    case 'steps':
      return 'other';
    default: {
      // A new job kind is a compile error here until it is given a channel.
      const unknown: never = kind;
      return unknown;
    }
  }
}

export type DayMark = 'none' | 'nothing' | 'changed' | 'failed';

const MARK_RANK: Record<DayMark, number> = {
  none: 0,
  nothing: 1,
  changed: 2,
  failed: 3,
};

const markOf = (outcome: BrainRunOutcome): DayMark =>
  outcome === 'failed' || outcome === 'waited'
    ? 'failed'
    : outcome === 'changed'
      ? 'changed'
      : 'nothing';

/**
 * One mark per local day for a channel, oldest first, today last. A day shows its worst news:
 * failed (also waited) over changed over nothing (also stopped).
 */
export function dayStrip(
  runs: BrainRun[],
  channel: BrainRunChannel,
  now: Date,
  days = 14,
): DayMark[] {
  const marks: DayMark[] = Array.from({ length: days }, () => 'none');
  // Day starts are built from the calendar date, so daylight-saving days hold.
  const starts = marks.map((_, i) => dayStart(now, i - (days - 1)).getTime());
  const end = dayStart(now, 1).getTime();
  for (const run of runs) {
    if (run.channel !== channel) continue;
    const t = new Date(run.at).getTime();
    if (!Number.isFinite(t) || t < starts[0] || t >= end) continue;
    let i = starts.length - 1;
    while (starts[i] > t) i--;
    const mark = markOf(run.outcome);
    if (MARK_RANK[mark] > MARK_RANK[marks[i]]) marks[i] = mark;
  }
  return marks;
}

/** The runs of the last 7 local days, today included. */
export function weekRuns<T extends BrainRun>(runs: T[], now: Date): T[] {
  const start = dayStart(now, -6).getTime();
  const end = dayStart(now, 1).getTime();
  return runs.filter((r) => {
    const t = new Date(r.at).getTime();
    return t >= start && t < end;
  });
}

/** The runs' counts added up by key. */
export function sumCounts(runs: BrainRun[]): Record<string, number> {
  const total: Record<string, number> = {};
  for (const run of runs)
    for (const [key, n] of Object.entries(run.counts))
      total[key] = (total[key] ?? 0) + n;
  return total;
}

/** The newest run of a channel (by `at`, whatever the order); a run whose `at` does not parse is ignored. */
export function lastRun<T extends BrainRun>(
  runs: T[],
  channel: BrainRunChannel,
): T | null {
  let best: T | null = null;
  let bestAt = -Infinity;
  for (const run of runs) {
    if (run.channel !== channel) continue;
    const t = new Date(run.at).getTime();
    if (!Number.isFinite(t) || t <= bestAt) continue;
    best = run;
    bestAt = t;
  }
  return best;
}

/** How many local days the log covers: from `since`'s day to today, both counted; 0 without a date. */
export function recordedDays(since: string | null, now: Date): number {
  if (since === null) return 0;
  const t = new Date(since).getTime();
  if (!Number.isFinite(t)) return 0;
  // Day starts are built from the calendar date, so daylight-saving days hold.
  const span = dayStart(now).getTime() - dayStart(new Date(t)).getTime();
  return Math.max(0, Math.round(span / 86_400_000) + 1);
}
