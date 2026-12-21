import type { BrainPageRow, BrainSearchHit } from '../../../../shared/brain';
import { oneLine } from '../../../../shared/text';
import { SEARCH_MIN } from '../useBrainSearch';
import { skyMatches, type Sky } from '../sky/skyLayout';

/** The most pages and sources under the box. */
const MAX_RESULTS = 5;

export type HomeResult = {
  path: string;
  title: string;
  /** What it is about, or the text that was found. */
  line: string;
  kind: 'page' | 'source';
};

export type HomeResults = {
  results: HomeResult[];
  /** The stars and parts to light; null when the sky stays as it is. */
  matches: ReadonlySet<number> | null;
  partMatches: ReadonlySet<number> | null;
};

/** A line of Markdown as a person reads it: a link its words, no marks. */
const plainLine = (text: string): string =>
  oneLine(
    text
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s*(?:#{1,6}|[-*+>]|\d+\.)\s+/, '')
      .replace(/[*`]+/g, ''),
  );

/**
 * What was found for what is typed: titles and summaries at once, from the pages already here, and then what
 * `brain:search` found in the text (`hits`). A search that finds nothing leaves the sky lit: a question is no search.
 */
export function homeResults(
  rows: BrainPageRow[],
  sky: Sky,
  query: string,
  hits: BrainSearchHit[],
): HomeResults {
  const q = query.trim().toLowerCase();
  if (q.length < SEARCH_MIN)
    return { results: [], matches: null, partMatches: null };
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const rank = (title: string) => {
    const t = title.toLowerCase();
    return t === q ? 0 : t.startsWith(q) ? 1 : 2;
  };
  const has = ({ path, title }: { path: string; title: string }) =>
    `${title}\n${byPath.get(path)?.summary ?? ''}`.toLowerCase().includes(q);
  const named = [
    // The sky's search also takes a type's name, which nobody sees here.
    ...skyMatches(rows, sky, q)
      .map((i) => sky.stars[i])
      .filter(has),
    ...sky.parts.filter(has),
  ].sort((a, b) => rank(a.title) - rank(b.title));
  const found = new Map<string, HomeResult>();
  for (const { path, title } of named)
    found.set(path, {
      path,
      title,
      line: byPath.get(path)?.summary ?? '',
      kind: 'page',
    });
  for (const { path, title, text, kind } of hits)
    if (!found.has(path))
      found.set(path, {
        path,
        title,
        // Found in the text: the line it was found in says why.
        line: plainLine(text) || (byPath.get(path)?.summary ?? ''),
        kind,
      });
  const lit = (of: { path: string }[]) =>
    new Set(of.flatMap(({ path }, i) => (found.has(path) ? [i] : [])));
  const matches = lit(sky.stars);
  const partMatches = lit(sky.parts);
  const none = matches.size + partMatches.size === 0;
  return {
    results: [...found.values()].slice(0, MAX_RESULTS),
    matches: none ? null : matches,
    partMatches: none ? null : partMatches,
  };
}

/**
 * What Enter takes when no row is marked: a text with a space or a question mark is a question; one word is never
 * asked, since an answer costs money: it takes the first result, or nothing when there is none.
 */
export function enterTakes(
  query: string,
  results: HomeResult[],
): string | 'ask' | null {
  const q = query.trim();
  if (/[\s?]/.test(q)) return 'ask';
  return (q && results[0]?.path) || null;
}
