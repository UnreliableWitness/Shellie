import type { Vendor } from '../../shared/budget';
import type { BudgetView } from '../../shared/budgetView';
import type { AppSettings } from '../../shared/usage';

/**
 * A used-up monthly budget stops new unattended work that is paid from it (owner, 2026-12-25): bots, dreams that start
 * by themselves and the brain's own jobs. What a person asks for never comes here. A person may let it go on until the
 * period ends, but not past a budget the company's cost server set.
 */
export function createBrake(d: {
  /** The budget in its current period. */
  view: (vendor: Vendor) => BudgetView;
  /** The cost server set the amount. */
  company: (vendor: Vendor) => boolean;
  settings: {
    get(): Pick<AppSettings, 'budgetGoOn'>;
    save(goOn: NonNullable<AppSettings['budgetGoOn']>): Promise<unknown>;
  };
}) {
  const goesOn = (vendor: Vendor): boolean =>
    !d.company(vendor) &&
    d.settings.get().budgetGoOn?.[vendor] === d.view(vendor).startDay;
  return {
    goesOn,
    /** Whether work paid from this budget may not start; work whose budget is not known always may. */
    stops(vendor: Vendor | null): boolean {
      if (vendor === null) return false;
      const v = d.view(vendor);
      if (v.budgetEur === null) return false;
      // Not read yet since Shellie was installed: it may be used up.
      return (!v.scanned || v.status === 'over') && !goesOn(vendor);
    },
    async goOn(vendor: Vendor, on: boolean): Promise<void> {
      if (on && d.company(vendor))
        throw new Error('Your company set this budget, so it cannot be passed');
      await d.settings.save({
        ...d.settings.get().budgetGoOn,
        [vendor]: on ? d.view(vendor).startDay : undefined,
      });
    },
  };
}
export type Brake = ReturnType<typeof createBrake>;
