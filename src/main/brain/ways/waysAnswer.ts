/**
 * The `ways` agent's answer as Shellie keeps it:
 * `{"ways":[{known,when,ends,quote,steps:[{do,needs,outside,lines}]}]}`, each entry judged on its own against the
 * numbered lines of the digest the agent was given. The quote shows that the person asked for it. It is used here only
 * and is in nothing this returns.
 *
 * A route the agent took unasked says `"own":true` and has no quote: what ran shows it (`o.own`).
 *
 * Of a review it is the same without the quote: what a reviewer wrote is what was asked for (`reviewAnswer`).
 *
 * Beside them, `"used":[{page,steps:[{n,lines}]}]`: the steps of the ways the work was given that were followed.
 */
import { clip, oneLine } from '../../../shared/text';
import {
  momentOf,
  sameSteps,
  saysWhen,
  WAY_LIMITS,
  whenKey,
  withoutHidden,
  isWayPath,
  type Against,
  type WayMoment,
  type WayRow,
  type WayStep,
} from '../../../shared/ways';
import { quoteWho } from '../../dreams/evidence';
import type { DigestLine } from '../../sessions/workDigest';
import {
  changedFile,
  isFileLine,
  isLocalCommand,
  isLocalRun,
} from './localWork';
import { ruleHash, type ShownRule } from './shownRules';
import { hasRealValue, isReadCommand, isReadRun } from './outsideReads';

/** A way an answer names: `known` is the page (or the waiting way) that says the same, null for a new one. */
export type LearnedWay = {
  known: string | null;
  /** The words are '' where a known way's answer gave none, and for one walked as the brain has it. */
  when: string;
  ends: string;
  /** Empty for a known way walked as the brain has it. */
  steps: WayStep[];
  /** The agent took it unasked: it is held until its work was accepted. */
  own?: true;
  /** The moment of a new way; of one the brain has, its page says it. */
  moment?: WayMoment;
  /** The rules of the work's repositories that say the opposite. */
  against?: Against[];
};

/**
 * Why an entry of an answer was dropped, each entry once: nothing it may rest on backs it (also a page it was not
 * given), it repeats what a person wrote, it is past how many or how long there may be, it does not say when, or a
 * person left it out before or pinned the way it would change.
 */
export type DropReason =
  | 'noBacking'
  | 'copied'
  | 'limits'
  | 'notWhen'
  | 'notWanted'
  | 'isRule';
export type Dropped = Record<DropReason, number>;
export const noneDropped = (): Dropped => ({
  noBacking: 0,
  copied: 0,
  limits: 0,
  notWhen: 0,
  notWanted: 0,
  isRule: 0,
});

const ZERO_WIDTH = '\u200B';
const zeroWidth = new RegExp(ZERO_WIDTH, 'g');

/**
 * Text as plain words in an agent's prompt: OpenCode runs a backtick snippet and attaches an `@path` it finds in a
 * command's argument, so a backtick becomes `'` and an `@` that starts a word gets a zero-width space after it.
 */
export const asPlainWords = (s: string): string =>
  s.replace(/`/g, "'").replace(/(?<!\w)@/g, `@${ZERO_WIDTH}`);

/** The `ways` job's prompt with this argument, its texts as plain words. */
export const waysPrompt = (argument: object): string =>
  `/ways ${JSON.stringify(argument, (_key, v: unknown) =>
    typeof v === 'string' ? asPlainWords(v) : v,
  )}`;

/** Text as a quote or a command is compared: the same whether it went through `asPlainWords` or not. */
const comparable = (s: string): string =>
  s.replace(zeroWidth, '').replace(/`/g, "'");

/** One plain line; '' for anything but text. */
const plain = (v: unknown): string =>
  typeof v === 'string' ? oneLine(withoutHidden(v)) : '';

/** What stands between backticks: a command, path or address. */
const FRAGMENT = /`+([^`]+)`+/g;
const outsideBackticks = (s: string): string => s.replace(FRAGMENT, ' ');
/** Whether every backtick has its pair; without that, none tells what stands between them. */
const isPaired = (s: string): boolean => !outsideBackticks(s).includes('`');

/** What stands for one value: one short name in braces. Any other braces are text. */
const PLACEHOLDER = /\{[\p{L}\p{N}_-]{1,30}\}/gu;
const LETTER = /[\p{L}\p{N}]/gu;
/** A fragment with fewer letters and digits outside its placeholders is in almost any line. */
const MIN_LETTERS = 3;
const ENDS_IN_WORD = /[\p{L}\p{M}\p{N}]$/u;
const STARTS_IN_WORD = /^[\p{L}\p{M}\p{N}]/u;

