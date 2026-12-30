import { z } from 'zod';
import { AGENT_TOOLS, TOOL_NAME, type AgentTool } from './agentTools';
import type { Task } from './types';

export { AGENT_TOOLS, type AgentTool } from './agentTools';

/** A task's own time in a period: the person's, and each agent's. The two are never merged. */
export type PeriodTime = {
  activeSeconds: number;
  agentSeconds: Record<AgentTool, number>;
  /** The part of the agents' seconds in which the person was not active in the task. */
  aloneSeconds: number;
};

/** The agents' seconds added together: two agents working at once count twice. */
export const agentTotalSeconds = (t: PeriodTime): number =>
  AGENT_TOOLS.reduce((sum, tool) => sum + t.agentSeconds[tool], 0);

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day as 'YYYY-MM-DD'. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The start of `d`'s local day, `shift` days on; built from the calendar date, so daylight-saving days hold. */
export const dayStart = (d: Date, shift = 0): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift);

/** The start of the Monday of `d`'s week, local. */
export const weekStart = (d: Date): Date =>
  dayStart(d, -((d.getDay() + 6) % 7));

/** A local date as "4 Nov": a `YYYY-MM-DD` day (local), an ISO moment, epoch ms or a Date; a string that is no date as it is. */
export const shortDate = (when: string | number | Date): string => {
  const day =
    typeof when === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(when) : null;
  const d = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(when);
  return Number.isNaN(d.getTime())
    ? String(when)
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** A local time of day as "14:05", 24-hour whatever the locale. */
export const hhmm = (when: string | number | Date): string => {
  const d = new Date(when);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** A moment as short as it stays clear: "11:05" today, "Tuesday 11:05" in the six days before, else "9 Dec". */
export function momentWords(iso: string, now: Date): string {
  const t = new Date(iso);
  if (dayKey(t) === dayKey(now)) return hhmm(t);
  return t < now && t >= dayStart(now, -6)
    ? `${t.toLocaleDateString('en-GB', { weekday: 'long' })} ${hhmm(t)}`
    : shortDate(t);
}

/** [startMs, endMs] as epoch milliseconds. */
export type Interval = [startMs: number, endMs: number];

/** The time pages' tool names: OpenCode's time is estimated from its session activity. */
export const TOOL_LABEL: Record<AgentTool, string> = {
  ...TOOL_NAME,
  opencode: 'OpenCode est.',
};

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Minutes since midnight of an `HH:MM` time. */
export const minutesOf = (t: string): number =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** Local working hours; days: 0 = Sunday … 6 = Saturday. */
export const WorkHoursSchema = z
  .object({
    start: clockTime,
    end: clockTime,
    days: z.array(z.number().int().min(0).max(6)),
  })
  .refine((w) => minutesOf(w.end) > minutesOf(w.start), {
    message: 'end must be after start',
    path: ['end'],
  });
export type WorkHours = z.infer<typeof WorkHoursSchema>;

const AgentSecondsSchema = z.object({
  'claude-code': z.number(),
  'copilot-cli': z.number(),
  opencode: z.number(),
  // Absent on what was booked before Codex.
  codex: z.number().default(0),
});

/** What was booked when the task was finished, kept for the time report. */
export const TimeBookingSchema = z.object({
  bookedSeconds: z.number(),
  measuredSeconds: z.number(),
  realisticSeconds: z.number(),
  wallClockSeconds: z.number(),
  agentSeconds: AgentSecondsSchema,
  bookedAt: z.string(),
});
export type TimeBooking = z.infer<typeof TimeBookingSchema>;

export type TaskTime = {
  taskId: string;
  activeSeconds: number;
  agentSeconds: Record<AgentTool, number>;
  realisticSeconds: number;
  wallClockSeconds: number;
  measuredSinceReopenSeconds: number;
  booking: TimeBooking | null;
  estimate: { hours: number; source: 'original' | 'baseline' | 'live' } | null;
};

/**
 * A task's measured time, the one number Usage and Finish both show: you in Shellie, you + agents (the agents' own
 * work counts even when you were away), and the part the agents did alone.
 */
export function measuredTime(
  t: Pick<TaskTime, 'activeSeconds' | 'realisticSeconds'>,
): { you: number; both: number; alone: number } {
  const you = t.activeSeconds;
  const both = Math.max(you, t.realisticSeconds);
  return { you, both, alone: both - you };
}

/** Local time of one work item, summed over its tasks on one connection (Sprint page). */
export type LocalItemTime = {
  /** Booked seconds of finished tasks, measured active seconds of open ones (a reopened task adds what was measured since). */
  spentSeconds: number;
  measuredSeconds: number;
  agentSeconds: number;
  /** True when any of the tasks has a booking. */
  booked: boolean;
  baselineHours: number | null;
};

/** A stretch of work on a task within one day: when it began (epoch ms) and the seconds worked in it. */
export type WeekStretch = { start: number; seconds: number };

/** One task's realistic time in a week (Week page), Monday first. */
export type WeekRow = {
  taskId: string;
  title: string;
  /** The Azure DevOps project of the task, else its repo's name; null for neither. */
  project: string | null;
  workItem: { id: string; title: string } | null;
  perDay: number[];
  /** The connection of the task's repo: work items of two organizations stay apart. */
  connectionId: string | null;
  /** The task is finished. */
  done: boolean;
  /**
   * What the task booked at Finish (its whole time, however many weeks it took) when it was finished in this week; 0
   * when booked in another week or not at all, null when not finished.
   */
  bookedSeconds: number | null;
  /** The day of the week it was booked (0 = Monday), when in this week. */
  bookedDay: number | null;
  /** The task's billable AI cost per day of the week (the ledger). */
  aiPerDay: number[];
  /** Per day, the task's stretches of work in order (see `stretchesPerDay`). */
  stretches: WeekStretch[][];
  totalSeconds: number;
};

/** Every task with time in a week, across all projects (Week page). */
export type WeekTime = {
  weekStart: string;
  rows: WeekRow[];
  dayTotals: number[];
  totalSeconds: number;
};

/** Sorted, overlapping or touching intervals joined, empty or negative ones dropped. */
export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function totalMs(list: Interval[]): number {
  return list.reduce((sum, [s, e]) => sum + Math.max(0, e - s), 0);
}

export function unionMs(...lists: Interval[][]): number {
  return totalMs(mergeIntervals(lists.flat()));
}

export function clip(list: Interval[], from: number, to: number): Interval[] {
  const out: Interval[] = [];
  for (const [s, e] of list) {
    const cs = Math.max(s, from);
    const ce = Math.min(e, to);
    if (ce > cs) out.push([cs, ce]);
  }
  return out;
}

/** `list` without the time that is in `out`. */
export function without(list: Interval[], out: Interval[]): Interval[] {
  let left = list;
  for (const [from, to] of out)
    left = left.flatMap(([s, e]): Interval[] =>
      e <= from || s >= to
        ? [[s, e]]
        : [
            ...(s < from ? [[s, from] as Interval] : []),
            ...(e > to ? [[to, e] as Interval] : []),
          ],
    );
  return left;
}

/** The length of `periods` that falls inside working hours, in local time (walks day by day, so DST days hold). */
export function workingMs(periods: Interval[], hours: WorkHours): number {
  const [sh, sm] = [
    Number(hours.start.slice(0, 2)),
    Number(hours.start.slice(3)),
  ];
  const [eh, em] = [Number(hours.end.slice(0, 2)), Number(hours.end.slice(3))];
  let sum = 0;
  for (const [s, e] of mergeIntervals(periods)) {
    const first = new Date(s);
    const day = new Date(
      first.getFullYear(),
      first.getMonth(),
      first.getDate(),
    );
    for (let i = 0; day.getTime() < e; i++) {
      if (hours.days.includes(day.getDay())) {
        const from = new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          sh,
          sm,
        ).getTime();
        const to = new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          eh,
          em,
        ).getTime();
        sum += totalMs(clip([[s, e]], from, to));
      }
      day.setTime(
        new Date(
          first.getFullYear(),
          first.getMonth(),
          first.getDate() + i + 1,
        ).getTime(),
      );
    }
  }
  return sum;
}

/** The task's open periods, an open one ending at `now`; without any, creation to finish (or now). */
export function periodsOf(
  task: Pick<Task, 'openPeriods' | 'createdAt' | 'finishedAt'>,
  now: number,
): Interval[] {
  if (task.openPeriods.length === 0)
    return [
      [
        Date.parse(task.createdAt),
        task.finishedAt ? Date.parse(task.finishedAt) : now,
      ],
    ];
  return task.openPeriods.map((p): Interval => [
    Date.parse(p.start),
    p.end === null ? now : Date.parse(p.end),
  ]);
}

/** Seconds from `3.5`, `3,5`, `3h`, `3h 30m`, `3h30`, `210m`, `45m` (a bare number is hours); null for anything else. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  if (t === '') return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 3600);
  const m = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m?)?$/.exec(t);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  return Math.round(Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60);
}

/** `0m`, `45m`, `3h`, `3h 10m`; minutes rounded. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
