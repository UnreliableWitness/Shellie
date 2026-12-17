import type { TrackerProvider } from './trackers';

/**
 * What tells two items of one connection apart. Azure DevOps ids are unique
 * in an organization. A GitHub issue number is unique only in its repository,
 * so the place (the repository) is part of its key.
 */
export function keyOf(
  provider: TrackerProvider,
  key: { place: string | null; id: number | string },
): string {
  if (provider === 'github' && key.place) return `${key.place}#${key.id}`;
  return String(key.id);
}

/** The string key of an item reference (`WorkItemRef` fields). */
export function itemKey(
  provider: TrackerProvider,
  place: string | null,
  id: string,
): string {
  return keyOf(provider, { place, id });
}

/** Whether two item references of one connection are the same item. */
export function sameItem(
  provider: TrackerProvider,
  a: { id: string; project: string | null },
  b: { id: string; project: string | null },
): boolean {
  return (
    itemKey(provider, a.project, a.id) === itemKey(provider, b.project, b.id)
  );
}