/** The quote mark each placeholder of a fragment stands between, null for none. */
function quotesAround(parts: readonly string[]): (string | null)[] {
  let open: string | null = null;
  return parts.slice(0, -1).map((part, i) => {
    for (const c of part)
      if (c === open) open = null;
      else if (open === null && (c === '"' || c === "'")) open = c;
    const mark = open;
    return mark !== null && parts.slice(i + 1).some((p) => p.includes(mark))
      ? mark
      : null;
  });
}

/**
 * Whether a line holds the fragment, on whole words at both its ends. A placeholder is at least one character, never
 * `;`, `|` or `&`, and white space only between quotes, which it does not leave.
 */
function holds(line: string, fragment: string): boolean {
  const parts = fragment.split(PLACEHOLDER);
  if ((parts.join('').match(LETTER)?.length ?? 0) < MIN_LETTERS) return false;
  const quotes = quotesAround(parts);
  // Every place a part can start, part by part: as one pattern, many placeholders would take forever.
  let starts = Array.from({ length: line.length + 1 }, (_, at) => at).filter(
    (at) =>
      !STARTS_IN_WORD.test(parts[0]) ||
      !ENDS_IN_WORD.test(line.slice(Math.max(0, at - 2), at)),
  );
  for (const [i, part] of parts.entries()) {
    const ends = new Set(
      starts
        .filter((at) => line.startsWith(part, at))
        .map((at) => at + part.length),
    );
    if (i === parts.length - 1)
      return [...ends].some(
        (to) =>
          !ENDS_IN_WORD.test(part) ||
          !STARTS_IN_WORD.test(line.slice(to, to + 2)),
      );
    const quote = quotes[i];
    starts = [];
    let inValue = false;
    for (let at = 0; at < line.length; at++) {
      const c = line[at];
      const fits =
        !/[;|&]/.test(c) && (quote === null ? !/\s/.test(c) : c !== quote);
      inValue = fits && (inValue || ends.has(at));
      if (inValue) starts.push(at + 1);
    }
  }
  return false;
}

const fragmentsOf = (needs: string): string[] =>
  [...needs.matchAll(FRAGMENT)].map((m) => comparable(m[1].trim()));

/**
 * Whether all that stands between backticks in a text is in one of the lines; a backtick without its pair is not, nor
 * is a text that would be cut at `max`: a cut command is worse than none.
 */
const isBacked = (
  text: string,
  max: number,
  lines: readonly DigestLine[],
): boolean =>
  !text.includes('`') ||
  (text.length <= max &&
    isPaired(text) &&
    fragmentsOf(text).every((f) =>
      lines.some((l) => holds(comparable(l.text), f)),
    ));

/** Whether a step reaches another system whatever its answer says: it was a fetch, or its words hold an address. */
const reachesOut = (words: string, lines: readonly DigestLine[]): boolean =>
  words.includes('://') ||
  lines.some((l) => l.who === 'Ran' && /^webfetch\b/i.test(l.text));

/** This many words in a row that a person wrote are their sentence, not a way in general words. */
const COPIED_WORDS = 8;
/** The words of a text, whatever its case, spacing and marks. */
const wordsOf = (text: string): string[] =>
  withoutHidden(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\p{L})['’](?=\p{L})/gu, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
/** Every run of that many words of a text. */
function runsOf(text: string): string[] {
  const words = wordsOf(text);
  return words
    .slice(COPIED_WORDS - 1)
    .map((_, i) => words.slice(i, i + COPIED_WORDS).join(' '));
}

/**
 * What of a step's needs counts as words in a review, where nothing ran: only what the reviewer put between backticks
 * is a command. Their sentence is one no less when the answer puts it between them, or when a stray backtick of theirs
 * seems to.
 */
const outsideQuoted = (needs: string, lines: readonly DigestLine[]): string => {
  const quoted = lines.flatMap((l) =>
    isPaired(l.text) ? fragmentsOf(l.text) : [],
  );
  return needs.replace(FRAGMENT, (_, fragment: string) =>
    quoted.some((q) => holds(q, comparable(fragment.trim())))
      ? ' '
      : ` ${fragment} `,
  );
};

/** Whether two texts of a step read the same, also when one went through `asPlainWords`. */
const sameText = (a: string, b: string): boolean => {
  const asStep = (s: string) => [
    { do: comparable(s), needs: '', outside: false },
  ];
  return sameSteps(asStep(a), asStep(b));
};

/** Whether two needs read the same, whatever their placeholders are called. */
const sameNeeds = (a: string, b: string): boolean =>
  sameText(a.replace(PLACEHOLDER, '{}'), b.replace(PLACEHOLDER, '{}'));

/** A step as answered (`outside` null when it does not say), with the lines that back it: what the person typed or what ran, never the agent's talk; of a review the comments. */
type GivenStep = Omit<WayStep, 'outside'> & {
  outside: boolean | null;
  lines: DigestLine[];
};

/** A way the work was given, with the numbers of its steps that were followed, from 1. */
export type UsedWay = { page: string; steps: number[] };

/** A whole number, also when it is written as text; null for anything else. */
export const wholeNumber = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
};

