import { EventEmitter } from 'node:events';
import { z } from 'zod';
import {
  AGENT_TOOLS,
  clip,
  mergeIntervals,
  periodsOf,
  totalMs,
  unionMs,
  workingMs,
  type AgentTool,
  type Interval,
  type TaskTime,
  type WeekStretch,
  type WorkHours,
} from '../../shared/time';
import type { Task } from '../../shared/types';
import { JsonFileStore } from '../usage/JsonFileStore';
import type { ClaudeActive } from '../usage/otlp';
import { secondsPerDay, stretchesPerDay } from './weekTime';

const IntervalSchema = z.tuple([z.number(), z.number()]);
/**
 * Hours per agent. An agent of a newer Shellie is kept as it is, and counted again by the version that knows it: one
 * unknown name must not make the whole file count as damaged, and a company invoices from these hours.
 */
const AgentHoursSchema = z.record(
  z.string(),
  z.array(IntervalSchema),
) as unknown as z.ZodType<Partial<Record<AgentTool, [number, number][]>>>;

const TimeFileSchema = z.object({
  version: z.literal(1),
  active: z.record(z.string(), z.array(IntervalSchema)),
  agent: z.record(z.string(), AgentHoursSchema),
  claudeLast: z.record(z.string(), z.number()),
  baselines: z.record(
    z.string(),
    z.object({ hours: z.number(), recordedAt: z.string() }),
  ),
});
type TimeFile = z.infer<typeof TimeFileSchema>;

const empty = (): TimeFile => ({
  version: 1,
  active: {},
  agent: {},
  claudeLast: {},
  baselines: {},
});

/**
 * For an update every few seconds of all time ever measured: the list of a task's intervals is replaced whole, so only
 * what is changed in place is copied.
 */
const copyOf = (v: TimeFile): TimeFile => ({
  ...v,
  active: { ...v.active },
  agent: Object.fromEntries(
    Object.entries(v.agent).map(([task, byTool]) => [task, { ...byTool }]),
  ),
  claudeLast: { ...v.claudeLast },
  baselines: { ...v.baselines },
});

/** Measured active and agent intervals per task, and estimate baselines, in one JSON file. */
export class TimeStore extends EventEmitter<{ changed: [taskId: string] }> {
  private readonly store: JsonFileStore<TimeFile>;

  constructor(file: string) {
    super();
    this.store = new JsonFileStore(file, TimeFileSchema, empty, 0, copyOf);
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  async addActive(taskId: string, iv: Interval): Promise<void> {
    await this.store.update((v) => {
      v.active[taskId] = mergeIntervals([...(v.active[taskId] ?? []), iv]);
    });
    this.emit('changed', taskId);
  }

  async addAgent(
    taskId: string,
    tool: AgentTool,
    ivs: Interval[],
  ): Promise<void> {
    // One bad moment would refuse the whole write.
    const good = ivs.filter((iv) => iv.every(Number.isFinite));
    if (good.length === 0) return;
    await this.store.update((v) => addAgentTo(v, taskId, tool, good));
    this.emit('changed', taskId);
  }

  /** The points of one message of Claude Code, in its order: a cumulative counter is counted from the one before it. */
  async addClaudeActive(points: ClaudeActive[]): Promise<void> {
    // A delta of zero adds nothing: leave the file and listeners alone.
    const told = points.filter(
      (p) => Number.isFinite(p.endMs) && (p.cumulative || p.value > 0),
    );
    if (told.length === 0) return;
    const grown = new Set<string>();
    await this.store.update((v) => {
      for (const p of told) {
        let seconds = p.value;
        if (p.cumulative) {
          // A new session's counter starts at 0; a drop is a counter reset.
          const prev = v.claudeLast[p.sessionId] ?? 0;
          v.claudeLast[p.sessionId] = p.value;
          if (p.value >= prev) seconds = p.value - prev;
        }
        if (seconds <= 0) continue;
        addAgentTo(v, p.taskId, 'claude-code', [
          [p.endMs - Math.round(seconds * 1000), p.endMs],
        ]);
        grown.add(p.taskId);
      }
    });
    // A cumulative counter must still be recorded (it is the next diff's base), but only added time is a change.
    for (const taskId of grown) this.emit('changed', taskId);
  }

  /** Resolves once every write started so far is on disk and in memory. */
  settled(): Promise<void> {
    return this.store.settled();
  }

  async recordBaseline(key: string, hours: number): Promise<void> {
    if (this.store.value.baselines[key]) return;
    await this.store.update((v) => {
      v.baselines[key] ??= { hours, recordedAt: new Date().toISOString() };
    });
  }

  baseline(key: string): number | null {
    return this.store.value.baselines[key]?.hours ?? null;
  }

  activeIntervals(taskId: string): Interval[] {
    return (this.store.value.active[taskId] ?? []).map(([s, e]) => [s, e]);
  }

  agentIntervals(taskId: string): Record<AgentTool, Interval[]> {
    const a = this.store.value.agent[taskId] ?? {};
    return Object.fromEntries(
      AGENT_TOOLS.map((t) => [t, (a[t] ?? []).map(([s, e]) => [s, e])]),
    ) as Record<AgentTool, Interval[]>;
  }

  /** Realistic seconds per day between `bounds` (see `weekBounds`). */
  weekSeconds(task: Task, bounds: number[], now: number): number[] {
    const agent = this.agentIntervals(task.id);
    return secondsPerDay(
      task,
      this.activeIntervals(task.id),
      AGENT_TOOLS.map((t) => agent[t]),
      bounds,
      now,
    );
  }

  /** The task's stretches of work per day between `bounds` (see `stretchesPerDay`). */
  weekStretches(task: Task, bounds: number[], now: number): WeekStretch[][] {
    const agent = this.agentIntervals(task.id);
    return stretchesPerDay(
      task,
      this.activeIntervals(task.id),
      AGENT_TOOLS.map((t) => agent[t]),
      bounds,
      now,
    );
  }

  summarize(
    task: Task,
    hours: WorkHours,
    now: number,
  ): Omit<TaskTime, 'estimate'> {
    const periods = periodsOf(task, now);
    // Finished tasks never count: active time flushed after a finish (or before a reopen) is cut off.
    const active = mergeIntervals(
      periods.flatMap(([from, to]) =>
        clip(this.activeIntervals(task.id), from, to),
      ),
    );
    const agent = this.agentIntervals(task.id);
    const lastStart = periods.length ? periods[periods.length - 1][0] : 0;
    const sec = (ms: number) => Math.round(ms / 1000);
    return {
      taskId: task.id,
      activeSeconds: sec(totalMs(active)),
      agentSeconds: Object.fromEntries(
        AGENT_TOOLS.map((t) => [t, sec(totalMs(agent[t]))]),
      ) as Record<AgentTool, number>,
      realisticSeconds: sec(
        unionMs(active, ...AGENT_TOOLS.map((t) => agent[t])),
      ),
      wallClockSeconds: sec(workingMs(periods, hours)),
      measuredSinceReopenSeconds: sec(
        totalMs(clip(active, lastStart, Infinity)),
      ),
      booking: task.time,
    };
  }
}

function addAgentTo(
  v: TimeFile,
  taskId: string,
  tool: AgentTool,
  ivs: Interval[],
): void {
  const byTool = (v.agent[taskId] ??= {});
  byTool[tool] = mergeIntervals([...(byTool[tool] ?? []), ...ivs]);
}
