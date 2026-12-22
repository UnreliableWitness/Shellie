/**
 * Which pages bear on a piece of work, by words. No model and no index on disk: the pages' own text is ranked the
 * way a search engine ranks (BM25 over fields): a word few pages hold counts for more than one they all hold, a
 * word in the title counts for more than one in the body, and a long page gets no credit for being long.
 */

/** A page as the ranking reads it. `headings` and `body` are optional: a caller with only titles ranks on those. */
export type RankDoc = {
  path: string;
  title: string;
  summary: string;
  headings?: string[];
  body?: string;
};

/** How much a word in the title, the summary and a heading counts, and the most a word in the body can add. */
const WEIGHT = { title: 3, summary: 2, headings: 2, body: 0.5 };
/** How fast repeats of a word stop adding (BM25's k1). */
const K1 = 2;
/** The same for the title, summary and headings, where one mention already says a lot. */
const K1_HEAD = 1;
/** How much a body longer than the brain's average is held back (BM25's b); the short fields are not. */
const B = 0.75;
/** What a word counts for at least, however many pages hold it. */
const COMMON = 0.5;
/** How much a word counts that no title or heading in the brain holds. */
const NOT_A_TERM = 0.4;
/** A page counts only from this share of the best page's score. */
const NEAR_BEST = 0.25;
/** A page that holds the work's words only in its body needs this many different ones. */
const BODY_WORDS = 3;
/** Only this much of a body is read: the start of a page says what it is about. */
const BODY_CHARS = 20_000;

/** Words that say nothing about what a piece of work is about. */
export const STOP_WORDS = new Set([
  'with',
  'from',
  'this',
  'that',
  'task',
  'work',
  'item',
  'when',
  'then',
  'have',
  'will',
  'should',
  'would',
  'their',
  'there',
  'about',
  'into',
  'they',
  'them',
  'what',
  'which',
  // Dutch and German, the owner's other languages.
  'voor',
  'niet',
  'deze',
  'naar',
  'zijn',
  'maar',
  'ook',
  'nicht',
  'eine',
  'auch',
  'werden',
  'wird',
  'über',
  'dass',
  // The words of any work item, whatever it is about.
  'user',
  'users',
  'want',
  'wants',
  'need',
  'needs',
  'also',
  'make',
  'makes',
  'must',
  'each',
  'only',
  'more',
  'some',
  'able',
  'been',
  'being',
  'does',
  'done',
  'just',
  'like',
  'than',
  'these',
  'those',
  'were',
  'where',
  'while',
  'update',
  'updates',
  'change',
  'changes',
  'check',
  'given',
  'acceptance',
  'criteria',
  'description',
  'title',
  'state',
  'moet',
  'moeten',
  'wordt',
  'worden',
  'kunnen',
  'muss',
  'soll',
  'kann',
  // Three letters, the same three languages, and the verbs every task has.
  'the',
  'and',
  'for',
  'not',
  'are',
  'was',
  'has',
  'had',
  'can',
  'but',
  'you',
  'all',
  'any',
  'our',
  'its',
  'out',
  'use',
  'new',
  'add',
  'fix',
  'get',
  'set',
  'how',
  'who',
  'why',
  'may',
  'one',
  'two',
  'een',
  'het',
  'van',
  'dat',
  'die',
  'met',
  'als',
  'bij',
  'zou',
  'kan',
  'wat',
  'der',
  'das',
  'und',
  'ist',
  'mit',
  'von',
  'den',
  'dem',
  'ein',
  'auf',
  'für',
  'sie',
]);

/**
 * The words of the texts for ranking pages, each once, lower case: words of 3+ letters without the stop words, and
 * two-letter names written in capitals (`AX`, `CI`).
 */
export function rankWords(texts: string[]): string[] {
  const out = new Set<string>();
  for (const t of texts)
    for (const m of t.normalize('NFC').matchAll(/\p{L}{2,}/gu)) {
      const w = m[0].toLowerCase();
      if (
        m[0].length === 2
          ? m[0] !== m[0].toUpperCase() || w === m[0]
          : STOP_WORDS.has(w)
      )
        continue;
      out.add(w);
    }
  return [...out];
}

const ENDINGS = ['ingen', 'ing', 'en', 'es', 'ed', 'er', 's', 'e'];

/**
 * A word cut to its stem, roughly, for English, Dutch and German: `exports`, `exported` and `exporting` are one
 * word. At least four letters stay. Rough on purpose: both sides of a match are cut the same way.
 */
export function stem(word: string): string {
  let w = word;
  // Until nothing more comes off, so `customers` and `customer` end as the same stem.
  for (;;) {
    const e = ENDINGS.find((x) => w.endsWith(x) && w.length - x.length >= 4);
    if (!e) return w;
    w = w.slice(0, -e.length);
  }
}

/** A page's text as last counted, by the text itself: a brain's pages are ranked again and again and seldom change. */
const counted = new Map<string, Map<string, number>>();
const COUNTED_MAX = 4_000;