export const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const fieldsOf = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

/**
 * Which steps of the given ways the answer says were followed. `given`: each page the agent was given, with its number
 * of steps. A step counts when the way has it and one of its lines ran or is the agent's: what somebody only typed was
 * not done. A way without such a step is left out. Null when the answer has no such list.
 */
export function usedAnswer(
  raw: unknown,
  o: { given: ReadonlyMap<string, number>; lines: readonly DigestLine[] },
): UsedWay[] | null {
  const { used } = fieldsOf(raw);
  if (!Array.isArray(used)) return null;
  const done = new Set(
    o.lines.filter((l) => l.who !== 'Developer').map((l) => l.n),
  );
  const followed = new Map<string, Set<number>>();
  for (const entry of used) {
    const { page, steps } = fieldsOf(entry);
    const of = typeof page === 'string' ? o.given.get(page) : undefined;
    if (typeof page !== 'string' || of === undefined) continue;
    for (const step of listOf(steps)) {
      const { n: number, lines } = fieldsOf(step);
      const n = wholeNumber(number);
      if (n === null || n < 1 || n > of) continue;
      if (!listOf(lines).some((l) => done.has(wholeNumber(l) ?? 0))) continue;
      followed.set(page, (followed.get(page) ?? new Set()).add(n));
    }
  }
  return [...followed].map(([page, steps]) => ({
    page,
    steps: [...steps].sort((a, b) => a - b),
  }));
}

/**
 * How one entry of an answer is judged, whatever the lines are of; the way it holds, or why it is dropped. `backing`: the lines a
 * step may rest on; `written`: those whose words a person wrote, which no way repeats, not across its fields either;
 * `counted`: what of a step's needs counts there, given the lines it names.
 */
