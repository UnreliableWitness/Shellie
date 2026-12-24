/**
 * The `ways` agent's answer as Shellie keeps it:
 * `{"ways":[{known,title,when,ends,quote,steps:[{do,needs,outside,lines}]}]}`, each entry judged on its own against the
 * numbered lines of the digest the agent was given. The quote shows that the person asked for it. It is used here only
 * and is in nothing this returns.
 */
import { clip, oneLine } from '../../../shared/text';
import {
  sameSteps,
  WAY_LIMITS,
  withoutHidden,
  type WayStep,
} from '../../../shared/ways';
import { quoteWho } from '../../dreams/evidence';
import type { DigestLine } from '../../sessions/workDigest';

/** A way an answer names: `known` is the page (or the waiting way) that says the same, null for a new one. */
export type LearnedWay = {
  known: string | null;
  /** The words are '' where a known way's answer gave none, and for one walked as the brain has it. */
  title: string;
  when: string;
  ends: string;
  /** Empty for a known way walked as the brain has it. */
  steps: WayStep[];
};

const ZERO_WIDTH = '\u200B';
const zeroWidth = new RegExp(ZERO_WIDTH, 'g');

/**
 * Text as plain words in an agent's prompt: OpenCode runs a backtick snippet and attaches an `@path` it finds in a
 * command's argument, so a backtick becomes `'` and an `@` that starts a word gets a zero-width space after it.
 */
export const asPlainWords = (s: string): string =>
  s.replace(/`/g, "'").replace(/(?<!\w)@/g, `@${ZERO_WIDTH}`);

/** Text as a quote or a command is compared: the same whether it went through `asPlainWords` or not. */
const comparable = (s: string): string =>
  s.replace(zeroWidth, '').replace(/`/g, "'");

/** One plain line; '' for anything but text. */
const plain = (v: unknown): string =>
  typeof v === 'string' ? oneLine(withoutHidden(v)) : '';

/** What stands between backticks: a command, path or address. */
const FRAGMENT = /`+([^`]+)`+/g;
const outsideBackticks = (s: string): string => s.replace(FRAGMENT, ' ');

/** Whether a line holds the fragment, where `{…}` in it stands for one or more characters. */
function holds(line: string, fragment: string): boolean {
  // Part by part, never as one pattern: many `{…}` would make that take forever.
  const [first, ...rest] = fragment.split(/\{[^{}]*\}/);
  let at = line.indexOf(first);
  if (at < 0) return false;
  at += first.length;
  for (const part of rest) {
    if (at === line.length) return false;
    const next = line.indexOf(part, at + 1);
    if (next < 0) return false;
    at = next + part.length;
  }
  return true;
}

/** Whether all that stands between backticks is in one of the lines; a backtick without its pair is not. */
const isBacked = (needs: string, lines: readonly DigestLine[]): boolean =>
  !outsideBackticks(needs).includes('`') &&
  [...needs.matchAll(FRAGMENT)].every((m) =>
    lines.some((l) => holds(comparable(l.text), comparable(m[1].trim()))),
  );

