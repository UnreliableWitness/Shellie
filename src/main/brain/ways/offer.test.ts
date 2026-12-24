import { describe, expect, it } from 'vitest';
import { stepsOf, WAY_LIMITS, type WayRow } from '../../../shared/ways';
import { waysFor, waysText } from './offer';

const steps = (what: string): WayRow['steps'] => [
  { do: what, needs: '', outside: false },
];
const way = (name: string, over: Partial<WayRow> = {}): WayRow => ({
  page: `wiki/way-${name}.md`,
  title: name,
  when: 'the billing export changes',
  steps: steps('Run it once on real data.'),
  ends: '',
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

  it('never gives a removed one', () => {
    expect(
      pagesOf([way('b', { state: 'removed' })], 'Fix the billing export'),
    ).toEqual([]);
  });

  it('gives three in full and names five more, the pinned first', () => {
    const many = Array.from({ length: 12 }, (_, i) => way(`w${i}`));
    const given = waysFor(
      [...many, way('z-pinned', { state: 'pinned' })],
      ['Fix the billing export'],
    );
    expect(given.map((w) => w.full)).toEqual([
      ...Array<boolean>(WAY_LIMITS.full).fill(true),
      ...Array<boolean>(WAY_LIMITS.named).fill(false),
    ]);
    expect(given[0].page).toBe('wiki/way-z-pinned.md');
  });

  it("counts the steps' words, what they need too", () => {
    const ways = [
      way('export-a', { title: 'A' }),
      way('export-b', {
        title: 'B',
        steps: [
          { do: 'Send it.', needs: 'The ledger template.', outside: false },
        ],
      }),
    ];
    expect(pagesOf(ways, 'Billing export ledger template')).toEqual([
      'wiki/way-export-b.md',
      'wiki/way-export-a.md',
    ]);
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
        [way('billing', { when: '' }), way('export', { steps: steps(' \n') })],
        'Fix the billing export',
      ),
    ).toEqual([]);
  });

  it('gives no page whose name would not read as it is', () => {
    const odd = ['a`b', 'a\u200Bb', 'a  b', 'a\nb'].map((n) => way(n));
    expect(pagesOf([...odd, way('plain')], 'Fix the billing export')).toEqual([
      'wiki/way-plain.md',
    ]);
  });

  it('gives no character a reader of the page does not see', () => {
    const tag = String.fromCodePoint(0xe0041);
    const [w] = waysFor(
      [
        way('a', {
          when: `the bil\u200Bling export\u202E changes${tag}`,
          steps: [
            {
              do: `Run\u2060 it\u00AD once.\u0007 Really.${tag}`,
              needs: `The\u200B test\u202E data.${tag}`,
              outside: false,
            },
          ],
          ends: `the\u2060 totals match.${tag}`,
        }),
      ],
      ['billing'],
    );
    expect(w).toMatchObject({
      when: 'the billing export changes',
      steps: [{ do: 'Run it once. Really.', needs: 'The test data.' }],
      ends: 'the totals match',
    });
  });

  it('gives a way whose text could not be read as steps as its one step', () => {
    const [w] = waysFor(
      [
        way('a', {
          steps: stepsOf(`Free words.\n\n## Two\n${'x'.repeat(2000)}`),
        }),
      ],
      ['billing'],
    );
    expect(w.steps).toHaveLength(1);
    expect(w.steps[0].do.startsWith('Free words. ## Two x')).toBe(true);
    expect(w.steps[0].do).toHaveLength(WAY_LIMITS.step);
  });
});

describe('waysText', () => {
  const given = waysFor(
    [
      way('a', {
        state: 'pinned',
        steps: [
          { do: 'Run it once on real data.', needs: '', outside: false },
          {
            do: 'Compare with the invoices.',
            needs: '`GET /invoices/{id}` on the billing API.',
            outside: true,
          },
        ],
        ends: 'the totals match.',
      }),
      way('b', {
        when: 'When billing is slow.',
        steps: steps('Measure first.'),
      }),
      way('c', { when: 'billing is new' }),
      way('d', { when: 'billing is old' }),
    ],
    ['the billing export changes'],
  );
  const heads = (text: string) =>
    text.split('\n').filter((l) => l.startsWith('#### '));

  it('is nothing without ways', () => {
    expect(waysText([])).toBe('');
    expect(waysText([], { pages: true, bot: true })).toBe('');
  });

  it('gives the full ways step by step and names the rest', () => {
    const text = waysText(given);
    expect(text).toContain(`### Ways of working that fit this work

How this kind of work went well on this project. Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why.

#### When the billing export changes
1. Run it once on real data.
2. Compare with the invoices.
   Needs: \`GET /invoices/{id}\` on the billing API.
Ends well when the totals match.
`);
    expect(heads(text)).toHaveLength(WAY_LIMITS.full);
    expect(text).toContain('(worth trying)');
    expect(text).toMatch(
      /\n\nAlso, when you find yourself there:\n- When [^\n:]+ \(`wiki\/way-[b-d]\.md`\)\n$/,
    );
    expect(text).not.toContain('Not yours to do');
    expect(text).not.toContain('reaches another system');
  });

  it('marks what reaches another system for a bot, without what it needs', () => {
    const text = waysText(given, { bot: true });
    expect(text).toContain(
      '2. (Not yours to do: it reaches another system.) Compare with the invoices.\nEnds well when',
    );
    expect(text).not.toContain('GET /invoices');
  });

  it('tells only a bot to leave every other system alone', () => {
    const rule =
      'Do nothing that reaches a system outside these repositories, whether a step is marked or not.';
    expect(waysText(given, { bot: true })).toContain(rule);
    expect(waysText(given)).not.toContain(rule);
  });

  it('finds the mark for a bot wherever a hand-edited page holds it', () => {
    const page =
      '- Ask the billing API. *(reaches another system)*\n  Needs: `curl https://billing.test/x`';
    const hand = waysFor(
      [way('a', { steps: stepsOf(page) })],
      ['the billing export'],
    );
    const text = waysText(hand, { bot: true });
    expect(text).toContain(
      '1. (Not yours to do: it reaches another system.) - Ask the billing API.\n',
    );
    expect(text).not.toContain('curl');
    expect(text).not.toContain('*(');
    expect(waysText(hand)).toContain('curl');
  });

  it('leaves out what a step needs when the mark stands there', () => {
    const hand = waysFor(
      [
        way('a', {
          steps: [
            {
              do: 'Ask.',
              needs: '`curl x` (Reaches another system)',
              outside: false,
            },
          ],
        }),
      ],
      ['the billing export'],
    );
    const text = waysText(hand, { bot: true });
    expect(text).toContain(
      '1. (Not yours to do: it reaches another system.) Ask.\n',
    );
    expect(text).not.toContain('curl');
  });

  it('names the pages of the full ways too when asked', () => {
    expect(waysText(given, { pages: true })).toContain(
      '#### When the billing export changes (`wiki/way-a.md`)\n',
    );
  });
});