function judgeOf(o: {
  known: ReadonlyMap<string, readonly WayStep[] | null>;
  backing: readonly DigestLine[];
  written: readonly DigestLine[];
  counted: (needs: string, lines: readonly DigestLine[]) => string;
}): (entry: unknown) => LearnedWay | DropReason {
  const writtenRuns = new Set(
    o.written.flatMap((l) => [
      ...runsOf(l.text),
      ...runsOf(outsideBackticks(l.text)),
    ]),
  );
  const copies = (text: string) =>
    runsOf(text).some((run) => writtenRuns.has(run));
  const backing = new Map(o.backing.map((l) => [l.n, l]));

  const givenSteps = (v: unknown): GivenStep[] =>
    listOf(v).flatMap((step) => {
      if (!step || typeof step !== 'object') return [];
      const s = step as Record<string, unknown>;
      const what = plain(s.do);
      if (!what) return [];
      return [
        {
          do: what,
          needs: plain(s.needs),
          outside: typeof s.outside === 'boolean' ? s.outside : null,
          lines: listOf(s.lines).flatMap(
            (n) => backing.get(wholeNumber(n) ?? 0) ?? [],
          ),
        },
      ];
    });
  const holdsUp = (s: GivenStep): boolean =>
    s.lines.length > 0 && !copies(s.do) && !copies(o.counted(s.needs, s.lines));
  /**
   * The steps that hold, whether one of them is not the page's, and whether one went for repeating a person's words. A step the page has stays as it is there, backed
   * or not, unless it needs something else now and a command of that is in its lines. `when` comes before them: a
   * step that ends eight copied words begun there or in an earlier step goes, or is the page's again.
   */
  const keptSteps = (
    given: readonly GivenStep[],
    page: readonly WayStep[],
    when: string,
  ): {
    steps: WayStep[];
    differs: boolean;
    copied: boolean;
    before: string;
  } => {
    let copied = false;
    const used = new Set<WayStep>();
    type Kept = { step: WayStep; own: boolean };
    const judged = given.flatMap(
      (s): (Kept & { had?: WayStep; s: GivenStep })[] => {
        const same = page.filter((p) => sameText(p.do, s.do));
        const had =
          same.find((p) => sameNeeds(p.needs, s.needs)) ??
          same.find((p) => !used.has(p)) ??
          same.at(0);
        const backed =
          holdsUp(s) &&
          s.needs.length <= WAY_LIMITS.needs &&
          isBacked(s.needs, WAY_LIMITS.needs, s.lines);
        if (had) {
          used.add(had);
          const changed =
            backed &&
            fragmentsOf(s.needs).length > 0 &&
            !sameNeeds(had.needs, s.needs);
          return changed
            ? [
                {
                  step: {
                    ...had,
                    needs: s.needs,
                    outside:
                      reachesOut(s.needs, s.lines) ||
                      (s.outside ?? had.outside),
                  },
                  own: true,
                  had,
                  s,
                },
              ]
            : [{ step: had, own: false, s }];
        }
        if (!holdsUp(s)) {
          copied ||= s.lines.length > 0;
          return [];
        }
        if (!isBacked(s.do, WAY_LIMITS.step, o.backing)) return [];
        const needs = backed ? s.needs : '';
        const step = {
          do: clip(s.do, WAY_LIMITS.step),
          needs,
          outside:
            reachesOut(`${s.do} ${needs}`, s.lines) || (s.outside ?? false),
        };
        return [{ step, own: true, s }];
      },
    );
    let before = when;
    const kept: Kept[] = [];
    for (const { step, own, had, s } of judged) {
      if (kept.length === WAY_LIMITS.steps) break;
      const words = `${before} ${step.do} ${o.counted(step.needs, s.lines)}`;
      if (own && !copies(words)) {
        kept.push({ step, own });
        before = words;
      } else if (had || !own) {
        // The page's own words are in the brain already: what comes after them starts anew.
        kept.push({ step: had ?? step, own: false });
        before = '';
      } else copied = true;
    }
    return {
      steps: kept.map((k) => k.step),
      differs: kept.some((k) => k.own),
      copied,
      before,
    };
  };

  return (entry) => {
    if (!entry || typeof entry !== 'object') return 'noBacking';
    const e = entry as Record<string, unknown>;
    const known = e.known ?? null;
    if (known !== null && (typeof known !== 'string' || !o.known.has(known)))
      return 'noBacking';
    const given = givenSteps(e.steps);
    // Nothing the agent wrote about it is kept, so nothing of it is checked.
    const seenAgain =
      known === null ? null : { known, when: '', ends: '', steps: [] };
    const has = known === null ? null : o.known.get(known);
    // Of a way that still waits for a look there is no page to change; one it saw no steps of it cannot judge.
    if (seenAgain && !has) return seenAgain;

    const words = plain(e.when);
    const when = saysWhen(words) ? words : '';
    const end = plain(e.ends);
    const ends = isBacked(end, WAY_LIMITS.ends, o.backing) ? end : '';
    const { steps, differs, copied, before } = keptSteps(
      given,
      has ?? [],
      when,
    );
    const refused = (): DropReason | null => {
      if (known === null && !when) return 'notWhen';
      if (!isBacked(when, WAY_LIMITS.when, o.backing))
        return when.length > WAY_LIMITS.when ? 'limits' : 'noBacking';
      if ([when, ends].some(copies)) return 'copied';
      if (differs) return null;
      return copied ? 'copied' : 'noBacking';
    };
    const no = refused();
    if (no) return seenAgain ?? no;
    const moment = known === null ? momentOf(e.moment) : undefined;
    return {
      known,
      ...(moment ? { moment } : {}),
      when: clip(when, WAY_LIMITS.when),
      ends: copies(`${before} ${ends}`) ? '' : clip(ends, WAY_LIMITS.ends),
      steps,
    };
  };
}

/** The lines of what ran that a step names. */
const ranOf = (step: unknown, lines: readonly DigestLine[]): DigestLine[] =>
  listOf(fieldsOf(step).lines).flatMap((n) => {
    const line = lines.find((l) => l.n === wholeNumber(n));
    return line?.who === 'Ran' ? [line] : [];
  });

