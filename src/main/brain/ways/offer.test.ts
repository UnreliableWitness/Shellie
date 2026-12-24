import { describe, expect, it } from 'vitest';
import {
  readsAsSteps,
  stepsOf,
  WAY_LIMITS,
  type WayRow,
} from '../../../shared/ways';
import { botWayPage, waysFor, waysText } from './offer';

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
  record: { used: 0, good: 0, mixed: 0, bad: 0, open: 0, steps: [] },
  changed: null,
  seenIn: [],
  loose: false,
  ...over,
});
const pagesOf = (ways: WayRow[], ...texts: string[]) =>
  waysFor(ways, texts).map((w) => w.page);

describe('waysFor', () => {
  it('still gives a proven way', () => {
    const given = waysFor(
      [way('billing-export', { state: 'proven' })],
      ['Fix the billing export'],
    );
    expect(given.map((w) => w.as)).toEqual(['try']);
  });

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

  it('marks what reaches another system for a bot, without a word of it', () => {
    const text = waysText(given, { bot: true });
    expect(text).toContain(
      '2. (Not yours to do: this step reaches another system.)\nEnds well when',
    );
    expect(text).not.toMatch(/GET \/invoices|Compare/);
  });

  it('tells only a bot to leave every other system alone', () => {
    const rule =
      'Do nothing that reaches a system outside these repositories, whether a step is marked or not.';
    expect(waysText(given, { bot: true })).toContain(rule);
    expect(waysText(given)).not.toContain(rule);
  });

  it('names no page to a bot that did not get them, and leaves out the ways it cannot open', () => {
    expect(given.some((w) => !w.full)).toBe(true);
    const text = waysText(given, { bot: true });
    expect(heads(text)).toHaveLength(WAY_LIMITS.full);
    expect(text).not.toMatch(/wiki\/way-|when you find yourself there/);
    expect(waysText(given, { bot: true, pages: true })).toContain(
      'Also, when you find yourself there:\n- When',
    );
  });

  it('takes a step with an address for one that reaches another system, for a bot', () => {
    const [w] = waysFor(
      [
        way('a', {
          steps: [
            {
              do: 'Ask.',
              needs: '`curl https://billing.test/x`',
              outside: false,
            },
            { do: 'Open `https://billing.test`.', needs: '', outside: false },
            { do: 'Test.', needs: '`npm test`', outside: false },
          ],
        }),
      ],
      ['the billing export'],
    );
    const text = waysText([w], { bot: true });
    expect(text).toContain(
      '1. (Not yours to do: this step reaches another system.)\n2. (Not yours to do: this step reaches another system.)\n3. Test.\n   Needs: `npm test`\n',
    );
    expect(waysText([w])).toContain('Needs: `curl https://billing.test/x`');
  });

  const fromPage = (page: string) => [
    way('a', { steps: stepsOf(page), loose: !readsAsSteps(page) }),
  ];

  it.each([
    [
      'the mark past the limit',
      `- Ask the billing API. ${'Read what it says. '.repeat(3)}\n  Needs: \`curl https://billing.test/x ${'-v '.repeat(60)}\`\n- Then ask again. *(reaches another system)*`,
    ],
    [
      'the needs before the mark',
      '- Ask.\n  Needs: `curl https://billing.test/x` *(reaches another system)*',
    ],
  ])('gives a bot no way that does not read as steps: %s', (_, page) => {
    const bot = waysFor(fromPage(page), ['the billing export'], { bot: true });
    expect(bot).toEqual([]);
    const person = waysFor(fromPage(page), ['the billing export']);
    expect(person[0].steps).toHaveLength(1);
    expect(waysText(person)).toContain('curl');
    expect(waysText(person, { bot: true })).toBe('');
  });

  it.each([
    [
      'a command without backticks',
      'Send *(reaches another system)* with curl -X POST https://api.test/x -d @f.',
    ],
    ['one that nobody marked', 'Send it with curl -X POST https://api.test/x.'],
    [
      'backticks in backticks',
      'Send ``a `curl -X POST x` b`` now. *(reaches another system)*',
    ],
  ])('gives a bot no word of an outside step: %s', (_, what) => {
    const [w] = waysFor(
      fromPage(`1. ${what}\n2. Test.`),
      ['the billing export'],
      { bot: true },
    );
    const lines = `1. (Not yours to do: this step reaches another system.)\n2. Test.\n`;
    expect(waysText([w], { bot: true })).toContain(lines);
    expect(botWayPage(w)).toContain(lines);
    for (const text of [waysText([w], { bot: true }), botWayPage(w)])
      expect(text).not.toMatch(/curl|Send/);
  });

  it("gives a bot no word of an outside step's text, nor what it needs", () => {
    const hand = waysFor(
      fromPage(
        '1. Ask. Needs: `curl x` *(reaches another system)*\n2. Send *(reaches another system)* with `curl y`.',
      ),
      ['the billing export'],
      { bot: true },
    );
    const text = waysText(hand, { bot: true });
    expect(text).toContain(
      '1. (Not yours to do: this step reaches another system.)\n2. (Not yours to do: this step reaches another system.)\n',
    );
    expect(text).not.toContain('curl');
  });
});
