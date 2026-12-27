/** Which of a brain's ways of working an agent is given for a piece of work, and the words it gets them in. */
import { stringify } from 'yaml';
import type { BuildIdea } from '../../../shared/botBuild';
import { oneLine } from '../../../shared/text';
import {
  cleanSteps,
  WAY_LIMITS,
  WAY_TYPE,
  wayLine,
  wayTitle,
  whenOf,
  withoutHidden,
  WAY_MOMENTS,
  type WayMoment,
  type WayPageRow,
  type WayRow,
  type WayStep,
} from '../../../shared/ways';
import type { RuledWay } from './ruleFiles';
import { rankPages, rankWords, type RankDoc } from '../rank';

/**
 * A way as an agent gets it: a `rule` (pinned), what `worked` here before (proven), or one to `try` (a costly one too);
 * in `full` with its steps, else only named, with its page to open.
 */
export type GivenWay = {
  page: string;
  when: string;
  steps: WayStep[];
  /** How it ends well, without end marks; '' when the way does not say. */
  ends: string;
  as: 'rule' | 'worked' | 'try';
  full: boolean;
  /** See `WayRow.loose`: never for a bot that only reads. */
  loose: boolean;
  /** The full path of the file that shows how it should look, when the work's checkout has it (`examples.ts`). */
  example?: string;
  /** The repository's rule that was made from this way, when the work's checkouts have it (`ruledBy`). */
  rule?: RuledWay;
};

/** How many ways a task is given. */
const GIVEN = WAY_LIMITS.full + WAY_LIMITS.named;

/** The states whose ways are given, in the order they are. */
const ORDER = ['pinned', 'proven', 'trying', 'costly'] as const;

const KIND: Record<(typeof ORDER)[number], GivenWay['as']> = {
  pinned: 'rule',
  proven: 'worked',
  trying: 'try',
  costly: 'try',
};

/** Where a ratio to like work puts a way: up to as much first, then what is not known, then more. */
const byRatio = (a: number | null, b: number | null): number => {
  const group = (r: number | null) => (r === null ? 1 : r <= 1 ? 0 : 2);
  return group(a) - group(b) || (a ?? 0) - (b ?? 0);
};

/** A way as it is ranked. */
const rankDoc = (
  w: Pick<WayRow, 'page' | 'title' | 'when' | 'steps'>,
): RankDoc => ({
  path: w.page,
  title: w.title,
  summary: '',
  // As a heading, its words count as the terms a page is found by.
  headings: [w.when],
  body: w.steps.map((s) => `${s.do} ${s.needs}`).join(' '),
});

/** The pages of the ways that bear on the work described by `texts`, closest first, whatever their state. */
export const closestWays = (
  ways: readonly Pick<WayRow, 'page' | 'when' | 'steps'>[],
  texts: string[],
): string[] =>
  rankPages(
    ways.map((w) => rankDoc({ ...w, title: wayTitle(w.when) })),
    rankWords(texts),
    ways.length,
  );

/** A way's words as an agent may get them; null when there is nothing to tell. The page may be edited by hand. */
function readable(
  w: Pick<WayRow, 'page' | 'when' | 'steps' | 'ends'>,
): Pick<GivenWay, 'page' | 'when' | 'steps' | 'ends'> | null {
  // The path is printed for the agent: one that would not read as it is, or ends its backticks, is not given.
  if (w.page !== oneLine(withoutHidden(w.page)) || w.page.includes('`'))
    return null;
  // What a person does not see on the page reaches no agent.
  const when = whenOf(withoutHidden(w.when));
  const steps = cleanSteps(w.steps);
  if (!when || !steps.length) return null;
  return {
    page: w.page,
    when,
    steps,
    ends: wayLine(w.ends, WAY_LIMITS.ends).replace(/[\s.:;,]+$/, ''),
  };
}

/**
 * The rules a bot that builds goes by between Shellie's check and the review (`WayPageRow.moment`); one whose page was not
 * read as steps is none for a bot.
 */
