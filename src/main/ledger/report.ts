import { dreamKey, type CostRecord } from '../../shared/ledger';
import {
  COST_KINDS,
  type CostGroupBy,
  type CostKind,
  type CostKindTotal,
  type CostReport,
  type CostReportQuery,
  type CostReportRow,
} from '../../shared/costReport';
import { readyBot } from '../../shared/bots';
import { csvField } from '../../shared/csv';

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
 * the ledger still knows its task (`names.taskOf`).
 */
export function kindOf(r: CostRecord, names: ReportNames): CostKind {
  const a = r.attribution;
  if (a.level === 'task') return 'person';
  if (a.level === 'bot' || a.level === 'dream' || a.level === 'brain')
    return a.level;
  return a.level === 'repo' && (names.taskOf?.(r.id) ?? null) !== null
    ? 'person'
    : 'other';
}

/** The bot's name as the report says it. */
const botName = (bot: string, names: ReportNames) =>
  names.bots?.[bot] ?? readyBot(bot)?.name ?? (bot || 'a bot');

/** The bot or the dream of a record, for the requests CSV: the bot's name, the dream's id and name; '' for neither. */
function agentOf(r: CostRecord, names: ReportNames): string {
  const a = r.attribution;
  if (a.level === 'bot') return a.bot === '' ? '' : botName(a.bot, names);
  if (a.level !== 'dream' || a.dreamId === undefined) return '';
  const name = names.dreams?.[dreamKey(a.repo, a.dreamId)];
  const id = a.repo === '' ? a.dreamId : `${a.repo} ${a.dreamId}`;
  return name ? `${id}: ${name}` : id;
}

/**
 * A record's place at each level, or null for one not linked to a customer: none, repo, and a dream or a bot's run
 * whose project is not known (a bot not known either).
 */
function pathOf(
  r: CostRecord,
  names: ReportNames,
): Record<CostGroupBy, { key: string; label: string }> | null {
  const a = r.attribution;
  if (a.level === 'task') {
    const item =
      a.workItemId === null
        ? { key: 'none', label: 'No work item' }
        : {
            key: String(a.workItemId),
            label: [a.workItemId, a.workItemTitle]
              .filter((x) => x !== null)
              .join(' '),
          };
    return {
      customer: { key: a.organization, label: customerName(a.organization) },
      project: { key: `${a.organization}\u0000${a.project}`, label: a.project },
      workItem: {
        key: `${a.organization}\u0000${a.project}\u0000${item.key}`,
        label: item.label,
      },
      task: {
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
    const label = `Bot: ${botName(a.bot, names)}`;
    const workItem =
      a.workItemId === null
        ? {
            key: `${a.organization}\u0000${a.project}\u0000bot-overhead`,
            label: 'Pull requests and builds',
          }
        : {
            key: `${a.organization}\u0000${a.project}\u0000${a.workItemId}`,
            label: [a.workItemId, a.workItemTitle]
              .filter((x) => x !== null)
              .join(' '),
          };
    return {
      customer: { key: a.organization, label: customerName(a.organization) },
      project: { key: `${a.organization}\u0000${a.project}`, label: a.project },
      workItem,
      // With its work item's key: grouped by task, a bot's rows of two customers or two work items stay apart.
      task: { key: `${workItem.key}\u0000bot:${a.bot}`, label },
    };
  }
  if (a.level === 'dream' && a.organization !== undefined) {
    // A dream is its project's cost (owner, 2026-12-12): one row "Dreams" with a row per dream below it.
    const name =
      a.dreamId === undefined
        ? undefined
        : names.dreams?.[dreamKey(a.repo, a.dreamId)];
    const where = `${a.organization}\u0000${a.project}\u0000`;
    return {
      customer: { key: a.organization, label: customerName(a.organization) },
      project: {
        key: `${a.organization}\u0000${a.project}`,
        label: a.project ?? '',
      },
      workItem: {
        key: `${a.organization}\u0000${a.project}\u0000dreams`,
        label: 'Dreams',
      },
      // Keyed with the project (grouped by task, two customers' dreams stay apart) and the repo (see `dreamKey`).
      task:
        a.dreamId === undefined
          ? { key: `${where}dreams`, label: 'Dreams' }
          : {
              key: `${where}dream:${dreamKey(a.repo, a.dreamId)}`,
              label: `Dream ${a.dreamId}${a.repo === '' ? '' : ` (${a.repo})`}${name ? `: ${name}` : ''}`,
            },
    };
  }
  if (a.level === 'brain') {
    const label = `Brain: ${names.brains[a.brainId] ?? a.brainId}`;
    return {
      customer: { key: a.organization, label: customerName(a.organization) },
      project: { key: `${a.organization}\u0000${a.project}`, label: a.project },
      workItem: { key: `brain:${a.brainId}`, label },
      task: { key: `brain:${a.brainId}`, label },
    };
  }
  return null;
}

type Acc = CostReportRow & { taskSet: Set<string>; byKey: Map<string, Acc> };

const acc = (key: string, label: string): Acc => ({
  key,
  label,
  tasks: 0,
  requests: 0,
  costEur: 0,
  unpriced: 0,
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
    children,
    ...(a.path ? { path: a.path } : {}),
  };
}

/** The records a query takes: in the period, and billable when it asks for billable only. */
export const taken = (records: Iterable<CostRecord>, q: CostReportQuery) =>
  [...records].filter(
    (r) => r.at >= q.from && r.at < q.to && (!q.billableOnly || r.billable),
  );

/**
 * The invoicing report: the period's records grouped from `groupBy` down to the task (customer → project → work
 * item → task), ranked by cost; totals with the billable and own work apart, what has no price, and the cost of
 * records not linked to a customer.
 */
export function costReport(
  records: Iterable<CostRecord>,
  q: CostReportQuery,
  names: ReportNames,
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
  for (const r of records) {
    if (r.at < q.from || r.at >= q.to) continue;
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
    const a = r.attribution;
    // A run is a session of billable bot requests (a try or an ask is not billable); a dream is known by its id.
    const counted =
      a.level === 'bot' && r.billable
        ? (names.sessionOf?.(r.id) ?? null)
        : a.level === 'dream' && a.dreamId !== undefined
          ? `${a.organization ?? ''}\u0000${dreamKey(a.repo, a.dreamId)}`
          : null;
    if (counted !== null) k.ids.add(counted);
    const path = pathOf(r, names);
    if (!path) {
      notLinkedEur += cost;
      notLinkedRequests++;
      if (r.costEur === null) notLinkedUnpriced++;
      continue;
    }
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
      if (r.attribution.level === 'task')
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
  return {
    query: q,
    totals: {
      costEur: round2(costEur),
      billableEur: round2(billableEur),
      ownWorkEur: round2(ownWorkEur),
      requests,
      unpriced: { requests: unpriced, models: [...models].sort() },
      kinds: COST_KINDS.flatMap((kind): CostKindTotal[] => {
        const k = kinds.get(kind);
        return k
          ? [
              {
                kind,
                costEur: round2(k.costEur),
                requests: k.requests,
                count: k.ids.size > 0 ? k.ids.size : null,
              },
            ]
          : [];
      }),
      notLinkedEur: round2(notLinkedEur),
      notLinkedRequests,
      notLinkedUnpriced,
    },
    rows: [...top.values()]
      .map(finish)
      .sort((x, y) => y.costEur - x.costEur || x.label.localeCompare(y.label)),
  };
}

export const line = (vs: (string | number | null)[]) =>
  vs.map(csvField).join(',');

/** The summary CSV: a line per task (the report's leaves) with its customer, project and work item. */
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
    const p = pathOf(r, names);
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
