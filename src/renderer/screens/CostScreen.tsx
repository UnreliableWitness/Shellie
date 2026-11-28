import { BudgetBand } from '../components/home/BudgetBand';
import { StatsBand } from '../components/home/StatsBand';
import { PageHeader } from '../components/ui';

/** What AI cost, and the time against it: the stats and the budgets, out of Home's way. */
export function CostScreen() {
  return (
    <div className="page cost">
      <PageHeader title="Cost" inline />
      <div className="home-bands">
        <StatsBand />
        <BudgetBand vendor="claude" />
        <BudgetBand vendor="copilot" />
      </div>
    </div>
  );
}