export const reviewRules = (ways: readonly WayPageRow[]): GivenWay[] =>
  ways.flatMap((w) => {
    if (w.moment !== 'review' || w.state !== 'pinned' || w.loose) return [];
    const read = readable(w);
    return read ? [{ ...read, as: 'rule', full: true, loose: false }] : [];
  });

/** The ways in one state that fit the words, closest first; of the proven, the closest by what their work costs. */
function fitting(
  ways: WayRow[],
  words: string[],
  state: (typeof ORDER)[number],
): Omit<GivenWay, 'full'>[] {
  const given = new Map<string, Omit<GivenWay, 'full'>>();
  const figures = new Map<string, WayRow['figures']>();
  const docs: RankDoc[] = [];
  for (const w of ways) {
    if (w.state !== state) continue;
    const read = readable(w);
    if (!read) continue;
    given.set(w.page, { ...read, as: KIND[state], loose: w.loose });
    figures.set(w.page, w.figures);
    docs.push(rankDoc({ ...read, title: w.title }));
  }
  const fits = rankPages(docs, words, GIVEN);
  if (state === 'proven')
    fits.sort((a, b) => {
      const [x, y] = [figures.get(a)!, figures.get(b)!];
      return byRatio(x.cost, y.cost) || byRatio(x.time, y.time);
    });
  return fits.flatMap((page) => given.get(page) ?? []);
}

/**
 * The ways that fit the work described by `texts`: pinned ways first, then proven ones, then those being tried, costly
 * ones last; a doubtful or removed one is not given. Each state is ranked by title, `when` and steps; the proven that
 * fit best then go by the cost of their work beside like work, and by its time where that is the same. The first
 * `WAY_LIMITS.full` are given in full, up to `WAY_LIMITS.named` more are named. The states are ranked apart, so a strong
 * match never cuts a weaker one of an earlier state. A bot gets none that is for the review (`reviewRules`), and at
 * most one that is worth trying. `bot` is one that only reads: it gets no way whose page was not read as steps either,
 * for what such a text reaches cannot be told. `builds` is the Implementer, which works by the ways as a person does.
 */
export function waysFor(
  ways: WayRow[],
  texts: string[],
  o: { bot?: boolean; builds?: boolean } = {},
): GivenWay[] {
  const words = rankWords(texts);
  const isBot = o.bot || o.builds;
  const read = isBot
    ? ways.filter((w) => w.moment !== 'review' && !(o.bot && w.loose))
    : ways;
  const fits = ORDER.flatMap((state) => fitting(read, words, state));
  // Without trying one a new way never gets a record; with more at once nobody could tell which of them did it.
  const tried = fits.find((w) => w.as === 'try');
  return (isBot ? fits.filter((w) => w.as !== 'try' || w === tried) : fits)
    .slice(0, GIVEN)
    .map((w, i) => ({ ...w, full: i < WAY_LIMITS.full }));
}

/** The ways of one moment of the work, as its file gives them. */
export type MomentWays = { moment: WayMoment; ways: GivenWay[] };

/**
 * The ways of each moment, whatever the work is about, but for those `given` has in full already: every rule in full,
 * then what worked and what is worth trying, those closest to the work first, up to `WAY_LIMITS.full` in full and
 * `WAY_LIMITS.named` more by name. A moment without any is left out. For the Implementer (`builds`) as in `waysFor`:
 * none for the review, and one at most in each that is worth trying.
 */