/**
 * Whether an entry of a bot goes further than a bot's route may, as answered; before the steps are checked, as one that
 * does not hold up would leave a hole in the route. It may do local work (`localWork.ts`) and read from another system
 * (`outsideReads.ts`). It does more when a step names a line of anything else, or has something else between
 * backticks; when it says that it reaches out and no such line shows it; and when it names an address outside backticks
 * or, once it reaches out, a real value.
 */
const goesTooFar = (entry: unknown, lines: readonly DigestLine[]): boolean => {
  const { when, ends, steps } = fieldsOf(entry);
  const around = `${plain(when)} ${plain(ends)}`;
  const isOut = listOf(steps).some((s) => ranOf(s, lines).some(isReadRun));
  return (
    around.includes('://') ||
    (isOut && hasRealValue(around)) ||
    listOf(steps).some((step) => {
      const s = fieldsOf(step);
      const ran = ranOf(step, lines);
      const words = `${plain(s.do)} ${plain(s.needs)}`;
      return (
        !isAllowedText(plain(s.do), lines) ||
        !isAllowedText(plain(s.needs), lines) ||
        (isOut && hasRealValue(words)) ||
        ((s.outside === true || words.includes('://')) &&
          !ran.some(isReadRun)) ||
        ran.some((l) => !isLocalRun(l) && !isFileLine(l) && !isReadRun(l))
      );
    })
  );
};
/** An entry whose steps that rest on a read of another system say so. */
const markedOutside = (entry: unknown, lines: readonly DigestLine[]) => ({
  ...fieldsOf(entry),
  steps: listOf(fieldsOf(entry).steps).map((step) =>
    ranOf(step, lines).some(isReadRun)
      ? { ...fieldsOf(step), outside: true }
      : step,
  ),
});
/**
 * Whether all that stands between backticks in a text is local work, only reads or is a file that was changed, and no
 * address stands outside them.
 */
const isAllowedText = (text: string, lines: readonly DigestLine[]): boolean =>
  isPaired(text) &&
  !outsideBackticks(text).includes('://') &&
  fragmentsOf(text).every(
    (f) =>
      isLocalCommand(f) ||
      isReadCommand(f) ||
      lines.some((l) => changedFile(l) === f),
  );

/** What a situation is told apart by; the agent was given it as plain words. */
const keyOf = (when: string): string => whenKey(comparable(when));

/**
 * Another `when` for a way of the brain, as the weekly look proposes it, or why not: it says nothing or the same, is too
 * long, or has something between backticks that is in neither the way's `when` nor its steps. None either for a way
 * whose page does not read as steps: taking the new `when` writes the page anew, and would cut its text.
 */
export function sharperWhen(
  words: unknown,
  way: Pick<WayRow, 'when' | 'steps' | 'loose'>,
): { when: string } | { no: DropReason } {
  if (way.loose || !way.steps.length) return { no: 'noBacking' };
  const when = plain(words);
  if (!saysWhen(when) || keyOf(when) === keyOf(way.when))
    return { no: 'notWhen' };
  if (when.length > WAY_LIMITS.when) return { no: 'limits' };
  const own = [way.when, ...way.steps.flatMap((s) => [s.do, s.needs])].map(
    (text, i): DigestLine => ({ n: i + 1, who: 'Ran', text }),
  );
  return isBacked(when, WAY_LIMITS.when, own) ? { when } : { no: 'noBacking' };
}

/** The rules a job was shown, by the ids they had there, and the repositories of the work. */
export type RulesShown = {
  byId: ReadonlyMap<string, ShownRule>;
  repoIds: readonly string[];
};
const RULE_QUOTE = { min: 10, max: 200 } as const;
/** Words as one is found in the other, whatever the lines they stand on. */
const evened = (s: string): string => comparable(s).replace(/\s+/g, ' ').trim();

/** The words of a rule that an answer quotes, evened; null when they are not in it, or too few or many to tell. */
export function ruleQuote(rule: ShownRule, quote: unknown): string | null {
  const words = typeof quote === 'string' ? evened(quote) : '';
  return words.length >= RULE_QUOTE.min &&
    words.length <= RULE_QUOTE.max &&
    evened(rule.text).includes(words)
    ? words
    : null;
}
/** A rule that says the opposite of a way, as it is kept with that way. */
export const againstOf = (rule: ShownRule, quote: string): Against => ({
  repoId: rule.repoId,
  repo: rule.repo,
  file: rule.file,
  quote,
  rule: ruleHash(rule.text),
});

