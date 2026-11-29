import { describe, expect, it } from 'vitest';
import type { WeekRow, WeekTime } from '../shared/time';
import { timesheet, timesheetCsv, timesheetTsv } from './timesheet';

const H = 3600;
const row = (o: Partial<WeekRow>): WeekRow => ({
  taskId: 't',
  title: 'x',
  project: 'Shellie',
  workItem: { id: '412', title: 'Token refresh' },
  perDay: [0, 0, 0, 0, 0, 0, 0],
  done: false,
  bookedSeconds: null,
  aiEur: 0,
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
      aiEur: 60,
    }),
    row({
      taskId: 'b',
      perDay: [0.25 * H, 2.5 * H, 0, 0, 0, 0, 0],
      aiEur: 28.1,
    }),
    row({
      taskId: 'c',
      project: 'Shop',
      workItem: { id: '77', title: 'Checkout' },
      perDay: [0, 0, 1.3 * H, 0, 0, 0, 0],
    }),
    row({
      taskId: 'd',
      workItem: null,
      title: 'Spike',
      perDay: [0, 0, 0, 0, 0.4 * H, 0, 0],
    }),
  ]);

  it('puts a work item’s tasks in one row, hours in quarters per day, the totals adding the rounded hours', () => {
    const t = timesheet(w);
    expect(t.rows.map((r) => [r.label, r.tasks, r.days, r.measured])).toEqual([
      ['412 Token refresh', 2, [2.25, 3, 0, 0, 0, 0, 0], 5.25],
      ['77 Checkout', 1, [0, 0, 1.25, 0, 0, 0, 0], 1.25],
      ['Without a work item', 1, [0, 0, 0, 0, 0.5, 0, 0], 0.5],
    ]);
    expect(t.totals.days).toEqual([2.25, 3, 1.25, 0, 0.5, 0, 0]);
    expect(t.totals.measured).toBe(7);
  });

  it('booked: what its finished tasks booked; not yet when none is finished', () => {
    const t = timesheet(w);
    expect(t.rows[0]).toMatchObject({ booked: 2.5, aiEur: 88.1 });
    expect(t.rows[1].booked).toBeNull();
  });

  it('copies as tab-separated text and exports one line per work item and day, then its week', () => {
    const t = timesheet(w);
    const tsv = timesheetTsv(t).split('\n');
    expect(tsv[0]).toBe(
      'Work item\tProject\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tMeasured\tBooked',
    );
    expect(tsv[1]).toBe(
      '412 Token refresh\tShellie\t2.25\t3\t0\t0\t0\t0\t0\t5.25\t2.5',
    );
    const csv = timesheetCsv(t).split('\n');
    expect(csv[0]).toBe(
      'date,project,work item,title,measured hours,booked hours,AI cost EUR',
    );
    expect(csv).toContain('2026-11-23,Shellie,412,Token refresh,2.25,,');
    expect(csv).toContain(
      'week of 2026-11-23,Shellie,412,Token refresh,5.25,2.5,88.10',
    );
  });
});
