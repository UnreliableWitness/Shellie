import { describe, expect, it } from 'vitest';
import { budgetToday } from './budgetToday';
import type { BudgetView } from './budgetView';

const today = (o: Partial<BudgetView>) =>
  budgetToday('claude', {
    budgetEur: 150,
    spentEur: 62,
    forecastEur: 118,
    todayAllowanceEur: 4,
    todayEur: 1,
    status: 'onTrack',
    scanned: true,
    ...o,
  } as BudgetView);

describe('budgetToday', () => {
  it('says what is left of today’s share', () => {
    expect(today({})).toEqual({
      vendor: 'claude',
      budgetEur: 150,
      spentEur: 62,
      forecastEur: 118,
      shareEur: 4,
      todayEur: 1,
      leftEur: 3,
      state: 'room',
    });
  });
  it('is low from 80% of the share', () => {
    expect(today({ todayEur: 3.19 })?.state).toBe('room');
    expect(today({ todayEur: 3.2 })?.state).toBe('low');
  });
  it('is used when less than half a cent is left, and never below nothing', () => {
    expect(today({ todayEur: 3.996 })).toMatchObject({ state: 'used' });
    expect(today({ todayEur: 9 })).toMatchObject({ state: 'used', leftEur: 0 });
  });
  it('is used when the month is used up', () => {
    expect(
      today({ todayAllowanceEur: 0, todayEur: 0, spentEur: 151 }),
    ).toMatchObject({ state: 'used', leftEur: 0 });
  });
  it('says nothing of an amount before the usage was read', () => {
    expect(today({ scanned: false })?.state).toBe('reading');
  });
  it('is nothing without a budget', () => {
    expect(today({ budgetEur: null, todayAllowanceEur: null })).toBeNull();
  });
});