/**
 * A way beside the rules its entry names, each by words that stand in it. What every repository of the work has as a rule
 * is no way too; of one the brain has, only its change goes. What says the opposite is told with it.
 */
function besideRules(
  way: LearnedWay,
  entry: unknown,
  { byId, repoIds }: RulesShown,
): LearnedWay | DropReason {
  const isRepeat = way.known !== null && !way.steps.length;
  // Of a page only that it was seen; of one that waits still, a person has to know what goes against it.
  if (isRepeat && isWayPath(way.known ?? '')) return way;
  const said = listOf(fieldsOf(entry).rules).flatMap((x) => {
    const { id, says, quote } = fieldsOf(x);
    const rule = typeof id === 'string' ? byId.get(id) : undefined;
    const words = rule ? ruleQuote(rule, quote) : null;
    return rule && words !== null ? [{ rule, says, words }] : [];
  });
  const same = new Set(
    said.flatMap((x) => (x.says === 'same' ? x.rule.repoId : [])),
  );
  if (!isRepeat && repoIds.length > 0 && repoIds.every((id) => same.has(id)))
    // The agent's own route is no sighting.
    return way.known === null || way.own
      ? 'isRule'
      : { known: way.known, when: '', ends: '', steps: [] };
  const against = said.flatMap(({ rule, says, words }) =>
    says === 'against' ? [againstOf(rule, words)] : [],
  );
  return against.length ? { ...way, against } : way;
}

/**
 * The first `max` ways that hold, without a new one for a situation of which a person left a way out (`refused`: the
 * `when` of those), and why the others were dropped.
 */
function firstOf(
  entries: readonly unknown[],
  judge: (entry: unknown) => LearnedWay | DropReason,
  max: number,
  refused: readonly string[] = [],
  rules?: RulesShown,
): { ways: LearnedWay[]; dropped: Dropped } {
  const no = new Set(refused.map(keyOf));
  const ways: LearnedWay[] = [];
  const dropped = noneDropped();
  for (const [i, entry] of entries.entries()) {
    if (ways.length === max) {
      dropped.limits += entries.length - i;
      break;
    }
    const held = judge(entry);
    const way =
      typeof held === 'string' || !rules
        ? held
        : besideRules(held, entry, rules);
    if (typeof way === 'string') dropped[way] += 1;
    else if (way.known === null && no.has(keyOf(way.when)))
      dropped.notWanted += 1;
    else ways.push(way);
  }
  return { ways, dropped };
}

/**
 * The ways that hold. `known`: the steps of each page the agent was given, null for a waiting way
 * and for a page it was only told the name of: those can be seen again, not changed; `lines`: the digest
 * it was shown. An entry is dropped (and counted) when its quote is not in something the person typed, `known` was not
 * given, or there are enough already; a new way also when it has no `when`, no step that holds, eight words in a row of
 * anything the person typed, or something between backticks in its `when` that nobody typed or ran (in its `ends`, only
 * those go). Eight such words that run on from one of its fields into the next cost it the step or the `ends` they end
 * in. A known way loses only what it proposes to change then, and is still seen again; so it
 * is when no step of it is new or changed. A new way with a `when` of `o.notWanted`, what a person left out before, is
 * dropped too. `rules`: see `besideRules`. `used`: see `usedAnswer`; none when nothing was `given`. Null when it is not
 * the form's object.
 *
 * `own`: the agent was asked for its own routes too. One that says so needs no quote; each step rests on a line of what
 * ran instead, and so does what stands between backticks. It is a new way or a change: that the agent did by itself what
 * the brain has is no reason to count that way as seen. It repeats eight words in a row of nothing in `about` either, what
 * the work item and the uncut instructions say, and there what stands between backticks counts as words; with a null
 * `about` that cannot be told, so none is taken. It never changes
 * a way of `pinned`. `bot`: the session is a bot's, of which no other way is read; its route rests on commands that are
 * local work (`localWork.ts`) or only read from another system (`outsideReads.ts`), and one with any step that is not is
 * left out whole.
 */
