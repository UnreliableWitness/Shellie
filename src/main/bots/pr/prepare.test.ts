import { describe, expect, it, vi } from 'vitest';
import { ItemFailure, SetupFailure } from '../run/driver';
import {
  asFailure,
  cloneOfPr,
  FetchFailed,
  fetchBranches,
  linkedItems,
  NOT_FETCHED,
} from './prepare';

describe('fetching the branches of a run', () => {
  const fetchWith = (fail: Record<string, string>) =>
    vi.fn(async (_repo: string, ref: string) => {
      if (fail[ref]) throw new Error(fail[ref]);
      return true;
    });

  it('leaves out a name git would read as an option, and is fine with a branch that is gone', async () => {
    const fetch = fetchWith({ 'origin/gone': "couldn't find remote ref gone" });
    expect(
      await fetchBranches({ fetch }, '/code', ['--all', 'gone', 'main']),
    ).toBeNull();
    expect(fetch.mock.calls.map(([, ref]) => ref)).toEqual([
      'origin/gone',
      'origin/main',
    ]);
  });

  it('says why this computer could not fetch, and still fetches the rest', async () => {
    const fetch = fetchWith({ 'origin/a': 'no network' });
    expect(await fetchBranches({ fetch }, '/code', ['a', 'main'])).toBe(
      'no network',
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('counts missing commits against the target, a failed fetch against this computer', () => {
    expect(asFailure(new Error(NOT_FETCHED))).toBeInstanceOf(ItemFailure);
    expect(asFailure(new FetchFailed('no network'))).toBeInstanceOf(
      SetupFailure,
    );
    const other = new Error('other');
    expect(asFailure(other)).toBe(other);
  });
});

it('a pull request without a clone here is this computer’s matter', async () => {
  expect(await cloneOfPr(async () => '/code', { repo: 'api' })).toBe('/code');
  await expect(
    cloneOfPr(async () => null, { repo: 'api' }),
  ).rejects.toBeInstanceOf(SetupFailure);
});

it('reads at most five linked items, leaves out one that cannot be read, and none for a bot that reads none', async () => {
  const workItems = vi.fn(async () =>
    [1, 2, 3, 4, 5, 6].map((id) => ({ repo: null, id })),
  );
  const details = vi.fn(async (key: { id?: unknown } | string) => {
    if (JSON.stringify(key).includes('2')) throw new Error('gone');
    return { title: 'x' };
  });
  const tracker = { pulls: { workItems }, items: { details } } as never;
  const pr = { id: 9, repoId: 'r' };
  const items = await linkedItems(tracker, 'P', pr, ['work-items']);
  expect(items.map((i) => i.id)).toEqual([1, 3, 4, 5]);
  workItems.mockClear();
  expect(await linkedItems(tracker, 'P', pr, ['brain'])).toEqual([]);
  expect(workItems).not.toHaveBeenCalled();
});
