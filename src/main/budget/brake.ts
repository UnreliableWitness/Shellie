import type { Vendor } from '../../shared/budget';
import { shareIsUsed } from '../../shared/budgetToday';
import type { BudgetView } from '../../shared/budgetView';
import type { PlanLimit } from '../../shared/planLimit';
import {
  planLimitOfModel,
  vendorOfModel,
  type BudgetStop,
} from '../../shared/unattended';
import type { AppSettings } from '../../shared/usage';

/**
 * A used-up monthly budget stops new unattended work that is paid from it (owner, 2026-12-25): bots, dreams that start
 * by themselves and the brain's own jobs. What a person asks for never comes here. A person may let it go on until the
 * period ends, but not past a budget the company's cost server set. Today's share stops it until tomorrow, so that the
 * month lasts (owner, 2026-12-26).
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
    /** Why work paid from this budget may not start; null when it may, as work whose budget is not known always does. */
    stops(vendor: Vendor | null): BudgetStop | null {
      if (vendor === null) return null;
      const v = d.view(vendor);
      if (v.budgetEur === null) return null;
      // Not read yet since Shellie was installed: it may be used up.
      if (!v.scanned || v.status === 'over')
        return goesOn(vendor) ? null : 'month';
      return v.spread && shareIsUsed(v) ? 'today' : null;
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

/** Why unattended work on a model may not start: its budget, or the limit of the person's plan. */
export const budgetStopsOf =
  (d: { brake: Pick<Brake, 'stops'>; limits: () => PlanLimit[] }) =>
  (model: string | null): BudgetStop | null => {
    const stop = d.brake.stops(vendorOfModel(model));
    // A plan's own limit holds whatever the budget has left, and whatever a person let go on.
    return stop !== 'month' && planLimitOfModel(d.limits(), model)
      ? 'plan'
      : stop;
  };
