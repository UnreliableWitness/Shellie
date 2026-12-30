import type { Handlers } from '../../shared/ipc';
import { type Brain, projectBrainOf } from '../../shared/brain';
import { botItemKey } from '../../shared/botTracker';
import type { CostReportQuery } from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import type { LineView } from '../../shared/line';
import type { Connection, Repo, Task } from '../../shared/types';
import { installPart, workKey } from '../../shared/ways';
import { taskConnectionId } from '../../shared/workspaces';
import { readUse } from '../brain/ways/store';
import { costReport, type ReportNames } from '../ledger/report';
import type { runWork } from '../ledger/runHours';
import type { WorkItemTask } from '../ledger/workItemsCsv';
import type { ConnectionStore } from '../services/ConnectionStore';
import type { Tracker } from '../trackers/Tracker';
import { buildLine, tookKey, type LineHere, type LineRead } from './line';
import { LINE_KEEP_MS, readLine } from './readLine';

type LineDeps = {
  connections: Pick<ConnectionStore, 'find'>;
  repos: () => Repo[];
  tasks: () => Task[];
  brains: () => Brain[];
  installId?: string;
  tracker: (connectionId: string) => Tracker;
  /** What the project's bots did here; absent: nothing. */
  lineBots?: (
    connectionId: string,
  ) => Promise<Pick<LineHere, 'builds' | 'runs' | 'triage'>>;
  ledger: () => Promise<Iterable<CostRecord> | null>;
  reportNames: () => ReportNames;
  costTasks: (q: CostReportQuery) => WorkItemTask[];
  costRuns: (q: CostReportQuery) => Promise<ReturnType<typeof runWork>>;
  now: () => number;
};

export function createLineHandlers(d: LineDeps): Pick<Handlers, 'line:get'> {
  /** What the tracker said of each project's line and the line's figures, kept `LINE_KEEP_MS`. */
  const lineReads = new Map<
    string,
    {
      read: LineRead;
      triage: boolean;
      /** The project's tasks and its builds' pull counts the figures were worked out for. */
      key: string;
      took: LineHere['took'];
      changes: Map<string, number>;
    }
  >();
  /** A read under way, by project: Home and the Overview may ask at once. */
  const linesRunning = new Map<string, Promise<LineView>>();
  const lineOf = async (
    connectionId: string,
    fresh: boolean,
  ): Promise<LineView> => {
    const c = d.connections.find(connectionId);
    if (!c) throw new Error('This project is no longer connected.');
    const github = c.provider === 'github';
    const bots = (await d.lineBots?.(c.id)) ?? {
      builds: [],
      runs: [],
      triage: false,
    };
    const repos = d.repos();
    const tasks = d.tasks().filter((t) => taskConnectionId(t, repos) === c.id);
    const key = JSON.stringify([
      tasks.map((t) => t.id),
      bots.builds.map((b) => [b.taskId, b.pulls.length]),
    ]);
    let kept = lineReads.get(c.id);
    const old =
      !kept ||
      fresh ||
      kept.triage !== bots.triage ||
      d.now() - Date.parse(kept.read.readAt) >= LINE_KEEP_MS;
    if (!kept || old || kept.key !== key) {
      const read =
        kept && !old
          ? kept.read
          : await readLine(d.tracker(c.id), {
              place: c.project,
              github,
              triage: bots.triage,
              now: d.now(),
            });
      kept = {
        read,
        triage: bots.triage,
        key,
        ...(await lineFigures(c, tasks, bots.builds)),
      };
      lineReads.set(c.id, kept);
    }
    const { read, took, changes } = kept;
    return buildLine(read, {
      github,
      place: c.project,
      tasks,
      ...bots,
      took,
      changes,
      urlOf: (id, repo) => {
        try {
          return d.tracker(c.id).items.link(botItemKey(c.project, repo, id));
        } catch {
          return null;
        }
      },
    });
  };
  /**
   * The cost of each of a project's items, whenever spent, and the changes each build was asked for: the line's
   * figures, kept with its tracker read since the report walks the whole ledger.
   */
  const lineFigures = async (
    c: Connection,
    tasks: Task[],
    builds: LineHere['builds'],
  ) => {
    // All that was ever spent on an item, whenever: its own figure, not a period's.
    const q: CostReportQuery = {
      from: new Date(0).toISOString(),
      to: new Date(d.now() + 60_000).toISOString(),
      groupBy: 'project',
      billableOnly: false,
    };
    const rep = costReport(
      (await d.ledger()) ?? [],
      q,
      d.reportNames(),
      d.costTasks(q),
      await d.costRuns(q),
    );
    const took: LineHere['took'] = new Map();
    for (const p of rep.rows)
      for (const row of p.children) {
        const [organization, project, id] = row.key.split('\u0000');
        if (organization === c.organizationUrl && /^\d+$/.test(id))
          took.set(tookKey(project, Number(id)), row);
      }
    const home = projectBrainOf(d.brains(), c.id, c.project);
    const changes = new Map<string, number>();
    const install = d.installId;
    if (home && install)
      await Promise.all(
        builds.map(async (b) => {
          const task = tasks.find((t) => t.id === b.taskId);
          if (!task || b.pulls.length === 0) return;
          const use = await readUse(
            home.path,
            workKey(task),
            installPart(install),
          ).catch(() => null);
          if (typeof use?.rounds === 'number') changes.set(task.id, use.rounds);
        }),
      );
    return { took, changes };
  };

  return {
    'line:get': async (connectionId, fresh) => {
      if (fresh === true) return lineOf(connectionId, true);
      const running = linesRunning.get(connectionId);
      if (running) return running;
      const line = lineOf(connectionId, false).finally(() =>
        linesRunning.delete(connectionId),
      );
      linesRunning.set(connectionId, line);
      return line;
    },
  };
}