/** `counts` of a long text, kept for the next ranking. The result is shared: never changed by a caller. */
function countsKept(text: string): Map<string, number> {
  let c = counted.get(text);
  if (!c) {
    if (counted.size >= COUNTED_MAX) counted.clear();
    counted.set(text, (c = counts(text)));
  }
  return c;
}

/** The stems of a text's words (2+ letters), with how often each is there. */
function counts(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of text
    .normalize('NFC')
    .toLowerCase()
    .matchAll(/\p{L}{2,}/gu)) {
    const s = stem(m[0]);
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

const size = (c: Map<string, number>) => {
  let n = 0;
  for (const v of c.values()) n += v;
  return n;
};

type Fields = Record<
  'title' | 'summary' | 'headings' | 'body',
  Map<string, number>
>;
/** The counted fields of a list of pages: the reading list ranks one list for each work item in front of the reader. */
const fieldsOf = new WeakMap<RankDoc[], Fields[]>();

function countedFields(docs: RankDoc[]): Fields[] {
  let fields = fieldsOf.get(docs);
  // A list that grew or shrank since is counted again.
  if (fields?.length !== docs.length) {
    fields = docs.map((d) => ({
      title: counts(d.title),
      summary: counts(d.summary),
      headings: counts((d.headings ?? []).join('\n')),
      body: countsKept((d.body ?? '').slice(0, BODY_CHARS)),
    }));
    fieldsOf.set(docs, fields);
  }
  return fields;
}

/**
 * The pages closest to the words, best first, at most `max`. The same array ranked again is not counted again, so its
 * pages must not be changed in place. `words` are lower-case words as `rankWords` gives
 * them. A page is listed only when it holds one of the brain's own terms (a word of some title or heading) in its title,
 * summary or a heading, or several of them in its body, and scores near the best page: a page that merely shares a common word is not listed.
 */
export function rankPages(
  docs: RankDoc[],
  words: string[],
  max: number,
): string[] {
  const query = [...new Set(words.map((w) => stem(w.toLowerCase())))];
  if (!query.length || !docs.length) return [];
  const fields = countedFields(docs);
  const bodySizes = fields.map((f) => size(f.body));
  const average = bodySizes.reduce((a, b) => a + b, 0) / docs.length || 1;
  // In how many pages each of the work's words is.
  const pagesWith = new Map<string, number>();
  for (const q of query)
    pagesWith.set(
      q,
      fields.filter(
        (f) =>
          f.title.has(q) ||
          f.summary.has(q) ||
          f.headings.has(q) ||
          f.body.has(q),
      ).length,
    );
  /**
   * What a word of the work counts for. A word few pages hold counts for more, but never for nothing: in a small
   * brain the project's own terms are in most pages. And a word no title or heading of the brain holds is likely
   * just a word of the sentence ("still", "receive"), so it counts for less than one of the brain's own terms.
   */
  const worth = (q: string) => {
    const n = pagesWith.get(q) ?? 0;
    const rarity = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
    const term = fields.some((f) => f.title.has(q) || f.headings.has(q));
    return (COMMON + rarity) * (term ? 1 : NOT_A_TERM);
  };
  // Worked out once per word: it looks at every page.
  const worthOf = new Map(query.map((q) => [q, worth(q)]));
  const termOf = new Map(
    query.map((q) => [
      q,
      fields.some((f) => f.title.has(q) || f.headings.has(q)),
    ]),
  );
  const scored = docs.map((d, i) => {
    const f = fields[i];
    const long = 1 - B + (B * bodySizes[i]) / average;
    let score = 0;
    let named = false;
    let inBody = 0;
    for (const q of query) {
      const term = termOf.get(q) ?? false;
      // A two-letter name counts only as one of the brain's own terms ("AX"), never as a word of a sentence in capitals.
      if (q.length === 2 && !term) continue;
      const head =
        WEIGHT.title * (f.title.get(q) ?? 0) +
        WEIGHT.summary * (f.summary.get(q) ?? 0) +
        WEIGHT.headings * (f.headings.get(q) ?? 0);
      const body = (f.body.get(q) ?? 0) / long;
      // Only the brain's own terms make a page one that bears on the work; other words only add to its score.
      if (head > 0 && term) named = true;
      if (body > 0 && term) inBody++;
      // What a page says it is about and what its text mentions are counted apart: text alone never reaches a title.
      score +=
        (worthOf.get(q) ?? 0) *
        (head / (head + K1_HEAD) + (WEIGHT.body * body) / (body + K1));
    }
    return {
      path: d.path,
      title: d.title,
      score: named || inBody >= BODY_WORDS ? score : 0,
    };
  });
  const best = Math.max(...scored.map((s) => s.score));
  if (best <= 0) return [];
  return scored
    .filter((s) => s.score >= best * NEAR_BEST)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, max)
    .map((s) => s.path);
}
