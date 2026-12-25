import { priceBook } from '../pricing/priceBook';
import {
  periodRange,
  type HomePeriod,
  type HomeStats,
} from '../../shared/home';
import {
  AGENT_TOOLS,
  clip,
  totalMs,
  unionMs,
  type AgentTool,
  type Interval,
} from '../../shared/time';
import type { CostRecord } from '../../shared/ledger';
import type { Connection, Repo, Task } from '../../shared/types';
import { type UsageRecord, type UsageTool } from '../../shared/usage';
import { taskConnectionId } from '../../shared/workspaces';
import { itemKey } from '../../shared/itemKey';
import type { TrackerProvider } from '../../shared/trackers';
import { baselineKey } from '../time/timeHandlers';
import { repoNameOnGithub } from '../ledger/attribute';

type UsageSource = HomeStatsInput['usage'];

/** The one billable rule: a priced record in a session marked billable. */
function isBillableRecord(
  usage: UsageSource,
  taskId: string,
  r: UsageRecord,
): r is UsageRecord & { costUsd: number } {
  return r.costUsd !== null && usage.isBillable(taskId, r.sessionId);
}

/** Billable EUR per task id; tasks without billable usage are absent. */
export function billableEurByTask(
  usage: UsageSource,
  taskIds: string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of taskIds) {
    let eur = 0;
    let any = false;
    for (const r of usage.records(id)) {
      if (!isBillableRecord(usage, id, r)) continue;
      eur += r.costUsd * priceBook.usdToEur();
      any = true;
    }
    if (any) out[id] = eur;
  }
  return out;
}

export type HomeStatsInput = {
  period: HomePeriod;
  now: Date;
  tasks: Task[];
  repos: Pick<Repo, 'id' | 'connectionId'>[];
  usage: {
    records(taskId: string): UsageRecord[];
    isBillable(taskId: string, sessionId: string): boolean;
  };
  time: {
    activeIntervals(taskId: string): Interval[];
    agentIntervals(taskId: string): Record<AgentTool, Interval[]>;
    baseline(key: string): number | null;
  };
  /**
   * The cost ledger's records: when given, cost comes from it (as the report, the timesheet and the cost server
   * count it, each record at the euros it was priced at); else from the usage store.
   */
  ledger?: Iterable<CostRecord>;
  /** The connection of an organization and project: a task removed since still counts for its project. */
  connectionOf?: (organization: string, project: string) => string | null;
  /** The tracker of a connection; null for one that is gone (its tasks then have no baseline). */
  providerOf: (connectionId: string) => TrackerProvider | null;
};

/** A ledger record that counts as a task's billable cost. */
const taskCost = (
  r: CostRecord,
): r is CostRecord & {
  costEur: number;
  attribution: Extract<CostRecord['attribution'], { level: 'task' }>;
} => r.attribution.level === 'task' && r.billable && r.costEur !== null;

/**
 * Every task's cost per range, kept with the records it was added up from: each screen that shows a cost asks again
 * after a ledger pass, and one walk over the whole ledger answers them all. The ledger's store hands out other
 * records (`LedgerStore.values`) once one changed.
 */
const taskCosts = new WeakMap<
  Iterable<CostRecord>,
  Map<string, Map<string, number>>
>();

/** Each task's billable cost from the ledger, in `range` (ISO, `to` exclusive) when given; tasks without any are absent. */
export function ledgerEurByTask(
  records: Iterable<CostRecord>,
  taskIds: string[],
  range?: { from: string; to: string },
): Record<string, number> {
  let ranges = taskCosts.get(records);
  if (!ranges) taskCosts.set(records, (ranges = new Map()));
  const key = range ? `${range.from}/${range.to}` : '';
  let costs = ranges.get(key);
  if (!costs) {
    costs = new Map();
    for (const r of records) {
      if (!taskCost(r)) continue;
      if (range && (r.at < range.from || r.at >= range.to)) continue;
      const { taskId } = r.attribution;
      costs.set(taskId, (costs.get(taskId) ?? 0) + r.costEur);
    }
    ranges.set(key, costs);
  }
  const out: Record<string, number> = {};
  for (const id of taskIds) {
    const eur = costs.get(id);
    if (eur !== undefined) out[id] = eur;
  }
  return out;
}

/** One task's billable cost per tool from the ledger; null when the ledger has no billable record of the task. */
export function ledgerEurByTool(
  records: Iterable<CostRecord>,
  taskId: string,
): Record<UsageTool, number> | null {
  const out: Record<UsageTool, number> = {
    'claude-code': 0,
    'copilot-cli': 0,
    opencode: 0,
  };
  let any = false;
  for (const r of records) {
    if (!taskCost(r) || r.attribution.taskId !== taskId) continue;
    out[r.tool as UsageTool] += r.costEur;
    any = true;
  }
  return any ? out : null;
}

const bare = (url: string) => url.replace(/\/+$/, '');

/**
 * The connection a cost record's organization and project belong to, for a task removed since. Azure DevOps: the
 * connection of that organization and project. GitHub (organization `https://github.com/<owner>`, project the
 * repository's name): the owner's connection that links that repository, else the one named by its own project,
 * else the owner's only connection; null when it stays unclear.
 */
