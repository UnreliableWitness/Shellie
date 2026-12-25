import { BudgetLines } from '../components/cost/BudgetLines';
import { CostReport } from '../components/cost/CostReport';
import { Limits } from '../components/cost/Limits';
import { UnattendedBand } from '../components/cost/UnattendedBand';
import { BudgetBand } from '../components/home/BudgetBand';
import { StatsBand } from '../components/home/StatsBand';
import { PageHeader, Pivots } from '../components/ui';
import { useStore } from '../store';

/** What AI cost (the invoicing report, the stats, the budgets), and the limits that hold what runs by itself. */
export function CostScreen({ tab = 'cost' }: { tab?: 'cost' | 'limits' }) {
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
              { key: 'limits', label: 'Limits' },
            ]}
            selected={tab}
            onSelect={(next) =>
              go(
                next === 'limits'
                  ? { kind: 'cost', tab: next }
                  : { kind: 'cost' },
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
            <BudgetBand vendor="claude" />
            <BudgetBand vendor="copilot" />
          </>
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
