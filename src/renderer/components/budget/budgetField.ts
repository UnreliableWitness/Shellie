import type { Vendor } from '../../../shared/budget';

/** The id of a budget's amount field, for what leads to it. */
export const budgetFieldId = (vendor: Vendor) => `budget-eur-${vendor}`;
