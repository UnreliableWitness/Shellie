import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeModel, selectRate } from './RateTable';
import { OFFICIAL_RATES } from './officialRates';
import { nearestOfficial, ownRate, priceBook } from './priceBook';

afterEach(() => priceBook.set({ own: [], usdToEur: 0.92 }));

const fable = {
  model: 'claude-fable-5-9',
  inputPerM: 2,
  outputPerM: 10,
  cachedInputPerM: 0.2,
  cacheWritePerM: 2.5,
};

describe('priceBook', () => {
  it('starts with the official rates and the official euro rate', () => {
    expect(priceBook.rates()).toEqual(OFFICIAL_RATES);
    expect(priceBook.usdToEur()).toBe(0.92);
  });

  it('adds a price the person set as their own rate, which prices that model', () => {
    priceBook.set({ own: [fable], usdToEur: 0.92 });
    const r = selectRate(priceBook.rates(), 'claude-fable-5-9', 1000, false);
    expect(r).toMatchObject({ id: 'own:claude-fable-5-9', inputPerM: 2 });
    expect(ownRate(fable).label).toBe('claude-fable-5-9 (yours)');
  });

  it('an official rate wins over an own price for a model it knows', () => {
    const known = OFFICIAL_RATES[0].match[0];
    priceBook.set({ own: [{ ...fable, model: known }], usdToEur: 0.92 });
    expect(selectRate(priceBook.rates(), known, 1000, false)?.id).toBe(
      OFFICIAL_RATES[0].id,
    );
  });

  it('says what changed to its listeners', () => {
    const heard = vi.fn();
    const off = priceBook.onChange(heard);
    priceBook.set({ own: [fable], usdToEur: 0.92 });
    priceBook.set({ own: [fable], usdToEur: 0.95 });
    priceBook.set({ own: [fable], usdToEur: 0.95 });
    off();
    expect(heard.mock.calls).toEqual([
      [
        {
          rates: true,
          usdToEur: false,
          models: ['claude-fable-5-9'],
          fromEur: 0.92,
        },
      ],
      [{ rates: false, usdToEur: true, models: [], fromEur: 0.92 }],
    ]);
  });

  it('names the models whose own price was added, changed or removed', () => {
    const heard = vi.fn();
    priceBook.set({ own: [fable, { ...fable, model: 'b' }], usdToEur: 0.92 });
    const off = priceBook.onChange(heard);
    priceBook.set({ own: [{ ...fable, inputPerM: 3 }], usdToEur: 0.92 });
    off();
    expect(heard.mock.calls[0][0].models.sort()).toEqual([
      'b',
      'claude-fable-5-9',
    ]);
  });
});

describe('nearestOfficial', () => {
  it('finds the official rate of the same family by dropping the last version part', () => {
    const r = nearestOfficial('claude-fable-5-9');
    expect(r).not.toBeNull();
    expect(normalizeModel(r!.match[0]).startsWith('claude-fable-5')).toBe(true);
  });

  it('none for a model of no known family', () => {
    expect(nearestOfficial('opencode/big-pickle')).toBeNull();
  });
});
