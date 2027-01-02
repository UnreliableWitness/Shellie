import type { CostReportQuery } from '../../shared/costReport';
import type { UnreadText } from '../../shared/invoiceText';
import type { CostRecord } from '../../shared/ledger';
import type { Task } from '../../shared/types';
import { countedTasks, noUse, seeUse } from '../ledger/taskTime';
import { finishedIn } from '../ledger/workItemTasks';

/**
 * The tasks that finished in the report's period and have no text in the Work items export yet: nobody read it, or
 * there is none. Not one without a text by choice, nor one from before there were texts. Oldest first. "Billable only"
 * leaves out what the export leaves out.
 */
export function unreadTexts(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  tasks: Task[],
  isAsked: (task: Task) => boolean,
  practised?: (r: CostRecord) => boolean,
): UnreadText[] {
  const [from, to] = [Date.parse(q.from), Date.parse(q.to)];
  const open = tasks.filter(
    (t) =>
      t.invoice &&
      !t.invoice.none &&
      !(t.invoice.read && t.invoice.text !== '') &&
      finishedIn(t, from, to) &&
      isAsked(t),
  );
  if (open.length === 0) return [];
  const use = noUse();
  // Of all time, as the export does for its texts.
  for (const r of records) seeUse(use, r, practised);
  return countedTasks(
    use,
    q,
    open.map((t) => ({ taskId: t.id, task: t })),
  )
    .toSorted((a, b) => a.task.finishedAt!.localeCompare(b.task.finishedAt!))
    .map(({ task: t }) => ({
      taskId: t.id,
      name: t.workItem?.title ?? (t.name || t.branch),
      hasText: t.invoice!.text !== '',
    }));
}
