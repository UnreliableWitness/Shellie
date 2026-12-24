import { describe, expect, it } from 'vitest';
import { WAY_LIMITS, type WayRow } from '../../../shared/ways';
import { waysFor, waysText } from './offer';

const way = (name: string, over: Partial<WayRow> = {}): WayRow => ({
  page: `wiki/way-${name}.md`,
  title: name,
  when: 'the billing export changes',
  do: 'Run it once on real data.',
  state: 'trying',
  setByPerson: false,
  seenIn: [],
  ...over,
});
const pagesOf = (ways: WayRow[], ...texts: string[]) =>
  waysFor(ways, texts).map((w) => w.page);

describe('waysFor', () => {
  it('gives a pinned way before one being tried that fits better', () => {
    const given = waysFor(
      [
        way('billing-export', { title: 'Billing export' }),
        way('ledger', { when: 'the billing ledger moves', state: 'pinned' }),
      ],
      ['Fix the billing export'],
    );
    expect(given.map((w) => [w.page, w.as])).toEqual([
      ['wiki/way-ledger.md', 'how'],
      ['wiki/way-billing-export.md', 'try'],
    ]);
  });

  it('puts the closest first among ways of one state', () => {
    expect(
      pagesOf(
        [
          way('ledger', { when: 'the billing ledger moves' }),
          way('export', { title: 'Billing export' }),
        ],
        'Fix the billing export',
      ),
    ).toEqual(['wiki/way-export.md', 'wiki/way-ledger.md']);
  });

  it('keeps a pinned way that fits a little beside one being tried that fits very well', () => {
    const strong = way('export', {
      title: 'Billing export invoice currency rounding',
      when: 'the billing export rounds an invoice currency',
    });
    const weak = way('notes', {
      title: 'Notes',
      when: 'a customer reads about an invoice',
      state: 'pinned',
    });
    const work = 'Billing export: invoice currency rounding';
    expect(pagesOf([strong, weak], work)).toEqual([
      'wiki/way-notes.md',
      'wiki/way-export.md',
    ]);
  });

  it('never gives a new or a removed one', () => {
    expect(
      pagesOf(
        [way('a', { state: 'new' }), way('b', { state: 'removed' })],
        'Fix the billing export',
      ),
    ).toEqual([]);
  });

  it('gives at most 8, the pinned ones among them wherever they stand', () => {
    const many = Array.from({ length: 12 }, (_, i) => way(`w${i}`));
    const given = pagesOf(
      [...many, way('z-pinned', { state: 'pinned' })],
      'Fix the billing export',
    );
    expect(given).toHaveLength(WAY_LIMITS.given);
    expect(given[0]).toBe('wiki/way-z-pinned.md');
  });

  it('gives none for work that shares no word, pinned or not', () => {
    const ways = [way('a'), way('b', { state: 'pinned' })];
    expect(pagesOf(ways, 'Paint the shed')).toEqual([]);
    expect(pagesOf(ways)).toEqual([]);
    expect(pagesOf([], 'Fix the billing export')).toEqual([]);
  });

  it('leaves out a page that does not say when or what', () => {
    expect(
      pagesOf(
        [way('billing', { when: '' }), way('export', { do: ' \n' })],
        'Fix the billing export',
      ),
    ).toEqual([]);
  });

  it('gives no character a reader of the page does not see', () => {
    const tag = String.fromCodePoint(0xe0041);
    const [w] = waysFor(
      [
        way('a', {
          when: `the bil\u200Bling export\u202E changes${tag}`,
          do: `Run\u2060 it\u00AD once.\u0007 Really.${tag}`,
        }),
      ],
      ['billing'],
    );
    expect(w.when).toBe('the billing export changes');
    expect(w.do).toBe('Run it once. Really.');
  });

  it('keeps each way on one line and short', () => {
    const [w] = waysFor(
      [way('a', { do: `One.\n\n## Two\n${'x'.repeat(2000)}` })],
      ['billing'],
    );
    expect(w.do.startsWith('One. ## Two x')).toBe(true);
    expect(w.do).toHaveLength(WAY_LIMITS.do);
  });
});

describe('waysText', () => {
  const given = waysFor(
    [
      way('a', { state: 'pinned' }),
      way('b', { when: 'When billing is slow.', do: 'Measure first.' }),
    ],
    ['the billing export'],
  );

  it('is nothing without ways', () => {
    expect(waysText([])).toBe('');
    expect(waysText([], { pages: true })).toBe('');
  });

  it('says what to follow and what is worth trying', () => {
    expect(waysText(given)).toBe(`### Ways of working that fit this work

How people on this project work when it goes well. Work this way unless the person you work for says otherwise; a line marked worth trying is a suggestion.

- When the billing export changes: Run it once on real data.
- Worth trying. When billing is slow: Measure first.
`);
  });

  it('names the pages for a bot', () => {
    expect(waysText(given, { pages: true })).toContain(
      '- When the billing export changes: Run it once on real data. (`wiki/way-a.md`)\n',
    );
  });
});
