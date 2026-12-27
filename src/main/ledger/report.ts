import { dreamKey, type CostRecord } from '../../shared/ledger';
import {
  COST_KINDS,
  unattendedSeconds,
  type CostGroupBy,
  type CostKind,
  type CostKindTotal,
  type CostReport,
  type CostReportQuery,
  type CostReportRow,
  type RunSeconds,
} from '../../shared/costReport';
import { readyBot } from '../../shared/bots';
import { csvField } from '../../shared/csv';
import { agentTotalSeconds, type PeriodTime } from '../../shared/time';
import type { BuildOf } from '../budget/buildSessions';
import { addRuns, noRuns, runsOf, type RunWork } from './runHours';
import {
  addTime,
  countedTasks,
  didWork,
  noTime,
  noUse,
  seeUse,
} from './taskTime';
import type { WorkItemTask } from './workItemsCsv';

/**
 * Names the report shows for task, brain, bot and dream ids (a bot not named here shows its ready-made name or its
 * id, a dream its id alone; `dreams` is keyed by `dreamKey`), and what it asks about a record that the record leaves out: its session and its task
 * (`LedgerService.lookup`; absent: no session is known and a repo-level record is no task's).
 */
export type ReportNames = {
  tasks: Record<string, string>;
  brains: Record<string, string>;
  bots?: Record<string, string>;
  dreams?: Record<string, string>;
  sessionOf?: (recordId: string) => string | null;
  taskOf?: (recordId: string) => string | null;
  /** The build of a bot that a task's record was for; absent: none is known. */
  buildOf?: BuildOf;
  /** Whether it was made in the conversation of a build that costs nothing yet (`practisedRecords`); absent: never. */
  practised?: (r: CostRecord) => boolean;
};

const LEVELS: CostGroupBy[] = ['customer', 'project', 'workItem', 'task'];

/** An organization URL's name ("https://dev.azure.com/acme" → "acme"). */
export const customerName = (organization: string): string =>
  organization.replace(/\/+$/, '').split('/').pop() || organization;

/** The work item a record is on (a task's, or a bot's run on one), else null. */
const workItemOf = (a: CostRecord['attribution']) =>
  (a.level === 'task' || a.level === 'bot') && a.workItemId !== null
    ? { id: a.workItemId, title: a.workItemTitle }
    : null;

/**
 * What kind of work a record was. A task without a connection is stored at repo level: it is a person's work when
 * the ledger still knows its task (`names.taskOf`). A build runs in a task too, and is the bot's (owner, 2026-12-25).
 */
export function kindOf(r: CostRecord, names: ReportNames): CostKind {
  const a = r.attribution;
  if (names.buildOf?.(r)) return 'bot';
  if (a.level === 'task') return 'person';
  if (a.level === 'bot' || a.level === 'dream' || a.level === 'brain')
    return a.level;
  return a.level === 'repo' && (names.taskOf?.(r.id) ?? null) !== null
    ? 'person'
    : 'other';
}

export const isRunKind = (k: CostKind): k is 'bot' | 'dream' | 'brain' =>
  k === 'bot' || k === 'dream' || k === 'brain';

/** The bot's name as the report says it. */
const botName = (bot: string, names: ReportNames) =>
  names.bots?.[bot] ?? readyBot(bot)?.name ?? (bot || 'a bot');

const botRow = (bot: string, names: ReportNames) => ({
  key: `bot:${bot}`,
  label: `Bot: ${botName(bot, names)}`,
});

/** The bot or the dream of a record, for the requests CSV: the bot's name, the dream's id and name; '' for neither. */
function agentOf(r: CostRecord, names: ReportNames): string {
  const a = r.attribution;
  const build = names.buildOf?.(r);
  if (build) return botName(build.bot, names);
  if (a.level === 'bot') return a.bot === '' ? '' : botName(a.bot, names);
  if (a.level !== 'dream' || a.dreamId === undefined) return '';
  const name = names.dreams?.[dreamKey(a.repo, a.dreamId)];
  const id = a.repo === '' ? a.dreamId : `${a.repo} ${a.dreamId}`;
  return name ? `${id}: ${name}` : id;
}

/** A project's lines that are no work item: tasks without one, bot runs on pull requests and builds, dreams, a brain. */
type PlaceItem = number | 'none' | 'overhead' | 'dreams' | 'brain';

/**
 * Where a record belongs: its customer and project, its line in the project (a work item or one of the others)
 * and its row below that. The report's rows and the Work items file both follow this one rule, which is what
 * makes them add up to each other.
 */
