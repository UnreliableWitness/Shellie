import { VENDORS } from '../../shared/budget';
import { TodayBudgets } from '../components/budget/TodayBudgets';
import { BudgetLines } from '../components/cost/BudgetLines';
import { CostReport } from '../components/cost/CostReport';
import { Limits } from '../components/cost/Limits';
import { UnattendedBand } from '../components/cost/UnattendedBand';
import { BudgetBand } from '../components/home/BudgetBand';
import { WorkOrder } from '../components/order/WorkOrder';
import { StatsBand } from '../components/home/StatsBand';
import { PageHeader, Pivots } from '../components/ui';
import { useStore } from '../store';

/** What AI cost (the invoicing report, the stats), the monthly budgets, which agent does what, and the limits that hold what runs by itself. */
export function CostScreen({
  tab = 'cost',
}: {
  tab?: 'cost' | 'budgets' | 'order' | 'limits';
}) {
  const go = useStore((s) => s.go);
  return (
    <div className="page cost">
      <PageHeader
        title="AI and cost"
        pivots={
          <Pivots
            label="AI and cost"
            items={[
              { key: 'cost', label: 'What it cost' },
              { key: 'budgets', label: 'Budgets' },
              { key: 'order', label: 'Who does the work' },
              { key: 'limits', label: 'Limits' },
            ]}
            selected={tab}
            onSelect={(next) =>
              go(
                next === 'cost'
                  ? { kind: 'cost' }
                  : { kind: 'cost', tab: next },
              )
            }
          />
        }
      />
      <div className="home-bands">
        {tab === 'cost' ? (
          <>
            <CostReport />
            <StatsBand />
          </>
        ) : tab === 'budgets' ? (
          <>
            <TodayBudgets />
            {VENDORS.map((v) => (
              <BudgetBand key={v} vendor={v} />
            ))}
          </>
        ) : tab === 'order' ? (
          <WorkOrder />
        ) : (
          <>
            <BudgetLines />
            <UnattendedBand />
            <Limits />
          </>
        )}
      </div>
    </div>
  );
}
