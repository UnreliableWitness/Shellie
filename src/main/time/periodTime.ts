import {
  AGENT_TOOLS,
  clip,
  mergeIntervals,
  periodsOf,
  totalMs,
  without,
  type AgentTool,
  type Interval,
  type PeriodTime,
} from '../../shared/time';
import type { Task } from '../../shared/types';

export type { PeriodTime };

const seconds = (ms: number) => Math.round(ms / 1000);

/**
 * A task's time between two instants: the person's active time in Shellie (inside the task's open periods, as the
 * task's own time counts it) and each tool's agent time. The two are never merged: an export that shows agent hours
 * beside person hours must not count an hour twice (the Week page's realistic time is the merged one).
 */
export function periodTime(
  task: Pick<Task, 'openPeriods' | 'createdAt' | 'finishedAt'>,
  active: Interval[],
  agent: Record<AgentTool, Interval[]>,
  fromMs: number,
  toMs: number,
  now: number,
): PeriodTime {
  const open = mergeIntervals(
    periodsOf(task, now).flatMap(([from, to]) => clip(active, from, to)),
  );
  const ofTool = (t: AgentTool) => clip(mergeIntervals(agent[t]), fromMs, toMs);
  const present = mergeIntervals(active);
  return {
    activeSeconds: seconds(totalMs(clip(open, fromMs, toMs))),
    agentSeconds: Object.fromEntries(
      AGENT_TOOLS.map((t) => [t, seconds(totalMs(ofTool(t)))]),
    ) as Record<AgentTool, number>,
    aloneSeconds: AGENT_TOOLS.reduce(
      (sum, t) => sum + seconds(totalMs(without(ofTool(t), present))),
      0,
    ),
  };
}
