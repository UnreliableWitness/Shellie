/**
 * The ways a brain has, as a `ways` job is told them, so it can say that one was seen again. All with their steps while
 * they are few; of many only those that are likely to matter, the others by name: every job pays for every word.
 */
import {
  WAY_LIMITS,
  withoutHidden,
  type WayRow,
  type WayStep,
} from '../../../shared/ways';
import { closestWays } from './offer';

/** A page of the brain, or a way that still waits for a look. */
export type KnownWay = Pick<WayRow, 'when' | 'steps' | 'ends'>;

/** So many characters the known ways may take before some are only named. */
export const KNOWN_MAX = 24_000;

/** Stands for the steps of a way that is in `given`, which comes first in the prompt. */
const GIVEN_ABOVE = '(given above)';
/** What the agent is told of the ways it gets by name; skills from before 27 know nothing of them. */
const BY_NAME =
  'More ways this brain has, by name: there are too many to show their steps. When this work fits one of them, give its page as known, with no steps. Propose no change to one of them, and no new way for the same situation.';

type Shown = {
  page: string;
  when?: string;
  steps: Pick<WayStep, 'do' | 'needs'>[] | typeof GIVEN_ABOVE;
};
type Named = { page: string; when: string };
/** What goes into the prompt. */
type KnownText = {
  known: Shown[];
  knownByName?: { about: string; ways: Named[] };
};

const lengthOf = (v: unknown): number => JSON.stringify(v).length;

/**
 * The known ways as the prompt has them, and the names of those whose steps it does not show (`unshown`): no change of
 * them can be proposed. Those in `given` stand there in full and are only pointed to. When all of them in full would
 * be longer than `KNOWN_MAX`, those closest to the work (`texts`) are shown until that is reached, by the words the ways
 * for a task are found by; a few of them always are, however long the names of the others.
 */
export function knownWays(
  ways: ReadonlyMap<string, KnownWay>,
  given: readonly { page: string }[],
  texts: () => string[],
): { text: KnownText; unshown: ReadonlySet<string> } {
  const above = new Set(given.map((g) => g.page));
  const full = new Map(
    [...ways].map(([page, w]) => [
      page,
      {
        page,
        when: withoutHidden(w.when),
        steps: w.steps.map((s) => ({
          do: withoutHidden(s.do),
          needs: withoutHidden(s.needs),
        })),
      },
    ]),
  );
  const pages = [...full.values()];
  const shownOf = (w: (typeof pages)[number]): Shown =>
    above.has(w.page) ? { page: w.page, steps: GIVEN_ABOVE } : w;
  if (lengthOf(pages) <= KNOWN_MAX)
    return { text: { known: pages.map(shownOf) }, unshown: new Set() };

  const nameOf = ({ page, when }: Named): Named => ({ page, when });
  const rest = pages.filter((w) => !above.has(w.page));
  let size =
    lengthOf(pages.filter((w) => above.has(w.page)).map(shownOf)) +
    lengthOf(given) +
    lengthOf({ about: BY_NAME, ways: rest.map(nameOf) });
  const shown = new Set(above);
  const closest = closestWays(
    rest.map((w) => ({ ...w, steps: ways.get(w.page)?.steps ?? [] })),
    texts(),
  );
  for (const [i, page] of closest.entries()) {
    const way = full.get(page);
    if (!way) continue;
    size += lengthOf(way) - lengthOf(nameOf(way));
    if (size > KNOWN_MAX && i >= WAY_LIMITS.full) break;
    shown.add(page);
  }
  const named = rest.filter((w) => !shown.has(w.page));
  return {
    text: {
      known: pages.filter((w) => shown.has(w.page)).map(shownOf),
      ...(named.length
        ? { knownByName: { about: BY_NAME, ways: named.map(nameOf) } }
        : {}),
    },
    unshown: new Set(named.map((w) => w.page)),
  };
}
