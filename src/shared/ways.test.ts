import { describe, expect, it } from 'vitest';
import {
  SightingSchema,
  WAY_LIMITS,
  isWayPage,
  isWayPath,
  isWaysFile,
  sightingFile,
  wayState,
  waySlug,
  whenOf,
  branchWork,
  workKey,
} from './ways';

describe('wayState', () => {
  it('is new after one piece of work and trying from the second', () => {
    expect(wayState(null, 1)).toBe('new');
    expect(wayState(null, 2)).toBe('trying');
  });

  it('is what a person set, whatever the count', () => {
    expect(wayState('pinned', 0)).toBe('pinned');
    expect(wayState('removed', 5)).toBe('removed');
  });
});

describe('whenOf', () => {
  it('is the clause that stands after "When"', () => {
    expect(whenOf(' When a  screen changes. ')).toBe('a screen changes');
    expect(whenOf('a screen changes')).toBe('a screen changes');
    expect(whenOf('whenever it rains')).toBe('whenever it rains');
  });
});

describe('the files of ways of working', () => {
  it('knows the record of where a way was seen', () => {
    expect(isWaysFile('sources/ways/a.json')).toBe(true);
    expect(isWaysFile('sources/wayside.md')).toBe(false);
  });

  it('knows a way page by its name', () => {
    expect(isWayPath('wiki/way-ask-the-api.md')).toBe(true);
    expect(isWayPath('wiki/wayfinding.md')).toBe(false);
    expect(isWayPath('wiki/digests/way-x.md')).toBe(false);
    expect(isWayPath('sources/way-x.md')).toBe(false);
  });

  it("is a way by its name and its type: a brain's own page may have either", () => {
    const is = (path: string, type: string | null) => isWayPage({ path, type });
    expect(is('wiki/way-ask.md', 'shellieWay')).toBe(true);
    expect(is('wiki/way-of-working.md', null)).toBe(false);
    expect(is('wiki/way-of-working.md', 'subject')).toBe(false);
    expect(is('wiki/notes.md', 'shellieWay')).toBe(false);
  });

  it('names a sighting after the work and the install', () => {
    expect(sightingFile('item-412', 'abcdef0123456789')).toBe(
      'sources/ways/item-412-abcdef01.json',
    );
  });
});

describe('waySlug', () => {
  it('is the title as a file name, numbered when taken', () => {
    expect(waySlug('Ask the API', new Set())).toBe('way-ask-the-api');
    expect(waySlug('Ask the API', new Set(['way-ask-the-api']))).toBe(
      'way-ask-the-api-2',
    );
    expect(
      waySlug('Ask the API', new Set(['way-ask-the-api', 'way-ask-the-api-2'])),
    ).toBe('way-ask-the-api-3');
  });

  it('keeps only a-z, 0-9 and dashes, at most 60 characters', () => {
    const long = `Éérst vragen: ${'check the v1.2 API '.repeat(10)}`;
    const first = waySlug(long, new Set());
    const second = waySlug(long, new Set([first]));
    for (const slug of [first, second, waySlug('???', new Set())]) {
      expect(slug).toMatch(/^way-[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(slug.length).toBeLessThanOrEqual(60);
    }
    expect(first.startsWith('way-eerst-vragen-check-the-v1-2-api')).toBe(true);
    expect(second.endsWith('-2')).toBe(true);
  });
});

describe('a sighting', () => {
  const sighting = {
    format: 1,
    work: 'item-412',
    title: 'Export the invoices',
    at: '2026-12-24T10:00:00.000Z',
    install: 'abcdef0123456789',
    from: 'finish',
    ways: ['wiki/way-ask-the-api.md'],
  };

  it('has this form', () => {
    expect(SightingSchema.parse(sighting)).toEqual(sighting);
    expect(
      SightingSchema.safeParse({ ...sighting, from: 'elsewhere' }).success,
    ).toBe(false);
    expect(SightingSchema.safeParse({ ...sighting, format: 2 }).success).toBe(
      false,
    );
  });

  it('keeps the limits of a way', () => {
    expect(WAY_LIMITS).toEqual({
      learned: 6,
      given: 8,
      when: 200,
      do: 600,
      title: 80,
      quoteMin: 12,
    });
  });
});

describe('workKey', () => {
  const task = { workItem: null, branch: 'feature/Pay now', slug: 'pay' };

  it("is the work item's, else the branch's", () => {
    const workItem = {
      id: '412',
      type: 'Issue',
      title: 'Pay',
      url: null,
      project: null,
    };
    expect(workKey({ ...task, workItem })).toBe('item-412');
    expect(workKey(task)).toBe('branch-feature-pay-now');
    expect(branchWork('feature/Pay now')).toBe(workKey(task));
  });

  it('names the project of a work item, for numbers count per repository on GitHub', () => {
    const key = (project: string | null, id: string) =>
      workKey({
        ...task,
        workItem: { id, type: 'Issue', title: 'Pay', url: null, project },
      });
    expect(key('Web Shop', '12')).toBe('item-web-shop-12');
    expect(key('api', '12')).toBe('item-api-12');
    // It becomes a file name: nothing but letters, digits and dashes.
    expect(key('acme/web.shop', '../#12')).toBe('item-acme-web-shop-12');
    expect(key(null, 'A/12')).toBe('item-a-12');
  });

  it("is the task's own name without a branch", () => {
    expect(workKey({ ...task, branch: '' })).toBe('branch-pay');
  });
});
