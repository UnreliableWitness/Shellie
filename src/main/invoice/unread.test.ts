import { describe, expect, it } from 'vitest';
import type { CostReportQuery } from '../../shared/costReport';
import type { CostRecord } from '../../shared/ledger';
import type { Task } from '../../shared/types';
import { testTask } from '../test-helpers/task';
import { unreadTexts } from './unread';

const q: CostReportQuery = {
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
  groupBy: 'customer',
  billableOnly: true,
};
const text = {
  text: 'Done.',
  read: false,
  typed: false,
  basis: '',
  language: 'English',
};
const done = (id: string, o: Partial<Task> = {}) =>
  testTask({
    id,
    name: id,
    status: 'done',
    finishedAt: '2026-11-05T00:00:00.000Z',
    invoice: text,
    ...o,
  });
const use = (taskId: string, billable: boolean) =>
  ({
    at: '2026-11-04T00:00:00.000Z',
    billable,
    attribution: { level: 'task', taskId },
  }) as CostRecord;
const ids = (tasks: Task[], records: CostRecord[] = [], over = {}) =>
  unreadTexts(records, { ...q, ...over }, tasks, () => true).map((t) => [
    t.taskId,
    t.hasText,
  ]);

describe('the finished tasks whose text nobody has read', () => {
  it('are those of the period with an unread text or none yet, oldest first', () => {
    expect(
      ids([
        done('b', { finishedAt: '2026-11-06T00:00:00.000Z' }),
        done('a'),
        done('empty', {
          finishedAt: '2026-11-07T00:00:00.000Z',
          invoice: { ...text, text: '' },
        }),
        done('read', { invoice: { ...text, read: true } }),
        // None by choice once, and then a draft that failed.
        done('failed', {
          finishedAt: '2026-11-08T00:00:00.000Z',
          invoice: { ...text, text: '', read: true, failed: 'Offline' },
        }),
        done('choice', { invoice: { ...text, text: '', none: true } }),
        done('before', { invoice: undefined }),
        done('later', { finishedAt: q.to }),
        done('open', { status: 'ready' }),
      ]),
    ).toEqual([
      ['a', true],
      ['b', true],
      ['empty', false],
      ['failed', false],
    ]);
  });

  it('leave out own work under Billable only, and a task of no project', () => {
    const records = [use('own', false), use('paid', true)];
    const tasks = [done('own'), done('paid'), done('unused')];
    expect(ids(tasks, records).map(([id]) => id)).toEqual(['paid', 'unused']);
    expect(ids(tasks, records, { billableOnly: false })).toHaveLength(3);
    expect(unreadTexts([], q, tasks, () => false)).toEqual([]);
    // Also when the use was in an earlier month.
    const earlier = records.map((x) => ({ ...x, at: '2026-10-04T00:00:00Z' }));
    expect(ids(tasks, earlier).map(([id]) => id)).toEqual(['paid', 'unused']);
  });
});