export function waysAnswer(
  raw: unknown,
  o: {
    known: ReadonlyMap<string, readonly WayStep[] | null>;
    lines: readonly DigestLine[];
    given?: ReadonlyMap<string, number>;
    notWanted?: readonly string[];
    own?: boolean;
    bot?: boolean;
    about?: readonly string[] | null;
    pinned?: ReadonlySet<string>;
    rules?: RulesShown;
  },
): {
  ways: LearnedWay[];
  dropped: Dropped;
  used: UsedWay[];
} | null {
  const { ways } = fieldsOf(raw);
  if (!Array.isArray(ways)) return null;
  // Nobody asks a bot for a route: whatever way its session shows is its own, with the mark or without.
  const isOwn = (entry: unknown): boolean =>
    o.own === true && (o.bot === true || fieldsOf(entry).own === true);
  const entries = o.bot ? ways.filter(isOwn) : ways;
  const typed = o.lines.filter((l) => l.who === 'Developer');
  const said = [
    typed.map((l) => ({
      who: 'Developer' as const,
      text: comparable(l.text),
      at: null,
    })),
  ];
  const isAsked = (entry: unknown): boolean => {
    const { quote } = fieldsOf(entry);
    return (
      typeof quote === 'string' && quoteWho(comparable(quote), said) === 'you'
    );
  };
  const judge = judgeOf({
    known: o.known,
    backing: o.lines.filter((l) => l.who === 'Developer' || l.who === 'Ran'),
    written: typed,
    // Its commands were typed or ran: all but what is between backticks counts as words.
    counted: outsideBackticks,
  });
  const judgeOwn = judgeOf({
    known: o.known,
    backing: o.lines.filter((l) =>
      o.bot
        ? isLocalRun(l) || isReadRun(l) || changedFile(l) !== null
        : l.who === 'Ran',
    ),
    written: [
      ...typed,
      ...(o.about ?? []).map((text): DigestLine => ({
        n: 0,
        who: 'Developer',
        text,
      })),
    ],
    counted: (needs) => needs,
  });
  const ownWay = (entry: unknown): LearnedWay | DropReason => {
    if (o.about === null) return 'copied';
    if (o.bot && goesTooFar(entry, o.lines)) return 'noBacking';
    // A route in which nothing ran is only that files were changed, as in any work.
    const isRun = (step: unknown) =>
      ranOf(step, o.lines).some((l) => isLocalRun(l) || isReadRun(l));
    if (o.bot && !listOf(fieldsOf(entry).steps).some(isRun)) return 'noBacking';
    const found = judgeOwn(o.bot ? markedOutside(entry, o.lines) : entry);
    if (typeof found === 'string') return found;
    // A step it keeps of a known way's page may do more too.
    const isLeaving = (s: WayStep) =>
      !isAllowedText(`${s.do} ${s.needs}`, o.lines);
    // Without steps it says only that a known way was seen.
    if (!found.steps.length || (o.bot && found.steps.some(isLeaving)))
      return 'noBacking';
    if (found.known !== null && o.pinned?.has(found.known)) return 'notWanted';
    return { ...found, own: true };
  };
  const found = firstOf(
    entries,
    (entry) => {
      if (isOwn(entry)) return ownWay(entry);
      return isAsked(entry) ? judge(entry) : 'noBacking';
    },
    WAY_LIMITS.learned,
    o.notWanted,
    o.rules,
  );
  const used = o.given && usedAnswer(raw, { given: o.given, lines: o.lines });
  return { ...found, used: used ?? [] };
}

/**
 * The ways that hold in the answer to a review, by the rules of `waysAnswer` but for the quote. `lines`: the comments
 * as the agent was given them; a step rests on at least one of them, and no way repeats eight words in a row of any,
 * nor between backticks unless the reviewer put them there.
 * Null when it is not the form's object.
 */
export function reviewAnswer(
  raw: unknown,
  o: {
    known: ReadonlyMap<string, readonly WayStep[] | null>;
    lines: readonly DigestLine[];
    notWanted?: readonly string[];
    rules?: RulesShown;
  },
): { ways: LearnedWay[]; dropped: Dropped } | null {
  const { ways } = fieldsOf(raw);
  if (!Array.isArray(ways)) return null;
  const comments = o.lines.filter((l) => l.who === 'Reviewer');
  return firstOf(
    ways,
    judgeOf({
      known: o.known,
      backing: comments,
      written: comments,
      counted: outsideQuoted,
    }),
    WAY_LIMITS.reviewed,
    o.notWanted,
    o.rules,
  );
}
