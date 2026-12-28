import { describe, expect, it } from 'vitest';
import type { HomeItem } from '../../shared/home';
import { firstTasks } from './firstTask';

const row = (id: string, over: Partial<HomeItem> = {}) => ({
  item: {
    id,
    type: 'Task',
    title: id,
    tags: [],
    originalEstimate: null,
    ...over,
  } as unknown as HomeItem,
});
const ids = (rows: { item: HomeItem }[]) => rows.map((r) => r.item.id);

describe('firstTasks', () => {
  it('puts a small size first, then a short estimate, then the rest in sprint order', () => {
    expect(
      ids(
        firstTasks([
          row('rest'),
          row('four', { originalEstimate: 4 }),
          row('small', { tags: ['size-s'] }),
        ]),
      ),
    ).toEqual(['small', 'four', 'rest']);
  });

  it('keeps the sprint order within each', () => {
    expect(
      ids(
        firstTasks([
          row('a', { originalEstimate: 2 }),
          row('b', { originalEstimate: 1 }),
        ]),
      ),
    ).toEqual(['a', 'b']);
  });

  it('more than four hours, or no hours at all, is not a short estimate', () => {
    expect(
      ids(
        firstTasks([
          row('five', { originalEstimate: 5 }),
          row('zero', { originalEstimate: 0 }),
          row('one', { originalEstimate: 1 }),
        ]),
      ),
    ).toEqual(['one', 'five', 'zero']);
  });

  it('a size the bot gave goes before the estimate', () => {
    expect(
      ids(
        firstTasks([
          row('m', { tags: ['size-m'], originalEstimate: 1 }),
          row('one', { originalEstimate: 1 }),
        ]),
      ),
    ).toEqual(['one', 'm']);
  });

  it('leaves large items, epics and features out', () => {
    expect(
      firstTasks([
        row('l', { tags: ['size-l'] }),
        row('e', { type: 'Epic' }),
        row('f', { type: 'feature' }),
      ]),
    ).toEqual([]);
  });

  it('gives three at most', () => {
    expect(ids(firstTasks(['a', 'b', 'c', 'd'].map((i) => row(i))))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});
