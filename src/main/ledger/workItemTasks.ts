import type { AgentTool, Interval } from '../../shared/time';
import type { TrackerProvider } from '../../shared/trackers';
import type { Task } from '../../shared/types';
import { periodTime } from '../time/periodTime';
import { baselineKeyOf } from '../time/timeHandlers';
import { ledgerItem } from './attribute';
import type { WorkItemTask } from './workItemsCsv';

type Deps = {
  /** The task's connection (its own, else its repo's); null without one. */
  connectionOf: (task: Task) => {
    id: string;
    organizationUrl: string;
    project: string;
    provider: TrackerProvider;
  } | null;
  /** The name on GitHub of the task's home repository ('' without one): a GitHub task without an issue is costed to it. */
  repoName: (task: Task) => string;
  active: (taskId: string) => Interval[];
  agent: (taskId: string) => Record<AgentTool, Interval[]>;
  /** The estimate kept for a work item (`baselineKey`), in hours; null without one. */
  baseline: (key: string) => number | null;
  fromMs: number;
  toMs: number;
  now: number;
};

/** Whether the task is finished, and was in the period. */
export const finishedIn = (t: Task, fromMs: number, toMs: number): boolean => {
  const at = Date.parse(t.finishedAt ?? '');
  return t.status === 'done' && at >= fromMs && at < toMs;
};

/**
 * The tasks that still exist, as the Work items export needs them: where each belongs (as the ledger names it: the
 * organization's URL, the project, the work item's number), its time in the period, what it booked at Finish in
 * the period, and its work item's estimate as Shellie keeps it (no call to Azure DevOps). A task without a
 * connection is left out: it has no customer, and its cost is "Not linked to a task".
 */
export function workItemTasks(tasks: Task[], d: Deps): WorkItemTask[] {
  return tasks.flatMap((t): WorkItemTask[] => {
    const conn = d.connectionOf(t);
    if (!conn) return [];
    const work = ledgerItem(conn, t, d.repoName(t));
    const item = work.workItemId === null ? null : t.workItem;
    const key = item && baselineKeyOf(t, conn.id, conn.provider);
    const bookedAt = t.time ? Date.parse(t.time.bookedAt) : NaN;
    return [
      {
        taskId: t.id,
        ...work,
        workItemTitle: item?.title ?? null,
        workItemType: item?.type ?? null,
        time: periodTime(
          t,
          d.active(t.id),
          d.agent(t.id),
          d.fromMs,
          d.toMs,
          d.now,
        ),
        bookedSeconds:
          t.time && bookedAt >= d.fromMs && bookedAt < d.toMs
            ? t.time.bookedSeconds
            : null,
        estimateHours: key === null ? null : d.baseline(key),
        ...(t.invoice?.read &&
          t.invoice.text !== '' &&
          finishedIn(t, d.fromMs, d.toMs) && {
            invoice: { text: t.invoice.text, finishedAt: t.finishedAt! },
          }),
      },
    ];
  });
}
