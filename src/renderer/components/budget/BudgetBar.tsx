import type { BudgetToday } from '../../../shared/budgetToday';

/** How much of today's share is used, 0 to 100. */
export const usedPct = (b: BudgetToday): number =>
  b.state === 'reading'
    ? 0
    : b.state === 'used' || b.state === 'over'
      ? 100
      : Math.min(100, Math.round((100 * b.todayEur) / b.shareEur));

/** The bar of today's share: it fills as the share is used. The words beside it say the same. */
export function BudgetBar({ budget: b }: { budget: BudgetToday }) {
  return (
    <span className={`budget-bar is-${b.state}`} aria-hidden="true">
      <i style={{ width: `${usedPct(b)}%` }} />
    </span>
  );
}
