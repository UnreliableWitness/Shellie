import { describe, expect, it } from 'vitest';
import { cardTitles } from './cardTitles';

const whole = (titles: string[]) =>
  cardTitles(titles).map(({ head, tail }) => head + tail);

describe('cardTitles', () => {
  it.each(['-', '_', '.', '/', ' '])(
    'drops the start all titles share, up to its last separator (%s)',
    (s) => {
      expect(whole([`acme${s}shop${s}web`, `acme${s}shop${s}worker`])).toEqual([
        'web',
        'worker',
      ]);
    },
  );

  it('leaves titles without a shared start, or with one inside a word', () => {
    expect(whole(['web', 'api'])).toEqual(['web', 'api']);
    expect(whole(['website', 'webshop'])).toEqual(['website', 'webshop']);
    expect(whole(['shop-web', 'shop-api', 'old'])).toEqual([
      'shop-web',
      'shop-api',
      'old',
    ]);
  });

  it('leaves the title of one card', () => {
    expect(whole(['acme-shop'])).toEqual(['acme-shop']);
    expect(whole([])).toEqual([]);
  });

  it('leaves them all when one would keep fewer than two characters', () => {
    expect(whole(['shop-', 'shop-api'])).toEqual(['shop-', 'shop-api']);
    expect(whole(['shop-a', 'shop-api'])).toEqual(['shop-a', 'shop-api']);
    expect(whole(['shop-ab', 'shop-api'])).toEqual(['ab', 'api']);
    // The shared start itself, without its separator.
    expect(whole(['shop', 'shop-api'])).toEqual(['shop', 'shop-api']);
    expect(whole(['same-name', 'same-name'])).toEqual(['name', 'name']);
  });

  it('falls back to an earlier separator that leaves every card two characters', () => {
    const names = [1, 2, 12].map((n) => `service-with-a-long-name-${n}`);
    expect(whole(names)).toEqual(['name-1', 'name-2', 'name-12']);
    expect(whole(['a-b-', 'a-b-c'])).toEqual(['b-', 'b-c']);
  });

  it('drops nothing when no separator leaves every card two characters', () => {
    expect(whole(['a-b', 'a-b-c-d'])).toEqual(['a-b', 'a-b-c-d']);
  });

  it('counts and cuts whole characters', () => {
    expect(whole(['käse-🧀', 'käse-brot'])).toEqual(['käse-🧀', 'käse-brot']);
    expect(whole(['käse-👨‍👩‍👧🧀', 'käse-brot'])).toEqual(['👨‍👩‍👧🧀', 'brot']);
    expect(cardTitles(['garden-furniture👨‍👩‍👧🧀'])).toEqual([
      { head: 'garden-furnitu', tail: 're👨‍👩‍👧🧀' },
    ]);
  });

  it('keeps the end of a long title apart, from its last separator when that is near', () => {
    expect(cardTitles(['service-with-a-long-name-12'])).toEqual([
      { head: 'service-with-a-long-name', tail: '-12' },
    ]);
    expect(cardTitles(['customer-notifications'])).toEqual([
      { head: 'customer-notificat', tail: 'ions' },
    ]);
    expect(cardTitles(['web'])).toEqual([{ head: 'web', tail: '' }]);
  });
});
