import type { Handlers } from '../../shared/ipc';
import {
  AGENT_TOOLS,
  type LocalItemTime,
  type WeekRow,
} from '../../shared/time';
import { itemKey } from '../../shared/itemKey';
import type { TrackerProvider } from '../../shared/trackers';
import type { Task } from '../../shared/types';
import type { AppSettings } from '../../shared/usage';
import type { ActivityTracker } from './ActivityTracker';
import type { TimeStore } from './TimeStore';
import { timeCsv } from './timeCsv';
import { weekBounds } from './weekTime';

type TimeChannels =
  | 'time:focus'
  | 'time:task'
  | 'time:sprint'
  | 'time:week'
  | 'time:exportCsv';

type TimeDeps = {
  time: TimeStore;
  tasks: () => Task[];
  task: (id: string) => Task;
  settings: () => AppSettings;
  /** The connection of the task's repo, null when the repo has none (or is gone). */
  connectionOf: (task: Task) => string | null;
  /** The tracker of a connection: what makes two items of it the same item (`itemKey`). */
  providerOf: (connectionId: string) => TrackerProvider | null;
  /** The name the Week page groups a task under: its Azure DevOps project, else its repo; null for neither. */
  projectOf: (task: Task) => string | null;
  tracker?: Pick<ActivityTracker, 'setTask'>;
  /** Billable AI cost per task and day of a week (`bounds`: the days' starts and the end, ms), from the ledger. */
  aiByTask?: (bounds: number[]) => Promise<Map<string, number[]>>;
  now?: () => number;
};

/** The baseline key of a work item: estimates are per connection, since ids repeat across organizations. `key` is its `itemKey`. */
export const baselineKey = (connectionId: string, key: string): string =>
  `${connectionId}:${key}`;

/** The baseline key of the task's work item; null without a connection, its tracker or an item. */
export const baselineKeyOf = (
  task: Pick<Task, 'workItem'>,
  connectionId: string | null,
  provider: TrackerProvider | null,
): string | null =>
  connectionId && provider && task.workItem
    ? baselineKey(
        connectionId,
        itemKey(provider, task.workItem.project, task.workItem.id),
      )
    : null;

export function createTimeHandlers(d: TimeDeps): Pick<Handlers, TimeChannels> {
  const now = d.now ?? Date.now;
  const summarize = (task: Task) =>
    d.time.summarize(task, d.settings().workHours, now());

  return {
    'time:focus': async (taskId) => {
      // Finished tasks never count (their Done page is a task page too); a reopened one counts again.
      const task =
        taskId === null ? undefined : d.tasks().find((t) => t.id === taskId);
      d.tracker?.setTask(task && task.status !== 'done' ? task.id : null);
    },
    'time:task': async (taskId) => {
      const task = d.task(taskId);
      const connectionId = d.connectionOf(task);
      const provider = connectionId ? d.providerOf(connectionId) : null;
      const key = baselineKeyOf(task, connectionId, provider);
      const hours = key === null ? null : d.time.baseline(key);
      return {
        ...summarize(task),
        estimate: hours === null ? null : { hours, source: 'baseline' },
      };
    },
    'time:exportCsv': async (taskId) => {
      const task = d.task(taskId);
      const s = summarize(task);
      return timeCsv([
        {
          task: task.branch,
          workItem: task.workItem?.id ?? '',
          booked: s.booking?.bookedSeconds ?? null,
          measured: s.activeSeconds,
          realistic: s.realisticSeconds,
          wallClock: s.wallClockSeconds,
          claude: s.agentSeconds['claude-code'],
          copilot: s.agentSeconds['copilot-cli'],
          opencode: s.agentSeconds.opencode,
          codex: s.agentSeconds.codex,
        },
      ]);
    },
    'time:sprint': async (connectionId) => {
      const out: Record<string, LocalItemTime> = {};
      const provider = d.providerOf(connectionId);
      if (!provider) return out;
      for (const task of d.tasks()) {
        if (!task.workItem || d.connectionOf(task) !== connectionId) continue;
        const id = itemKey(provider, task.workItem.project, task.workItem.id);
        const s = summarize(task);
        // Booked once finished; a reopened task adds what was measured since the reopen.
        const spent = !s.booking
          ? s.activeSeconds
          : task.status === 'done'
            ? s.booking.bookedSeconds
            : s.booking.bookedSeconds + s.measuredSinceReopenSeconds;
        const item = (out[id] ??= {
          spentSeconds: 0,
          measuredSeconds: 0,
          agentSeconds: 0,
          booked: false,
          baselineHours: d.time.baseline(baselineKey(connectionId, id)),
        });
        item.spentSeconds += spent;
        item.measuredSeconds += s.activeSeconds;
        item.agentSeconds += AGENT_TOOLS.reduce(
          (n, t) => n + s.agentSeconds[t],
          0,
        );
        item.booked ||= s.booking !== null;
      }
      return out;
    },
    'time:week': async (weekStart) => {
      const bounds = weekBounds(weekStart);
      const at = now();
      const rows: WeekRow[] = [];
      // Open and finished tasks alike: a timesheet wants every task worked on that week.
      const empty = () => bounds.slice(0, -1).map(() => 0);
      const ai = (await d.aiByTask?.(bounds)) ?? new Map<string, number[]>();
      for (const task of d.tasks()) {
        const perDay = d.time.weekSeconds(task, bounds, at);
        const totalSeconds = perDay.reduce((n, s) => n + s, 0);
        const booked = task.time ? Date.parse(task.time.bookedAt) : NaN;
        // The day of the week it was booked at Finish, when that was in this week.
        const bookedDay =
          task.status === 'done' &&
          booked >= bounds[0] &&
          booked < bounds[bounds.length - 1]
            ? bounds.findIndex((b, k) => booked >= b && booked < bounds[k + 1])
            : null;
        const aiPerDay = ai.get(task.id) ?? empty();
        // A timesheet wants every task worked on, booked or paid for in the week.
        if (
          totalSeconds === 0 &&
          bookedDay === null &&
          !aiPerDay.some((e) => e > 0)
        )
          continue;
        rows.push({
          taskId: task.id,
          title: task.workItem?.title ?? (task.name || task.branch),
          project: d.projectOf(task),
          connectionId: d.connectionOf(task),
          workItem: task.workItem
            ? { id: task.workItem.id, title: task.workItem.title }
            : null,
          perDay,
          done: task.status === 'done',
          bookedSeconds:
            task.status !== 'done'
              ? null
              : bookedDay !== null && task.time
                ? task.time.bookedSeconds
                : 0,
          bookedDay,
          aiPerDay,
          stretches: d.time.weekStretches(task, bounds, at),
          totalSeconds,
        });
      }
      rows.sort((a, b) => b.totalSeconds - a.totalSeconds);
      const dayTotals = bounds
        .slice(0, -1)
        .map((_, i) => rows.reduce((n, r) => n + r.perDay[i], 0));
      return {
        weekStart,
        rows,
        dayTotals,
        totalSeconds: dayTotals.reduce((n, s) => n + s, 0),
      };
    },
  };
}
