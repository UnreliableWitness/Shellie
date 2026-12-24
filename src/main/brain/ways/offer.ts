/** Which of a brain's ways of working an agent is given for a piece of work, and the words it gets them in. */
import {
  cleanSteps,
  WAY_LIMITS,
  wayLine,
  whenOf,
  withoutHidden,
  type WayRow,
  type WayStep,
} from '../../../shared/ways';
import { rankPages, rankWords, type RankDoc } from '../rank';

/**
 * A way as an agent gets it: `how` people here work (pinned), or one to `try`; in `full` with its steps, else only
 * named, with its page to open.
 */
export type GivenWay = {
  page: string;
  when: string;
  steps: WayStep[];
  /** How it ends well, without end marks; '' when the way does not say. */
  ends: string;
  as: 'how' | 'try';
  full: boolean;
};

/** How many ways a task is given. */
export const GIVEN = WAY_LIMITS.full + WAY_LIMITS.named;

/** The ways of one state that fit the words, closest first, ranked among themselves only. */
function fitting(
  ways: WayRow[],
  words: string[],
  state: 'pinned' | 'trying',
): Omit<GivenWay, 'full'>[] {
  const given = new Map<string, Omit<GivenWay, 'full'>>();
  const docs: RankDoc[] = [];
  for (const w of ways) {
    if (w.state !== state) continue;
    // The page may be edited by hand: what a person does not see there reaches no agent.
    const when = whenOf(withoutHidden(w.when));
    const steps = cleanSteps(w.steps);
    // Without both there is nothing to tell an agent.
    if (!when || !steps.length) continue;
    given.set(w.page, {
      page: w.page,
      when,
      steps,
      ends: wayLine(w.ends, WAY_LIMITS.ends).replace(/[\s.:;,]+$/, ''),
      as: state === 'pinned' ? 'how' : 'try',
    });
    docs.push({
      path: w.page,
      title: w.title,
      summary: '',
      // As a heading, its words count as the terms a page is found by.
      headings: [when],
      body: steps.map((s) => `${s.do} ${s.needs}`).join(' '),
    });
  }
  return rankPages(docs, words, GIVEN).flatMap((page) => given.get(page) ?? []);
}

/**
 * The ways that fit the work described by `texts`: pinned ways first, then those being tried, each ranked by title,
 * `when` and steps. The first `WAY_LIMITS.full` are given in full, up to `WAY_LIMITS.named` more are named. The two
 * states are ranked apart, so a strong match among the ways being tried never cuts a weaker pinned one.
 */
export function waysFor(ways: WayRow[], texts: string[]): GivenWay[] {
  const words = rankWords(texts);
  return [...fitting(ways, words, 'pinned'), ...fitting(ways, words, 'trying')]
    .slice(0, GIVEN)
    .map((w, i) => ({ ...w, full: i < WAY_LIMITS.full }));
}

const INTRO = `### Ways of working that fit this work

How this kind of work went well on this project. Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why.`;

/** For a bot, which may open the page of a way, where a step bears the page's own mark. */
const ON_THE_PAGE =
  "On a way's page, a step marked *(reaches another system)* is not yours to do either.";

const stepLines = (s: WayStep, n: number, bot: boolean): string => {
  if (bot && s.outside)
    return `${n}. (Not yours to do: it reaches another system.) ${s.do}`;
  return `${n}. ${s.do}${s.needs ? `\n   Needs: ${s.needs}` : ''}`;
};

/**
 * The ways as an agent reads them, '' when there are none. `pages` names the page of each way given in full too, for a
 * bot to cite. `bot`: a step that reaches another system is marked as not its to do, and what it needs is left out.
 */
export function waysText(
  given: GivenWay[],
  o: { pages?: boolean; bot?: boolean } = {},
): string {
  if (!given.length) return '';
  const bot = o.bot ?? false;
  const blocks = [INTRO];
  if (bot && given.some((w) => w.steps.some((s) => s.outside)))
    blocks.push(ON_THE_PAGE);
  for (const w of given.filter((g) => g.full))
    blocks.push(
      [
        `#### When ${w.when}${w.as === 'try' ? ' (worth trying)' : ''}${o.pages ? ` (\`${w.page}\`)` : ''}`,
        ...w.steps.map((s, i) => stepLines(s, i + 1, bot)),
        ...(w.ends ? [`Ends well when ${w.ends}.`] : []),
      ].join('\n'),
    );
  const named = given.filter((g) => !g.full);
  if (named.length)
    blocks.push(
      [
        'Also, when you find yourself there:',
        ...named.map((w) => `- When ${w.when} (\`${w.page}\`)`),
      ].join('\n'),
    );
  return `${blocks.join('\n\n')}\n`;
}