/** This many words in a row that the person typed are their sentence, not a way in general words. */
const COPIED_WORDS = 8;
/** Every run of that many words of a text, whatever its case, spacing and marks. */
function runsOf(text: string): string[] {
  const words = withoutHidden(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\p{L})['’](?=\p{L})/gu, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  return words
    .slice(COPIED_WORDS - 1)
    .map((_, i) => words.slice(i, i + COPIED_WORDS).join(' '));
}

/** Whether two routes read the same. Not by `outside`: the agent is not told it of a known way. */
const sameRoute = (a: readonly WayStep[], b: readonly WayStep[]): boolean => {
  const words = (steps: readonly WayStep[]) =>
    steps.map((s) => ({
      do: comparable(s.do),
      needs: comparable(s.needs),
      outside: false,
    }));
  return sameSteps(words(a), words(b));
};

/** A step as answered, with the lines that back it: what the person typed or what ran, never the agent's talk. */
type GivenStep = WayStep & { lines: DigestLine[] };

/**
 * The ways that hold. `known`: the steps of each page the agent was given, null for a waiting way; `lines`: the digest
 * it was shown. An entry is dropped (and counted) when its quote is not in something the person typed, `known` was not
 * given, or there are enough already; a new way also when it has no `when`, no step that holds, or eight words in a row
 * of anything the person typed. A known way loses only what it proposes to change then, and is still seen again. Null
 * when it is not the form's object.
 */
export function waysAnswer(
  raw: unknown,
  o: {
    known: ReadonlyMap<string, readonly WayStep[] | null>;
    lines: readonly DigestLine[];
  },
): { ways: LearnedWay[]; dropped: number } | null {
  const entries = (raw as { ways?: unknown } | null)?.ways;
  if (!Array.isArray(entries)) return null;
  const typed = o.lines.filter((l) => l.who === 'Developer');
  const said = [
    typed.map((l) => ({
      who: 'Developer' as const,
      text: comparable(l.text),
      at: null,
    })),
  ];
  const typedRuns = new Set(
    typed.flatMap((l) => [
      ...runsOf(l.text),
      ...runsOf(outsideBackticks(l.text)),
    ]),
  );
  const copies = (text: string) =>
    runsOf(outsideBackticks(text)).some((run) => typedRuns.has(run));
  const backing = new Map(
    o.lines
      .filter((l) => l.who === 'Developer' || l.who === 'Ran')
      .map((l) => [l.n, l]),
  );

  const givenSteps = (v: unknown): GivenStep[] =>
    (Array.isArray(v) ? (v as unknown[]) : []).flatMap((step) => {
      if (!step || typeof step !== 'object') return [];
      const s = step as Record<string, unknown>;
      const what = plain(s.do);
      if (!what) return [];
      const lines = Array.isArray(s.lines) ? (s.lines as unknown[]) : [];
      return [
        {
          do: what,
          needs: plain(s.needs),
          outside: s.outside === true,
          lines: lines.flatMap((n) => backing.get(n as number) ?? []),
        },
      ];
    });
  const keptSteps = (given: readonly GivenStep[]): WayStep[] =>
    given
      .filter((s) => s.lines.length > 0 && !copies(s.do) && !copies(s.needs))
      .slice(0, WAY_LIMITS.steps)
      .map((s) => ({
        do: clip(s.do, WAY_LIMITS.step),
        needs: isBacked(s.needs, s.lines)
          ? clip(s.needs, WAY_LIMITS.needs)
          : '',
        outside: s.outside,
      }));

  const judge = (entry: unknown): LearnedWay | null => {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as Record<string, unknown>;
    const known = e.known ?? null;
    if (known !== null && (typeof known !== 'string' || !o.known.has(known)))
      return null;
    if (typeof e.quote !== 'string') return null;
    if (quoteWho(comparable(e.quote), said) !== 'you') return null;

    const given = givenSteps(e.steps);
    // Nothing the agent wrote about it is kept, so nothing of it is checked.
    const seenAgain =
      known === null
        ? null
        : { known, title: '', when: '', ends: '', steps: [] };
    const has = known === null ? null : o.known.get(known);
    // Of a way that still waits for a look there is no page to change.
    if (seenAgain && (!has || !given.length || sameRoute(given, has)))
      return seenAgain;

    const when = plain(e.when);
    const title = plain(e.title) || (known === null ? when : '');
    const ends = plain(e.ends);
    const steps = keptSteps(given);
    if (
      (known === null && !when) ||
      !steps.length ||
      [title, when, ends].some(copies) ||
      (has && sameRoute(steps, has))
    )
      return seenAgain;
    return {
      known,
      title: clip(title, WAY_LIMITS.title),
      when: clip(when, WAY_LIMITS.when),
      ends: clip(ends, WAY_LIMITS.ends),
      steps,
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
