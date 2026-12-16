import type { StateCategory } from '../../../shared/tracker';

const BY_ADO: Record<string, StateCategory> = {
  Proposed: 'todo',
  InProgress: 'doing',
  Resolved: 'review',
  Completed: 'done',
  Removed: 'removed',
};

/** Azure DevOps' state category word in Shellie's own words; null when it is missing or not one we know. */
export function toCategory(
  ado: string | null | undefined,
): StateCategory | null {
  return ado && Object.hasOwn(BY_ADO, ado) ? BY_ADO[ado] : null;
}
