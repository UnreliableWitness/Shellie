/**
 * The weekly look at all ways of a brain (the `ways` job with `only: 'reflect'`): what the agent is shown, and what of
 * its answer is proposed. It sees the ways as their pages have them, how often each was followed and how that work
 * ended, with the titles the brain keeps of it and, from skills 26 on, what it cost and took beside like work, in words;
 * no session, no comment, no name. Whatever it proposes waits for a look.
 */
import { compareNames, plural } from '../../../shared/text';
import {
  canFold,
  followedOn,
  isLive,
  momentOf,
  onePerWork,
  otherWayWords,
  ratioWords,
  stays,
  WAY_LIMITS,
  withoutHidden,
  usesSince,
  type Against,
  wayLine,
  wayRecord,
  type WayEnd,
  type WayFigures,
  type WayMoment,
  type WayPageRow,
  type WayRow,
  type WayState,
  type WayStep,
  type WayUse,
} from '../../../shared/ways';
import { WORK_DIGEST } from '../../sessions/workDigest';
import { answerJson } from '../project/relate';
import type { ShownRule } from './shownRules';
import {
  againstOf,
  fieldsOf,
  listOf,
  noneDropped,
  ruleQuote,
  sharperWhen,
  waysPrompt,
  type Dropped,
} from './waysAnswer';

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

/** The week number of such a key. */
export const weekOf = (work: string): number =>
  Number(/-w(\d+)$/.exec(work)?.[1] ?? 0);

/** So many titles are shown of each end, the newest. */
const TITLES = 5;
const TITLE_MAX = 200;

/** The titles of the work that ended so. */
const titlesOf = (uses: readonly WayUse[], end: WayEnd): string[] => {
  const at = (u: WayUse) => Date.parse(u.endAt ?? u.at) || 0;
  return uses
    .filter((u) => u.end === end)
    .sort((a, b) => at(b) - at(a))
    .slice(0, TITLES)
    .map((u) => wayLine(u.title, TITLE_MAX));
};

/** A way's figures as the agent is shown them: words and small counts, never an amount or a ratio. */
function shownFigures(
  { cost, time, rounds, given, followed, otherWay }: WayFigures,
  withOther: boolean,
) {
  const words = (ratio: number | null) =>
    ratio === null ? null : ratioWords(ratio);
  return {
    cost: words(cost),
    time: words(time),
    rounds,
    given,
    followed,
    ...(withOther
      ? {
          otherWay: otherWayWords(
            otherWay,
            (n) => `${plural(n, 'piece')} of work were given it and`,
          ),
        }
      : {}),
  };
}

/**
 * Which parts of the ways are shown. `figures`: also whether one may be `costly`, which older skills do not know;
 * `otherWay`: among the figures how work went that went another way; `moments`: which moment each is for.
 */
type Parts = {
  titles: boolean;
  figures: boolean;
  otherWay: boolean;
  moments: boolean;
};

/** A way as the agent is shown it. How its work ended is that of the way as it is now: of work since it last changed. */
function shownWay(
  w: WayRow,
  followed: ReturnType<typeof followedOn>,
  parts: Parts,
) {
  const since = usesSince(followed([w.page, ...w.merged]), w.changed);
  const { used, good, mixed, bad, open } = wayRecord(
    w.page,
    0,
    since,
    null,
    w.merged,
  );
  return {
    page: w.page,
    state: w.state === 'costly' && !parts.figures ? 'proven' : w.state,
    ...(stays(w) ? { stays: true } : {}),
    // A page edited by hand may have one of any length.
    when: wayLine(w.when, WAY_LIMITS.when),
    steps: w.steps.map((s, i) => ({
      n: i + 1,
      do: withoutHidden(s.do),
      needs: withoutHidden(s.needs),
    })),
    ...(parts.moments ? { moment: w.moment ?? null } : {}),
    counts: { used, good, mixed, bad, open },
    ...(parts.figures
      ? { figures: shownFigures(w.figures, parts.otherWay) }
      : {}),
    ...(parts.titles
      ? {
          ended: {
            good: titlesOf(since, 'good'),
            mixed: titlesOf(since, 'mixed'),
            bad: titlesOf(since, 'bad'),
          },
        }
      : {}),
  };
}

