import { describe, expect, it } from 'vitest';
import { isProduction, lookEnvironments, lookKey } from './botLook';

const env = (over = {}) => ({
  name: 'dev',
  subscriptionId: '11111111-2222-3333-4444-555555555555',
  subscriptionName: 'Shop',
  resourceGroups: ['a', 'B'],
  ...over,
});

describe('the environments a bot may look at', () => {
  it.each([
    ['production', {}, true],
    ['PRD', {}, true],
    ['Live', {}, true],
    ['main', { resourceGroups: ['shop-prod-weu'] }, true],
    ['main', { subscriptionName: 'Shop Production' }, true],
    ['dev', {}, false],
    ['delivery', { resourceGroups: ['product-api'] }, false],
  ])('%s %j is production: %s', (name, over, is) => {
    expect(isProduction(env({ name, ...over }))).toBe(is);
  });
  it('is a yes to that very place', () => {
    const on = [lookKey(env())];
    const isOn = (over: object) => lookEnvironments([env(over)], on)[0].on;
    expect(isOn({ resourceGroups: ['b', 'A'], subscriptionName: 'x' })).toBe(
      true,
    );
    expect(isOn({ resourceGroups: ['a', 'b', 'c'] })).toBe(false);
    expect(
      isOn({ subscriptionId: '91111111-2222-3333-4444-555555555555' }),
    ).toBe(false);
  });
});