export type Place = {
  /** The organization's URL. */
  organization: string;
  project: string;
  item: PlaceItem;
  /** The line's key within its project: a brain's is its own, so two brains of a project stay apart. */
  itemKey: string;
  /** The work item's title ('' when it has none), else the line's name. */
  title: string;
  /** The work item's type; '' for the other lines. */
  type: string;
  /** The row below the line: the task, the bot, the dream, the brain. `key` is unique within the line. */
  row: { key: string; label: string };
};

/** A task's place by its work item: a record's (the attribution) and a task's own (the Work items file) are the same. */
export const taskPlace = (t: {
  organization: string;
  project: string;
  workItemId: number | null;
  workItemTitle: string | null;
  workItemType: string | null;
}): Omit<Place, 'row'> => ({
  organization: t.organization,
  project: t.project,
  item: t.workItemId ?? 'none',
  itemKey: String(t.workItemId ?? 'none'),
  title: t.workItemId === null ? 'No work item' : (t.workItemTitle ?? ''),
  type: t.workItemId === null ? '' : (t.workItemType ?? ''),
});

/**
 * A record's place, or null for one not linked to a customer: none, repo, and a dream or a bot's run whose project
 * is not known (a bot not known either).
 */
export function placeOf(r: CostRecord, names: ReportNames): Place | null {
  const a = r.attribution;
  if (a.level === 'task') {
    // On its task's work item, beside the bot's runs on it.
    const build = names.buildOf?.(r);
    if (build) return { ...taskPlace(a), row: botRow(build.bot, names) };
    return {
      ...taskPlace(a),
      row: {
        key: a.taskId,
        // A task discarded or cancelled since: its work item's title says what it was.
        label:
          names.tasks[a.taskId] ??
          `${a.workItemTitle ?? 'A task'} (removed task)`,
      },
    };
  }
  if (a.level === 'bot' && a.organization !== '' && a.bot !== '') {
    // A bot's run counts on its work item, beside the tasks on it (bot cost is billable, owner 2026-12-07); a run
    // on a pull request or a build has no work item and counts as its project's (owner, 2026-12-12).
    const on =
      a.workItemId === null
        ? {
            item: 'overhead' as const,
            itemKey: 'bot-overhead',
            title: 'Pull requests and builds',
          }
        : { ...taskPlace({ ...a, workItemType: null }) };
    return {
      organization: a.organization,
      project: a.project,
      type: '',
      ...on,
      row: botRow(a.bot, names),
    };
  }
  if (a.level === 'dream' && a.organization !== undefined) {
    // A dream is its project's cost (owner, 2026-12-12): one line "Dreams" with a row per dream (see `dreamKey`).
    const name =
      a.dreamId === undefined
        ? undefined
        : names.dreams?.[dreamKey(a.repo, a.dreamId)];
    return {
      organization: a.organization,
      project: a.project ?? '',
      item: 'dreams',
      itemKey: 'dreams',
      title: 'Dreams',
      type: '',
      row:
        a.dreamId === undefined
          ? { key: 'dreams', label: 'Dreams' }
          : {
              key: `dream:${dreamKey(a.repo, a.dreamId)}`,
              label: `Dream ${a.dreamId}${a.repo === '' ? '' : ` (${a.repo})`}${name ? `: ${name}` : ''}`,
            },
    };
  }
  if (a.level === 'brain') {
    const label = `Brain: ${names.brains[a.brainId] ?? a.brainId}`;
    return {
      organization: a.organization,
      project: a.project,
      item: 'brain',
      itemKey: `brain:${a.brainId}`,
      title: label,
      type: '',
      row: { key: `brain:${a.brainId}`, label },
    };
  }
  return null;
}

/**
 * What a record counts as one of: a bot's run (the session of a billable request; a try or an ask is not billable),
 * a build with all its sessions,
 * or a dream (its customer, repo and id). Null for the other kinds, and when neither is known.
 */
export function countedOf(r: CostRecord, names: ReportNames): string | null {
  const a = r.attribution;
  const build = names.buildOf?.(r);
  if (build) return r.billable ? `build:${build.id}` : null;
  if (a.level === 'bot')
    return r.billable ? (names.sessionOf?.(r.id) ?? null) : null;
  return a.level === 'dream' && a.dreamId !== undefined
    ? `${a.organization ?? ''}\u0000${dreamKey(a.repo, a.dreamId)}`
    : null;
}

