/**
 * The `ways` agent's answer as Shellie keeps it: `{"ways":[{known,title,when,do,quote}]}`, each entry judged on its
 * own. The quote shows that the person asked for it. It is used here only and is in nothing this returns.
 */
import { HIDDEN_CHARS } from '../../../shared/projectRelations';
import { clip, oneLine } from '../../../shared/text';
import { WAY_LIMITS } from '../../../shared/ways';
import { cleanQuote, quoteWho } from '../../dreams/evidence';

/** A way an answer names: `known` is the page (or the waiting way) that says the same, null for a new one. */
export type LearnedWay = {
  known: string | null;
  title: string;
  when: string;
  do: string;
};

const ZERO_WIDTH = '\u200B';
const zeroWidth = new RegExp(ZERO_WIDTH, 'g');
const hidden = new RegExp(HIDDEN_CHARS.source, 'gu');

/**
 * Text as plain words in an agent's prompt: OpenCode runs a backtick snippet and attaches an `@path` it finds in a
 * command's argument, so a backtick becomes `'` and an `@` that starts a word gets a zero-width space after it.
 */
export const asPlainWords = (s: string): string =>
  s.replace(/`/g, "'").replace(/(?<!\w)@/g, `@${ZERO_WIDTH}`);

/** Text as a quote is compared: the same whether it went through `asPlainWords` or not. */
const comparable = (s: string): string =>
  s.replace(zeroWidth, '').replace(/`/g, "'");

/** One plain line; '' for anything but text. */
const plain = (v: unknown): string =>
  typeof v === 'string'
    ? oneLine(v.replace(zeroWidth, '').replace(hidden, ' '))
    : '';

const EDGE_MARKS = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
/** Whether a text repeats the person's own words, whatever its case and the marks around them. */
const repeats = (text: string, quote: string): boolean =>
  comparable(text)
    .toLowerCase()
    .includes(quote.replace(EDGE_MARKS, '').toLowerCase());

/**
 * The ways that hold. `known`: the pages and waiting ways the agent was given; `sessions`: the turns it was shown.
 * An entry is dropped (and counted) when its quote is not in something the person typed, `known` was not given, `when`
 * or `do` is empty, one of its texts holds the quote, or there are enough already. Null when it is not the form's object.
 */
export function waysAnswer(
  raw: unknown,
  o: {
    known: ReadonlySet<string>;
    sessions: readonly (readonly { who: string; text: string }[])[];
  },
): { ways: LearnedWay[]; dropped: number } | null {
  const entries = (raw as { ways?: unknown } | null)?.ways;
  if (!Array.isArray(entries)) return null;
  const sessions = o.sessions.map((turns) =>
    turns.map((t) => ({
      // Whoever did not type it is the agent, a command it ran included.
      who: t.who === 'Developer' ? ('Developer' as const) : ('Agent' as const),
      text: comparable(t.text),
      at: null,
    })),
  );
  const judge = (entry: unknown): LearnedWay | null => {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as Record<string, unknown>;
    const known = e.known ?? null;
    if (known !== null && (typeof known !== 'string' || !o.known.has(known)))
      return null;
    const when = plain(e.when);
    const what = plain(e.do);
    if (!when || !what || typeof e.quote !== 'string') return null;
    const quote = comparable(e.quote);
    if (quoteWho(quote, sessions) !== 'you') return null;
    const title = plain(e.title) || when;
    const said = cleanQuote(quote);
    if ([title, when, what].some((text) => repeats(text, said))) return null;
    return {
      known,
      title: clip(title, WAY_LIMITS.title),
      when: clip(when, WAY_LIMITS.when),
      do: clip(what, WAY_LIMITS.do),
    };
  };
  const ways: LearnedWay[] = [];
  for (const entry of entries) {
    if (ways.length === WAY_LIMITS.learned) break;
    const way = judge(entry);
    if (way) ways.push(way);
  }
  return { ways, dropped: entries.length - ways.length };
}
