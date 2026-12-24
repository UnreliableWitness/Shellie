/** Which of a brain's ways of working an agent is given for a piece of work, and the words it gets them in. */
import { clip, oneLine } from '../../../shared/text';
import { WAY_LIMITS, type WayRow } from '../../../shared/ways';
import { rankPages, rankWords } from '../rank';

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

/**
 * The ways that fit the work described by `texts`: pinned ways first, then those being tried, each ranked by title,
 * `when` and text; at most `WAY_LIMITS.given`. Ways are ranked among themselves, never with the brain's other pages.
 */
export function waysFor(ways: WayRow[], texts: string[]): GivenWay[] {
  const given = new Map<string, GivenWay>();
  const docs = [];
  for (const w of ways) {
    if (w.state !== 'pinned' && w.state !== 'trying') continue;
    const when = whenOf(w.when);
    const what = clip(oneLine(w.do), WAY_LIMITS.do);
    // Without both there is nothing to tell an agent.
    if (!when || !what) continue;
    const as = w.state === 'pinned' ? 'how' : 'try';
    given.set(w.page, { page: w.page, when, do: what, as });
    docs.push({
      path: w.page,
      title: w.title,
      summary: '',
      // As a heading, its words count as the terms a page is found by.
      headings: [when],
      body: w.do,
    });
  }
  const fitting = rankPages(docs, rankWords(texts), docs.length).flatMap(
    (page) => given.get(page) ?? [],
  );
  return [
    ...fitting.filter((w) => w.as === 'how'),
    ...fitting.filter((w) => w.as === 'try'),
  ].slice(0, WAY_LIMITS.given);
}

const INTRO = `### Ways of working that fit this work

How people on this project work when it goes well. Follow them unless the person you work for says otherwise.`;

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