/** A place as the report's rows key and name it at each level. Each key holds its parents', so a level is unique at the top too. */
function pathOf(p: Place): Record<CostGroupBy, { key: string; label: string }> {
  const project = `${p.organization}\u0000${p.project}`;
  const workItem = `${project}\u0000${p.itemKey}`;
  return {
    customer: { key: p.organization, label: customerName(p.organization) },
    project: { key: project, label: p.project },
    workItem: {
      key: workItem,
      label:
        typeof p.item === 'number'
          ? [p.item, p.title].filter((x) => x !== '').join(' ')
          : p.title,
    },
    task: { key: `${workItem}\u0000${p.row.key}`, label: p.row.label },
  };
}

type Acc = CostReportRow & { taskSet: Set<string>; byKey: Map<string, Acc> };

const acc = (key: string, label: string): Acc => ({
  key,
  label,
  tasks: 0,
  requests: 0,
  costEur: 0,
  unpriced: 0,
  time: null,
  runs: null,
  children: [],
  taskSet: new Set(),
  byKey: new Map(),
});

export const round2 = (n: number) => Math.round(n * 100) / 100;

function finish(a: Acc): CostReportRow {
  const children = [...a.byKey.values()]
    .map(finish)
    .sort((x, y) => y.costEur - x.costEur || x.label.localeCompare(y.label));
  return {
    key: a.key,
    label: a.label,
    tasks: a.taskSet.size,
    requests: a.requests,
    costEur: round2(a.costEur),
    unpriced: a.unpriced,
    time: a.time,
    runs: a.runs,
    ...(a.bookedSeconds ? { bookedSeconds: a.bookedSeconds } : {}),
    children,
    ...(a.path ? { path: a.path } : {}),
  };
}

/** The records a query takes: in the period, and billable when it asks for billable only. */
const taken = (records: Iterable<CostRecord>, q: CostReportQuery) =>
  [...records].filter(
    (r) => r.at >= q.from && r.at < q.to && (!q.billableOnly || r.billable),
  );

/**
 * The invoicing report: the period's records grouped from `groupBy` down to the task (customer → project → work
 * item → task), ranked by cost; totals with the billable and own work apart, what has no price, and the cost of
 * records not linked to a customer.
 *
 * `tasks` are the tasks that still exist with their time in the period (`workItemTasks`): each row carries the time
 * of the tasks in it, never merged with cost or with each other's kind. A task that worked in the period without
 * an AI request gets a row at 0, so the hours add up to the Work items file's; the tasks counted are the same
 * (`countedTasks`).
 *
 * `work` is the time of the runs in the period (`runWork`): each counts where the cost of its session counts, by the
 * same rules.
 */