const lookOf = (ways: object[], more: object = {}): string =>
  waysPrompt({ only: 'reflect', ways, ...more });

/**
 * The ways that fit in one look, when not all do: as many as fit from the week's place in the list on, going round. Each
 * week begins no further on than any week's part is long, so the parts of following weeks leave no way out.
 */
function weeksPart(sizes: readonly number[], room: number, week: number) {
  const from = (start: number): number[] => {
    const part: number[] = [];
    let left = room;
    for (let i = 0; i < sizes.length; i++) {
      const at = (start + i) % sizes.length;
      left -= sizes[at];
      if (left < 0) break;
      part.push(at);
    }
    return part;
  };
  const step = Math.min(...sizes.map((_, start) => from(start).length));
  return from((week * step) % sizes.length);
}

/**
 * The job's prompt on the live ways of a brain, and the ways it shows; null when there are fewer than two. It is no
 * longer than a session's digest may be: when it would be, all titles go first, then ways are left out, others each
 * `week` (the ISO week's number; `weeksPart`). `figures`: whether the brain's skills know them (`signalsReady`); `otherWay`: whether they also know that one
 * (`ownReady`), and `moments` the moments of the work (`momentsReady`). `more`: what Shellie's own reviewer asked, with
 * what goes with it (`findings.ts`); there is something to look at then without two ways too.
 */
export function reflectPrompt(
  ways: WayRow[],
  uses: readonly WayUse[],
  week: number,
  figures = false,
  otherWay = false,
  moments = false,
  more?: {
    findings?: string;
    notWanted?: string[];
    rules?: object[];
    asked?: object[];
  },
): { prompt: string; shown: WayRow[] } | null {
  const live = ways.filter(isLive).sort((a, b) => compareNames(a.page, b.page));
  if (live.length < 2 && !more) return null;
  const followed = followedOn(onePerWork(uses));
  const full = lookOf(
    live.map((w) =>
      shownWay(w, followed, { titles: true, figures, otherWay, moments }),
    ),
    more,
  );
  if (full.length <= WORK_DIGEST.max) return { prompt: full, shown: live };
  const bare = live.map((w) =>
    shownWay(w, followed, { titles: false, figures, otherWay, moments }),
  );
  const all = lookOf(bare, more);
  if (all.length <= WORK_DIGEST.max) return { prompt: all, shown: live };
  const empty = lookOf([], more).length;
  // Each with the comma after it.
  const sizes = bare.map((w) => lookOf([w], more).length - empty + 1);
  const part = weeksPart(sizes, WORK_DIGEST.max - empty, week);
  return {
    prompt: lookOf(
      part.map((i) => bare[i]),
      more,
    ),
    shown: part.map((i) => live[i]),
  };
}

/** What a look proposes. `steps`: always null, only the `when` changes. */
export type Reflected = {
  merges: { keep: string; drop: string[] }[];
  sharper: { page: string; when: string; steps: WayStep[] | null }[];
  /** The moment of ways that say none. All of them are one question to a person, so they count for no limit. */
  moments: { page: string; moment: WayMoment }[];
  /** Ways that say the opposite of a rule of a repository, each with those rules. */
  clashes: { page: string; against: Against[] }[];
  /** Whether a way it did not name may have a clash too: it named as many as it may, or one that does not hold. */
  moreClashes: (page: string) => boolean;
  /** Why the others were dropped; one about a page it cannot be about has no backing. */
  dropped: Dropped;
};

/** The rules a look was shown, and which of them are not asked about with a page. */
export type RulesBeside = {
  byId: ReadonlyMap<string, ShownRule>;
  isSettled: (page: string, rule: Against) => boolean;
};

/** What a proposal is checked against: the page alone, whatever is known of its record. */
type Checked = Omit<WayPageRow, 'state'> & { state: WayState | null };

/**
 * The proposals that hold, `WAY_LIMITS.reflected` in all, merges first. A merge is dropped whole when one of its pages is
 * no live way or is in an earlier merge, when one of them cannot be folded into `keep` (`canFold`). A sharper `when`
 * is dropped for a page that is merged away or had one already, and by the rules of `sharperWhen`; the way a merge
 * keeps may get one. `rules`: what a clash is checked against; of those as many ways again as the other proposals. Null when it is not the form's object.
 */
