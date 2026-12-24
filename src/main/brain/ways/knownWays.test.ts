import { describe, expect, it } from 'vitest';
import type { WayStep } from '../../../shared/ways';
import { KNOWN_MAX, knownWays, type KnownWay } from './knownWays';

const step = (what: string, needs = ''): WayStep => ({
  do: what,
  needs,
  outside: false,
});
const pageOf = (i: number) => `wiki/way-${i}.md`;
/** `n` ways of about 900 characters; those of `about` are about invoices, the others about nothing the work says. */
const many = (n: number, about: number[] = []): Map<string, KnownWay> =>
  new Map(
    Array.from({ length: n }, (_, i) => {
      const what = about.includes(i)
        ? 'an invoice is rounded'
        : `a gadget number ${i} is polished`;
      return [
        pageOf(i),
        {
          when: what,
          steps: Array.from({ length: 5 }, (_s, k) =>
            step(
              `Step ${k}: ${'look at every part of it '.repeat(5)}`,
              '`npm test`',
            ),
          ),
          ends: 'It works.',
        },
      ];
    }),
  );
const plain = (ways: Map<string, KnownWay>) =>
  [...ways].map(([page, w]) => ({
    page,
    when: w.when,
    steps: w.steps.map((s) => ({ do: s.do, needs: s.needs })),
  }));
const givenOf = (ways: Map<string, KnownWay>, ...at: number[]) =>
  plain(ways).filter((_, i) => at.includes(i));
const TEXTS = () => ['The invoice total', 'Every invoice is rounded wrong'];

describe('knownWays', () => {
  it('gives all ways in full while they are few, and does not rank them', () => {
    const ways = many(20);
    const { text, unshown } = knownWays(ways, [], () => {
      throw new Error('not asked');
    });
    expect(JSON.stringify(text)).toBe(JSON.stringify({ known: plain(ways) }));
    expect(unshown.size).toBe(0);
  });

  it('points to a way that is given, in place of its steps', () => {
    const ways = many(3);
    const { text } = knownWays(ways, givenOf(ways, 1), TEXTS);
    const [a, , c] = plain(ways);
    expect(text).toEqual({
      known: [a, { page: pageOf(1), steps: '(given above)' }, c],
    });
  });

  it('shows of many ways the given and the closest, and names the others, within the budget', () => {
    const ways = many(100, [40, 70]);
    const given = givenOf(ways, 5);
    const { text, unshown } = knownWays(ways, given, TEXTS);
    expect(JSON.stringify(plain(ways)).length).toBeGreaterThan(3 * KNOWN_MAX);
    expect(JSON.stringify({ ...text, given }).length).toBeLessThanOrEqual(
      KNOWN_MAX + 50,
    );
    expect(text.known.map((w) => w.page)).toEqual([5, 40, 70].map(pageOf));
    expect(text.known[1].steps).toHaveLength(5);
    // Every other way is there by its name and when.
    expect(text.knownByName?.ways).toHaveLength(97);
    expect(text.knownByName?.ways[0]).toEqual({
      page: pageOf(0),
      when: 'a gadget number 0 is polished',
    });
    expect(text.knownByName?.about).toMatch(/Propose no change/);
    expect([...unshown]).toEqual(text.knownByName?.ways.map((w) => w.page));
  });

  it('stops at the budget when more ways fit the work than it holds', () => {
    const all = Array.from({ length: 60 }, (_, i) => i);
    const { text } = knownWays(many(60, all), [], TEXTS);
    expect(JSON.stringify(text).length).toBeLessThanOrEqual(KNOWN_MAX + 50);
    expect(JSON.stringify(text).length).toBeGreaterThan(KNOWN_MAX - 1_500);
  });

  it('shows the closest few even when the names alone fill the budget', () => {
    const { text } = knownWays(many(500, [1, 2, 3, 4]), [], TEXTS);
    expect(text.known.map((w) => w.page)).toEqual([1, 2, 3].map(pageOf));
    expect(text.knownByName?.ways).toHaveLength(497);
  });
});