export function costReport(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  names: ReportNames,
  tasks: WorkItemTask[] = [],
  work: RunWork[] = [],
): CostReport {
  const top = new Map<string, Acc>();
  const levels = LEVELS.slice(LEVELS.indexOf(q.groupBy));
  let costEur = 0;
  let notLinkedEur = 0;
  let notLinkedRequests = 0;
  let notLinkedUnpriced = 0;
  let unpriced = 0;
  let requests = 0;
  // The period's records, billable or not, in one walk: the billable and own-work totals count both.
  let ownWorkEur = 0;
  let billableEur = 0;
  const models = new Set<string>();
  const kinds = new Map<
    CostKind,
    { costEur: number; requests: number; ids: Set<string> }
  >();
  const use = noUse();
  for (const r of records) {
    if (r.at < q.from || r.at >= q.to) continue;
    seeUse(use, r, names.practised);
    if (r.billable) billableEur += r.costEur ?? 0;
    else ownWorkEur += r.costEur ?? 0;
    if (q.billableOnly && !r.billable) continue;
    requests++;
    const cost = r.costEur ?? 0;
    costEur += cost;
    if (r.costEur === null) {
      unpriced++;
      models.add(r.model);
    }
    const kind = kindOf(r, names);
    let k = kinds.get(kind);
    if (!k) kinds.set(kind, (k = { costEur: 0, requests: 0, ids: new Set() }));
    k.costEur += cost;
    k.requests++;
    const counted = countedOf(r, names);
    if (counted !== null) k.ids.add(counted);
    const place = placeOf(r, names);
    if (!place) {
      notLinkedEur += cost;
      notLinkedRequests++;
      if (r.costEur === null) notLinkedUnpriced++;
      continue;
    }
    const path = pathOf(place);
    let map = top;
    for (const level of levels) {
      const { key, label } = path[level];
      let node = map.get(key);
      if (!node) {
        node = acc(key, label);
        map.set(key, node);
      }
      node.requests++;
      node.costEur += cost;
      if (r.costEur === null) node.unpriced++;
      if (r.attribution.level === 'task' && kind === 'person')
        node.taskSet.add(r.attribution.taskId);
      if (level === 'task')
        node.path = {
          customer: path.customer.label,
          project: path.project.label,
          workItem: path.workItem.label,
          task: path.task.label,
          kind,
        };
      map = node.byKey;
    }
  }
  let time: PeriodTime | null = null;
  for (const t of countedTasks(use, q, tasks)) {
    const path = pathOf({
      ...taskPlace(t),
      row: { key: t.taskId, label: names.tasks[t.taskId] ?? 'A task' },
    });
    // A task that did nothing in the period and has no request in it is not in the report.
    if (!didWork(t)) {
      let at: Acc | undefined;
      let map = top;
      for (const level of levels) {
        at = map.get(path[level].key);
        if (!at) break;
        map = at.byKey;
      }
      if (!at) continue;
    }
    addTime((time ??= noTime()), t.time);
    let map = top;
    for (const level of levels) {
      const { key, label } = path[level];
      let node = map.get(key);
      if (!node) {
        node = acc(key, label);
        map.set(key, node);
      }
      node.taskSet.add(t.taskId);
      addTime((node.time ??= noTime()), t.time);
      if (t.bookedSeconds)
        node.bookedSeconds = (node.bookedSeconds ?? 0) + t.bookedSeconds;
      if (level === 'task')
        node.path ??= {
          customer: path.customer.label,
          project: path.project.label,
          workItem: path.workItem.label,
          task: path.task.label,
          kind: 'person',
        };
      map = node.byKey;
    }
  }
  let runs: RunSeconds | null = null;
  let notLinkedRuns: RunSeconds | null = null;
  for (const w of work) {
    const { record: r } = w;
    const kind = kindOf(r, names);
    if ((q.billableOnly && !r.billable) || !isRunKind(kind)) continue;
    const own = runsOf(kind, w);
    addRuns((runs ??= noRuns()), own);
    const place = placeOf(r, names);
    if (!place) {
      addRuns((notLinkedRuns ??= noRuns()), own);
      continue;
    }
    const path = pathOf(place);
    let map = top;
    for (const level of levels) {
      const { key, label } = path[level];
      let node = map.get(key);
      if (!node) {
        node = acc(key, label);
        map.set(key, node);
      }
      addRuns((node.runs ??= noRuns()), own);
      if (level === 'task')
        node.path ??= {
          customer: path.customer.label,
          project: path.project.label,
          workItem: path.workItem.label,
          task: path.task.label,
          kind,
        };
      map = node.byKey;
    }
  }
  /** What the agents of a kind worked; null when that is not measured. */
  const secondsOf = (kind: CostKind): number | null =>
    kind === 'person'
      ? time && agentTotalSeconds(time)
      : isRunKind(kind) && runs && runs[kind] > 0
        ? runs[kind]
        : null;
  return {
    query: q,
    totals: {
      costEur: round2(costEur),
      billableEur: round2(billableEur),
      ownWorkEur: round2(ownWorkEur),
      requests,
      unpriced: { requests: unpriced, models: [...models].sort() },
      kinds: COST_KINDS.flatMap((kind): CostKindTotal[] => {
        const agentSeconds = secondsOf(kind);
        const k =
          kinds.get(kind) ??
          (agentSeconds
            ? { costEur: 0, requests: 0, ids: new Set<string>() }
            : null);
        return k
          ? [
              {
                kind,
                costEur: round2(k.costEur),
                requests: k.requests,
                agentSeconds,
                unattendedSeconds:
                  agentSeconds === null
                    ? null
                    : kind === 'person'
                      ? time!.aloneSeconds
                      : agentSeconds - (kind === 'brain' ? runs!.asked : 0),
                count: k.ids.size > 0 ? k.ids.size : null,
              },
            ]
          : [];
      }),
      notLinkedEur: round2(notLinkedEur),
      notLinkedRequests,
      notLinkedUnpriced,
      time,
      runs,
      notLinkedRuns,
    },
    rows: [...top.values()]
      .map(finish)
      .sort((x, y) => y.costEur - x.costEur || x.label.localeCompare(y.label)),
  };
}

export const line = (vs: (string | number | null)[]) =>
  vs.map(csvField).join(',');

