/** The Implementer's test on the past: what it would have done with items people finished, beside what they did. */
import { z } from 'zod';

/** How many items one test takes, how many tests are kept, and how many closed items are looked at to find them. */
export const PAST = { items: 5, kept: 5, looked: 40, files: 40 } as const;
export const PAST_LIMITS = { why: 400, missed: 200, misses: 5 } as const;

/**
 * What its approach comes to beside the change that was merged. `same`: the same change. `other`: another one that also
 * does what the item asks. `part`: something is missing. `no`: it does not do it. `asked`: it would have asked a person.
 * `failed`: there is no answer, for a reason of the test's own.
 */
const VERDICTS = ['same', 'other', 'part', 'no', 'asked', 'failed'] as const;
export type PastVerdict = (typeof VERDICTS)[number];

const PastItemSchema = z.object({
  itemId: z.number(),
  repo: z.string().nullable(),
  title: z.string(),
  url: z.string().nullable(),
  /** The merged pull request, and its repository's name. */
  pr: z.object({ id: z.number(), repo: z.string() }),
  verdict: z.enum(VERDICTS),
  /** Why, in a line; for `asked` its question, for `failed` the reason. */
  why: z.string(),
  missed: z.array(z.string()),
  cause: z.string(),
  plan: z.array(z.string()),
  /** The ways of working its plan names, by when they apply. */
  ways: z.array(z.string()),
  /** Files the pull request changed, and how many of those it named. Null when it named none at all. */
  files: z.object({ changed: z.number(), named: z.number() }).nullable(),
});
export type PastItem = z.infer<typeof PastItemSchema>;

export const PastTestSchema = z.object({
  id: z.string(),
  at: z.string(),
  bot: z.string(),
  model: z.string(),
  /** `going` in a file is a test that Shellie was closed on. */
  state: z.enum(['going', 'done', 'stopped', 'failed']),
  reason: z.string().nullable(),
  /** The items it takes, by `jobKey`, so a later test can take the same. */
  keys: z.array(z.string()),
  items: z.array(PastItemSchema),
  tokens: z.number(),
  /** Null when a part of it has no price. */
  eur: z.number().nullable(),
});
export type PastTest = z.infer<typeof PastTestSchema>;

/** What the page shows. `going`: the test under way, with the item it is at; null while it waits for its turn. */
export type PastView = {
  tests: PastTest[];
  going: { id: string; title: string | null; stopping: boolean } | null;
};
export const NO_PAST: PastView = { tests: [], going: null };

/** How many of the answered items it would have done, by the judge's word. */
export function pastScore(t: Pick<PastTest, 'items'>): {
  good: number;
  of: number;
} {
  const judged = t.items.filter((i) => i.verdict !== 'failed');
  const good = judged.filter(
    (i) => i.verdict === 'same' || i.verdict === 'other',
  );
  return { good: good.length, of: judged.length };
}

/** Whether two tests were on the very same items, so that their figures say something of each other. */
export const sameItems = (
  a: Pick<PastTest, 'keys'>,
  b: Pick<PastTest, 'keys'>,
): boolean =>
  a.keys.length === b.keys.length && a.keys.every((k) => b.keys.includes(k));
