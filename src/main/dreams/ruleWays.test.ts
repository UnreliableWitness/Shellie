import { describe, expect, it } from 'vitest';
import type { WayPageRow } from '../../shared/ways';
import { pinnedWays } from './ruleWays';

const row = (over: Partial<WayPageRow>): WayPageRow => ({
  page: 'wiki/way-a.md',
  title: 'A',
  when: 'a',
  steps: [{ do: 'Do it.', needs: '', outside: false }],
  ends: '',
  state: 'pinned',
  changed: null,
  setByPerson: false,
  into: null,
  merged: [],
  loose: false,
  ...over,
});

describe('pinnedWays', () => {
  it('gives only ways a person pinned, with steps that can be read', () => {
    const ways = [
      row({}),
      row({ page: 'wiki/way-idea.md', state: null }),
      row({ page: 'wiki/way-gone.md', state: 'removed' }),
      row({ page: 'wiki/way-loose.md', loose: true }),
      row({ page: 'wiki/way-empty.md', steps: [] }),
    ];
    expect(pinnedWays(ways).map((w) => w.page)).toEqual(['wiki/way-a.md']);
  });
});
