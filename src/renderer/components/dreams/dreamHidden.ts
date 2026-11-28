/** Dream results put away on Home ("Not now"): what is kept of them in local storage. */
import type { DreamView } from '../../../shared/dreams';
import { local } from '../../localStorage';
import { openResults } from './dreamWords';

const KEY = 'shellie.dreams.hiddenOnHome';

/**
 * What Not now remembers of a result: its id and when it was dreamt. An id alone comes back: a dream that was stopped
 * or discarded leaves no branch, so a later dream that day may get the same `<date>-<n>`.
 */
export const hideKey = (r: { id: string; at: string }) => `${r.id}@${r.at}`;

/** Hidden results (`hideKey`) by repo id. A storage that is missing, full or holds something else counts as empty. */
export function readHidden(): Record<string, string[]> {
  try {
    const parsed: unknown = JSON.parse(local()?.getItem(KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (e): e is [string, string[]] =>
          Array.isArray(e[1]) && e[1].every((id) => typeof id === 'string'),
      ),
    );
  } catch {
    return {};
  }
}

/** Keeps only the keys of results still open: a closed result is never needed again. */
export function writeHidden(hidden: Record<string, string[]>, view: DreamView) {
  const open = new Map(
    openResults(view).map((r) => [
      r.id,
      r.state.result ? hideKey(r.state.result) : undefined,
    ]),
  );
  const pruned = Object.fromEntries(
    Object.entries(hidden)
      .map(([repoId, ids]) => [
        repoId,
        ids.filter((id) => id === open.get(repoId)),
      ])
      .filter(([, ids]) => ids.length > 0),
  );
  try {
    local()?.setItem(KEY, JSON.stringify(pruned));
  } catch {
    // Not kept: the card comes back on the next visit.
  }
  return pruned;
}
