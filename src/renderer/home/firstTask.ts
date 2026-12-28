import { sizeOf } from '../../shared/botTags';
import type { HomeItem } from '../../shared/home';

const AT_MOST = 3;
/** An estimate up to this many hours is a small item. */
const SMALL_HOURS = 4;
/** What holds other items is never a first task. */
const HOLDS_ITEMS = new Set(['epic', 'feature']);

/** 0: small by its size. 1: no size, a short estimate. 2: the rest. Null: too large for a first task. */
function rank({ type, tags, originalEstimate: h }: HomeItem): number | null {
  const size = sizeOf(tags);
  if (size === 'l' || HOLDS_ITEMS.has(type.toLowerCase())) return null;
  if (size === 's') return 0;
  return size === null && h !== null && h > 0 && h <= SMALL_HOURS ? 1 : 2;
}

/** The items to suggest for a first task, the smallest first; `next` is in sprint order, which decides between equals. */
export function firstTasks<T extends { item: HomeItem }>(next: T[]): T[] {
  return next
    .flatMap((row) => {
      const at = rank(row.item);
      return at === null ? [] : [{ row, at }];
    })
    .sort((a, b) => a.at - b.at)
    .slice(0, AT_MOST)
    .map(({ row }) => row);
}
