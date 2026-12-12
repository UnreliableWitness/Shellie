import type { AgentTool, Interval } from '../../shared/time';
import type { Task } from '../../shared/types';
import { periodTime } from '../time/periodTime';
import { baselineKey } from '../time/timeHandlers';
import type { WorkItemTask } from './workItemsCsv';

type Deps = {
  /** The task's connection (its own, else its repo's); null without one. */
  connectionOf: (
    task: Task,
  ) => { id: string; organizationUrl: string; project: string } | null;
  active: (taskId: string) => Interval[];
  agent: (taskId: string) => Record<AgentTool, Interval[]>;
  /** The estimate kept for a work item (`baselineKey`), in hours; null without one. */
  baseline: (key: string) => number | null;
  fromMs: number;
  toMs: number;
  now: number;
};

/**
 * The tasks that still exist, as the Work items export needs them: where each belongs (as the ledger names it: the
 * organization's URL, the project, the work item's number), its time in the period, what it booked at Finish in
 * the period, and its work item's estimate as Shellie keeps it (no call to Azure DevOps). A task without a
 * connection is left out: it has no customer, and its cost is "Not linked to a task".
 *
 * Every task counts as billable: Shellie marks sessions not billable, never a whole task.
 */
export function workItemTasks(tasks: Task[], d: Deps): WorkItemTask[] {
  return tasks.flatMap((t): WorkItemTask[] => {
    const conn = d.connectionOf(t);
    if (!conn) return [];
    // As the ledger reads a work item's id (`attributionContext`): a safe whole number, else none.
    const n = Number(t.workItem?.id);
    const item = t.workItem && Number.isSafeInteger(n) ? t.workItem : null;
    const bookedAt = t.time ? Date.parse(t.time.bookedAt) : NaN;
    const hours = item ? d.baseline(baselineKey(conn.id, item.id)) : null;
    return [
      {
        taskId: t.id,
        organization: conn.organizationUrl,
        project: conn.project,
        workItemId: item ? n : null,
        workItemTitle: item?.title ?? null,
        workItemType: item?.type ?? null,
        billable: true,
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
        estimate: hours === null ? null : { hours, source: 'baseline' },
      },
    ];
  });
}
