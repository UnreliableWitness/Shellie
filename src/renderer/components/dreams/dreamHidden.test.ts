import { beforeEach, describe, expect, it } from 'vitest';
import { withResults } from '../../test-helpers/dreamFixtures';
import { hideKey, readHidden, writeHidden } from './dreamHidden';

beforeEach(() => localStorage.clear());

describe('dream results put away on Home', () => {
  it('keeps what was put away, and forgets a result that is not open any more', () => {
    const view = withResults();
    const open = view.repos.find((r) => r.state.result)!;
    const key = hideKey(open.state.result!);
    writeHidden({ [open.id]: [key], gone: ['x@y'] }, view);
    expect(readHidden()).toEqual({ [open.id]: [key] });
  });

  it('reads anything else in storage as nothing put away', () => {
    localStorage.setItem(
      'shellie.dreams.hiddenOnHome',
      '{"r1": 3, "r2": ["a"]}',
    );
    expect(readHidden()).toEqual({ r2: ['a'] });
    localStorage.setItem('shellie.dreams.hiddenOnHome', 'not json');
    expect(readHidden()).toEqual({});
  });

  it('tells two results of a day apart by when they were dreamt', () => {
    expect(hideKey({ id: 'd1', at: 'a' })).not.toBe(
      hideKey({ id: 'd1', at: 'b' }),
    );
  });
});
