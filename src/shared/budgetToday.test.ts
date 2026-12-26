import { describe, expect, it } from 'vitest';
import { budgetToday } from './budgetToday';
import type { BudgetView } from './budgetView';

const today = (o: Partial<BudgetView>, read = true) =>
  budgetToday(
    'claude',
    {
      budgetEur: 150,
      spentEur: 62,
      forecastEur: 118,
      todayAllowanceEur: 4,
      todayEur: 1,
      status: 'onTrack',
      unpriced: [],
      ...o,
    } as unknown as BudgetView,
    read,
  );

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
      unpriced: false,
      state: 'room',
      holds: false,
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
  it('holds unattended work once it is used, unless the person switched that off', () => {
    expect(today({ todayEur: 4, spread: true })?.holds).toBe(true);
    expect(today({ todayEur: 4, spread: false })?.holds).toBe(false);
    expect(today({ todayEur: 1, spread: true })?.holds).toBe(false);
  });
  it('tells a used-up month from a used-up day', () => {
    expect(
      today({ todayAllowanceEur: 0, todayEur: 0, spentEur: 151 }),
    ).toMatchObject({ state: 'over', leftEur: 0 });
    // The day itself took the last of it.
    expect(
      today({ todayAllowanceEur: 4, todayEur: 6, spentEur: 150 })?.state,
    ).toBe('over');
  });
  it('says that some use has no price', () => {
    expect(
      today({ unpriced: [{ model: 'glm-5', tokens: 9, requests: 1 }] }),
    ).toMatchObject({ unpriced: true });
  });
  it('says nothing of an amount before the usage was read since the app started', () => {
    expect(today({}, false)?.state).toBe('reading');
  });
  it('is nothing without a budget', () => {
    expect(today({ budgetEur: null, todayAllowanceEur: null })).toBeNull();
  });
});
