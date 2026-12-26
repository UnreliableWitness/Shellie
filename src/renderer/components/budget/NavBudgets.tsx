import { BUDGETS } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import { eur } from '../../format';
import { useBudgetsToday } from '../../hooks/useBudgetsToday';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { BudgetBar } from './BudgetBar';

const words = (b: BudgetToday): string =>
  b.state === 'reading'
    ? 'reading…'
    : b.state === 'used'
      ? 'used'
      : b.state === 'over'
        ? 'month used'
        : `${eur(b.leftEur)} left`;

/**
 * The monthly budgets at the foot of the left bar: a name and a bar each, nothing else (owner, 2026-12-26: "absolute
 * minimalistic"). The bar fills as today's share is used; the amounts are in the title and on the page it opens.
 */
export function NavBudgets({ rail }: { rail: boolean }) {
  const go = useStore((s) => s.go);
  const budgets = useBudgetsToday();
  if (!budgets?.length) return null;
  const lines = budgets.map((b) => `${BUDGETS[b.vendor].name} ${words(b)}`);
  return (
    <button
      type="button"
      className={rail ? 'nav-budgets is-rail' : 'nav-budgets'}
      aria-label={`Budgets today: ${lines.join(', ')}`}
      title={['Budgets today', ...lines].join('\n')}
      onClick={() => {
        track('home.clicked', { band: 'nav-budget' });
        go({ kind: 'cost', tab: 'budgets' });
      }}
    >
      {budgets.map((b) => (
        <span key={b.vendor} className="nav-budget">
          {!rail && <span>{BUDGETS[b.vendor].name}</span>}
          <BudgetBar budget={b} />
        </span>
      ))}
    </button>
  );
}