export function waysByMoment(
  ways: readonly WayRow[],
  texts: string[],
  given: readonly GivenWay[],
  o: { builds?: boolean } = {},
): MomentWays[] {
  const words = rankWords(texts);
  const has = new Set(given.flatMap((w) => (w.full ? [w.page] : [])));
  return WAY_MOMENTS.flatMap((moment) => {
    if (o.builds && moment === 'review') return [];
    const mine = ways.filter((w) => w.moment === moment && !has.has(w.page));
    if (!mine.length) return [];
    const found = ORDER.flatMap((state) => {
      const close = fitting(mine, words, state);
      const pages = new Set(close.map((w) => w.page));
      // The words tell which come first, not which there are.
      const others = mine.flatMap((w) => {
        if (w.state !== state || pages.has(w.page)) return [];
        const read = readable(w);
        return read ? [{ ...read, as: KIND[state], loose: w.loose }] : [];
      });
      return [...close, ...others];
    });
    const tried = found.find((w) => w.as === 'try');
    const kept = o.builds
      ? found.filter((w) => w.as !== 'try' || w === tried)
      : found;
    const rules = kept.filter((w) => w.as === 'rule').length;
    const full = Math.max(rules, WAY_LIMITS.full);
    const told = kept
      .slice(0, full + WAY_LIMITS.named)
      .map((w, i) => ({ ...w, full: i < full }));
    return told.length ? [{ moment, ways: told }] : [];
  });
}

/** The ways a bot's task was given, as its pages and its reports name them; one that is gone by now is left out. */
export const ideasOf = (
  ways: readonly Pick<WayRow, 'page' | 'when' | 'state' | 'record'>[],
  given: readonly { page: string; moment?: string }[],
): BuildIdea[] =>
  given.flatMap(({ page, moment }) => {
    const w = ways.find((x) => x.page === page);
    const state = ORDER.find((s) => s === w?.state);
    if (!w || !state) return [];
    const { good, mixed, bad } = w.record;
    return [
      {
        page,
        when: whenOf(withoutHidden(w.when)),
        as: KIND[state],
        ended: good + mixed + bad,
        good,
        ...(moment ? { inFile: true as const } : {}),
      },
    ];
  });

/** The steps of the given ways that reach another system, for the agent that reads the app's log. */
export const outsideSteps = (
  ways: readonly Pick<WayRow, 'page' | 'steps'>[],
  given: readonly { page: string }[],
): string[] =>
  given
    .flatMap(({ page }) => ways.find((w) => w.page === page)?.steps ?? [])
    .filter(isOutside)
    .map((s) => withoutHidden(s.do))
    .slice(0, WAY_LIMITS.steps);

const TITLE = '### Ways of working that fit this work';
/** A person pinned these: they bind. */
const RULES =
  'Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why.';
/** All others are the best the project has, which an agent may beat. */
const IDEAS =
  'Ideas from earlier work on this project, not orders. Use what helps. When you see a better route, take it, and say in a line what you did instead and why.';

const FOR_A_BOT =
  'Do nothing that reaches a system outside these repositories, whether a step is marked or not.';

/** Whether a step reaches another system: one with an address does, though nobody marked it. */
export const isOutside = (s: WayStep): boolean =>
  s.outside || `${s.do} ${s.needs}`.includes('://');

/** A step's lines; for a bot that only reads, one that reaches another system says only that: any word of it may be a command. */
const stepLines = (s: WayStep, n: number, bot: boolean): string => {
  if (bot && isOutside(s))
    return `${n}. (Not yours to do: this step reaches another system.)`;
  return `${n}. ${s.do}${s.needs ? `\n   Needs: ${s.needs}` : ''}`;
};

/** The headings the ways stand under, in the order they are given, each with its intro. */
const HEADINGS = [
  ['rule', 'Rules on this project', RULES],
  ['worked', 'What worked here before', IDEAS],
  ['try', 'Worth trying', IDEAS],
] as const;
const PAGE_SAYS: Record<GivenWay['as'], string> = {
  rule: 'a rule on this project',
  worked: 'worked here before: an idea, not an order',
  try: 'worth trying: an idea, not an order',
};

/**
 * A way's steps and how it ends well; of one that is a rule of the repository only where that is, unless the way
 * changed since: then its own words go first.
 */
