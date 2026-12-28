import { describe, expect, it } from 'vitest';
import { buildKey } from './botFix';
import { prKey } from './botPr';
import {
  botItemKey,
  fromJobKey,
  jobKey,
  placeIds,
  withRepo,
} from './botTracker';
import { keyOf } from './itemKey';

describe('jobKey', () => {
  it('tells #3 of two repositories apart', () => {
    expect(jobKey({ repo: 'web', itemId: 3 })).not.toBe(
      jobKey({ repo: 'api', itemId: 3 }),
    );
    expect(jobKey({ repo: 'web', itemId: 3 })).toBe('web#3');
  });
  it('is the number as it always was without a repository (Azure DevOps)', () => {
    expect(jobKey({ repo: null, itemId: 3 })).toBe('3');
    expect(jobKey({ repo: null, itemId: prKey(9) })).toBe(String(prKey(9)));
    expect(jobKey({ repo: null, itemId: buildKey(31) })).toBe(
      String(buildKey(31)),
    );
  });
  it('has the form a GitHub item key has', () => {
    expect(jobKey({ repo: 'web', itemId: 3 })).toBe(
      keyOf('github', { place: 'web', id: 3 }),
    );
  });
  it('reads back as the target it was made of', () => {
    for (const t of [
      { repo: null, itemId: 3 },
      { repo: 'web', itemId: 3 },
      { repo: 'my.repo-2', itemId: prKey(4) },
    ])
      expect(fromJobKey(jobKey(t))).toEqual(t);
  });
});

describe('placeIds', () => {
  it('keeps the numbers that carry no repository', () => {
    expect(placeIds(['7', 'web#3', String(prKey(9))])).toEqual([7, prKey(9)]);
    expect(placeIds([])).toEqual([]);
  });
  it('leaves out the key of an audit’s run, which is no item', () => {
    expect(placeIds(['12', '-3'])).toEqual([12]);
  });
});

describe('botItemKey', () => {
  it('names an item in its repository where it has one, else in the place', () => {
    expect(botItemKey('Shellie', null, 7)).toEqual({ place: 'Shellie', id: 7 });
    expect(botItemKey('acme', 'web', 3)).toEqual({ place: 'web', id: 3 });
  });
});

describe('withRepo', () => {
  it('adds nothing without a repository', () => {
    expect(withRepo(null)).toEqual({});
    expect(withRepo('web')).toEqual({ repo: 'web' });
  });
});