export function reflectAnswer(
  raw: string,
  ways: Checked[],
  rules?: RulesBeside,
): Reflected | null {
  const {
    merge,
    sharper: whens,
    moments: at,
    ways: asked,
    clashes: opposite,
  } = fieldsOf(answerJson(raw));
  if (![merge, whens, asked, opposite].some(Array.isArray)) return null;
  const live = new Map(ways.filter(isLive).map((w) => [w.page, w]));
  const wayOf = (page: unknown): Checked | undefined =>
    typeof page === 'string' ? live.get(page) : undefined;

  const dropped = noneDropped();
  const merges: Reflected['merges'] = [];
  const inMerge = new Set<string>();
  for (const entry of listOf(merge)) {
    if (merges.length === WAY_LIMITS.reflected) {
      dropped.limits += 1;
      continue;
    }
    const { keep, drop } = fieldsOf(entry);
    const into = wayOf(keep);
    const gone = [...new Set(listOf(drop))].map(wayOf);
    if (
      !into ||
      !gone.length ||
      inMerge.has(into.page) ||
      !gone.every((w) => w && canFold(w, into) && !inMerge.has(w.page))
    ) {
      dropped.noBacking += 1;
      continue;
    }
    const pages = gone.flatMap((w) => w?.page ?? []);
    for (const page of [into.page, ...pages]) inMerge.add(page);
    merges.push({ keep: into.page, drop: pages });
  }

  const sharper: Reflected['sharper'] = [];
  const gone = new Set(merges.flatMap((m) => m.drop));
  const done = new Set(gone);
  for (const entry of listOf(whens)) {
    if (merges.length + sharper.length === WAY_LIMITS.reflected) {
      dropped.limits += 1;
      continue;
    }
    const { page, when: words } = fieldsOf(entry);
    const way = wayOf(page);
    if (!way || done.has(way.page)) {
      dropped.noBacking += 1;
      continue;
    }
    const found = sharperWhen(words, way);
    if ('no' in found) {
      dropped[found.no] += 1;
      continue;
    }
    done.add(way.page);
    sharper.push({ page: way.page, when: found.when, steps: null });
  }
  const moments = new Map<string, WayMoment>();
  for (const entry of listOf(at)) {
    const { page, moment: said } = fieldsOf(entry);
    const way = wayOf(page);
    const moment = momentOf(said);
    if (!way || way.moment || !moment || gone.has(way.page))
      dropped.noBacking += 1;
    else if (!moments.has(way.page)) moments.set(way.page, moment);
  }
  const clashes = new Map<string, Against[]>();
  const unclear = new Set<string>();
  for (const entry of listOf(opposite)) {
    const { page, id, quote } = fieldsOf(entry);
    const way = wayOf(page);
    const rule = typeof id === 'string' ? rules?.byId.get(id) : undefined;
    const words = rule ? ruleQuote(rule, quote) : null;
    if (
      !way ||
      way.loose ||
      !way.steps.length ||
      gone.has(way.page) ||
      !rule ||
      words === null
    ) {
      if (way) unclear.add(way.page);
      dropped.noBacking += 1;
      continue;
    }
    const against = againstOf(rule, words);
    if (rules?.isSettled(way.page, against)) {
      dropped.notWanted += 1;
      continue;
    }
    const had = clashes.get(way.page) ?? [];
    if (had.some((a) => a.file === against.file && a.rule === against.rule))
      continue;
    if (!had.length && clashes.size === WAY_LIMITS.reflected) {
      dropped.limits += 1;
      continue;
    }
    clashes.set(way.page, [...had, against]);
  }
  const isFull = clashes.size === WAY_LIMITS.reflected;
  return {
    merges,
    sharper,
    moreClashes: (page) => unclear.has(page) || (isFull && !clashes.has(page)),
    clashes: [...clashes].map(([page, against]) => ({ page, against })),
    moments: [...moments].map(([page, moment]) => ({ page, moment })),
    dropped,
  };
}
