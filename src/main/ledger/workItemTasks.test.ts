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
  provider: 'azure-devops' as const,
};
const none = { 'claude-code': [], 'copilot-cli': [], opencode: [], codex: [] };

describe('workItemTasks', () => {
  const deps = {
    connectionOf: (t: Task) => (t.id === 'loose' ? null : conn),
    repoName: () => 'web',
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
        time: {
          activeSeconds: 3600,
          agentSeconds: {
            'claude-code': 1800,
            'copilot-cli': 0,
            opencode: 0,
            codex: 0,
          },
          aloneSeconds: 0,
        },
        bookedSeconds: 7200,
        estimateHours: 8,
      },
      {
        taskId: 't2',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        // An id that is no number is no work item of the ledger's either.
        workItemId: null,
        workItemTitle: null,
        workItemType: null,
        time: {
          activeSeconds: 0,
          agentSeconds: {
            'claude-code': 0,
            'copilot-cli': 0,
            opencode: 0,
            codex: 0,
          },
          aloneSeconds: 0,
        },
        bookedSeconds: null,
        estimateHours: null,
      },
    ]);
  });

  it('names the repository as the project for a GitHub task', () => {
    const gh = {
      id: 'g1',
      organizationUrl: 'https://github.com/acme',
      project: 'Roadmap',
      provider: 'github' as const,
    };
    const rows = workItemTasks(
      [
        task({
          id: 'issue',
          workItem: {
            id: '4',
            type: 'Bug',
            title: 'Login fails',
            url: null,
            project: 'web',
          },
        }),
        task({ id: 'bare', workItem: null }),
      ],
      { ...deps, connectionOf: () => gh, repoName: () => 'api' },
    );
    expect(rows.map((r) => [r.organization, r.project])).toEqual([
      ['https://github.com/acme', 'web'],
      ['https://github.com/acme', 'api'],
    ]);
  });

  it('has the text for the invoice only when it was read and the task finished in the period', () => {
    const invoice = {
      text: 'Done.',
      read: true,
      typed: false,
      basis: '',
      language: 'English',
    };
    const of = (o: Partial<Task>) =>
      workItemTasks(
        [
          task({
            id: 't1',
            status: 'done',
            finishedAt: iso(at(5)),
            invoice,
            ...o,
          }),
        ],
        deps,
      )[0].invoice;
    expect(of({})).toEqual({ text: 'Done.', finishedAt: iso(at(5)) });
    expect(of({ finishedAt: iso(from) })).toBeDefined();
    for (const o of [
      { finishedAt: iso(to) },
      { finishedAt: iso(from - 1) },
      { status: 'ready' as const },
      { invoice: { ...invoice, read: false } },
      { invoice: { ...invoice, text: '', none: true as const } },
      { invoice: undefined },
    ])
      expect(of(o)).toBeUndefined();
  });
});
