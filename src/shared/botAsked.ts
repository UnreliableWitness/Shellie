/**
 * What people ask on the Implementer's own pull requests, and what became of it. A round is all that was asked until
 * it was quiet for a while: the build goes on in its task, and comes back to `opened` whatever it came to.
 */
import { z } from 'zod';
import { plain } from './botComment';
import { IMPLEMENTER_SIGNATURE } from './botImplement';

/** After so many rounds a person is needed: what is still not right then is not a matter of asking once more. */
export const ASKED_ROUNDS = 2;
/** Of one round; what came after is of the next. */
export const ASKS_MAX = 20;
export const ASK_LIMITS = { text: 2000, earlier: 4, says: 300 } as const;

const AskSchema = z.object({
  /** `PullAskedFor.id`, with the pull request it is on. */
  id: z.string(),
  repositoryId: z.string(),
  pull: z.number().int(),
  thread: z.number().int().nullable(),
  text: z.string(),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  earlier: z.array(z.string()),
  /** It was answered: a round that was cut off does not say it twice. */
  said: z.boolean().default(false),
});
export type Ask = z.infer<typeof AskSchema>;

export const AskedSchema = z.object({
  at: z.string(),
  asks: z.array(AskSchema),
  /** Null while the bot is at it. `person`: it could not do it, or did its rounds. */
  end: z.enum(['answered', 'person']).nullable(),
  /** Why a person is needed, in words. */
  reason: z.string().nullable(),
  /** How often pushing or answering failed. */
  tries: z.number().int().nonnegative().default(0),
  /** A person saw that they are needed, or the pull request ended. */
  seen: z.boolean().default(false),
  /** A person goes on with the task: the bot leaves these pull requests alone from here on. */
  taken: z.boolean().default(false),
});
export type Asked = z.infer<typeof AskedSchema>;

/** Why a round is over whose task a person kept. */
export const ASKED_KEPT = 'A person took it over.';

type WithAsked = { asked?: Asked[] };

/** The round the bot is at, also while only its answers are still to be posted; null when there is none. */
export const openAsked = (b: WithAsked): Asked | null => {
  const last = b.asked?.at(-1);
  return last && last.end === null ? last : null;
};

/** The round that waits for a person; null when none does. */
export const askedOfYou = (b: WithAsked): Asked | null => {
  const last = b.asked?.at(-1);
  return last?.end === 'person' && !last.seen ? last : null;
};

export const changeAsked = (all: Asked[], change: Partial<Asked>): Asked[] =>
  all.with(-1, { ...all.at(-1)!, ...change });

/** The start of a comment, for an answer that does not stand under it. */
const quoted = (text: string): string => `> ${plain(text, 80)}`;

/** The bot's answer to one comment. What the agent wrote goes in as plain text only. */
export const renderAnswer = (
  ask: Pick<Ask, 'thread' | 'text'>,
  says: string,
): string =>
  [
    ...(ask.thread === null ? [quoted(ask.text)] : []),
    plain(says, ASK_LIMITS.says),
    IMPLEMENTER_SIGNATURE,
  ].join('\n\n');

/** What the bot says when it leaves it to a person. */
export const renderAskedPerson = (reason: string): string =>
  [
    'I leave this one to a person.',
    plain(reason, ASK_LIMITS.says),
    IMPLEMENTER_SIGNATURE,
  ].join('\n\n');
