/**
 * What a part's card says: its own name, written out whole, and the start it shares with other parts, which the card
 * shows on its small line. A part that shares no start has its whole title as its name and no group.
 */
export type CardTitle = { name: string; group: string };

const SEPARATORS = new Set(['-', '_', '.', '/', ' ']);
/** Fewer characters than this say nothing on a card. */
const LEAST = 2;

const graphemes = new Intl.Segmenter();
/** Characters as a reader counts them, so an accent or an emoji is never cut in two. */
const characters = (text: string) =>
  [...graphemes.segment(text)].map((s) => s.segment);

/** The starts of a title that end with a separator and leave it at least `LEAST` characters, longest first. */
function starts(title: string[]): string[] {
  const out: string[] = [];
  for (let i = title.length - 1 - LEAST; i >= 0; i--)
    if (SEPARATORS.has(title[i])) out.push(title.slice(0, i + 1).join(''));
  return out;
}

/** A shared start as the small line says it: without its last separator, the others as spaces. */
const groupName = (start: string[]) =>
  start
    .slice(0, -1)
    .map((c) => (SEPARATORS.has(c) ? ' ' : c))
    .join('')
    .replace(/ +/g, ' ')
    .trim();

/**
 * The cards' names: parts whose titles share a start up to a separator form a group, the longest start shared by at
 * least two parts first; a part is in at most one group.
 */
export function cardTitles(titles: string[]): CardTitle[] {
  const all = titles.map(characters);
  const candidates = new Map<string, number[]>();
  all.forEach((title, i) => {
    for (const start of starts(title))
      candidates.set(start, [...(candidates.get(start) ?? []), i]);
  });
  const longestFirst = [...candidates].sort(
    ([a], [b]) => characters(b).length - characters(a).length,
  );
  const groupOf = new Map<number, string[]>();
  for (const [start, members] of longestFirst) {
    const free = members.filter((i) => !groupOf.has(i));
    if (free.length < 2) continue;
    for (const i of free) groupOf.set(i, characters(start));
  }
  return all.map((title, i) => {
    const start = groupOf.get(i);
    return start
      ? { name: title.slice(start.length).join(''), group: groupName(start) }
      : { name: title.join(''), group: '' };
  });
}
