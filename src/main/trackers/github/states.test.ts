import { describe, expect, it } from 'vitest';
import { statusCategory } from './states';

describe('statusCategory', () => {
  it.each([
    ['Done', 'done'],
    ['DONE', 'done'],
    ['Closed', 'done'],
    ['Completed', 'done'],
    ['Almost done', 'done'],
    ['In review', 'review'],
    ['In Progress', 'doing'],
    ['Doing', 'doing'],
    ['Todo', 'todo'],
    ['Backlog', 'todo'],
  ])('%s is %s', (name, category) => {
    expect(statusCategory(name)).toBe(category);
  });
});
