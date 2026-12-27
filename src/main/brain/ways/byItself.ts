/**
 * Which of the ways that wait go into the brain without a person's yes (`BrainOptions.waysByItself`). A way that is in is
 * an idea an agent may beat, and how the work ends judges it; so a person is asked only where their own words, or
 * another system, are at stake.
 */
import {
  saysWhen,
  stays,
  stepsText,
  wayLine,
  WAY_LIMITS,
  type Staged,
  type WayRow,
  type WayUse,
} from '../../../shared/ways';
import { clash, reviewRows, type ReviewRow } from '../../../shared/waysReview';
import { isOutside } from './offer';

/** `go`: it goes in now, or away when it can only be left out; `wait`: it may still, nobody is asked; `ask`: a person says. */
type Verdict = 'go' | 'wait' | 'ask';

function verdictOf(
  r: ReviewRow,
  pages: ReadonlyMap<string, WayRow>,
  o: { shared: boolean; good: ReadonlySet<string> },
): Verdict {
  if (r.lost || r.kind === 'again' || r.kind === 'moments') return 'go';
  // Which of them is right is a person's to say.
  if (r.against.length) return 'ask';
  const page = pages.get(r.page ?? '');
  if (page && stays(page)) return 'ask';
  if (r.kind === 'merge') return 'go';
  if (!saysWhen(wayLine(r.when, WAY_LIMITS.when)) || !stepsText(r.steps))
    return 'ask';
  // A weekly look only says otherwise when a way applies: its steps are the page's own.
  if (!r.weekly && r.steps.some(isOutside)) return 'ask';
  if (r.kind !== 'new' || !o.shared) return 'go';
  // Colleagues' agents get it too: first it has to have worked once, or been seen twice.
  const works = new Set([...r.tasks, ...r.reviews].map((w) => w.work));
  return works.size > 1 || [...works].some((w) => o.good.has(w))
    ? 'go'
    : 'wait';
}

/** Those of `staged` with these ways alone, in the entries they came in. */
const only = (staged: readonly Staged[], ids: ReadonlySet<string>): Staged[] =>
  staged.flatMap((s) => {
    const ways = s.ways.filter((w) => ids.has(w.id));
    return ways.length ? [{ ...s, ways }] : [];
  });

/**
 * What waits, by what becomes of it. `go`: the ids of what goes in and of what goes away, without what clashes with
 * another of them, which has its turn after. `refused`: the ids that could not go in before; a person is asked.
 */
export function sortStaged(
  staged: readonly Staged[],
  ways: readonly WayRow[],
  uses: readonly WayUse[],
  o: { shared: boolean; refused: ReadonlySet<string> },
): { ask: Staged[]; waits: Staged[]; go: { keep: string[]; drop: string[] } } {
  const { rows, removed } = reviewRows([...staged], [...ways]);
  const pages = new Map(ways.map((w) => [w.page, w]));
  const good = new Set(uses.flatMap((u) => (u.end === 'good' ? u.work : [])));
  const ask = new Set<string>();
  const waits = new Set<string>();
  const taken: ReviewRow[] = [];
  const drop = [...removed];
  for (const r of rows) {
    const verdict = r.ids.some((id) => o.refused.has(id))
      ? 'ask'
      : verdictOf(r, pages, { shared: o.shared, good });
    if (verdict === 'ask') r.ids.forEach((id) => ask.add(id));
    else if (verdict === 'wait') r.ids.forEach((id) => waits.add(id));
    else if (r.lost) drop.push(...r.ids);
    else if (!taken.some((t) => clash(t, r))) taken.push(r);
  }
  return {
    ask: only(staged, ask),
    waits: only(staged, waits),
    go: { keep: taken.flatMap((r) => r.ids), drop },
  };
}
