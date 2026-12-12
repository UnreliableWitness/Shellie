import {
  COST_KINDS,
  type CostKind,
  type CostReportQuery,
} from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import { AGENT_TOOLS } from '../../shared/time';
import type { PeriodTime } from '../time/periodTime';
import {
  customerName,
  kindOf,
  line,
  round2,
  taken,
  type ReportNames,
} from './report';

/** A task that still exists, with its time in the report's period, for the Work items export. */
export type WorkItemTask = {
  taskId: string;
  /** The organization's URL, as the ledger's attribution has it. */
  organization: string;
  project: string;
  workItemId: number | null;
  workItemTitle: string | null;
  workItemType: string | null;
  billable: boolean;
  time: PeriodTime;
  /** Booked at Finish inside the period; null when not booked in it. */
  bookedSeconds: number | null;
  estimate: { hours: number; source: string } | null;
};

const HEAD = [
  'customer',
  'project',
  'work item',
  'title',
  'type',
  'person hours',
  'Claude Code hours',
  'Copilot CLI hours',
  'OpenCode est. hours',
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
];

/** A project's lines that are no work item, in the order they follow its work items. */
const SPECIAL = ['none', 'overhead', 'dreams', 'brain'] as const;
type Special = (typeof SPECIAL)[number];

type Line = {
  organization: string;
  project: string;
  /** A work item's number, or which of the project's other lines this is. */
  item: number | Special;
  title: string;
  type: string;
  /** By kind; `other` is only ever on the "Not linked" line. The five add up to `total`. */
  cost: Record<CostKind, number>;
  total: number;
  requests: number;
  runs: Set<string>;
  tasks: Set<string>;
  /** Null until a task that still exists is on the line: time is only known for those. */
  time: PeriodTime | null;
  bookedSeconds: number | null;
  estimate: { hours: number; source: string } | null;
};

const noTime = (): PeriodTime => ({
  activeSeconds: 0,
  agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0 },
});
const addTime = (to: PeriodTime, t: PeriodTime) => {
  to.activeSeconds += t.activeSeconds;
  for (const tool of AGENT_TOOLS) to.agentSeconds[tool] += t.agentSeconds[tool];
};
const hours = (seconds: number) => (seconds / 3600).toFixed(2);

/** Where a record is in the file: its project and line, or null for one not linked (the same records as the report's). */
function placeOf(
  r: CostRecord,
  names: ReportNames,
): Pick<Line, 'organization' | 'project' | 'item' | 'title' | 'type'> | null {
  const a = r.attribution;
  if (a.level === 'task')
    return {
      organization: a.organization,
      project: a.project,
      item: a.workItemId ?? 'none',
      title: a.workItemId === null ? 'No work item' : (a.workItemTitle ?? ''),
      type: a.workItemId === null ? '' : (a.workItemType ?? ''),
    };
  if (a.level === 'bot' && a.organization !== '' && a.bot !== '')
    return {
      organization: a.organization,
      project: a.project,
      item: a.workItemId ?? 'overhead',
      title:
        a.workItemId === null
          ? 'Pull requests and builds'
          : (a.workItemTitle ?? ''),
      type: '',
    };
  if (a.level === 'dream' && a.organization !== undefined)
    return {
      organization: a.organization,
      project: a.project ?? '',
      item: 'dreams',
      title: 'Dreams',
      type: '',
    };
  if (a.level === 'brain')
    return {
      organization: a.organization,
      project: a.project,
      item: 'brain',
      title: `Brain: ${names.brains[a.brainId] ?? a.brainId}`,
      type: '',
    };
  return null;
}

const emptyLine = (
  p: Pick<Line, 'organization' | 'project' | 'item' | 'title' | 'type'>,
): Line => ({
  ...p,
  cost: { person: 0, bot: 0, dream: 0, brain: 0, other: 0 },
  total: 0,
  requests: 0,
  runs: new Set(),
  tasks: new Set(),
  time: null,
  bookedSeconds: null,
  estimate: null,
});

/** A line's cells after its first five (the names). */
const figures = (
  l: Omit<Line, 'organization' | 'project' | 'item' | 'title' | 'type'>,
) => [
  ...(l.time
    ? [
        hours(l.time.activeSeconds),
        hours(l.time.agentSeconds['claude-code']),
        hours(l.time.agentSeconds['copilot-cli']),
        hours(l.time.agentSeconds.opencode),
      ]
    : ['', '', '', '']),
  l.bookedSeconds === null ? '' : hours(l.bookedSeconds),
  l.estimate ? String(l.estimate.hours) : '',
  l.estimate?.source ?? '',
  // Rounded as the report rounds, so a half cent lands the same way in the file and on the page.
  ...COST_KINDS.map((k) => round2(l.cost[k]).toFixed(2)),
  round2(l.total).toFixed(2),
  l.requests,
  l.runs.size,
  l.tasks.size,
];

