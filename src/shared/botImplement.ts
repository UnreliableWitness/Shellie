/** The Implementer's rules that need no tracker: how its comments are known, and when a question has an answer. */

import { linesOf } from './botCustom';

/** The last line of every comment of the Implementer. */
export const IMPLEMENTER_SIGNATURE = 'Implementer, by Shellie';
/** The line before the signature of a comment that asks something. */
export const REPLY_LINE = 'Reply here and I will look again.';
/** A person may write more than one comment: the answer is read once they have been quiet this long. */
export const ANSWER_QUIET_MS = 5 * 60_000;
/** Rounds of questions on one item, after which it is left to a person. */
export const MAX_ROUNDS = 3;

/**
 * Whether a bot wrote a comment. Bots post in a colleague's own name, so only the signature on the last line tells:
 * Triage's and a pull request comment's `, by Shellie`, or a custom bot's `, by Shellie · ran on …`.
 */
export function isAnyBotComment(text: string): boolean {
  const last = linesOf(text).at(-1) ?? '';
  return (
    last.endsWith(', by Shellie') || last.includes(', by Shellie · ran on ')
  );
}

/** Whether a comment is a question of the Implementer's. */
export function isQuestion(text: string): boolean {
  const [before, last] = linesOf(text).slice(-2);
  return before === REPLY_LINE && last === IMPLEMENTER_SIGNATURE;
}

export type AnswerState = {
  /** The question comments on the item. */
  rounds: number;
  /** `settling`: somebody answered and may not be done yet. */
  state: 'none' | 'waiting' | 'settling' | 'answered';
};

/** Where the last question stands. An answer is a comment newer than it that no bot wrote. */
export function answerState(
  comments: { createdDate: string; text: string }[],
  now: number,
): AnswerState {
  const questions = comments.filter((c) => isQuestion(c.text));
  const rounds = questions.length;
  if (rounds === 0) return { rounds, state: 'none' };
  const asked = Math.max(...questions.map((c) => Date.parse(c.createdDate)));
  const replies = comments
    .filter((c) => !isAnyBotComment(c.text))
    .map((c) => Date.parse(c.createdDate))
    .filter((at) => at > asked);
  if (replies.length === 0) return { rounds, state: 'waiting' };
  const quiet = now - Math.max(...replies) >= ANSWER_QUIET_MS;
  return { rounds, state: quiet ? 'answered' : 'settling' };
}

/** What an Implementer's run came to on one item. */
export type ImplementResult = {
  result: 'clear' | 'asked' | 'feature' | 'too-big' | 'gave-up';
  criteria: { text: string; from: string }[];
  repositories: string[];
  approach: string | null;
  questions: { question: string; why: string; otherwise: string }[];
  /** Which round of questions this was, 1 to 3; 0 when it asked nothing. */
  round: number;
  /** The question comment is on the item. */
  asked: boolean;
};
