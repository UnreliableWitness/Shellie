import type { StateCategory } from '../../../shared/tracker';

/** Where a board Status option sits in an item's life, from its name. */
export function statusCategory(option: string): StateCategory {
  const n = option.trim().toLowerCase();
  if (
    n === 'done' ||
    n.includes('done') ||
    n.includes('closed') ||
    n.includes('complete')
  )
    return 'done';
  if (n.includes('review')) return 'review';
  if (n.includes('progress') || n.includes('doing')) return 'doing';
  return 'todo';
}
