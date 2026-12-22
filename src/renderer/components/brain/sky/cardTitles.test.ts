import { describe, expect, it } from 'vitest';
import { cardTitles } from './cardTitles';

const names = (titles: string[]) => cardTitles(titles).map((t) => t.name);
const groups = (titles: string[]) => cardTitles(titles).map((t) => t.group);

describe('cardTitles', () => {
  it.each(['-', '_', '.', '/', ' '])(
    'moves the start two titles share, up to a separator, to the group (%s)',
    (s) => {
      expect(
        cardTitles([`acme${s}shop${s}web`, `acme${s}shop${s}worker`]),
      ).toEqual([
        { name: 'web', group: 'acme shop' },
        { name: 'worker', group: 'acme shop' },
      ]);
    },
  );

  it('groups the parts that share the longest start, and leaves the rest whole', () => {
    expect(
      cardTitles(['LCNX.Platform.Template', 'LCNX.Platform.Core', 'LCNX.Sema']),
    ).toEqual([
      { name: 'Template', group: 'LCNX Platform' },
      { name: 'Core', group: 'LCNX Platform' },
      { name: 'LCNX.Sema', group: '' },
    ]);
  });

  it('keeps a title that is itself the shared start whole', () => {
    expect(cardTitles(['DXP', 'DXP.wiki', 'DXP.Schema'])).toEqual([
      { name: 'DXP', group: '' },
      { name: 'wiki', group: 'DXP' },
      { name: 'Schema', group: 'DXP' },
    ]);
  });

  it('makes groups of their own for parts of different starts', () => {
    expect(
      cardTitles([
        'DXP',
        'DXP.wiki',
        'DXP.Schema',
        'LCNX.Platform.Template',
        'LCNX.Platform.Configuration',
        'LCNX.Platform.Fabric',
      ]),
    ).toEqual([
      { name: 'DXP', group: '' },
      { name: 'wiki', group: 'DXP' },
      { name: 'Schema', group: 'DXP' },
      { name: 'Template', group: 'LCNX Platform' },
      { name: 'Configuration', group: 'LCNX Platform' },
      { name: 'Fabric', group: 'LCNX Platform' },
    ]);
  });

  it('leaves titles without a shared start, or with one inside a word', () => {
    expect(names(['web', 'api'])).toEqual(['web', 'api']);
    expect(names(['website', 'webshop'])).toEqual(['website', 'webshop']);
    expect(groups(['shop-web', 'shop-api', 'old'])).toEqual([
      'shop',
      'shop',
      '',
    ]);
  });

  it('leaves the title of one card whole', () => {
    expect(cardTitles(['acme-shop'])).toEqual([
      { name: 'acme-shop', group: '' },
    ]);
    expect(cardTitles([])).toEqual([]);
  });

  it('groups only where each name keeps two characters', () => {
    expect(names(['shop-', 'shop-api'])).toEqual(['shop-', 'shop-api']);
    expect(names(['shop-a', 'shop-api'])).toEqual(['shop-a', 'shop-api']);
    expect(names(['shop-ab', 'shop-api'])).toEqual(['ab', 'api']);
    expect(names(['shop', 'shop-api'])).toEqual(['shop', 'shop-api']);
    expect(cardTitles(['same-name', 'same-name'])).toEqual([
      { name: 'name', group: 'same' },
      { name: 'name', group: 'same' },
    ]);
    expect(cardTitles(['a-b-', 'a-b-c'])).toEqual([
      { name: 'b-', group: 'a' },
      { name: 'b-c', group: 'a' },
    ]);
  });

  it('never cuts a name', () => {
    expect(names(['service-with-a-long-name-12'])).toEqual([
      'service-with-a-long-name-12',
    ]);
  });

  it('counts whole characters', () => {
    expect(names(['käse-🧀', 'käse-brot'])).toEqual(['käse-🧀', 'käse-brot']);
    expect(cardTitles(['käse-👨‍👩‍👧🧀', 'käse-brot'])).toEqual([
      { name: '👨‍👩‍👧🧀', group: 'käse' },
      { name: 'brot', group: 'käse' },
    ]);
  });
});
