/**
 * The weekly look at all ways of a brain (the `ways` job with `only: 'reflect'`): what the agent is shown, and what of
 * its answer is proposed. It sees the ways as their pages have them, how often each was followed and how that work
 * ended, with the titles the brain keeps of it; no session, no comment, no name. Whatever it proposes waits for a look.
 */
import { clip, oneLine } from '../../../shared/text';
import {
  WAY_LIMITS,
  withoutHidden,
  type WayEnd,
  type WayRow,
  type WayStep,
  type WayUse,
} from '../../../shared/ways';
import { answerJson } from '../project/relate';
import { fieldsOf, listOf, sharperWhen, waysPrompt } from './waysAnswer';

/** The title of what waits from it; it is about no piece of work. */
export const REFLECT_TITLE = 'The weekly look at the ways';

const DAY_MS = 24 * 3600 * 1000;
/** What a look is staged under: the ISO week of the local day, as `reflect-2026-w52`. */
export function reflectWork(at: Date): string {
  // A week is of the year its Thursday is in.
  const thursday = new Date(
    Date.UTC(
      at.getFullYear(),
      at.getMonth(),
      at.getDate() - ((at.getDay() + 6) % 7) + 3,
    ),
  );
  const year = thursday.getUTCFullYear();
  const week =
    1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS));
  return `reflect-${year}-w${String(week).padStart(2, '0')}`;
}

export const isLive = (w: Pick<WayRow, 'state'>): boolean =>
  w.state !== 'removed';

/** A person's own words, or a way they pinned: it can take others in, but is never merged away. */
const stays = (w: Pick<WayRow, 'state' | 'setByPerson'>): boolean =>
  w.state === 'pinned' || w.setByPerson;

/** So many titles are shown of each end, the newest. */
const TITLES = 5;
const TITLE_MAX = 200;

/** The titles of the work that ended so in which the way, or one merged into it, was followed. */
const titlesOf = (
  way: WayRow,
  uses: readonly WayUse[],
  end: WayEnd,
): string[] => {
  const pages = new Set([way.page, ...way.merged]);
  const at = (u: WayUse) => Date.parse(u.endAt ?? u.at) || 0;
  return uses
    .filter((u) => u.end === end && u.ways.some((w) => pages.has(w.page)))
    .sort((a, b) => at(b) - at(a))
    .slice(0, TITLES)
    .map((u) => clip(oneLine(withoutHidden(u.title)), TITLE_MAX));
};

/** The job's prompt on the live ways of a brain; null when there are fewer than two. */
export function reflectPrompt(ways: WayRow[], uses: WayUse[]): string | null {
  const live = ways.filter(isLive);
  if (live.length < 2) return null;
  return waysPrompt({
    only: 'reflect',
    ways: live.map((w) => {
      const { used, good, mixed, bad, open } = w.record;
      return {
        page: w.page,
        state: w.state,
        ...(stays(w) ? { stays: true } : {}),
        when: withoutHidden(w.when),
        steps: w.steps.map((s, i) => ({
          n: i + 1,
          do: withoutHidden(s.do),
          needs: withoutHidden(s.needs),
        })),
        counts: { seen: w.seenIn.length, used, good, mixed, bad, open },
        ended: {
          good: titlesOf(w, uses, 'good'),
          mixed: titlesOf(w, uses, 'mixed'),
          bad: titlesOf(w, uses, 'bad'),
        },
      };
    }),
  });
}

/** What a look proposes. `steps`: always null, only the `when` changes. */
export type Reflected = {
  merges: { keep: string; drop: string[] }[];
  sharper: { page: string; when: string; steps: WayStep[] | null }[];
};

/**
 * The proposals that hold, `WAY_LIMITS.reflected` in all, merges first. A merge is dropped whole when one of its pages is
 * no live way or is in an earlier merge, when it would take away a way that `stays`, or `keep` itself. A sharper `when`
 * is dropped for a page that is merged away or had one already, and by the rules of `sharperWhen`; the way a merge
 * keeps may get one. Null when it is not the form's object.
 */
export function reflectAnswer(raw: string, ways: WayRow[]): Reflected | null {
  const { merge, sharper: whens } = fieldsOf(answerJson(raw));
  if (!Array.isArray(merge) && !Array.isArray(whens)) return null;
  const live = new Map(ways.filter(isLive).map((w) => [w.page, w]));
  const wayOf = (page: unknown): WayRow | undefined =>
    typeof page === 'string' ? live.get(page) : undefined;

  const merges: Reflected['merges'] = [];
  const inMerge = new Set<string>();
  for (const entry of listOf(merge)) {
    if (merges.length === WAY_LIMITS.reflected) break;
    const { keep, drop } = fieldsOf(entry);
    const into = wayOf(keep);
    const gone = [...new Set(listOf(drop))].map(wayOf);
    if (!into || !gone.length || inMerge.has(into.page)) continue;
    if (
      !gone.every((w) => w && w !== into && !stays(w) && !inMerge.has(w.page))
    )
      continue;
    const pages = gone.flatMap((w) => w?.page ?? []);
    for (const page of [into.page, ...pages]) inMerge.add(page);
    merges.push({ keep: into.page, drop: pages });
  }

  const sharper: Reflected['sharper'] = [];
  const done = new Set(merges.flatMap((m) => m.drop));
  for (const entry of listOf(whens)) {
    if (merges.length + sharper.length === WAY_LIMITS.reflected) break;
    const { page, when: words } = fieldsOf(entry);
    const way = wayOf(page);
    const when = way && !done.has(way.page) ? sharperWhen(words, way) : null;
    if (!way || when === null) continue;
    done.add(way.page);
    sharper.push({ page: way.page, when, steps: null });
  }
  return { merges, sharper };
}