export const wayLines = (w: GivenWay, bot: boolean): string[] => [
  ...(w.rule && !bot
    ? [
        w.rule.behind
          ? `The repository's rule made from this, \`${w.rule.file}\`, is older than these words: go by these.`
          : `This is a rule of the repository: \`${w.rule.file}\`. Read it there and follow it.`,
      ]
    : []),
  ...(w.example && !bot
    ? [
        `A good example here: \`${w.example}\`. Read it before you begin, and follow its shape.`,
      ]
    : []),
  ...(w.rule && !w.rule.behind && !bot
    ? []
    : [
        ...w.steps.map((s, i) => stepLines(s, i + 1, bot)),
        ...(w.ends ? [`Ends well when ${w.ends}.`] : []),
      ]),
];

/**
 * The page of a given way as a bot's run folder has it in place of the brain's own: made from the cleaned way alone,
 * for a `bot` that only reads without a word of what reaches another system. The `type:` keeps it a way's page to whoever checks what a bot proposes.
 */
export const botWayPage = (w: GivenWay, bot = true): string =>
  `---\n${stringify({ title: wayTitle(w.when), type: WAY_TYPE, when: w.when }, { lineWidth: 0 })}---\n\n${[`When ${w.when} (${PAGE_SAYS[w.as]})`, ...wayLines(w, bot)].join('\n')}\n`;

/**
 * The given ways that `waysText` writes down, in full or by name. A `bot` that only reads gets no loose one, and one that is only named
 * only with `pages`: the brain's own pages hold what it is not to read.
 */
export function toldWays(
  given: GivenWay[],
  o: { pages?: boolean; bot?: boolean } = {},
): GivenWay[] {
  return o.bot ? given.filter((w) => !w.loose && (w.full || o.pages)) : given;
}

/**
 * The ways as an agent reads them, '' when there are none. `pages` names the page of each way given in full too, for a
 * bot to cite. `bot`, one that only reads: a step that reaches another system is marked as not its to do, without a word of it. Which of
 * the given ways are written: `toldWays`.
 */
export function waysText(
  given: GivenWay[],
  o: { pages?: boolean; bot?: boolean } = {},
): string {
  const bot = o.bot ?? false;
  const ways = toldWays(given, o);
  if (!ways.length) return '';
  const blocks: string[] = [TITLE];
  /** The intro given last: what worked and what is worth trying share theirs, under the first of the two. */
  let said = '';
  for (const [as, heading, intro] of HEADINGS) {
    const under = ways.filter((g) => g.as === as);
    if (!under.length) continue;
    blocks.push(`#### ${heading}`);
    if (intro !== said) blocks.push(bot ? `${intro} ${FOR_A_BOT}` : intro);
    said = intro;
    const full = under.filter((g) => g.full);
    for (const w of full)
      blocks.push(
        [
          `##### When ${w.when}${o.pages ? ` (\`${w.page}\`)` : ''}`,
          ...wayLines(w, bot),
        ].join('\n'),
      );
    const named = under.filter((g) => !g.full);
    if (named.length)
      blocks.push(
        [
          full.length
            ? 'Also, when you find yourself there:'
            : 'When you find yourself there:',
          ...named.map((w) => `- When ${w.when} (\`${w.page}\`)`),
        ].join('\n'),
      );
  }
  return `${blocks.join('\n\n')}\n`;
}

/** What the file of a moment says of its ways; `prefix` goes before the page of each that is only named. */
export function momentText(ways: readonly GivenWay[], prefix: string): string {
  const heading = (w: GivenWay) =>
    [
      `## When ${w.when} (${PAGE_SAYS[w.as]}, \`${w.page}\`)`,
      ...wayLines(w, false),
    ].join('\n');
  const full = ways.filter((w) => w.full);
  const named = ways.filter((w) => !w.full);
  return `${[
    ...(full.some((w) => w.as === 'rule') ? [RULES] : []),
    ...(ways.some((w) => w.as !== 'rule') ? [IDEAS] : []),
    ...full.map(heading),
    ...(named.length
      ? [
          [
            'More, when you find yourself there. Open its page:',
            ...named.map((w) => `- When ${w.when} (\`${prefix}${w.page}\`)`),
          ].join('\n'),
        ]
      : []),
  ].join('\n\n')}\n`;
}
