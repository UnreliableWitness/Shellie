import { CostReport } from '../components/cost/CostReport';
import { BudgetBand } from '../components/home/BudgetBand';
import { StatsBand } from '../components/home/StatsBand';
import { UnattendedBand } from '../components/cost/UnattendedBand';
import { PageHeader } from '../components/ui';

/** What AI cost: the invoicing report from the ledger, then the stats and the budgets. */
export function CostScreen() {
  return (
    <div className="page cost">
      <PageHeader title="Cost" inline />
      <div className="home-bands">
        <CostReport />
        <StatsBand />
        <UnattendedBand />
        <BudgetBand vendor="claude" />
        <BudgetBand vendor="copilot" />
      </div>
    </div>
  );
}
