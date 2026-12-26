import { describe, expect, it } from 'vitest';
import {
  readsAsSteps,
  stepsOf,
  WAY_LIMITS,
  wayState,
  type WayRow,
  type WayUse,
} from '../../../shared/ways';
import {
  botWayPage,
  ideasOf,
  momentText,
  waysByMoment,
  waysFor,
  waysText,
} from './offer';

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
  figures: {
    cost: null,
    time: null,
    dear: false,
    slow: false,
    rounds: null,
    given: 0,
    followed: 0,
    otherWay: { n: 0, good: 0 },
  },
  changed: null,
  into: null,
  merged: [],
  seenIn: [],
  loose: false,
  ...over,
});
const pagesOf = (ways: WayRow[], ...texts: string[]) =>
  waysFor(ways, texts).map((w) => w.page);

describe('waysFor', () => {
  it('gives a proven way as what worked here, before one being tried that fits better', () => {
    const given = waysFor(
      [
        way('billing-export', { title: 'Billing export' }),
        way('ledger', { when: 'the billing ledger moves', state: 'proven' }),
      ],
      ['Fix the billing export'],
    );
    expect(given.map((w) => [w.page, w.as])).toEqual([
      ['wiki/way-ledger.md', 'worked'],
      ['wiki/way-billing-export.md', 'try'],
    ]);
  });

  it('gives the pinned before the proven, and those before the ones being tried', () => {
    const ways = [
      way('a-trying'),
      way('b-proven', { state: 'proven' }),
      way('c-pinned', { state: 'pinned' }),
    ];
    expect(pagesOf(ways, 'Fix the billing export')).toEqual([
      'wiki/way-c-pinned.md',
      'wiki/way-b-proven.md',
      'wiki/way-a-trying.md',
    ]);
  });

  const costing = (
    cost: number | null,
    time: number | null = null,
  ): Pick<WayRow, 'state' | 'figures'> => ({
    state: 'proven',
    figures: { ...way('x').figures, cost, time },
  });

  it('gives the pinned, then the proven by what they cost, then those being tried, a costly one last', () => {
    const ways = [
      way('g-costly', {
        state: 'costly',
        figures: { ...way('x').figures, cost: 0.5, time: 2, slow: true },
      }),
      way('f-trying'),
      way('e-dearer', costing(1.3)),
      way('d-unknown', costing(null)),
      way('c-alike', costing(1)),
      way('b-cheap', costing(0.6)),
      way('a-pinned', { state: 'pinned' }),
    ].map((w) => ({ ...w, title: 'Same' }));
    const order = [
      'wiki/way-a-pinned.md',
      'wiki/way-b-cheap.md',
      'wiki/way-c-alike.md',
      'wiki/way-d-unknown.md',
      'wiki/way-e-dearer.md',
      'wiki/way-f-trying.md',
      'wiki/way-g-costly.md',
    ];
    expect(pagesOf(ways, 'Fix the billing export')).toEqual(order);
    expect(pagesOf([...ways].reverse(), 'Fix the billing export')).toEqual(
      order,
    );
    expect(
      waysFor(ways, ['Fix the billing export'], { bot: true }).map(
        (w) => w.page,
      ),
      // A bot tries one at a time.
    ).toEqual(order.slice(0, -1));
  });

  it('names the ways a bot was given, without one that is gone', () => {
    const ways = [
      way('a', {
        state: 'pinned',
        record: { ...way('x').record, good: 5, mixed: 1, bad: 0, open: 2 },
      }),
      way('b', { state: 'removed' }),
    ];
    expect(
      ideasOf(
        ways,
        ['a', 'b', 'c'].map((n) => ({ page: `wiki/way-${n}.md` })),
      ),
    ).toEqual([
      {
        page: 'wiki/way-a.md',
        when: ways[0].when,
        as: 'rule',
        ended: 6,
        good: 5,
      },
    ]);
  });

  it('gives the faster first of proven ways that cost the same', () => {
    const ways = [
      way('a', costing(0.9, 1.4)),
      way('b', costing(0.9)),
      way('c', costing(0.9, 0.7)),
      way('d', costing(null, 1.2)),
      way('e', costing(null, 0.8)),
    ];
    expect(pagesOf(ways, 'Fix the billing export')).toEqual(
      ['c', 'b', 'a', 'e', 'd'].map((n) => `wiki/way-${n}.md`),
    );
  });

  it('gives a cheaper proven way before one that fits better', () => {
    const ways = [
      way('export', { title: 'Billing export', ...costing(1.2) }),
      way('ledger', { when: 'the billing ledger moves', ...costing(0.7) }),
    ];
    expect(pagesOf(ways, 'Fix the billing export')).toEqual([
      'wiki/way-ledger.md',
      'wiki/way-export.md',
    ]);
  });

  it('gives a costly way as one worth trying, last of those, and says nothing of its cost', () => {
    const costly = way('z', { when: 'billing is dull', state: 'costly' });
    const work = ['Fix the billing export'];
    const inFull = waysFor([costly, way('a')], work);
    const named = waysFor([costly, way('a'), way('b'), way('c')], work);
    expect(inFull.at(-1)).toMatchObject({
      page: 'wiki/way-z.md',
      as: 'try',
      full: true,
    });
    expect(named.at(-1)).toMatchObject({
      page: 'wiki/way-z.md',
      as: 'try',
      full: false,
    });
    for (const given of [inFull, named]) {
      const text = waysText(given);
      expect(text).toContain('#### Worth trying');
      expect(text).not.toContain('#### What worked here before');
      expect(text.indexOf('billing is dull')).toBeGreaterThan(
        text.lastIndexOf('the billing export changes'),
      );
      expect(text).not.toMatch(/cost|dear|slow/i);
    }
  });

  it('gives a doubtful way to nobody', () => {
    const ways = [way('a', { state: 'doubtful' })];
    expect(pagesOf(ways, 'Fix the billing export')).toEqual([]);
    expect(waysFor(ways, ['Fix the billing export'], { bot: true })).toEqual(
      [],
    );
  });

  it('still gives a pinned way whose last three uses ended bad', () => {
    const page = 'wiki/way-a.md';
    const bad: WayUse[] = [1, 2, 3].map((n) => ({
      format: 1,
      work: `item-${n}`,
      title: 'Made up',
      at: `2026-01-0${n}T00:00:00.000Z`,
      install: 'abcdefgh',
      by: 'person',
      ways: [{ page, steps: [1], of: 1 }],
      end: 'bad',
      endAt: `2026-01-0${n}T00:00:00.000Z`,
    }));
    const { figures } = way('a');
    expect(wayState(null, bad, page, null, [], figures)).toBe('doubtful');
    const state = wayState('pinned', bad, page, null, [], figures);
    expect(pagesOf([way('a', { state })], 'Fix the billing export')).toEqual([
      page,
    ]);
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
      ['wiki/way-ledger.md', 'rule'],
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
    text.split('\n').filter((l) => l.startsWith('##### '));
  const IDEAS =
    'Ideas from earlier work on this project, not orders. Use what helps. When you see a better route, take it, and say in a line what you did instead and why.';
  const RULES =
    'Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why.';
  const kinds = (text: string) =>
    text.split('\n').filter((l) => l.startsWith('#### '));

  it('is nothing without ways', () => {
    expect(waysText([])).toBe('');
    expect(waysText([], { pages: true, bot: true })).toBe('');
  });

  it('gives the full ways step by step and names the rest', () => {
    const text = waysText(given);
    expect(text).toContain(`### Ways of working that fit this work

#### Rules on this project

Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why.

##### When the billing export changes
1. Run it once on real data.
2. Compare with the invoices.
   Needs: \`GET /invoices/{id}\` on the billing API.
Ends well when the totals match.
`);
    expect(heads(text)).toHaveLength(WAY_LIMITS.full);
    expect(kinds(text)).toEqual([
      '#### Rules on this project',
      '#### Worth trying',
    ]);
    expect(text).toContain(`#### Worth trying\n\n${IDEAS}\n\n##### When`);
    expect(text).not.toContain('(worth trying');
    expect(text).toMatch(
      /\n\nAlso, when you find yourself there:\n- When [^\n:]+ \(`wiki\/way-[b-d]\.md`\)\n$/,
    );
    expect(text).not.toContain('Not yours to do');
    expect(text).not.toContain('reaches another system');
  });

  const of = (states: WayRow['state'][]) =>
    waysFor(
      states.map((state, i) => way(`w${i}`, { state })),
      ['Fix the billing export'],
    );

  it('writes no heading for a kind with no way', () => {
    expect(kinds(waysText(of(['trying'])))).toEqual(['#### Worth trying']);
    expect(kinds(waysText(of(['proven'])))).toEqual([
      '#### What worked here before',
    ]);
    expect(kinds(waysText(of(['pinned'])))).toEqual([
      '#### Rules on this project',
    ]);
  });

  it('says that a pinned way binds and that all others are ideas, once, each only when there are any', () => {
    const times = (text: string, part: string) => text.split(part).length - 1;
    const ideas = waysText(of(['proven', 'trying', 'costly']));
    expect(times(ideas, IDEAS)).toBe(1);
    expect(ideas).not.toMatch(/in order|which step you left out/);
    const pinned = waysText(of(['pinned']));
    expect(pinned).toContain(RULES);
    expect(pinned).not.toContain('Ideas');
    const all = waysText(of(['pinned', 'proven', 'trying']));
    expect(kinds(all)).toEqual([
      '#### Rules on this project',
      '#### What worked here before',
      '#### Worth trying',
    ]);
    // Under the ideas, never where it would seem to be about the rules.
    expect(all).toContain(`#### What worked here before\n\n${IDEAS}`);
    expect([times(all, IDEAS), times(all, RULES)]).toEqual([1, 1]);
  });

  it('names a way under the heading of its kind', () => {
    const text = waysText(
      of(['proven', 'proven', 'proven', 'proven', 'trying']),
    );
    const [, how, trying] = text.split(/^#### .+$/m);
    expect(how).toContain(
      'Also, when you find yourself there:\n- When the billing export changes (`wiki/way-w3.md`)',
    );
    expect(how).not.toContain('way-w4');
    expect(trying).toBe(
      '\n\nWhen you find yourself there:\n- When the billing export changes (`wiki/way-w4.md`)\n',
    );
  });

  it('writes no heading for ways a bot is not told', () => {
    const given = of(['proven', 'proven', 'proven', 'trying']);
    expect(kinds(waysText(given, { bot: true }))).toEqual([
      '#### What worked here before',
    ]);
  });

  it('says on the first line of the page a bot gets which kind it is', () => {
    const first = (state: WayRow['state']) =>
      botWayPage(of([state])[0])
        .split('---\n\n')[1]
        .split('\n')[0];
    const when = 'When the billing export changes';
    expect(first('pinned')).toBe(`${when} (a rule on this project)`);
    expect(first('proven')).toBe(
      `${when} (worked here before: an idea, not an order)`,
    );
    expect(first('trying')).toBe(
      `${when} (worth trying: an idea, not an order)`,
    );
    expect(first('costly')).toBe(first('trying'));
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
    // In both kinds.
    const both = waysText(of(['pinned', 'proven']), { bot: true });
    expect(both).toContain(`${RULES} ${rule}`);
    expect(both).toContain(`${IDEAS} ${rule}`);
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

  it('gives the Implementer a way that does not read as steps too, but none for the review and one to try', () => {
    const o = { builds: true };
    const texts = ['the billing export'];
    expect(
      waysFor(fromPage('- Ask.\n- Then ask again.'), texts, o),
    ).toHaveLength(1);
    expect(waysFor([way('a', { moment: 'review' })], texts, o)).toEqual([]);
    const tried = [
      way('a', { state: 'trying' }),
      way('b', { state: 'trying' }),
    ];
    expect(waysFor(tried, texts, o)).toHaveLength(1);
  });
});

describe('waysByMoment', () => {
  const VAT = ['The invoice shows no VAT rate for credit notes'];
  const of = (
    ways: WayRow[],
    o: { builds?: boolean } = {},
    given: Parameters<typeof waysByMoment>[2] = [],
  ) =>
    waysByMoment(ways, VAT, given, o).map((m) => [
      m.moment,
      ...m.ways.map((w) => `${w.page.slice(9, -3)}${w.full ? '' : ' by name'}`),
    ]);
  const stub = way('stub', {
    when: 'an integration test calls a backend',
    state: 'pinned',
    moment: 'tests',
  });

  it('gives the way of a moment to work whose words say nothing of it', () => {
    expect(waysFor([stub], VAT)).toEqual([]);
    expect(of([stub, way('other')])).toEqual([['tests', 'stub']]);
  });

  it('gives every rule in full, then the closest ideas, and the rest by name', () => {
    const rules = [1, 2, 3, 4].map((n) =>
      way(`rule-${n}`, { state: 'pinned', moment: 'code' }),
    );
    const ideas = [1, 2, 3, 4, 5, 6].map((n) =>
      way(`idea-${n}`, {
        state: 'proven',
        moment: 'tests',
        ...(n === 6 ? { when: 'an invoice is tested' } : {}),
      }),
    );
    expect(of([...ideas, ...rules])).toEqual([
      ['code', 'rule-1', 'rule-2', 'rule-3', 'rule-4'],
      [
        'tests',
        'idea-6',
        'idea-1',
        'idea-2',
        'idea-3 by name',
        'idea-4 by name',
        'idea-5 by name',
      ],
    ]);
  });

  it('leaves out what is doubtful or removed, and what the brief has in full', () => {
    const at = (name: string, over: Partial<WayRow>) =>
      way(name, { moment: 'tests', ...over });
    expect(
      of([at('a', { state: 'doubtful' }), at('b', { state: 'removed' })]),
    ).toEqual([]);
    const both = [stub];
    const texts = ['Write an integration test for the backend'];
    expect(of(both, {}, waysFor(both, texts))).toEqual([]);
  });

  it('gives the Implementer none for the review, and one to try per moment', () => {
    const ways = [
      way('r', { moment: 'review', state: 'pinned' }),
      way('t1', { moment: 'tests' }),
      way('t2', { moment: 'tests' }),
      way('c1', { moment: 'code' }),
    ];
    expect(of(ways, { builds: true })).toEqual([
      ['code', 'c1'],
      ['tests', 't1'],
    ]);
    expect(of(ways).at(-1)).toEqual(['review', 'r']);
  });

  it('says what binds and what does not, with the page of each', () => {
    const [{ ways }] = waysByMoment(
      [stub, way('unit', { moment: 'tests', state: 'proven' })],
      VAT,
      [],
    );
    const text = momentText(
      [...ways, { ...ways[1], page: 'wiki/way-more.md', full: false }],
      '/brain/',
    );
    expect(text).toContain(
      '## When an integration test calls a backend (a rule on this project, `wiki/way-stub.md`)\n1. Run it once on real data.',
    );
    expect(text).toContain('worked here before: an idea, not an order');
    expect(text).toContain('(`/brain/wiki/way-more.md`)');
  });
});
