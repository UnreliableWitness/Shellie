import { describe, expect, it } from 'vitest';
import type { BrainBook, BrainPageRow } from '../../../../shared/brain';
import { newPathsSince } from '../newPaths';
import { CARD_HALF } from './skyCamera';
import { partThreads, skyFacts, skyLayout, skyMatches } from './skyLayout';

const TODAY = Date.parse('2026-11-26');
const row = (name: string, over: Partial<BrainPageRow> = {}): BrainPageRow => ({
  path: `wiki/${name}.md`,
  title: name,
  summary: '',
  type: 'subject',
  lastUpdated: '2026-11-26',
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
  repositories: [],
  repository: null,
  ...over,
});
const p = (name: string) => `wiki/${name}.md`;
const book = (...chapters: [string, string[]][]): BrainBook => ({
  chapters: chapters.map(([title, pages]) => ({
    title,
    summary: '',
    intro: '',
    pages: pages.map(p),
  })),
});
const sky = (
  rows: BrainPageRow[],
  b: BrainBook | null = null,
  fresh: string[] = [],
  max?: number,
) => skyLayout(rows, b, new Set(fresh.map(p)), TODAY, max);
const star = (s: ReturnType<typeof sky>, name: string) =>
  s.stars.find((x) => x.path === p(name))!;

describe('skyLayout', () => {
  it('follows the book: a cluster per chapter in order, numbered from 1', () => {
    const s = sky(
      [row('a'), row('b'), row('c')],
      book(['One', ['a']], ['Two', ['b']], ['Three', ['c']]),
    );
    expect(s.clusters.map((c) => [c.number, c.title])).toEqual([
      [1, 'One'],
      [2, 'Two'],
      [3, 'Three'],
    ]);
    expect(['a', 'b', 'c'].map((n) => star(s, n).cluster)).toEqual([0, 1, 2]);
  });

  it('puts pages no chapter lists in Back of the book, whatever their type', () => {
    const s = sky(
      [row('a'), row('d', { type: 'decision' }), row('loose')],
      book(['One', ['a']]),
    );
    expect(s.clusters.map((c) => [c.number, c.title])).toEqual([
      [1, 'One'],
      [0, 'Back of the book'],
    ]);
    expect(star(s, 'd').cluster).toBe(1);
    expect(star(s, 'loose').cluster).toBe(1);
  });

  it('has no Back of the book when every page is placed', () => {
    const s = sky([row('a')], book(['One', ['a']]));
    expect(s.clusters.map((c) => c.title)).toEqual(['One']);
  });

  it('clusters by type without a book, in BRAIN_PAGE_TYPES order, skipping empty types', () => {
    const s = sky([
      row('m', { type: 'meeting' }),
      row('c', { type: 'component' }),
      row('s'),
    ]);
    expect(s.clusters.map((c) => [c.number, c.title])).toEqual([
      [0, 'Subjects'],
      [0, 'Components'],
      [0, 'Meetings'],
    ]);
    expect(star(s, 'm').cluster).toBe(2);
  });

  it('counts a link once whichever way it points and ignores sources and missing pages', () => {
    const s = sky([
      row('a', { linkedFrom: [p('b'), 'sources/x.md', p('gone'), p('a')] }),
      row('b', { linkedFrom: [p('a')] }),
    ]);
    expect(s.links).toHaveLength(1);
    expect(star(s, 'a').links).toEqual([s.stars.indexOf(star(s, 'b'))]);
    expect(star(s, 'b').links).toEqual([s.stars.indexOf(star(s, 'a'))]);
  });

  it('sizes by links and brightens by freshness', () => {
    const s = sky([
      row('hub', { linkedFrom: [p('x'), p('y')], verified: '2026-11-26' }),
      row('x'),
      row('y'),
      row('alone', { lastUpdated: null }),
    ]);
    expect(star(s, 'alone').size).toBeCloseTo(6.5);
    expect(star(s, 'hub').size).toBeCloseTo(15.5);
    expect(star(s, 'x').bright).toBeCloseTo(1);
    expect(star(s, 'hub').bright).toBeCloseTo(1.12);
    expect(star(s, 'alone').ageDays).toBe(200);
    expect(star(s, 'alone').bright).toBeLessThan(0.4);
  });

  it('marks the new pages', () => {
    const s = sky([row('a'), row('b')], null, ['b']);
    expect([star(s, 'a').isNew, star(s, 'b').isNew]).toEqual([false, true]);
  });

  it('places a page listed in two chapters once, in the first, and skips a listed path without a row', () => {
    const s = sky(
      [row('a'), row('b')],
      book(['One', ['a', 'ghost']], ['Two', ['a', 'b']]),
    );
    expect(s.stars).toHaveLength(2);
    expect(star(s, 'a').cluster).toBe(0);
    expect(star(s, 'b').cluster).toBe(1);
  });

  it('gives the same sky for the same input, with every star at a finite place', () => {
    const rows = [row('a', { linkedFrom: [p('b')] }), row('b'), row('c')];
    const one = sky(rows, book(['One', ['a', 'b']]));
    expect(sky(rows, book(['One', ['a', 'b']]))).toEqual(one);
    for (const s of one.stars)
      expect([s.x, s.y, s.z].every(Number.isFinite)).toBe(true);
    // Two stars never share a place.
    expect(new Set(one.stars.map((s) => `${s.x},${s.y},${s.z}`)).size).toBe(3);
  });

  it('keeps the most linked pages over the limit and reports the total', () => {
    const s = sky(
      [
        row('a', { linkedFrom: [p('b'), p('c')] }),
        row('b', { linkedFrom: [p('c')] }),
        row('c'),
        row('d'),
        row('e'),
      ],
      null,
      [],
      3,
    );
    expect(s.total).toBe(5);
    expect(s.stars.map((x) => x.title).sort()).toEqual(['a', 'b', 'c']);
    expect(s.links).toHaveLength(3);
  });

  it('an empty brain is an empty sky', () => {
    const s = sky([], book(['One', ['a']]));
    expect(s).toEqual({
      stars: [],
      links: [],
      innerLinks: [],
      clusters: [],
      parts: [],
      partLinks: [],
      moreParts: 0,
      total: 0,
    });
    expect(skyFacts(s)).toEqual({
      pages: 0,
      links: 0,
    });
  });

  it('counts the pages and the links, a link once', () => {
    const s = sky([
      row('today', { linkedFrom: [p('old')] }),
      row('recent', { lastUpdated: '2026-11-14' }),
      row('old', { lastUpdated: '2026-06-01' }),
      row('undated', { lastUpdated: null }),
    ]);
    expect(skyFacts(s)).toEqual({
      pages: 4,
      links: 1,
    });
  });
});

