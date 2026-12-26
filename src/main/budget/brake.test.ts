import { describe, expect, it } from 'vitest';
import type { Vendor } from '../../shared/budget';
import type { BudgetView } from '../../shared/budgetView';
import type { AppSettings } from '../../shared/usage';
import { createBrake } from './brake';

const setup = (over: Partial<BudgetView> = {}, company = false) => {
  const view = {
    budgetEur: 100,
    status: 'over',
    scanned: true,
    startDay: '2026-12-01',
    ...over,
  } as BudgetView;
  let budgetGoOn: AppSettings['budgetGoOn'];
  const none = { ...view, budgetEur: null, status: 'none' } as BudgetView;
  return {
    view,
    brake: createBrake({
      view: (v: Vendor) => (v === 'claude' ? view : none),
      company: () => company,
      settings: {
        get: () => ({ budgetGoOn }),
        save: async (next) => (budgetGoOn = next),
      },
    }),
  };
};

describe('createBrake', () => {
  it('stops only what is paid from a used-up budget', () => {
    const { brake } = setup();
    expect(brake.stops('claude')).toBe('month');
    expect(brake.stops('copilot')).toBeNull();
    expect(brake.stops(null)).toBeNull();
  });
  it('waits for the first read, but only with a budget', () => {
    const { brake } = setup({ status: 'onTrack', scanned: false });
    expect(brake.stops('claude')).toBe('month');
    expect(brake.stops('copilot')).toBeNull();
    expect(setup({ status: 'paceOver' }).brake.stops('claude')).toBeNull();
  });
  it('lets it go on until the period ends, and can be told to stop again', async () => {
    const { brake, view } = setup();
    await brake.goOn('claude', true);
    expect(brake.stops('claude')).toBeNull();
    view.startDay = '2027-01-01';
    expect(brake.stops('claude')).toBe('month');
    view.startDay = '2026-12-01';
    await brake.goOn('claude', false);
    expect(brake.stops('claude')).toBe('month');
  });
  it('never goes past a budget of the company, also not one that was let go before', async () => {
    const own = setup();
    await own.brake.goOn('claude', true);
    const { brake } = setup({}, true);
    await expect(brake.goOn('claude', true)).rejects.toThrow(/company/);
    expect(brake.stops('claude')).toBe('month');
  });

  describe('today’s share', () => {
    const day = (o: Partial<BudgetView> = {}) =>
      setup({
        status: 'onTrack',
        spread: true,
        todayAllowanceEur: 4,
        todayEur: 4,
        ...o,
      }).brake;
    it('stops for today once it is used, not a moment before', () => {
      expect(day().stops('claude')).toBe('today');
      expect(day({ todayEur: 3.9 }).stops('claude')).toBeNull();
      // The new day.
      expect(day({ todayEur: 0 }).stops('claude')).toBeNull();
    });
    it('does not when the person switched it off', () => {
      expect(day({ spread: false }).stops('claude')).toBeNull();
    });
    it('names the month when that is used up too', () => {
      expect(day({ status: 'over' }).stops('claude')).toBe('month');
    });
    it('is kept to again once a higher budget leaves something to share', async () => {
      const x = setup({
        status: 'over',
        spread: true,
        todayAllowanceEur: 0,
        todayEur: 7,
      });
      await x.brake.goOn('claude', true);
      Object.assign(x.view, { status: 'onTrack', todayAllowanceEur: 2 });
      expect(x.brake.stops('claude')).toBe('today');
    });
    it('does not hold a month that a person let go on: its share is nothing', async () => {
      const brake = day({ status: 'over', todayAllowanceEur: 0 });
      await brake.goOn('claude', true);
      expect(brake.stops('claude')).toBeNull();
    });
  });
});
