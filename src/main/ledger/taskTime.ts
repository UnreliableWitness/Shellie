import type { CostReportQuery } from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import { perTool } from '../../shared/agentTools';
import { AGENT_TOOLS, type PeriodTime } from '../../shared/time';
import type { WorkItemTask } from './workItemsCsv';

export const noTime = (): PeriodTime => ({
  activeSeconds: 0,
  agentSeconds: perTool(() => 0),
  aloneSeconds: 0,
});

export const addTime = (to: PeriodTime, t: PeriodTime): void => {
  to.activeSeconds += t.activeSeconds;
  to.aloneSeconds += t.aloneSeconds;
  for (const tool of AGENT_TOOLS) to.agentSeconds[tool] += t.agentSeconds[tool];
};

/** Whether anyone, the person or an agent, worked in it. */
export const worked = (t: PeriodTime): boolean =>
  t.activeSeconds > 0 || AGENT_TOOLS.some((tool) => t.agentSeconds[tool] > 0);

/** Whether a task did anything in the period: someone worked in it, or it booked time (booked time needs no work). */
export const didWork = (t: WorkItemTask): boolean =>
  worked(t.time) || t.bookedSeconds !== null;

/** Which tasks used AI in a period, and which of them had billable use: gathered while the ledger is walked. */
type TaskUse = { used: Set<string>; billable: Set<string> };

export const noUse = (): TaskUse => ({ used: new Set(), billable: new Set() });

/**
 * Notes a record of the period (billable or not) on its task. `practised`: what a build used that costs nothing yet
 * does not make its task own work, so the hours of a person who worked there count at once (owner, 2026-12-27).
 */
export const seeUse = (
  use: TaskUse,
  r: CostRecord,
  practised?: (r: CostRecord) => boolean,
): void => {
  if (r.attribution.level !== 'task') return;
  if (!r.billable && practised?.(r)) return;
  use.used.add(r.attribution.taskId);
  if (r.billable) use.billable.add(r.attribution.taskId);
};

/**
 * The tasks whose time a query counts, for the report and the Work items file alike. With "Billable only", a task
 * whose AI use in the period is all own work (every session marked not billable) is left out, so its hours leave
 * with its cost. Shellie marks sessions, never a whole task, so this is how a task is known to be own work; a task
 * with some billable use, or with no AI use at all, keeps its hours. So does one whose only use that is not billable is
 * in the conversation of a build that costs nothing yet (`seeUse`).
 *
 * `use` comes from the caller's own walk over the ledger (`seeUse` on every record of the period): the app hands
 * the ledger over as records that can be walked once, so nothing here walks it again.
 */
export function countedTasks<T extends { taskId: string }>(
  use: TaskUse,
  q: CostReportQuery,
  tasks: T[],
): T[] {
  return q.billableOnly
    ? tasks.filter((t) => !use.used.has(t.taskId) || use.billable.has(t.taskId))
    : tasks;
}
