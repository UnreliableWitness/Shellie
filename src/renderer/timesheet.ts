import type { WeekTime } from '../shared/time';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Hours to the quarter. */
const quarters = (seconds: number) => Math.round(seconds / 900) / 4;
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const cents = (n: number) => Math.round(n * 100) / 100;

export type TimesheetRow = {
  key: string;
  label: string;
  project: string | null;
  workItemId: string | null;
  title: string;
  tasks: number;
  /** Hours per day, in quarters. */
  days: number[];
  /** The days' rounded hours added. */
  measured: number;
  /** What its tasks booked at Finish in this week, in quarters (a task books its whole time on its finish day). */
  booked: number;
  /** Booked hours per day (on the day each task was finished). */
  bookedDays: number[];
  /** One of its tasks is not finished: its booking is still to come. */
  open: boolean;
  aiEur: number;
  aiDays: number[];
};

export type Timesheet = {
  weekStart: string;
  rows: TimesheetRow[];
  totals: { days: number[]; measured: number; booked: number; aiEur: number };
};

/**
 * Week as a timesheet: one row per work item (its tasks together, per organization; tasks without one in one row),
 * hours per day in quarters, measured and booked, AI cost. Totals add the rounded hours, so they match what is copied.
 */
export function timesheet(week: WeekTime): Timesheet {
  type Acc = {
    key: string;
    project: string | null;
    workItemId: string | null;
    title: string;
    tasks: number;
    seconds: number[];
    booked: number[];
    open: boolean;
    ai: number[];
  };
  const by = new Map<string, Acc>();
  for (const r of week.rows) {
    const key = r.workItem
      ? `${r.connectionId ?? ''}\u0000${r.project ?? ''}\u0000${r.workItem.id}`
      : 'none';
    const a = by.get(key) ?? {
      key,
      project: r.workItem ? r.project : null,
      workItemId: r.workItem?.id ?? null,
      title: r.workItem?.title ?? 'Without a work item',
      tasks: 0,
      seconds: [0, 0, 0, 0, 0, 0, 0],
      booked: [0, 0, 0, 0, 0, 0, 0],
      open: false,
      ai: [0, 0, 0, 0, 0, 0, 0],
    };
    a.tasks++;
    r.perDay.forEach((s, i) => (a.seconds[i] += s));
    if (r.bookedDay !== null && r.bookedSeconds)
      a.booked[r.bookedDay] += r.bookedSeconds;
    if (!r.done) a.open = true;
    r.aiPerDay.forEach((e, i) => (a.ai[i] += e));
    by.set(key, a);
  }
  const rows = [...by.values()]
    .map((a): TimesheetRow => {
      const days = a.seconds.map(quarters);
      const bookedDays = a.booked.map(quarters);
      return {
        key: a.key,
        label: a.workItemId ? `${a.workItemId} ${a.title}` : a.title,
        project: a.project,
        workItemId: a.workItemId,
        title: a.title,
        tasks: a.tasks,
        days,
        measured: sum(days),
        booked: sum(bookedDays),
        bookedDays,
        open: a.open,
        aiEur: cents(sum(a.ai)),
        aiDays: a.ai.map(cents),
      };
    })
    // Work items by hours, the row without one last.
    .sort(
      (x, y) =>
        Number(x.workItemId === null) - Number(y.workItemId === null) ||
        y.measured - x.measured,
    );
  return {
    weekStart: week.weekStart,
    rows,
    totals: {
      days: DAYS.map((_, i) => sum(rows.map((r) => r.days[i]))),
      measured: sum(rows.map((r) => r.measured)),
      booked: sum(rows.map((r) => r.booked)),
      aiEur: cents(sum(rows.map((r) => r.aiEur))),
    },
  };
}

/** Text a spreadsheet would run as a formula stays text. */
const safe = (s: string) => (/^[=+\-@]/.test(s) ? `'${s}` : s);

/** What the Booked column says. */
export const bookedText = (r: TimesheetRow): string =>
  r.booked > 0
    ? `${r.booked}${r.open ? ' + not yet' : ''}`
    : r.open
      ? 'not yet'
      : '–';

/** The grid as tab-separated text, for pasting in a timesheet; tabs and line breaks in names become spaces. */
export function timesheetTsv(t: Timesheet): string {
  const cell = (s: string) => safe(s.replace(/[\t\r\n]+/g, ' '));
  const out = [
    ['Work item', 'Project', ...DAYS, 'Measured', 'Booked'].join('\t'),
  ];
  for (const r of t.rows)
    out.push(
      [
        cell(r.label),
        cell(r.project ?? ''),
        ...r.days.map(String),
        String(r.measured),
        r.booked > 0 ? String(r.booked) : r.open ? 'not yet' : '',
      ].join('\t'),
    );
  return out.join('\n');
}

const field = (v: string | number): string => {
  const s = typeof v === 'string' ? safe(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * One line per work item and day with anything on it: measured hours, hours booked that day (a task's whole time,
 * on its finish day), AI cost. Each number appears once, so the columns add up.
 */
export function timesheetCsv(t: Timesheet): string {
  const start = new Date(`${t.weekStart}T00:00:00`);
  const date = (i: number) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const out = [
    'date,project,work item,title,measured hours,booked hours,AI cost EUR',
  ];
  for (const r of t.rows)
    for (let i = 0; i < 7; i++) {
      const h = r.days[i];
      const b = r.bookedDays[i];
      const e = r.aiDays[i];
      if (h === 0 && b === 0 && e === 0) continue;
      out.push(
        [
          date(i),
          r.project ?? '',
          r.workItemId ?? '',
          r.title,
          h,
          b > 0 ? b : '',
          e > 0 ? e.toFixed(2) : '',
        ]
          .map(field)
          .join(','),
      );
    }
  return out.join('\n');
}