type Repository = NonNullable<BrainPageRow['repository']>;
const repo = (
  name: string,
  role: Repository['role'] = 'work',
  over: Partial<BrainPageRow> = {},
  relations: [Repository['relations'][number]['kind'], string][] = [],
) =>
  row(name, {
    type: 'shellieRepository',
    repository: {
      role,
      relations: relations.map(([kind, to]) => ({ kind, to: p(to) })),
    },
    ...over,
  });
const project = (over: Partial<BrainPageRow> = {}) =>
  row('project', { type: 'shellieProject', ...over });
const part = (s: ReturnType<typeof sky>, name: string) =>
  s.parts.find((x) => x.path === p(name))!;

describe('skyLayout with repository pages', () => {
  it('takes repository and project pages out of the stars', () => {
    const s = sky(
      [project(), repo('api', 'work', { summary: 'The back end' }), row('a')],
      book(['One', ['a']]),
    );
    expect(s.stars.map((x) => x.title)).toEqual(['a']);
    expect(s.parts).toEqual([
      {
        path: p('api'),
        title: 'api',
        summary: 'The back end',
        role: 'work',
        needed: false,
        links: [],
        at: { x: 0, y: 0 },
      },
    ]);
    // Neither makes a Back of the book.
    expect(s.clusters.map((c) => c.title)).toEqual(['One']);
    expect(s.total).toBe(3);
  });

  it("keeps today's layout for a project page without repositories, only without its star", () => {
    // The project page is left out of the stars; everything else is the sky of the other pages.
    const rest = [row('a', { linkedFrom: [p('b')] }), row('b'), row('c')];
    const b = book(['One', ['a']], ['Two', ['b']]);
    const s = sky([project(), ...rest], b);
    const without = sky(rest, b);
    expect(s.stars).toEqual(without.stars);
    expect(s.links).toEqual(without.links);
    expect(s.clusters).toEqual(without.clusters);
    expect([s.parts, s.partLinks, s.moreParts]).toEqual([[], [], 0]);
    expect(s.stars.every((x) => x.parts.length === 0)).toBe(true);
  });

  it('shows eight of eleven: work first, then the most lines, then the title', () => {
    const s = sky([
      repo('none', null, { linkedFrom: [p('x'), p('y'), p('z')] }),
      repo('sample', 'sample'),
      repo('ref', 'reference', { linkedFrom: [p('x')] }),
      ...['h', 'g', 'f', 'e', 'd', 'c', 'b'].map((n) => repo(n)),
      repo('busy', 'work', { linkedFrom: [p('x'), p('y')] }),
      row('x'),
      row('y'),
      row('z'),
    ]);
    // Eight work parts fill the cards, however many lines the others have.
    expect(s.parts.map((x) => x.title)).toEqual([
      'busy',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
    ]);
    expect(s.moreParts).toBe(3);
    // A line to a part that is not shown is dropped.
    expect(star(s, 'z').parts).toEqual([]);
    expect(star(s, 'x').parts).toEqual([0]);
  });

  it('puts reference and sample before a part without a role, by lines then title', () => {
    const s = sky([
      repo('none', null, { linkedFrom: [p('x')] }),
      ...['6', '5', '4', '3', '2', '1'].map((n) => repo(n)),
      repo('sample', 'sample'),
      repo('ref', 'reference', { linkedFrom: [p('x')] }),
      row('x'),
    ]);
    expect(s.parts.map((x) => x.title)).not.toContain('none');
    expect(s.parts.slice(-2).map((x) => x.title)).toEqual(['ref', 'sample']);
    expect(s.moreParts).toBe(1);
  });

  it('draws one line for a page that is about a repository, links to it, or both', () => {
    const s = sky([
      repo('api', 'work', { linkedFrom: [p('text'), p('both')] }),
      row('front', { repositories: [p('api'), p('gone')] }),
      row('text'),
      row('both', { repositories: [p('api')], linkedFrom: [p('api')] }),
      row('loose'),
    ]);
    const names = part(s, 'api').links.map((i) => s.stars[i].title);
    expect(names.sort()).toEqual(['both', 'front', 'text']);
    expect(s.stars.map((x) => [x.title, x.parts])).toEqual([
      ['front', [0]],
      ['text', [0]],
      ['both', [0]],
      ['loose', []],
    ]);
    // Bigger with more lines, those to a part included.
    expect(star(s, 'front').size).toBeGreaterThan(star(s, 'loose').size);
  });

  it('links two parts once, from relations and text, never to themselves or a page that is gone', () => {
    const s = sky([
      repo('web', 'work', { linkedFrom: [p('api')] }, [
        ['callsRepository', 'api'],
        ['dependsOnRepository', 'api'],
        ['callsRepository', 'web'],
        ['callsRepository', 'gone'],
      ]),
      repo('api', 'work', { linkedFrom: [p('kit')] }),
      repo('kit', 'reference'),
    ]);
    const pairs = s.partLinks.map((pair) =>
      pair
        .map((i) => s.parts[i].title)
        .sort()
        .join('-'),
    );
    expect(pairs.sort()).toEqual(['api-kit', 'api-web']);
  });

  it('places the cards in columns around the middle, each centred on its rows', () => {
    const s = sky([
      repo('web', 'work', {}, [['callsRepository', 'api']]),
      repo('admin', 'work', {}, [['callsRepository', 'api']]),
      repo('api'),
      repo('kit', 'reference'),
    ]);
    // In column order, top to bottom.
    expect(s.parts.map((x) => [x.title, x.at.x, x.at.y])).toEqual([
      ['admin', -188, -37],
      ['web', -188, 37],
      ['api', 0, 0],
      ['kit', 188, 0],
    ]);
    expect(s.parts.filter((x) => x.needed).map((x) => x.title)).toEqual([
      'api',
    ]);
  });

  it('keeps the cards in the middle when a column is empty', () => {
    const one = sky([repo('a'), repo('b')]);
    expect(one.parts.map((x) => x.at)).toEqual([
      { x: 0, y: -37 },
      { x: 0, y: 37 },
    ]);
    const two = sky([repo('a'), repo('kit', 'reference')]);
    expect(two.parts.map((x) => x.at.x)).toEqual([-94, 94]);
  });

  it('stands more than four parts of a column in card columns side by side', () => {
    const places = (s: ReturnType<typeof sky>) =>
      s.parts.map((x) => [x.title, x.at.x, x.at.y]);
    const eight = ['1', '2', '3', '4', '5', '6', '7', '8'];
    expect(places(sky(eight.map((n) => repo(n))))).toEqual([
      ['1', -94, -111],
      ['2', -94, -37],
      ['3', -94, 37],
      ['4', -94, 111],
      ['5', 94, -111],
      ['6', 94, -37],
      ['7', 94, 37],
      ['8', 94, 111],
    ]);
    // Five on the left as three and two, beside the one in the middle.
    const six = sky([
      repo('1', 'work', {}, [['callsRepository', 'api']]),
      ...['2', '3', '4', '5'].map((n) => repo(n)),
      repo('api'),
    ]);
    expect(places(six)).toEqual([
      ['1', -188, -74],
      ['2', -188, 0],
      ['3', -188, 74],
      ['4', 0, -37],
      ['5', 0, 37],
      ['api', 188, 0],
    ]);
    // Four stay one column.
    const four = sky(eight.slice(0, 4).map((n) => repo(n)));
    expect(four.parts.map((x) => [x.at.x, x.at.y])).toEqual([
      [0, -111],
      [0, -37],
      [0, 37],
      [0, 111],
    ]);
  });

  it('never puts two parts in one place, however they fall over the columns', () => {
    for (let left = 0; left <= 8; left++)
      for (let middle = 0; left + middle <= 8; middle++) {
        // One alone has no other part to need it.
        if (middle === 1) continue;
        const names = (kind: string, n: number) =>
          Array.from({ length: n }, (_, i) => `${kind}${i}`);
        const inMiddle = names('m', middle);
        const s = sky([
          ...names('l', left).map((n) => repo(n)),
          // Each depends on the next, the last on the first, so all of them stand in the middle.
          ...inMiddle.map((n, i) =>
            repo(n, 'work', {}, [
              ['dependsOnRepository', inMiddle[(i + 1) % middle]],
            ]),
          ),
          ...names('r', 8 - left - middle).map((n) => repo(n, 'reference')),
        ]);
        expect(s.parts).toHaveLength(8);
        const places = new Set(s.parts.map((x) => `${x.at.x},${x.at.y}`));
        expect(places.size).toBe(8);
        const xs = s.parts.map((x) => x.at.x);
        expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0);
        for (const x of s.parts)
          expect(Math.abs(x.at.y)).toBeLessThanOrEqual(111);
      }
  });

  it('works out the columns over the parts shown', () => {
    const s = sky([
      ...['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => repo(n)),
      repo('kit', 'reference', {}, [['callsRepository', '1']]),
    ]);
    // The only part that calls "1" is not shown, so nothing says why it would stand apart.
    expect(new Set(s.parts.map((x) => x.at.x))).toEqual(new Set([-94, 94]));
  });

  const chapters = (n: number, pages: number) => {
    const names = Array.from({ length: n }, (_, c) =>
      Array.from({ length: pages }, (_, i) => `c${c}-${i}`),
    );
    return sky(
      [repo('api'), ...names.flat().map((name) => row(name))],
      book(
        ...names.map((list, c): [string, string[]] => [`Chapter ${c}`, list]),
      ),
    );
  };
  const radius = (c: { x: number; z: number }) => Math.hypot(c.x, c.z);

  it('spreads the chapters evenly on a ring around the parts, in the order of the book', () => {
    const { clusters } = chapters(6, 3);
    expect(clusters.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6]);
    const turn = (i: number) => {
      const [a, b] = [clusters[i], clusters[(i + 1) % 6]];
      return (
        (Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x) + 4 * Math.PI) %
        (2 * Math.PI)
      );
    };
    clusters.forEach((c, i) => {
      expect(radius(c)).toBeCloseTo(radius(clusters[0]));
      expect(turn(i)).toBeCloseTo(Math.PI / 3);
      expect(Math.abs(c.y)).toBeLessThanOrEqual(8);
    });
  });

  it('widens the ring so that no two chapters run into each other', () => {
    for (const [n, pages] of [
      [1, 1],
      [2, 200],
      [3, 1],
      [12, 5],
      [25, 40],
    ]) {
      const { clusters } = chapters(n, pages);
      expect(clusters).toHaveLength(n);
      clusters.forEach((a, i) => {
        expect(radius(a)).toBeGreaterThan(a.r);
        for (const b of clusters.slice(i + 1))
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.r + b.r);
      });
    }
    const r = (n: number, pages: number) =>
      radius(chapters(n, pages).clusters[0]);
    expect(r(25, 5)).toBeGreaterThan(r(12, 5));
    expect(r(12, 40)).toBeGreaterThan(r(12, 5));
  });

  it('leaves no gap on the ring for a chapter that holds only repository pages', () => {
    const s = sky(
      [repo('api'), row('a'), row('b')],
      book(['Parts', ['api']], ['One', ['a']], ['Two', ['b']]),
    );
    expect(s.clusters.map((c) => [c.number, c.title])).toEqual([
      [2, 'One'],
      [3, 'Two'],
    ]);
    expect([star(s, 'a').cluster, star(s, 'b').cluster]).toEqual([0, 1]);
  });

  it('gives parts and no stars for a brain of only repository pages', () => {
    const s = sky([repo('a'), repo('b')], book(['One', ['a']]));
    expect([s.stars, s.links, s.clusters]).toEqual([[], [], []]);
    expect(s.parts).toHaveLength(2);
    expect(s.parts.every((x) => Number.isFinite(x.at.x + x.at.y))).toBe(true);
  });

  it('limits the stars, not the parts', () => {
    const s = sky(
      [
        repo('api', 'work', { linkedFrom: [p('b')] }),
        row('a'),
        row('b'),
        row('c', { repositories: [p('api')] }),
      ],
      null,
      [],
      2,
    );
    expect(s.stars.map((x) => x.title).sort()).toEqual(['b', 'c']);
    expect(s.parts).toHaveLength(1);
    expect(s.total).toBe(4);
  });

  it('counts the pages in the middle in the figures as before', () => {
    const s = sky([
      project({ linkedFrom: [p('a')], lastUpdated: null }),
      repo('api', 'work', { linkedFrom: [p('project'), p('a'), p('b')] }),
      row('a', { linkedFrom: [p('b')], lastUpdated: '2026-06-01' }),
      row('b'),
    ]);
    expect(skyFacts(s)).toEqual({
      pages: 4,
      links: 5,
    });
  });
});

