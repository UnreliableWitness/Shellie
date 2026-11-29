import type { WeekTime } from '../shared/time';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Hours to the quarter. */
const quarters = (seconds: number) => Math.round(seconds / 900) / 4;
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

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
  /** What its finished tasks booked, in quarters; null when none is finished. */
  booked: number | null;
  aiEur: number;
};

export type Timesheet = {
  weekStart: string;
  rows: TimesheetRow[];
  totals: { days: number[]; measured: number; booked: number; aiEur: number };
};

/**
 * Week as a timesheet: one row per work item (its tasks together; tasks without one in one row), hours per day in
 * quarters, measured and booked, AI cost. Totals add the rounded hours, so they match what is copied.
 */
export function timesheet(week: WeekTime): Timesheet {
  type Acc = {
    key: string;
    project: string | null;
    workItemId: string | null;
    title: string;
    tasks: number;
    seconds: number[];
    booked: number | null;
    aiEur: number;
  };
  const by = new Map<string, Acc>();
  for (const r of week.rows) {
    const key = r.workItem
      ? `${r.project ?? ''}\u0000${r.workItem.id}`
      : 'none';
    const a = by.get(key) ?? {
      key,
      project: r.workItem ? r.project : null,
      workItemId: r.workItem?.id ?? null,
      title: r.workItem?.title ?? 'Without a work item',
      tasks: 0,
      seconds: [0, 0, 0, 0, 0, 0, 0],
      booked: null,
      aiEur: 0,
    };
    a.tasks++;
    r.perDay.forEach((s, i) => (a.seconds[i] += s));
    if (r.bookedSeconds !== null) a.booked = (a.booked ?? 0) + r.bookedSeconds;
    a.aiEur += r.aiEur;
    by.set(key, a);
  }
  const rows = [...by.values()]
    .map((a): TimesheetRow => {
      const days = a.seconds.map(quarters);
      return {
        key: a.key,
        label: a.workItemId ? `${a.workItemId} ${a.title}` : a.title,
        project: a.project,
        workItemId: a.workItemId,
        title: a.title,
        tasks: a.tasks,
        days,
        measured: sum(days),
        booked: a.booked === null ? null : quarters(a.booked),
        aiEur: Math.round(a.aiEur * 100) / 100,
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
      booked: sum(rows.map((r) => r.booked ?? 0)),
      aiEur: Math.round(sum(rows.map((r) => r.aiEur)) * 100) / 100,
    },
  };
}

/** The grid as tab-separated text, for pasting in a timesheet. */
export function timesheetTsv(t: Timesheet): string {
  const out = [
    ['Work item', 'Project', ...DAYS, 'Measured', 'Booked'].join('\t'),
  ];
  for (const r of t.rows)
    out.push(
      [
        r.label,
        r.project ?? '',
        ...r.days.map(String),
        String(r.measured),
        r.booked === null ? '' : String(r.booked),
      ].join('\t'),
    );
  return out.join('\n');
}

const field = (v: string | number): string => {
  let s = String(v);
  // Text a spreadsheet would run as a formula stays text.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One line per work item and day with hours, then each work item's week with its booked hours and AI cost. */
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
    r.days.forEach((h, i) => {
      if (h > 0)
        out.push(
          [date(i), r.project ?? '', r.workItemId ?? '', r.title, h, '', '']
            .map(field)
            .join(','),
        );
    });
  for (const r of t.rows)
    out.push(
      [
        `week of ${t.weekStart}`,
        r.project ?? '',
        r.workItemId ?? '',
        r.title,
        r.measured,
        r.booked === null ? '' : r.booked,
        r.aiEur.toFixed(2),
      ]
        .map(field)
        .join(','),
    );
  return out.join('\n');
}
