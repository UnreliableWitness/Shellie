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
        : eur(b.leftEur);

/** What is left today of each monthly budget, always in view at the foot of the left bar. */
export function NavBudgets({ rail }: { rail: boolean }) {
  const go = useStore((s) => s.go);
  const budgets = useBudgetsToday();
  if (!budgets) return null;
  if (budgets.length === 0)
    return rail ? null : (
      <div className="nav-budgets-none small muted">
        <span>No budgets set</span>
        <button
          type="button"
          className="link"
          onClick={() => {
            track('home.clicked', { band: 'nav-budget' });
            go({ kind: 'settings', section: 'budgets' });
          }}
        >
          Set one
        </button>
      </div>
    );
  const label = `Left today: ${budgets
    .map((b) => `${BUDGETS[b.vendor].name} ${words(b)}`)
    .join(', ')}`;
  return (
    <button
      type="button"
      className={rail ? 'nav-budgets is-rail' : 'nav-budgets'}
      aria-label={label}
      title={label}
      onClick={() => {
        track('home.clicked', { band: 'nav-budget' });
        go({ kind: 'cost' });
      }}
    >
      {!rail && <span className="nav-budgets-title">Left today</span>}
      {budgets.map((b) => (
        <span key={b.vendor} className="nav-budget">
          {!rail && <span>{BUDGETS[b.vendor].name}</span>}
          <BudgetBar budget={b} />
          {!rail && (
            <span className={`nav-budget-left is-${b.state}`}>{words(b)}</span>
          )}
        </span>
      ))}
    </button>
  );
}
