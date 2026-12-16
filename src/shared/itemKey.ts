import type { TrackerProvider } from './trackers';

/**
 * What tells two items of one connection apart. Azure DevOps ids are unique
 * in an organization. A GitHub issue number is unique only in its repository,
 * so the place (the repository) is part of its key.
 */
export function itemKey(
  provider: TrackerProvider,
  place: string | null,
  id: string,
): string {
  if (provider === 'github' && place) return `${place}#${id}`;
  return id;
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
