import { jobReasonWords } from '../../../../shared/brainJobReason';
import {
  SOURCE_JOB_KINDS,
  type BrainJob,
  type BrainSourceRow,
} from '../../../../shared/brain';
import { captureInFlight, waitingSources } from '../waiting';

type WaitReason = {
  kind: 'queued' | 'running' | 'failed' | 'paused' | 'stopped' | 'none';
  text: string;
};

/** One line of Activity: a source with its newest job (or none), or a job without a source. */
export type ActivityRow = {
  key: string;
  group: 'running' | 'needs' | 'earlier';
  source: string | null;
  sourceRow: BrainSourceRow | null;
  job: BrainJob | null;
  reason: WaitReason | null;
};

const CAP: WaitReason = { kind: 'paused', text: 'paused: daily limit' };
const IN_FLIGHT = new Set<BrainJob['status']>(['queued', 'running', 'paused']);

/** Queued jobs (no start yet) count as newest, as Recent work showed them. */
const when = (j: BrainJob) =>
  j.startedAt ?? (j.status === 'queued' ? '9' : (j.endedAt ?? ''));
const newestFirst = (a: BrainJob, b: BrainJob) =>
  when(b).localeCompare(when(a));

/** What a job's status says on its row. */
function jobReason(job: BrainJob, queuePaused: 'cap' | null): WaitReason {
  switch (job.status) {
    case 'queued':
      if (job.waitsFor === 'budget')
        return { kind: 'queued', text: 'waits: monthly budget used up' };
      if (job.waitsFor === 'today')
        return {
          kind: 'queued',
          text: 'waits until tomorrow: today’s share of the monthly budget is used',
        };
      if (job.waitsFor === 'plan')
        return {
          kind: 'queued',
          text: 'waits: its agent has reached the limit of your plan',
        };
      if (job.waitsFor === 'limit')
        return {
          kind: 'queued',
          text: 'waits until tomorrow: the rest of today’s limit is yours',
        };
      return queuePaused === 'cap' ? CAP : { kind: 'queued', text: 'queued' };
    case 'running':
      return {
        kind: 'running',
        text: job.kind === 'capture' ? 'capturing…' : 'running…',
      };
    case 'paused':
      return CAP;
    case 'failed':
      // The plain reason, never the raw error (Activity shows that under Details).
      return { kind: 'failed', text: jobReasonWords(job).text };
    case 'stopped':
      return { kind: 'stopped', text: 'stopped' };
    default:
      return { kind: 'none', text: 'done' };
  }
}

/**
 * Activity's rows: one per source over its source jobs (its newest stands for it), one per job without a source.
 * Background jobs show only while running, once failed, or while a monthly budget or a plan's limit holds them. A source the Add badge counts (waiting, no capture in
 * flight) needs you and is never listed again under Earlier. Running first, then needs you, then earlier.
 */
export function activityRows(
  jobs: BrainJob[],
  sources: BrainSourceRow[],
  queuePaused: 'cap' | null,
  /** Answer sources a settle will read: not waiting for a capture. */
  exclude: string[] = [],
): ActivityRow[] {
  if (exclude.length) {
    const skip = new Set(exclude);
    sources = sources.filter((s) => !skip.has(s.path));
  }
  const shown = jobs
    .filter(
      (j) =>
        !j.background ||
        j.status === 'running' ||
        j.status === 'failed' ||
        // Nobody should wonder why it did not run.
        (j.status === 'queued' &&
          j.waitsFor !== undefined &&
          j.waitsFor !== 'limit'),
    )
    .sort(newestFirst);
  const bySource = new Map(sources.map((s) => [s.path, s]));
  const needs = new Set(
    waitingSources(sources)
      .filter((s) => !captureInFlight(s.path, jobs))
      .map((s) => s.path),
  );
  const rows: ActivityRow[] = [];
  const seen = new Set<string>();
  for (const j of shown) {
    const path = SOURCE_JOB_KINDS.has(j.kind) ? j.source : null;
    if (path) {
      if (seen.has(path)) continue;
      seen.add(path);
    }
    const waiting = path !== null && needs.has(path);
    // A waiting source shows its newest failed or stopped capture (Try again keeps that capture's model).
    const job = waiting
      ? (jobs.find(
          (x) =>
            x.kind === 'capture' &&
            x.source === path &&
            (x.status === 'failed' || x.status === 'stopped'),
        ) ?? null)
      : j;
    rows.push({
      key: job?.id ?? `source:${path}`,
      group: waiting
        ? 'needs'
        : IN_FLIGHT.has(j.status)
          ? 'running'
          : 'earlier',
      source: path,
      sourceRow: path ? (bySource.get(path) ?? null) : null,
      job,
      reason: job
        ? jobReason(job, queuePaused)
        : { kind: 'none', text: 'not captured yet' },
    });
  }
  for (const path of needs) {
    if (seen.has(path)) continue;
    rows.push({
      key: `source:${path}`,
      group: 'needs',
      source: path,
      sourceRow: bySource.get(path) ?? null,
      job: null,
      reason: { kind: 'none', text: 'not captured yet' },
    });
  }
  const rank = { running: 0, needs: 1, earlier: 2 };
  // A stable sort keeps newest first within each group.
  return rows.sort((a, b) => rank[a.group] - rank[b.group]);
}

/** The address in `Name <address>`, or the whole when it is an address; null for a name alone. */
function bareAddress(from: string): string | null {
  const inBrackets = /<([^<>]+)>\s*$/.exec(from)?.[1]?.trim();
  const addr = inBrackets ?? from.trim();
  return addr.includes('@') ? addr : null;
}

/**
 * What Activity calls a source of a mail: "Mail from <address> · <subject>" (never the sender's name), and for an
 * attachment the mail it came with. Nulls for a source that is neither.
 */
export function mailWords(
  row: BrainSourceRow,
  sources: BrainSourceRow[],
): { title: string | null; attachmentOf: string | null } {
  let title: string | null = null;
  if (row.type === 'mail' && (row.from || row.subject)) {
    const addr = row.from ? bareAddress(row.from) : null;
    const head = addr ? `Mail from ${addr}` : 'Mail';
    title = row.subject ? `${head} · ${row.subject}` : head;
  }
  let attachmentOf: string | null = null;
  if (row.attachedTo) {
    const subject = sources.find((s) => s.path === row.attachedTo)?.subject;
    attachmentOf = `Attachment of ${subject || 'a mail'}`;
  }
  return { title, attachmentOf };
}
