import { useEffect } from 'react';
import { VENDORS } from '../../shared/budget';
import { MonthlyBudgets } from '../components/budget/MonthlyBudgets';
import { TodayBudgets } from '../components/budget/TodayBudgets';
import { BudgetLines } from '../components/cost/BudgetLines';
import { CostReport } from '../components/cost/CostReport';
import { Limits } from '../components/cost/Limits';
import { PricesTab } from '../components/cost/PricesTab';
import { UnattendedBand } from '../components/cost/UnattendedBand';
import { BudgetBand } from '../components/home/BudgetBand';
import { WorkOrder } from '../components/order/WorkOrder';
import { StatsBand } from '../components/home/StatsBand';
import { PageHeader, Pivots } from '../components/ui';
import { useStore } from '../store';

/** Brings what a link asked for in view once it is on the page, and puts the cursor in it when it is a field. */
function useBringIntoView(id: string | undefined) {
  useEffect(() => {
    if (!id) return;
    const show = () => {
      const el = document.getElementById(id);
      if (!el) return false;
      el.scrollIntoView?.({ block: 'center' });
      if (el instanceof HTMLInputElement) el.focus({ preventScroll: true });
      return true;
    };
    if (show()) return;
    // The page reads its settings first.
    const seen = new MutationObserver(() => show() && seen.disconnect());
    seen.observe(document.body, { childList: true, subtree: true });
    const timer = window.setTimeout(() => seen.disconnect(), 5000);
    return () => {
      seen.disconnect();
      window.clearTimeout(timer);
    };
  }, [id]);
}

/** What AI cost (the invoicing report, the stats), the monthly budgets, which agent does what, the limits that hold what runs by itself, and the prices. */
export function CostScreen({
  tab = 'cost',
  at,
}: {
  tab?: 'cost' | 'budgets' | 'order' | 'limits' | 'prices';
  /** A field or band to bring in view. */
  at?: string;
}) {
  useBringIntoView(at);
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
              { key: 'prices', label: 'Prices' },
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
            <MonthlyBudgets />
            <TodayBudgets here />
            {VENDORS.map((v) => (
              <BudgetBand key={v} vendor={v} />
            ))}
          </>
        ) : tab === 'order' ? (
          <WorkOrder />
        ) : tab === 'prices' ? (
          <PricesTab />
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
