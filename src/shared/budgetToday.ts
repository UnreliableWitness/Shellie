import type { Vendor } from './budget';
import type { BudgetView } from './budgetView';

/** One monthly budget as it stands today: what the left bar and Home say of it. */
export type BudgetToday = {
  vendor: Vendor;
  budgetEur: number;
  /** This month, today included. */
  spentEur: number;
  /** What the month will likely cost; null in its first days. */
  forecastEur: number | null;
  /** Today's share: what was left this morning, spread over the days left, today included. */
  shareEur: number;
  todayEur: number;
  /** What is left of today's share, never below 0. */
  leftEur: number;
  /** Some of this month's use has no price, so more is used than the amounts say. */
  unpriced: boolean;
  /**
   * `reading`: the usage was not read since the app started, so the amounts say nothing. `low`: 80% of the share is
   * used. `used`: all of it, and tomorrow has a new one. `over`: the month's budget is used up.
   */
  state: 'reading' | 'room' | 'low' | 'used' | 'over';
  /** Unattended work paid from it waits until tomorrow. */
  holds: boolean;
};

/** Less than this shows as €0.00. */
const HALF_A_CENT = 0.005;

/** Nothing is left of today's share. False without a budget. */
export const shareIsUsed = (
  v: Pick<BudgetView, 'todayAllowanceEur' | 'todayEur'>,
): boolean =>
  v.todayAllowanceEur !== null &&
  v.todayAllowanceEur - v.todayEur < HALF_A_CENT;

/** Null for a budget without an amount. */
export function budgetToday(
  vendor: Vendor,
  view: BudgetView,
  /** The usage was read since the app started: what was kept from before misses what ran in between. */
  read: boolean,
): BudgetToday | null {
  if (view.budgetEur === null || view.todayAllowanceEur === null) return null;
  const shareEur = view.todayAllowanceEur;
  const leftEur = Math.max(0, shareEur - view.todayEur);
  const state = !read
    ? 'reading'
    : view.spentEur >= view.budgetEur
      ? 'over'
      : shareIsUsed(view)
        ? 'used'
        : view.todayEur >= shareEur * 0.8
          ? 'low'
          : 'room';
  return {
    vendor,
    budgetEur: view.budgetEur,
    spentEur: view.spentEur,
    forecastEur: view.forecastEur,
    shareEur,
    todayEur: view.todayEur,
    leftEur,
    unpriced: view.unpriced.length > 0,
    state,
    holds: state === 'used' && view.spread === true,
  };
}
