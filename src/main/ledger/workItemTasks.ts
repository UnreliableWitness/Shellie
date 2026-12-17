import type { AgentTool, Interval } from '../../shared/time';
import { itemKey } from '../../shared/itemKey';
import type { TrackerProvider } from '../../shared/trackers';
import type { Task } from '../../shared/types';
import { periodTime } from '../time/periodTime';
import { baselineKey } from '../time/timeHandlers';
import { costProject, workItemNumber } from './attribute';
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
    const workItemId = workItemNumber(t.workItem?.id);
    const item = workItemId === null ? null : t.workItem;
    const bookedAt = t.time ? Date.parse(t.time.bookedAt) : NaN;
    return [
      {
        taskId: t.id,
        organization: conn.organizationUrl,
        project: costProject(conn, t.workItem, d.repoName(t)),
        workItemId,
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
        estimateHours: item
          ? d.baseline(
              baselineKey(
                conn.id,
                itemKey(conn.provider, item.project, item.id),
              ),
            )
          : null,
      },
    ];
  });
}