describe('skyMatches', () => {
  const rows = [
    row('Checkout', { summary: 'How paying works' }),
    row('Cart', { linkedFrom: [p('Checkout'), p('Paying rules')] }),
    row('Paying rules', { type: 'decision' }),
  ];
  const s = sky(rows);
  const titles = (q: string) =>
    skyMatches(rows, s, q).map((i) => s.stars[i].title);

  it('puts a title that starts with the query first, then the most linked', () => {
    expect(titles('pay')).toEqual(['Paying rules', 'Checkout']);
    expect(titles('c')).toEqual(['Cart', 'Checkout', 'Paying rules']);
  });

  it('matches the summary and the type, in any case', () => {
    expect(titles('HOW PAYING')).toEqual(['Checkout']);
    expect(titles('decision')).toEqual(['Paying rules']);
  });

  it('finds nothing for an empty query', () => {
    expect(titles('  ')).toEqual([]);
  });
});

describe('newPathsSince', () => {
  const rows = [row('a'), row('b')];
  const log = [
    '- 2026-11-25T10:00:00Z capture note.md → pages: b; takeaway: x',
    '- 2026-11-20T10:00:00Z capture old.md → pages: a; takeaway: y',
  ].join('\n');

  it('names the pages of log entries after the last visit', () => {
    expect([...newPathsSince(log, rows, '2026-11-22T00:00:00Z')]).toEqual([
      p('b'),
    ]);
  });

  it('names none without a last visit', () => {
    expect(newPathsSince(log, rows, null).size).toBe(0);
  });
});