/**
 * The Work items CSV: for the report's period and filters, a line per work item with the person's time, each
 * agent's time, what was booked, the estimate, and the AI cost by kind; then the project's lines that are no work
 * item (tasks without one, bot runs on pull requests and builds, dreams, the brain), "Not linked to a task" and
 * "Total", so the cost adds up to the page. Shellie calculates no invoice: this is what a business calculates from.
 *
 * Time is only known for tasks that still exist (`tasks`): a line without one has empty time cells. A work item
 * with time or a booking in the period and no AI request still gets a line. "Billable only" leaves out a task
 * marked not billable with its time, as it leaves out not-billable cost.
 */
export function workItemsCsv(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  names: ReportNames,
  tasks: WorkItemTask[],
): string {
  const lines = new Map<string, Line>();
  const keyOf = (p: Pick<Line, 'organization' | 'project' | 'item'>) =>
    `${p.organization}\u0000${p.project}\u0000${p.item}`;
  const lineOf = (
    p: Pick<Line, 'organization' | 'project' | 'item' | 'title' | 'type'>,
  ) => {
    const key = keyOf(p);
    let l = lines.get(key);
    if (!l) lines.set(key, (l = emptyLine(p)));
    // A title or type the first record lacked.
    if (l.title === '' && p.title !== '') l.title = p.title;
    if (l.type === '' && p.type !== '') l.type = p.type;
    return l;
  };
  const notLinked = emptyLine({
    organization: '',
    project: '',
    item: 'none',
    title: '',
    type: '',
  });
  // A task whose AI use in the period is all own work (every session marked not billable): with "Billable only"
  // its hours leave the file with its cost. Shellie marks sessions, never a whole task, so this is how a task is
  // known to be own work; a task with some billable use keeps all its hours.
  const used = new Set<string>();
  const usedBillable = new Set<string>();
  for (const r of records) {
    if (r.at < q.from || r.at >= q.to || r.attribution.level !== 'task')
      continue;
    used.add(r.attribution.taskId);
    if (r.billable) usedBillable.add(r.attribution.taskId);
  }
  const ownWork = (taskId: string) =>
    used.has(taskId) && !usedBillable.has(taskId);
  for (const r of taken(records, q)) {
    const place = placeOf(r, names);
    const l = place ? lineOf(place) : notLinked;
    const cost = r.costEur ?? 0;
    const kind = kindOf(r, names);
    l.cost[kind] += cost;
    l.total += cost;
    l.requests++;
    const a = r.attribution;
    if (a.level === 'task' && place) l.tasks.add(a.taskId);
    if (a.level === 'bot' && r.billable) {
      const session = names.sessionOf?.(r.id) ?? null;
      if (session !== null) l.runs.add(session);
    }
  }
  for (const t of tasks) {
    if (q.billableOnly && (!t.billable || ownWork(t.taskId))) continue;
    const place = {
      organization: t.organization,
      project: t.project,
      item: t.workItemId ?? ('none' as const),
      title: t.workItemId === null ? 'No work item' : (t.workItemTitle ?? ''),
      type: t.workItemId === null ? '' : (t.workItemType ?? ''),
    };
    const worked =
      t.time.activeSeconds > 0 ||
      AGENT_TOOLS.some((tool) => t.time.agentSeconds[tool] > 0);
    // A task that did nothing in the period is not on the line: not counted, and it makes no time known.
    if (
      !worked &&
      t.bookedSeconds === null &&
      !lines.get(keyOf(place))?.tasks.has(t.taskId)
    )
      continue;
    const l = lineOf(place);
    l.tasks.add(t.taskId);
    addTime((l.time ??= noTime()), t.time);
    if (t.bookedSeconds !== null)
      l.bookedSeconds = (l.bookedSeconds ?? 0) + t.bookedSeconds;
    l.estimate ??= t.estimate;
  }
  const rank = (item: Line['item']) =>
    typeof item === 'number' ? -1 : SPECIAL.indexOf(item);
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
  const total = emptyLine(notLinked);
  for (const l of [...sorted, notLinked]) {
    for (const k of COST_KINDS) total.cost[k] += l.cost[k];
    total.total += l.total;
    total.requests += l.requests;
    for (const s of l.runs) total.runs.add(s);
    for (const t of l.tasks) total.tasks.add(t);
    if (l.time) addTime((total.time ??= noTime()), l.time);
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
      ]),
    ),
    line(['Not linked to a task', '', '', '', '', ...figures(notLinked)]),
    line(['Total', '', '', '', '', ...figures(total)]),
  ].join('\n');
}
