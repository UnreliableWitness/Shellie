import { describe, expect, it } from 'vitest';
import type { Task } from '../../shared/types';
import { workItemTasks } from './workItemTasks';

const H = 3_600_000;
const from = Date.parse('2026-11-01T00:00:00.000Z');
const to = Date.parse('2026-12-01T00:00:00.000Z');
const at = (h: number) => from + h * H;
const iso = (ms: number) => new Date(ms).toISOString();
const task = (o: Partial<Task> & { id: string }): Task =>
  ({
    workItem: { id: '412', type: 'Bug', title: 'Token refresh', url: null },
    createdAt: iso(at(0)),
    finishedAt: null,
    openPeriods: [],
    time: null,
    ...o,
  }) as Task;
const conn = {
  id: 'c1',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shop',
};
const none = { 'claude-code': [], 'copilot-cli': [], opencode: [] };

describe('workItemTasks', () => {
  const deps = {
    connectionOf: (t: Task) => (t.id === 'loose' ? null : conn),
    active: (id: string): [number, number][] =>
      id === 't1' ? [[at(1), at(2)]] : [],
    agent: (id: string) => ({
      ...none,
      'claude-code':
        id === 't1' ? ([[at(1), at(1.5)]] as [number, number][]) : [],
    }),
    baseline: (key: string) => (key === 'c1:412' ? 8 : null),
    fromMs: from,
    toMs: to,
    now: at(100),
  };

  it('gives each task with a connection its project, its time in the period, its booking and its estimate', () => {
    const booking = {
      bookedSeconds: 7200,
      bookedAt: iso(at(5)),
    } as Task['time'];
    expect(
      workItemTasks(
        [
          task({ id: 't1', time: booking }),
          // Booked in another month: no booking in this period.
          task({
            id: 't2',
            workItem: {
              id: 'x9',
              type: 'Task',
              title: 'Odd id',
              url: null,
              project: null,
            },
            time: { ...booking!, bookedAt: iso(to + H) },
          }),
          task({ id: 'loose' }),
        ],
        deps,
      ),
    ).toEqual([
      {
        taskId: 't1',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        workItemId: 412,
        workItemTitle: 'Token refresh',
        workItemType: 'Bug',
        billable: true,
        time: {
          activeSeconds: 3600,
          agentSeconds: { 'claude-code': 1800, 'copilot-cli': 0, opencode: 0 },
        },
        bookedSeconds: 7200,
        estimate: { hours: 8, source: 'baseline' },
      },
      {
        taskId: 't2',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        // An id that is no number is no work item of the ledger's either.
        workItemId: null,
        workItemTitle: null,
        workItemType: null,
        billable: true,
        time: {
          activeSeconds: 0,
          agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0 },
        },
        bookedSeconds: null,
        estimate: null,
      },
    ]);
  });
});
