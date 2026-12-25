/**
 * What the `ways` job's answer says the work taught (`"lessons":[{title,rule,happened,cause,fix,repository,lines}]`,
 * skills 28 on), each judged on its own against the lines the agent was given.
 */
import {
  LESSON_LIMITS,
  lessonKey,
  type FoundLesson,
} from '../../../shared/lessons';
import { clip, oneLine } from '../../../shared/text';
import { withoutHidden } from '../../../shared/ways';
import type { DigestLine } from '../../sessions/workDigest';
import { fieldsOf, listOf } from '../ways/waysAnswer';

const plain = (v: unknown, max: number): string =>
  typeof v === 'string' ? clip(oneLine(withoutHidden(v)), max) : '';

/** Every so many words in a row; what stands between backticks (an error's text, a path) is nobody's sentence. */
const runs = (text: string): string[] => {
  const n = LESSON_LIMITS.quoteWords;
  const words =
    text
      .toLowerCase()
      .replace(/`[^`]*`/g, ' ')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(n - 1).map((_, i) => words.slice(i, i + n).join(' '));
};

/**
 * The lessons that hold, `LESSON_LIMITS.found` at most, and how many did not. One is dropped when it has no title or
 * rule, names no line it was given, repeats a sentence a person typed there, or says what the brain has (`known`) or a
 * person left out before (`leftOut`), by title. Of the rest only the part that repeats is dropped. A repository that
 * was not given is no repository.
 */
export function lessonsAnswer(
  raw: unknown,
  o: {
    lines: readonly DigestLine[];
    repositories: ReadonlySet<string>;
    known: readonly string[];
    leftOut: readonly string[];
  },
): { lessons: FoundLesson[]; dropped: number } {
  const entries = listOf(fieldsOf(raw).lessons);
  const numbers = new Set(o.lines.map((l) => l.n));
  const typed = new Set(
    o.lines.flatMap((l) => (l.who === 'Developer' ? runs(l.text) : [])),
  );
  const isCopied = (s: string) => runs(s).some((r) => typed.has(r));
  const taken = new Set([...o.known, ...o.leftOut].map(lessonKey));
  const lessons: FoundLesson[] = [];
  for (const entry of entries) {
    if (lessons.length === LESSON_LIMITS.found) break;
    const e = fieldsOf(entry);
    const title = plain(e.title, LESSON_LIMITS.title);
    const rule = plain(e.rule, LESSON_LIMITS.text);
    const key = lessonKey(title);
    if (
      !key ||
      !rule ||
      taken.has(key) ||
      isCopied(title) ||
      isCopied(rule) ||
      !listOf(e.lines).some((n) => typeof n === 'number' && numbers.has(n))
    )
      continue;
    taken.add(key);
    const part = (v: unknown) => {
      const text = plain(v, LESSON_LIMITS.text);
      return isCopied(text) ? '' : text;
    };
    lessons.push({
      title,
      rule,
      happened: part(e.happened),
      cause: part(e.cause),
      fix: part(e.fix),
      repository:
        typeof e.repository === 'string' && o.repositories.has(e.repository)
          ? e.repository
          : null,
    });
  }
  return { lessons, dropped: entries.length - lessons.length };
}
