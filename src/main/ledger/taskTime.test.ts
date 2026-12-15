import { describe, expect, it } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import type { PeriodTime } from '../../shared/time';
import { countedTasks, worked } from './taskTime';
import type { WorkItemTask } from './workItemsCsv';

const time = (activeSeconds: number, opencode = 0): PeriodTime => ({
  activeSeconds,
  agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode },
});
const wt = (taskId: string): WorkItemTask => ({
  taskId,
  organization: 'https://dev.azure.com/acme',
  project: 'Shop',
  workItemId: 1,
  workItemTitle: null,
  workItemType: null,
  time: time(60),
  bookedSeconds: null,
  estimateHours: null,
});
const rec = (taskId: string, billable: boolean, at: string) =>
  ({
    at,
    billable,
    attribution: { level: 'task', taskId },
  }) as CostRecord;
const q = {
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
  groupBy: 'customer' as const,
  billableOnly: true,
};
const IN = '2026-11-10T10:00:00.000Z';
const ids = (ts: WorkItemTask[]) => ts.map((t) => t.taskId);

describe('worked', () => {
  it('is any second, of the person or an agent', () => {
    expect(worked(time(0))).toBe(false);
    expect(worked(time(1))).toBe(true);
    expect(worked(time(0, 1))).toBe(true);
  });
});

describe('countedTasks', () => {
  const tasks = [wt('own'), wt('mixed'), wt('quiet')];
  const records = [
    rec('own', false, IN),
    rec('mixed', false, IN),
    rec('mixed', true, IN),
    // Outside the period: says nothing about the task in it.
    rec('quiet', false, '2026-10-10T10:00:00.000Z'),
  ];

  it('leaves out a task whose use in the period is all own work, when billable only', () => {
    expect(ids(countedTasks(records, q, tasks))).toEqual(['mixed', 'quiet']);
  });

  it('takes every task otherwise', () => {
    expect(
      ids(countedTasks(records, { ...q, billableOnly: false }, tasks)),
    ).toEqual(['own', 'mixed', 'quiet']);
  });
});
