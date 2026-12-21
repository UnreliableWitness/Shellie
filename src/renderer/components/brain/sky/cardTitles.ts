/** A title in two pieces: when it is too long for its card the head is cut, and the tail stays readable. */
export type CardTitle = { head: string; tail: string };

const SEPARATORS = new Set(['-', '_', '.', '/', ' ']);
/** Fewer characters than this say nothing on a card. */
const LEAST = 2;
/** The tail is this long, or up to a character more from a separator: "-12". */
const TAIL = 4;
/** Up to this a title always fits. */
const SHORT = 8;

const graphemes = new Intl.Segmenter();
/** Characters as a reader counts them, so an accent or an emoji is never cut in two. */
const characters = (text: string) =>
  [...graphemes.segment(text)].map((s) => s.segment);

/**
 * How many characters to drop from the start of all titles: up to and including the last separator they share that
 * leaves each of them enough to read.
 */
function sharedStart(titles: string[][]): number {
  if (titles.length < 2) return 0;
  const [first, ...others] = titles;
  const most = Math.min(...titles.map((title) => title.length)) - LEAST;
  let shared = 0;
  for (let i = 0; i < most; i++) {
    if (others.some((title) => title[i] !== first[i])) break;
    if (SEPARATORS.has(first[i])) shared = i + 1;
  }
  return shared;
}

/** What the cards say: without the start all titles share, as repositories of a project often have one. */
export function cardTitles(titles: string[]): CardTitle[] {
  const all = titles.map(characters);
  const from = sharedStart(all);
  return all.map((title) => {
    const own = title.slice(from);
    if (own.length <= SHORT) return { head: own.join(''), tail: '' };
    const last = own.findLastIndex((c) => SEPARATORS.has(c));
    const cut =
      last > 0 && last < own.length - 1 && own.length - last <= TAIL + 1
        ? last
        : own.length - TAIL;
    return { head: own.slice(0, cut).join(''), tail: own.slice(cut).join('') };
  });
}
