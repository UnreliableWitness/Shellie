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
  /** `reading`: the usage was not read yet, so the amounts say nothing. `low`: 80% of the share is used. */
  state: 'reading' | 'room' | 'low' | 'used';
};

/** Less than this shows as €0.00. */
const HALF_A_CENT = 0.005;

/** Null for a budget without an amount. */
export function budgetToday(
  vendor: Vendor,
  view: BudgetView,
): BudgetToday | null {
  if (view.budgetEur === null || view.todayAllowanceEur === null) return null;
  const shareEur = view.todayAllowanceEur;
  const leftEur = Math.max(0, shareEur - view.todayEur);
  return {
    vendor,
    budgetEur: view.budgetEur,
    spentEur: view.spentEur,
    forecastEur: view.forecastEur,
    shareEur,
    todayEur: view.todayEur,
    leftEur,
    state: !view.scanned
      ? 'reading'
      : leftEur < HALF_A_CENT
        ? 'used'
        : view.todayEur >= shareEur * 0.8
          ? 'low'
          : 'room',
  };
}
