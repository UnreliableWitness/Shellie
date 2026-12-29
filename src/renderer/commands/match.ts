import type { Command } from './types';

/**
 * How well `title` answers `query` (both lower case): null when the query's letters are not in it in order.
 * A lower score is better: the query as one piece scores its position, scattered letters score past every such
 * match, by how far they spread.
 */
function score(query: string, title: string): number | null {
  const at = title.indexOf(query);
  if (at >= 0) return at;
  let from = 0;
  let first = -1;
  for (const ch of query) {
    const i = title.indexOf(ch, from);
    if (i < 0) return null;
    if (first < 0) first = i;
    from = i + 1;
  }
  return 1000 + (from - first);
}

/** A word of a keyword starts with the query. One letter names nothing. */
const named = (q: string, words: string[] = []) =>
  q.length > 1 && words.some((w) => ` ${w.toLowerCase()}`.includes(` ${q}`));

/** A keyword comes after every title that holds the query, and before scattered letters. */
const scoreOf = (q: string, c: Command): number | null => {
  if (c.whole) return q === c.title.toLowerCase() ? 0 : null;
  const s = score(q, c.title.toLowerCase());
  const whole = s !== null && s < 1000;
  if (c.onlyAsked && q.length < 2) return null;
  if (whole) return s;
  if (named(q, c.keywords)) return 900;
  return c.onlyAsked ? null : s;
};

/**
 * The commands a query asks for, best first; an empty query gives them as they are, but for those that are only
 * listed when asked for. A title matches when it holds the query's letters in order, whatever their case, and a
 * keyword when one of its words starts with the query. Ties keep the given order.
 */
export function rank(query: string, commands: Command[]): Command[] {
  const q = query.trim().toLowerCase();
  if (!q)
    return commands.some((c) => c.onlyAsked || c.whole)
      ? commands.filter((c) => !c.onlyAsked && !c.whole)
      : commands;
  return commands
    .map((command, i) => ({ command, i, s: scoreOf(q, command) }))
    .filter(
      (x): x is { command: Command; i: number; s: number } => x.s !== null,
    )
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.command);
}