/** The agents whose hours come right after the person's. A later agent goes to `END_COLUMNS`, so no column moves. */
const FIRST_TOOLS = ['claude-code', 'copilot-cli', 'opencode'] as const;
/** A line's hour cells in the CSV files: the person's and each agent's, never added; empty when not measured. */
export const hourCells = (t: PeriodTime | null): string[] =>
  t
    ? [t.activeSeconds, ...FIRST_TOOLS.map((tool) => t.agentSeconds[tool])].map(
        (s) => (s / 3600).toFixed(2),
      )
    : FIRST_TOOLS.map(() => '').concat('');

/** What came later, at the very end of a file: a sheet from before it keeps its columns. A new one goes last. */
export const END_COLUMNS = [
  'bot hours',
  'dream hours',
  'brain hours',
  'unattended hours',
  'Codex hours',
];
export const endCells = (
  t: PeriodTime | null,
  r: RunSeconds | null,
): string[] =>
  [
    ...(r ? [r.bot, r.dream, r.brain] : [null, null, null]),
    unattendedSeconds(t, r),
    t?.agentSeconds.codex ?? null,
  ].map((s) => (s === null ? '' : (s / 3600).toFixed(2)));

/** The hour cells' column names, in `FIRST_TOOLS` order. */
export const HOUR_COLUMNS = [
  'person hours',
  'Claude Code hours',
  'Copilot CLI hours',
  'OpenCode est. hours',
];

/**
 * The summary CSV: a line per task (the report's leaves) with its customer, project and work item, and at the end
 * its person and agent hours.
 */
export function reportCsv(rep: CostReport): string {
  const out = [
    line([
      'customer',
      'project',
      'work item',
      'task',
      'requests',
      'cost EUR',
      'not priced',
      'kind',
      ...HOUR_COLUMNS,
      ...END_COLUMNS,
    ]),
  ];
  const walk = (row: CostReportRow) => {
    if (row.path)
      out.push(
        line([
          row.path.customer,
          row.path.project,
          row.path.workItem,
          row.path.task,
          row.requests,
          row.costEur.toFixed(2),
          row.unpriced,
          row.path.kind,
          ...hourCells(row.time),
          ...endCells(row.time, row.runs),
        ]),
      );
    for (const c of row.children) walk(c);
  };
  for (const row of rep.rows) walk(row);
  // So the file adds up to the page: what no task holds, and the total.
  const t = rep.totals;
  out.push(
    line([
      'Not linked to a task',
      '',
      '',
      '',
      t.notLinkedRequests,
      t.notLinkedEur.toFixed(2),
      t.notLinkedUnpriced,
      '',
      ...hourCells(null),
      ...endCells(null, t.notLinkedRuns),
    ]),
  );
  out.push(
    line([
      'Total',
      '',
      '',
      '',
      t.requests,
      t.costEur.toFixed(2),
      t.unpriced.requests,
      '',
      ...hourCells(t.time),
      ...endCells(t.time, t.runs),
    ]),
  );
  return out.join('\n');
}

/** Every request the query takes, a line each, oldest first. */
export function requestsCsv(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  names: ReportNames,
): string {
  const out = [
    line([
      'date',
      'customer',
      'project',
      'work item',
      'title',
      'task',
      'tool',
      'model',
      'input tokens',
      'output tokens',
      'cache read tokens',
      'cache write tokens',
      'rate',
      'cost EUR',
      'billable',
      'kind',
      'bot or dream',
      'session',
      'developer',
    ]),
  ];
  for (const r of taken(records, q).sort((a, b) => a.at.localeCompare(b.at))) {
    const a = r.attribution;
    const place = placeOf(r, names);
    const p = place ? pathOf(place) : null;
    out.push(
      line([
        r.at,
        p?.customer.label ?? '',
        p?.project.label ?? '',
        workItemOf(a)?.id ?? '',
        workItemOf(a)?.title ?? '',
        p?.task.label ?? '',
        r.tool,
        r.model,
        r.inputTokens,
        r.outputTokens,
        r.cacheReadTokens,
        r.cacheWrite5mTokens + r.cacheWrite1hTokens,
        r.rateId ?? '',
        r.costEur === null ? '' : r.costEur.toFixed(4),
        r.billable ? 'yes' : 'no',
        kindOf(r, names),
        agentOf(r, names),
        names.sessionOf?.(r.id) ?? '',
        r.developer ?? '',
      ]),
    );
  }
  return out.join('\n');
}
