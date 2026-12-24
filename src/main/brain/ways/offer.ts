/** Which of a brain's ways of working an agent is given for a piece of work, and the words it gets them in. */
import { clip, oneLine } from '../../../shared/text';
import { WAY_LIMITS, type WayRow } from '../../../shared/ways';
import { rankPages, rankWords, type RankDoc } from '../rank';

/** A way as an agent gets it: `how` people here work (pinned), or one to `try`. */
export type GivenWay = {
  page: string;
  when: string;
  do: string;
  as: 'how' | 'try';
};

/** A way's `when` as it stands after the word "When". */
const whenOf = (s: string): string =>
  clip(
    oneLine(s)
      .replace(/^when\s+/i, '')
      .replace(/[\s.:;,]+$/, ''),
    WAY_LIMITS.when,
  );

/** The ways of one state that fit the words, closest first, ranked among themselves only. */
function fitting(
  ways: WayRow[],
  words: string[],
  state: 'pinned' | 'trying',
): GivenWay[] {
  const given = new Map<string, GivenWay>();
  const docs: RankDoc[] = [];
  for (const w of ways) {
    if (w.state !== state) continue;
    const when = whenOf(w.when);
    const what = clip(oneLine(w.do), WAY_LIMITS.do);
    // Without both there is nothing to tell an agent.
    if (!when || !what) continue;
    given.set(w.page, {
      page: w.page,
      when,
      do: what,
      as: state === 'pinned' ? 'how' : 'try',
    });
    docs.push({
      path: w.page,
      title: w.title,
      summary: '',
      // As a heading, its words count as the terms a page is found by.
      headings: [when],
      body: w.do,
    });
  }
  return rankPages(docs, words, WAY_LIMITS.given).flatMap(
    (page) => given.get(page) ?? [],
  );
}

/**
 * The ways that fit the work described by `texts`: pinned ways first, then those being tried, each ranked by title,
 * `when` and text; at most `WAY_LIMITS.given`. The two are ranked apart, so a strong match among the ways being tried
 * never cuts a weaker pinned one.
 */
export function waysFor(ways: WayRow[], texts: string[]): GivenWay[] {
  const words = rankWords(texts);
  return [
    ...fitting(ways, words, 'pinned'),
    ...fitting(ways, words, 'trying'),
  ].slice(0, WAY_LIMITS.given);
}

const INTRO = `### Ways of working that fit this work

How people on this project work when it goes well. Work this way unless the person you work for says otherwise; a line marked worth trying is a suggestion.`;

/** The ways as an agent reads them, '' when there are none. `pages` names each way's page, for a bot to cite. */
export function waysText(
  given: GivenWay[],
  o: { pages?: boolean } = {},
): string {
  if (!given.length) return '';
  const lines = given.map(
    (w) =>
      `- ${w.as === 'try' ? 'Worth trying. ' : ''}When ${w.when}: ${w.do}${o.pages ? ` (\`${w.page}\`)` : ''}`,
  );
  return `${INTRO}\n\n${lines.join('\n')}\n`;
}
