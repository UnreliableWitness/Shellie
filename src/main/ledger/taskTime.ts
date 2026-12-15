import type { CostReportQuery } from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import { AGENT_TOOLS, type PeriodTime } from '../../shared/time';
import type { WorkItemTask } from './workItemsCsv';

export const noTime = (): PeriodTime => ({
  activeSeconds: 0,
  agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0 },
});

export const addTime = (to: PeriodTime, t: PeriodTime): void => {
  to.activeSeconds += t.activeSeconds;
  for (const tool of AGENT_TOOLS) to.agentSeconds[tool] += t.agentSeconds[tool];
};

/** Whether anyone, the person or an agent, worked in it. */
export const worked = (t: PeriodTime): boolean =>
  t.activeSeconds > 0 || AGENT_TOOLS.some((tool) => t.agentSeconds[tool] > 0);

/**
 * The tasks whose time a query counts, for the report and the Work items file alike. With "Billable only", a task
 * whose AI use in the period is all own work (every session marked not billable) is left out, so its hours leave
 * with its cost. Shellie marks sessions, never a whole task, so this is how a task is known to be own work; a task
 * with some billable use, or with no AI use at all, keeps its hours.
 */
export function countedTasks(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  tasks: WorkItemTask[],
): WorkItemTask[] {
  if (!q.billableOnly) return tasks;
  const used = new Set<string>();
  const usedBillable = new Set<string>();
  for (const r of records) {
    if (r.at < q.from || r.at >= q.to || r.attribution.level !== 'task')
      continue;
    used.add(r.attribution.taskId);
    if (r.billable) usedBillable.add(r.attribution.taskId);
  }
  return tasks.filter((t) => !used.has(t.taskId) || usedBillable.has(t.taskId));
}
