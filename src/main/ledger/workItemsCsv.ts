import {
  COST_KINDS,
  type CostKind,
  type CostReportQuery,
  type RunSeconds,
} from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import type { PeriodTime } from '../../shared/time';
import {
  countedOf,
  customerName,
  HOUR_COLUMNS,
  hourCells,
  isRunKind,
  kindOf,
  line,
  placeOf,
  round2,
  END_COLUMNS,
  endCells,
  taskPlace,
  type Place,
  type ReportNames,
} from './report';
import { addRuns, noRuns, runsOf, type RunWork } from './runHours';
import {
  addTime,
  countedTasks,
  didWork,
  noTime,
  noUse,
  seeUse,
} from './taskTime';

/** A task that still exists, with its time in the report's period, for the Work items export. */
export type WorkItemTask = {
  taskId: string;
  /** The organization's URL, as the ledger's attribution has it. */
  organization: string;
  project: string;
  workItemId: number | null;
  workItemTitle: string | null;
  workItemType: string | null;
  time: PeriodTime;
  /** Booked at Finish inside the period; null when not booked in it. */
  bookedSeconds: number | null;
  /** The work item's estimate as Shellie keeps it (the baseline), in hours; null without one. */
  estimateHours: number | null;
  /** What the customer reads about it: only of a task that finished in the period, once a person read it. */
  invoice?: { text: string; finishedAt: string };
};

const HEAD = [
  'customer',
  'project',
  'work item',
  'title',
  'type',
  ...HOUR_COLUMNS,
  'booked hours',
  'estimate hours',
  'estimate source',
  'cost EUR people',
  'cost EUR bots',
  'cost EUR dreams',
  'cost EUR brain',
  'cost EUR other',
  'cost EUR total',
  'requests',
  'bot runs',
  'tasks',
  ...END_COLUMNS,
  'invoice text',
];

/** A project's lines that are no work item, in the order they follow its work items. */
const AFTER_ITEMS = ['none', 'overhead', 'dreams', 'brain'];

/** A line of the file: a project's work item or one of its other lines. */
type Line = Omit<Place, 'row'> &
  Figures & { texts: NonNullable<WorkItemTask['invoice']>[] };
type Figures = {
  /** By kind; `other` is only ever on the "Not linked" line. The line's total is their sum. */
  cost: Record<CostKind, number>;
  requests: number;
  runs: Set<string>;
  tasks: Set<string>;
  /** Null until a task that still exists is on the line: time is only known for those. */
  time: PeriodTime | null;
  /** Null until a run is on the line. */
  runTime: RunSeconds | null;
  bookedSeconds: number | null;
  estimateHours: number | null;
};

const hours = (seconds: number) => (seconds / 3600).toFixed(2);

const noFigures = (): Figures => ({
  cost: { person: 0, bot: 0, dream: 0, brain: 0, other: 0 },
  requests: 0,
  runs: new Set(),
  tasks: new Set(),
  time: null,
  runTime: null,
  bookedSeconds: null,
  estimateHours: null,
});

/** A line's cells after its first five (the names). */
const figures = (l: Figures) => [
  ...hourCells(l.time),
  l.bookedSeconds === null ? '' : hours(l.bookedSeconds),
  l.estimateHours === null ? '' : String(l.estimateHours),
  l.estimateHours === null ? '' : 'baseline',
  // Rounded as the report rounds, so a half cent lands the same way in the file and on the page.
  ...COST_KINDS.map((k) => round2(l.cost[k]).toFixed(2)),
  round2(COST_KINDS.reduce((sum, k) => sum + l.cost[k], 0)).toFixed(2),
  l.requests,
  l.runs.size,
  l.tasks.size,
  ...endCells(l.time, l.runTime),
];

/** The texts of a line's tasks, oldest first; the same one once. */
const textOf = (l: Line): string =>
  [
    ...new Set(
      l.texts
        .toSorted((a, b) => a.finishedAt.localeCompare(b.finishedAt))
        .map((t) => t.text),
    ),
  ].join(' ');

/**
 * The Work items CSV: for the report's period and filters, a line per work item with the person's time, each
 * agent's time, what was booked, the estimate, and the AI cost by kind; then the project's lines that are no work
 * item (tasks without one, bot runs on pull requests and builds, dreams, the brain), "Not linked to a task" and
 * "Total", so the cost adds up to the page. Shellie calculates no invoice: this is what a business calculates from.
 *
 * The hours of the runs (`work`, see `runWork`) stand in columns of their own at the end.
 *
 * The last column is what the customer reads about the work, from the tasks that finished in the period.
 *
 * A task's time is only known while it still exists (`tasks`): a line without one has empty time cells. A work item
 * with time or a booking in the period and no AI request still gets a line. "Billable only" leaves out a task
 * marked not billable with its time, as it leaves out not-billable cost.
 */
