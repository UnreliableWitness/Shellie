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
    expect(brake.stops('claude')).toBe(true);
    expect(brake.stops('copilot')).toBe(false);
    expect(brake.stops(null)).toBe(false);
  });
  it('waits for the first read, but only with a budget', () => {
    const { brake } = setup({ status: 'onTrack', scanned: false });
    expect(brake.stops('claude')).toBe(true);
    expect(brake.stops('copilot')).toBe(false);
    expect(setup({ status: 'paceOver' }).brake.stops('claude')).toBe(false);
  });
  it('lets it go on until the period ends, and can be told to stop again', async () => {
    const { brake, view } = setup();
    await brake.goOn('claude', true);
    expect(brake.stops('claude')).toBe(false);
    view.startDay = '2027-01-01';
    expect(brake.stops('claude')).toBe(true);
    view.startDay = '2026-12-01';
    await brake.goOn('claude', false);
    expect(brake.stops('claude')).toBe(true);
  });
  it('never goes past a budget of the company, also not one that was let go before', async () => {
    const own = setup();
    await own.brake.goOn('claude', true);
    const { brake } = setup({}, true);
    await expect(brake.goOn('claude', true)).rejects.toThrow(/company/);
    expect(brake.stops('claude')).toBe(true);
  });
});