export function costConnectionOf(
  connections: Pick<
    Connection,
    'id' | 'organizationUrl' | 'project' | 'provider'
  >[],
  repos: Pick<Repo, 'connectionId' | 'name' | 'path'>[],
): (organization: string, project: string) => string | null {
  return (organization, project) => {
    const org = bare(organization);
    const exact = (c: (typeof connections)[number]) =>
      bare(c.organizationUrl) === org && c.project === project;
    const owners = connections.filter(
      (c) =>
        c.provider === 'github' &&
        bare(c.organizationUrl).toLowerCase() === org.toLowerCase(),
    );
    if (!owners.length) return connections.find(exact)?.id ?? null;
    const name = project.toLowerCase();
    const linking = owners.filter((c) =>
      repos.some(
        (r) =>
          r.connectionId === c.id && repoNameOnGithub(r).toLowerCase() === name,
      ),
    );
    if (linking.length === 1) return linking[0].id;
    const named = owners.filter(exact);
    if (named.length === 1) return named[0].id;
    return owners.length === 1 ? owners[0].id : null;
  };
}

/** The developer's own totals for this week or month, from local data only. */
export function homeStats(d: HomeStatsInput): HomeStats {
  const { from, to } = periodRange(d.period, d.now);
  const inPeriod = (iso: string | null) => {
    if (!iso) return false;
    const t = Date.parse(iso);
    return t >= from && t <= to;
  };
  const costByTool: Record<UsageTool, number> = {
    'claude-code': 0,
    'copilot-cli': 0,
    opencode: 0,
  };
  const byConnection = new Map<string | null, number>();
  const tasksByConnection = new Map<string | null, Set<string>>();
  const activeByTask: Record<string, number> = {};
  let activeMs = 0;
  let agentMs = 0;
  let booked = 0;
  let estimated = 0;
  let accuracyTasks = 0;
  let tasksFinished = 0;
  let prsOpened = 0;

  /** Billable cost on a connection; a bot's run (no task) adds to the cost and not to the tasks counted. */
  const add = (
    taskId: string | null,
    connectionId: string | null,
    tool: UsageTool,
    eur: number,
  ) => {
    costByTool[tool] += eur;
    byConnection.set(connectionId, (byConnection.get(connectionId) ?? 0) + eur);
    const counted = tasksByConnection.get(connectionId) ?? new Set();
    if (taskId !== null) counted.add(taskId);
    tasksByConnection.set(connectionId, counted);
  };
  // Each task's connection, worked out once for this call.
  const taskConnections = new Map(
    d.tasks.map((t) => [t.id, taskConnectionId(t, d.repos)]),
  );
  if (d.ledger) {
    const lo = new Date(from).toISOString();
    const hi = new Date(to).toISOString();
    // A finished-and-gone task's connection, once per organization and project.
    const orgConnections = new Map<string, string | null>();
    const connectionOf = (organization: string, project: string) => {
      const key = `${organization}\n${project}`;
      let id = orgConnections.get(key);
      if (id === undefined) {
        id = d.connectionOf?.(organization, project) ?? null;
        orgConnections.set(key, id);
      }
      return id;
    };
    for (const r of d.ledger) {
      if (r.at < lo || r.at >= hi) continue;
      const a = r.attribution;
      // A bot's run is billable AI cost on this computer too (owner, 2026-12-07), and so is a dream, on its
      // project (owner, 2026-12-12).
      if (
        (a.level === 'bot' || a.level === 'dream') &&
        r.billable &&
        r.costEur !== null
      ) {
        add(
          null,
          a.organization ? connectionOf(a.organization, a.project ?? '') : null,
          r.tool as UsageTool,
          r.costEur,
        );
        continue;
      }
      if (!taskCost(r)) continue;
      const taskId = r.attribution.taskId;
      add(
        taskId,
        taskConnections.has(taskId)
          ? taskConnections.get(taskId)!
          : connectionOf(r.attribution.organization, r.attribution.project),
        r.tool as UsageTool,
        r.costEur,
      );
    }
  }
  for (const task of d.tasks) {
    const connectionId = taskConnections.get(task.id) ?? null;
    for (const r of d.ledger ? [] : d.usage.records(task.id)) {
      if (!inPeriod(r.at) || !isBillableRecord(d.usage, task.id, r)) continue;
      add(task.id, connectionId, r.tool, r.costUsd * priceBook.usdToEur());
    }
    const taskMs = totalMs(clip(d.time.activeIntervals(task.id), from, to));
    activeMs += taskMs;
    if (taskMs > 0) activeByTask[task.id] = Math.round(taskMs / 1000);
    const agent = d.time.agentIntervals(task.id);
    agentMs += unionMs(...AGENT_TOOLS.map((t) => clip(agent[t], from, to)));

    if (task.status !== 'done' || !inPeriod(task.finishedAt)) continue;
    tasksFinished++;
    prsOpened +=
      (task.pullRequest ? 1 : 0) +
      task.extraWorkspaces.filter((w) => w.pullRequest).length;
    const provider = connectionId ? d.providerOf(connectionId) : null;
    const hours =
      connectionId && provider && task.workItem
        ? d.time.baseline(
            baselineKey(
              connectionId,
              itemKey(provider, task.workItem.project, task.workItem.id),
            ),
          )
        : null;
    if (task.time && hours !== null && hours > 0) {
      booked += task.time.bookedSeconds;
      estimated += hours * 3600;
      accuracyTasks++;
    }
  }

  return {
    period: d.period,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    costEur:
      costByTool['claude-code'] +
      costByTool['copilot-cli'] +
      costByTool.opencode,
    costByTool,
    costByConnection: [...byConnection.entries()]
      .map(([connectionId, costEur]) => ({
        connectionId,
        costEur,
        tasks: tasksByConnection.get(connectionId)?.size ?? 0,
      }))
      .sort((a, b) => b.costEur - a.costEur),
    activeSeconds: Math.round(activeMs / 1000),
    activeByTask,
    agentSeconds: Math.round(agentMs / 1000),
    accuracy: accuracyTasks > 0 ? booked / estimated : null,
    accuracyTasks,
    tasksFinished,
    prsOpened,
  };
}
