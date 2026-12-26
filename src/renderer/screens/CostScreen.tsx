import { VENDORS } from '../../shared/budget';
import { TodayBudgets } from '../components/budget/TodayBudgets';
import { BudgetLines } from '../components/cost/BudgetLines';
import { CostReport } from '../components/cost/CostReport';
import { Limits } from '../components/cost/Limits';
import { UnattendedBand } from '../components/cost/UnattendedBand';
import { BudgetBand } from '../components/home/BudgetBand';
import { Models } from '../components/models/Models';
import { StatsBand } from '../components/home/StatsBand';
import { PageHeader, Pivots } from '../components/ui';
import { useStore } from '../store';

/** What AI cost (the invoicing report, the stats), the monthly budgets, the limits that hold what runs by itself, and the models it runs on. */
export function CostScreen({
  tab = 'cost',
}: {
  tab?: 'cost' | 'budgets' | 'limits';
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
              { key: 'limits', label: 'Limits and models' },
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
        ) : (
          <>
            <BudgetLines />
            <UnattendedBand />
            <Limits />
            <Models />
          </>
        )}
      </div>
    </div>
  );
}
