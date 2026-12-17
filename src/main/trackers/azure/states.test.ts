import { describe, expect, it } from 'vitest';
import { toCategory } from './states';

describe('toCategory', () => {
  it.each([
    ['Proposed', 'todo'],
    ['InProgress', 'doing'],
    ['Resolved', 'review'],
    ['Completed', 'done'],
    ['Removed', 'removed'],
  ])('maps %s to %s', (ado, ours) => expect(toCategory(ado)).toBe(ours));

  it('answers null for an unknown or missing category', () => {
    expect(toCategory('Custom')).toBeNull();
    expect(toCategory(null)).toBeNull();
    expect(toCategory(undefined)).toBeNull();
  });
});