export function workItemsCsv(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  names: ReportNames,
  tasks: WorkItemTask[],
  work: RunWork[] = [],
): string {
  const lines = new Map<string, Line>();
  const keyOf = (p: Omit<Place, 'row'>) =>
    `${p.organization}\u0000${p.project}\u0000${p.itemKey}`;
  const lineOf = (place: Omit<Place, 'row'>) => {
    const key = keyOf(place);
    let l = lines.get(key);
    if (!l) {
      const { organization, project, item, itemKey, title, type } = place;
      l = {
        organization,
        project,
        item,
        itemKey,
        title,
        type,
        ...noFigures(),
        texts: [],
      };
      lines.set(key, l);
    }
    // A title or type the first record lacked.
    if (l.title === '') l.title = place.title;
    if (l.type === '') l.type = place.type;
    return l;
  };
  const notLinked = noFigures();
  // One walk: the app's ledger can be walked once. Every record of the period says which tasks used AI.
  const use = noUse();
  // Of all time, for the texts: a task of own work may finish a month after the last time it used AI.
  const everUse = noUse();
  for (const r of records) {
    seeUse(everUse, r, names.practised);
    if (r.at < q.from || r.at >= q.to) continue;
    seeUse(use, r, names.practised);
    if (q.billableOnly && !r.billable) continue;
    const place = placeOf(r, names);
    const l = place ? lineOf(place) : notLinked;
    const kind = kindOf(r, names);
    l.cost[kind] += r.costEur ?? 0;
    l.requests++;
    if (r.attribution.level === 'task' && kind === 'person' && place)
      l.tasks.add(r.attribution.taskId);
    if (kind === 'bot') {
      const run = countedOf(r, names);
      if (run !== null) l.runs.add(run);
    }
  }
  for (const t of countedTasks(use, q, tasks)) {
    const place = taskPlace(t);
    // A task that did nothing in the period is not on the line: not counted, and it makes no time known.
    if (!didWork(t) && !lines.get(keyOf(place))?.tasks.has(t.taskId)) continue;
    const l = lineOf(place);
    l.tasks.add(t.taskId);
    addTime((l.time ??= noTime()), t.time);
    if (t.bookedSeconds !== null)
      l.bookedSeconds = (l.bookedSeconds ?? 0) + t.bookedSeconds;
    l.estimateHours ??= t.estimateHours;
  }
  for (const w of work) {
    const { record: r } = w;
    const kind = kindOf(r, names);
    if ((q.billableOnly && !r.billable) || !isRunKind(kind)) continue;
    const place = placeOf(r, names);
    const l = place ? lineOf(place) : notLinked;
    addRuns((l.runTime ??= noRuns()), runsOf(kind, w));
  }
  // Also of a task that only finished in the period, which the figures leave out. A line that is there stays as it is.
  for (const t of countedTasks(everUse, q, tasks)) {
    if (!t.invoice) continue;
    const place = taskPlace(t);
    (lines.get(keyOf(place)) ?? lineOf(place)).texts.push(t.invoice);
  }
  const rank = (item: Line['item']) =>
    typeof item === 'number' ? -1 : AFTER_ITEMS.indexOf(item);
  const sorted = [...lines.values()].sort(
    (x, y) =>
      customerName(x.organization).localeCompare(
        customerName(y.organization),
      ) ||
      x.project.localeCompare(y.project) ||
      rank(x.item) - rank(y.item) ||
      (typeof x.item === 'number' && typeof y.item === 'number'
        ? x.item - y.item
        : 0) ||
      x.title.localeCompare(y.title),
  );
  const total = noFigures();
  for (const l of [...sorted, notLinked]) {
    for (const k of COST_KINDS) total.cost[k] += l.cost[k];
    total.requests += l.requests;
    for (const s of l.runs) total.runs.add(s);
    for (const t of l.tasks) total.tasks.add(t);
    if (l.time) addTime((total.time ??= noTime()), l.time);
    if (l.runTime) addRuns((total.runTime ??= noRuns()), l.runTime);
    if (l.bookedSeconds !== null)
      total.bookedSeconds = (total.bookedSeconds ?? 0) + l.bookedSeconds;
  }
  return [
    line(HEAD),
    ...sorted.map((l) =>
      line([
        customerName(l.organization),
        l.project,
        typeof l.item === 'number' ? l.item : '',
        l.title,
        l.type,
        ...figures(l),
        textOf(l),
      ]),
    ),
    line(['Not linked to a task', '', '', '', '', ...figures(notLinked), '']),
    line(['Total', '', '', '', '', ...figures(total), '']),
  ].join('\n');
}
