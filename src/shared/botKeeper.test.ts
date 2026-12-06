import { describe, expect, it } from 'vitest';
import {
  applyProposal,
  emptyKeeper,
  isDuplicate,
  keeperOf,
  mergeKeeper,
  mergeKeeperJson,
  occurrences,
  type KeeperFile,
  type KeeperProposal,
} from './botKeeper';

const proposal = (over: Partial<KeeperProposal> = {}): KeeperProposal => ({
  id: 'p1',
  itemId: 7,
  itemTitle: 'Reorder',
  prs: [8],
  page: 'wiki/orders.md',
  section: 'Reordering',
  before: 'copies every line',
  after: 'copies only orderable lines',
  why: 'Decided in the item.',
  evidence: [{ kind: 'pr', id: 8 }],
  by: 'Dries',
  at: '2026-12-06T10:00:00.000Z',
  state: 'open',
  answered: null,
  ...over,
});
const file = (over: Partial<KeeperFile> = {}): KeeperFile => ({
  ...emptyKeeper(),
  ...over,
});
const answered = (state: 'accepted' | 'declined', by: string, at: string) => ({
  state,
  answered: { by, at },
});

describe('what the keeper keeps in the brain, merged', () => {
  it('keeps both sides’ pull requests, the earlier reading of one read twice', () => {
    const m = mergeKeeper(
      file({
        prs: {
          '9': { item: 3, at: '2026-12-06T09:00:00Z' },
          '8': { item: 7, at: '2026-12-06T10:00:00Z' },
        },
      }),
      file({ prs: { '8': { item: 5, at: '2026-12-06T09:30:00Z' } } }),
    );
    expect(Object.entries(m.prs)).toEqual([
      ['8', { item: 5, at: '2026-12-06T09:30:00Z' }],
      ['9', { item: 3, at: '2026-12-06T09:00:00Z' }],
    ]);
  });

  it('an answer on one side stands; of two answers, the first', () => {
    const open = proposal();
    const yes = proposal(answered('accepted', 'Anna', '2026-12-06T11:00:00Z'));
    const no = proposal(answered('declined', 'Bram', '2026-12-06T11:00:05Z'));
    expect(
      mergeKeeper(file({ proposals: [open] }), file({ proposals: [yes] }))
        .proposals,
    ).toEqual([yes]);
    expect(
      mergeKeeper(file({ proposals: [yes] }), file({ proposals: [open] }))
        .proposals,
    ).toEqual([yes]);
    // Whichever side merges, both computers end with the same answer.
    expect(
      mergeKeeper(file({ proposals: [no] }), file({ proposals: [yes] }))
        .proposals,
    ).toEqual([yes]);
    expect(
      mergeKeeper(file({ proposals: [yes] }), file({ proposals: [no] }))
        .proposals,
    ).toEqual([yes]);
  });

  it('keeps proposals of both sides, oldest first, and never swaps a file it cannot read for an empty one', () => {
    const a = proposal({ id: 'a', at: '2026-12-06T12:00:00Z' });
    const b = proposal({ id: 'b', at: '2026-12-06T11:00:00Z' });
    expect(
      (
        mergeKeeperJson(
          { format: 1, prs: {}, proposals: [a] },
          { format: 1, prs: {}, proposals: [b] },
        ) as KeeperFile
      ).proposals.map((p) => p.id),
    ).toEqual(['b', 'a']);
    expect(mergeKeeperJson('<<<<<<<', null)).toEqual(emptyKeeper());
    // A newer Shellie's file is kept whole, whichever side it is on.
    const newer = { format: 2, prs: {}, proposals: [a], more: true };
    const mine = { format: 1, prs: {}, proposals: [b], questions: [] };
    expect(mergeKeeperJson(mine, newer)).toBe(newer);
    expect(mergeKeeperJson(newer, mine)).toBe(newer);
    expect(keeperOf({ format: 2 })).toEqual(emptyKeeper());
  });
});

describe('a proposal that is already there', () => {
  const have = file({ proposals: [proposal()] });
  it('same page and section from the same item or a shared pull request: a duplicate', () => {
    expect(
      isDuplicate(have, {
        page: 'wiki/orders.md',
        section: 'reordering ',
        itemId: 7,
        prs: [],
      }),
    ).toBe(true);
    expect(
      isDuplicate(have, {
        page: 'wiki/Orders.md',
        section: 'Reordering',
        itemId: 9,
        prs: [8],
      }),
    ).toBe(true);
  });
  it('another section, another source, or an answered one: not', () => {
    expect(
      isDuplicate(have, {
        page: 'wiki/orders.md',
        section: 'Cancelling',
        itemId: 7,
        prs: [8],
      }),
    ).toBe(false);
    expect(
      isDuplicate(have, {
        page: 'wiki/orders.md',
        section: 'Reordering',
        itemId: 9,
        prs: [10],
      }),
    ).toBe(false);
    expect(
      isDuplicate(
        file({
          proposals: [
            proposal(answered('declined', 'A', '2026-12-06T11:00:00Z')),
          ],
        }),
        {
          page: 'wiki/orders.md',
          section: 'Reordering',
          itemId: 7,
          prs: [8],
        },
      ),
    ).toBe(false);
  });
});

describe('applying a proposal', () => {
  const p = {
    before: 'copies every line',
    after: 'copies $& only orderable lines',
  };
  it('replaces the one place, with the new text taken as it is', () => {
    expect(
      applyProposal('# Orders\n\nReordering copies every line.\n', p),
    ).toEqual({
      text: '# Orders\n\nReordering copies $& only orderable lines.\n',
    });
  });
  it('is stale when the page moved on: the text is gone, or there twice', () => {
    expect(applyProposal('# Orders\n\nReordering copies lines.\n', p)).toBe(
      'stale',
    );
    expect(applyProposal('copies every line; copies every line', p)).toBe(
      'stale',
    );
    expect(applyProposal(null, p)).toBe('stale');
  });
  it('a new page is written only while it is not there', () => {
    expect(applyProposal(null, { before: '', after: '# New' })).toEqual({
      text: '# New\n',
    });
    expect(
      applyProposal('# Someone made it', { before: '', after: '# New' }),
    ).toBe('stale');
  });
  it('counts occurrences', () => {
    expect(occurrences('aaa', 'aa')).toBe(1);
    expect(occurrences('abab', 'ab')).toBe(2);
    expect(occurrences('abc', '')).toBe(0);
  });
});