describe('part cards', () => {
  it.each([2, 6, 8])('never overlap, with %i parts', (n) => {
    const rows = Array.from({ length: n }, (_, i) =>
      repo(
        `part-${i}`,
        i % 3 === 0 ? 'reference' : 'work',
        {},
        i % 2 ? [['callsRepository', 'part-0']] : [],
      ),
    );
    const at = sky(rows).parts.map((x) => x.at);
    expect(at).toHaveLength(n);
    at.forEach((a, i) =>
      at
        .slice(i + 1)
        .forEach((b) =>
          expect(
            Math.abs(a.x - b.x) >= 2 * CARD_HALF.x + 8 ||
              Math.abs(a.y - b.y) >= 2 * CARD_HALF.y + 8,
          ).toBe(true),
        ),
    );
  });
});

describe('innerLinks', () => {
  /** A chapter of `n` pages, each linked with the next and with the first. */
  const chapter = (name: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      row(`${name}${i}`, {
        linkedFrom: [
          ...(i > 0 ? [p(`${name}${i - 1}`)] : []),
          ...(i > 1 ? [p(`${name}0`)] : []),
        ],
      }),
    );
  const twoChapters = () => {
    const rows = [...chapter('a', 6), ...chapter('b', 1)];
    // A link across the chapters is no constellation line.
    rows[0].linkedFrom.push(p('b0'));
    return sky(
      rows,
      book(['A', [0, 1, 2, 3, 4, 5].map((i) => `a${i}`)], ['B', ['b0']]),
    );
  };

  it('joins the stars of a chapter with at most one line fewer than it has stars', () => {
    const s = twoChapters();
    const of = (c: number) =>
      s.innerLinks.filter(([a]) => s.stars[a].cluster === c);
    expect(of(0)).toHaveLength(5);
    // One star alone has none.
    expect(of(1)).toHaveLength(0);
  });

  it('uses only real links between two stars of the same chapter', () => {
    const s = twoChapters();
    const real = new Set(
      s.links.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`),
    );
    for (const [a, b] of s.innerLinks) {
      expect(s.stars[a].cluster).toBe(s.stars[b].cluster);
      expect(real.has(`${Math.min(a, b)}-${Math.max(a, b)}`)).toBe(true);
    }
  });

  it('has none for a chapter without links inside it', () => {
    const s = sky([row('x'), row('y')], book(['One', ['x', 'y']]));
    expect(s.innerLinks).toEqual([]);
  });
});

describe('partThreads', () => {
  it('counts per chapter the pages linked with a part, only chapters that have some', () => {
    const s = sky(
      [
        repo('web'),
        repo('api'),
        row('a', { repositories: [p('web')] }),
        row('b', { repositories: [p('web')] }),
        row('c', { repositories: [p('web'), p('api')] }),
        row('d'),
      ],
      book(['One', ['a', 'b']], ['Two', ['c']], ['Three', ['d']]),
    );
    const web = s.parts.findIndex((x) => x.title === 'web');
    const api = s.parts.findIndex((x) => x.title === 'api');
    expect(partThreads(s, web)).toEqual([
      { cluster: 0, pages: 2 },
      { cluster: 1, pages: 1 },
    ]);
    expect(partThreads(s, api)).toEqual([{ cluster: 1, pages: 1 }]);
    expect(partThreads(s, 99)).toEqual([]);
  });
});
