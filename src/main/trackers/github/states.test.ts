import { describe, expect, it } from 'vitest';
import { issueCategory, statusCategory } from './states';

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

describe('issueCategory', () => {
  const open = { closed: false, closedAsNotPlanned: false };
  it('an open issue takes its Status, todo without one', () => {
    expect(issueCategory({ ...open, status: 'In Progress' })).toBe('doing');
    expect(issueCategory({ ...open, status: null })).toBe('todo');
  });
  it('a closed issue is done, removed when closed as not planned', () => {
    expect(
      issueCategory({
        closed: true,
        closedAsNotPlanned: false,
        status: 'Todo',
      }),
    ).toBe('done');
    expect(
      issueCategory({ closed: true, closedAsNotPlanned: true, status: 'Done' }),
    ).toBe('removed');
  });
});
