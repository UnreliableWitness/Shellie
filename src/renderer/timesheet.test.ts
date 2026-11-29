import { describe, expect, it } from 'vitest';
import type { WeekRow, WeekTime } from '../shared/time';
import { timesheet, timesheetCsv, timesheetTsv } from './timesheet';

const H = 3600;
const none = [0, 0, 0, 0, 0, 0, 0];
const row = (o: Partial<WeekRow>): WeekRow => ({
  taskId: 't',
  title: 'x',
  project: 'Shellie',
  connectionId: 'c1',
  workItem: { id: '412', title: 'Token refresh' },
  perDay: none,
  done: false,
  bookedSeconds: null,
  bookedDay: null,
  aiPerDay: none,
  stretches: [[], [], [], [], [], [], []],
  totalSeconds: 0,
  ...o,
});
const week = (rows: WeekRow[]): WeekTime => ({
  weekStart: '2026-11-23',
  rows,
  dayTotals: [],
  totalSeconds: 0,
});

describe('timesheet', () => {
  const w = week([
    row({
      taskId: 'a',
      perDay: [2 * H, 0.5 * H, 0, 0, 0, 0, 0],
      done: true,
      bookedSeconds: 2.5 * H,
      bookedDay: 1,
      aiPerDay: [60, 0, 0, 0, 0, 0, 0],
    }),
    row({
      taskId: 'b',
      perDay: [0.25 * H, 2.5 * H, 0, 0, 0, 0, 0],
      aiPerDay: [0, 28.1, 0, 0, 0, 0, 0],
    }),
    row({
      taskId: 'c',
      project: 'Shop',
      connectionId: 'c2',
      workItem: { id: '77', title: 'Checkout' },
      perDay: [0, 0, 1.3 * H, 0, 0, 0, 0],
      done: true,
      bookedSeconds: 0,
    }),
    row({
      taskId: 'd',
      workItem: null,
      title: 'Spike',
      perDay: [0, 0, 0, 0, 0.4 * H, 0, 0],
    }),
    // The same project name and id in another organization: its own row.
    row({ taskId: 'e', connectionId: 'c9', perDay: [H, 0, 0, 0, 0, 0, 0] }),
  ]);

  it('puts a work item’s tasks in one row, hours in quarters per day, the totals adding the rounded hours', () => {
    const t = timesheet(w);
    expect(t.rows.map((r) => [r.label, r.tasks, r.days, r.measured])).toEqual([
      ['412 Token refresh', 2, [2.25, 3, 0, 0, 0, 0, 0], 5.25],
      ['77 Checkout', 1, [0, 0, 1.25, 0, 0, 0, 0], 1.25],
      ['412 Token refresh', 1, [1, 0, 0, 0, 0, 0, 0], 1],
      ['Without a work item', 1, [0, 0, 0, 0, 0.5, 0, 0], 0.5],
    ]);
    expect(t.totals.days).toEqual([3.25, 3, 1.25, 0, 0.5, 0, 0]);
    expect(t.totals.measured).toBe(8);
  });

  it('booked: what its tasks booked this week, and whether one is still open', () => {
    const t = timesheet(w);
    expect(t.rows[0]).toMatchObject({ booked: 2.5, open: true, aiEur: 88.1 });
    // Finished, nothing booked this week.
    expect(t.rows[1]).toMatchObject({ booked: 0, open: false });
    expect(t.rows[2]).toMatchObject({ booked: 0, open: true });
  });

  it('copies as tab-separated text, a title’s tabs and a formula made harmless', () => {
    const t = timesheet(
      week([
        row({
          workItem: { id: '5', title: '=SUM\tA1' },
          perDay: [H, 0, 0, 0, 0, 0, 0],
        }),
      ]),
    );
    const tsv = timesheetTsv(t).split('\n');
    expect(tsv[0]).toBe(
      'Work item\tProject\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tMeasured\tBooked',
    );
    expect(tsv[1]).toBe('5 =SUM A1\tShellie\t1\t0\t0\t0\t0\t0\t0\t1\tnot yet');
    const evil = timesheet(
      week([row({ project: '=evil', perDay: [H, 0, 0, 0, 0, 0, 0] })]),
    );
    expect(timesheetTsv(evil).split('\n')[1].split('\t')[1]).toBe("'=evil");
  });

  it('exports one line per work item and day, booked on its day, AI cost per day, nothing counted twice', () => {
    const csv = timesheetCsv(timesheet(w)).split('\n');
    expect(csv[0]).toBe(
      'date,project,work item,title,measured hours,booked hours,AI cost EUR',
    );
    expect(csv).toContain('2026-11-23,Shellie,412,Token refresh,2.25,,60.00');
    expect(csv).toContain('2026-11-24,Shellie,412,Token refresh,3,2.5,28.10');
    expect(csv.some((l) => l.startsWith('week of'))).toBe(false);
  });
});
