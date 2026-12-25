import { z } from 'zod';
import { oneLine } from './text';

/** How much a lesson may say, and how many are found, shown to the agent and remembered. */
export const LESSON_LIMITS = {
  title: 120,
  text: 700,
  /** Of one piece of work. */
  found: 5,
  /** So many of the brain's own the agent is told of. */
  known: 150,
  /** So many a person left out are remembered per brain. */
  leftOut: 200,
  /** So many words in a row of what a person typed are their sentence. */
  quoteWords: 8,
} as const;

/** What a person can change of a lesson before it goes into the brain. */
export const LessonWordsSchema = z.object({
  title: z.string().max(LESSON_LIMITS.title),
  /** One sentence that holds beyond the work it came from. */
  rule: z.string().max(LESSON_LIMITS.text),
  /** What was seen; '' when it says nothing the rule does not. So with the two below. */
  happened: z.string().max(LESSON_LIMITS.text),
  cause: z.string().max(LESSON_LIMITS.text),
  fix: z.string().max(LESSON_LIMITS.text),
});
export type LessonWords = z.infer<typeof LessonWordsSchema>;
export const LESSON_PARTS = [
  'title',
  'rule',
  'happened',
  'cause',
  'fix',
] as const satisfies (keyof LessonWords)[];

/** Something finished work taught that waits for a person's yes, on this computer. */
export const LessonSchema = LessonWordsSchema.extend({
  id: z.string(),
  /** `workKey` of the task. */
  work: z.string(),
  /** The work's title, without secrets. */
  from: z.string(),
  at: z.string(),
  /** The brain's page of the repository it is about. */
  repository: z.string().nullable(),
});
export type Lesson = z.infer<typeof LessonSchema>;
export type FoundLesson = Omit<Lesson, 'id' | 'work' | 'from' | 'at'>;

/** What two lessons that say the same have in common. */
export const lessonKey = (title: string): string =>
  (title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

/** A person's words as they are kept: each on one line. Null when a title or a rule is missing. */
export function cleanLesson(w: LessonWords): LessonWords | null {
  const c = {
    title: oneLine(w.title),
    rule: oneLine(w.rule),
    happened: oneLine(w.happened),
    cause: oneLine(w.cause),
    fix: oneLine(w.fix),
  };
  return c.title && c.rule ? c : null;
}
