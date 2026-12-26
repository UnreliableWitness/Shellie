import { BUDGETS, type Vendor, VENDORS } from '../../../shared/budget';
import { eur } from '../../format';
import { useBudgetQuery } from '../../hooks/useBudget';
import { useStore } from '../../store';
import { budgetFieldId } from '../budget/budgetField';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';

function Line({ vendor }: { vendor: Vendor }) {
  const go = useStore((s) => s.go);
  const { value: v, error } = useBudgetQuery(vendor, 0);
  return (
    <p>
      {BUDGETS[vendor].name}:{' '}
      {!v ? (
        <span className="muted">
          {error ? 'could not be read' : 'reading the usage…'}
        </span>
      ) : v.budgetEur === null ? (
        <span className="muted">
          no monthly budget, {eur(v.spentEur)} spent
        </span>
      ) : (
        <>
          <strong>{eur(v.spentEur)}</strong> of {eur(v.budgetEur)}
          {v.forecastEur !== null && v.status !== 'over' && (
            <span className="muted">, on pace for {eur(v.forecastEur)}</span>
          )}
        </>
      )}{' '}
      <button
        type="button"
        className="link"
        aria-label={`${v?.budgetEur == null ? 'Set' : 'Change'} the ${BUDGETS[vendor].name} budget`}
        onClick={() =>
          go({
            kind: 'cost',
            tab: 'budgets',
            at: budgetFieldId(vendor),
          })
        }
      >
        {v?.budgetEur == null ? 'Set one' : 'Change'}
      </button>
    </p>
  );
}

/** The monthly budgets in a line each: what holds all of the month, above the daily limits. */
export function BudgetLines() {
  return (
    <Band title="Monthly budgets">
      {VENDORS.map((v) => (
        <Line key={v} vendor={v} />
      ))}
      <p className="muted small">
        A used-up budget stops the unattended work paid from it. With
        &ldquo;Spread over the month&rdquo; on, today&rsquo;s share does so
        until tomorrow.{' '}
        <HelpTip label="Monthly budgets">
          <p>
            Everything spent on this computer with that provider counts, your
            own tasks too. What you start yourself is never stopped.
          </p>
        </HelpTip>
      </p>
    </Band>
  );
}
