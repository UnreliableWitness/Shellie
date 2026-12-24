/** The Implementer's rules that need no tracker: how its comments are known, and when a question has an answer. */

import { plain } from './botComment';
import { linesOf } from './botCustom';

/** The last line of every comment of the Implementer. */
export const IMPLEMENTER_SIGNATURE = 'Implementer, by Shellie';
/** The line before the signature of a comment that asks something. */
export const REPLY_LINE = 'Reply here and I will look again.';
/** A person may write more than one comment: the answer is read once they have been quiet this long. */
export const ANSWER_QUIET_MS = 5 * 60_000;
/** Rounds of questions on one item, after which it is left to a person. */
export const MAX_ROUNDS = 3;

// A blockquote with no other one inside it.
const BLOCKQUOTE =
  /<blockquote\b[^>]*>(?:(?!<blockquote\b)[\s\S])*?<\/blockquote\s*>/gi;

/**
 * A comment's lines without what it quotes, as markdown or as HTML. Quoted text never signs a comment: a reply with
 * the question quoted under it is still a person's.
 */
function ownLines(comment: string): string[] {
  let text = comment;
  let before: string;
  do {
    before = text;
    text = before.replace(BLOCKQUOTE, '\n');
  } while (text !== before);
  // Before `linesOf` takes the tags out: a `<` in the text would reach to the `>` of a quote below it.
  return linesOf(text.replace(/^[^\S\n]*>.*$/gm, ''));
}

/**
 * Whether a bot wrote a comment. Bots post in a colleague's own name, so only the signature on the last line tells:
 * Triage's and a pull request comment's `, by Shellie`, or a custom bot's `, by Shellie · ran on …`.
 */
export function isAnyBotComment(text: string): boolean {
  const last = ownLines(text).at(-1) ?? '';
  return (
    last.endsWith(', by Shellie') || last.includes(', by Shellie · ran on ')
  );
}

/** Whether a comment is a question of the Implementer's. */
export function isQuestion(text: string): boolean {
  const [before, last] = ownLines(text).slice(-2);
  return before === REPLY_LINE && last === IMPLEMENTER_SIGNATURE;
}

export type AnswerState = {
  /** The question comments on the item. */
  rounds: number;
  /** `settling`: somebody answered and may not be done yet. */
  state: 'none' | 'waiting' | 'settling' | 'answered';
};

/**
 * Where the last question stands. An answer is a comment newer than it that no bot wrote. `comments` come oldest
 * first, as the trackers give them: a question without a readable date counts as of the comment before it.
 */
export function answerState(
  comments: { createdDate: string; text: string }[],
  now: number,
): AnswerState {
  let rounds = 0;
  let latest = 0;
  let asked = 0;
  for (const c of comments) {
    const at = Date.parse(c.createdDate);
    if (!Number.isNaN(at)) latest = Math.max(latest, at);
    if (!isQuestion(c.text)) continue;
    rounds += 1;
    asked = Math.max(asked, Number.isNaN(at) ? latest : at);
  }
  if (rounds === 0) return { rounds, state: 'none' };
  const replies = comments
    .filter((c) => !isAnyBotComment(c.text))
    .map((c) => Date.parse(c.createdDate))
    .filter((at) => at > asked);
  if (replies.length === 0) return { rounds, state: 'waiting' };
  const quiet = now - Math.max(...replies) >= ANSWER_QUIET_MS;
  return { rounds, state: quiet ? 'answered' : 'settling' };
}

/** How much a check may say: the number of questions and criteria, and the characters of each text. */
export const CLEAR_LIMITS = {
  questions: 5,
  criteria: 12,
  question: 300,
  why: 240,
  otherwise: 240,
  criterion: 240,
  source: 240,
  approach: 1000,
} as const;

/** What the check of an item found, after Shellie checked the agent's report against what it could really read. */
export type ClearReport = {
  /**
   * `feature`: it asks for something new. `too-big`: larger or riskier than the bot takes on. `person`: a comment
   * leaves it to a person.
   */
  verdict: 'clear' | 'unclear' | 'feature' | 'too-big' | 'person';
  /** What "done" means; `from` says in words where that stands. */
  criteria: { text: string; from: string }[];
  /** The repositories to change, the task's home first. */
  repositories: string[];
  approach: string | null;
  /** `otherwise` is what the bot does when nobody minds. */
  questions: { question: string; why: string; otherwise: string }[];
  /** The ways of working the approach follows: the way's page, and when it applies. */
  ways: { page: string; when: string }[];
  /** The parts left out: they pointed at something that is not there, lacked a part, or were too many. */
  dropped: number;
};

/** What an Implementer's run came to on one item. */
export type ImplementResult = Omit<
  ClearReport,
  'verdict' | 'dropped' | 'ways'
> & {
  /** Runs from before 2026-12-24 have none. */
  ways?: ClearReport['ways'];
  result: 'clear' | 'asked' | 'feature' | 'too-big' | 'person' | 'gave-up';
  /** Which round of questions this was, 1 to 3; 0 when it asked nothing. */
  round: number;
  /** The question comment is on the item. */
  asked: boolean;
  /** A person picked the item: its answer is looked at outside the rules of the look. */
  picked?: true;
  /** A try beside a question of the item that still waits for its answer: posting it would ask nothing. */
  waits?: true;
  /** What the run was about, to tell at the post whether the item is still that. */
  given?: {
    /** The people's comments the agent read, as a fingerprint. */
    comments: string;
    assignedTo: string | null;
    /** The bot's own marks that were on the item, which a person's try looked past. */
    marks?: string[];
    /**
     * For one that came to clear: the item's revision when the check was done, its own tags included. As long as the
     * item is still at it, it can be built without another check.
     */
    rev?: number;
    /** With `rev`: what a person can change of the item, as a fingerprint. The bot's own tags are not in it. */
    content?: string;
  };
  /** For a practice check that came to clear: why no build followed it. */
  notBuilt?: NotBuilt;
};

/**
 * Why a clear item was not built: the person's OK does not cover building, the agent cannot, today's limit of tokens
 * or the one practice build of the day is used, or another build has its turn. `other` comes with its own words.
 */
export type NotBuilt = {
  why: 'ok' | 'agent' | 'limit' | 'day' | 'turn' | 'other';
  says: string | null;
};

/** Why a run or a post failed that wrote its comment and not its tags: its page must not say that nothing was posted. */
export const COMMENT_ONLY =
  'The comment is on the item, but its tags could not be set.';

/** Whether a check came to questions: too big is asked about, like the unclear. */
export const isAsking = (r?: Pick<ImplementResult, 'result'>): boolean =>
  r?.result === 'asked' || r?.result === 'too-big';

/** Whether a run would ask something on the item once a person posts it. */
export const wouldAsk = (r: {
  outcome: string;
  implement?: Pick<ImplementResult, 'result'>;
}): boolean =>
  r.outcome === 'tried' &&
  // One that gave up keeps what it would have asked, and says something else.
  isAsking(r.implement);

/** A number of questions as a word: a check asks at most five. */
export const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five'];

/**
 * The comment that asks. Shellie writes it, and the model's words go in as plain text only. The approach stays on the
 * run's page: it names files, and the questions are for people who know the product.
 */
export function renderQuestions(
  o: Pick<ImplementResult, 'questions' | 'approach'>,
): string {
  const n = o.questions.length;
  return [
    `Before this can be built, ${NUMBERS[n] ?? n} ${n === 1 ? 'thing needs' : 'things need'} an answer.`,
    ...o.questions.flatMap((q, i) => [
      // In bold, so that a question that starts with a `#` or a `-` makes no heading or list.
      `${i + 1}. **${plain(q.question, CLEAR_LIMITS.question)}**`,
      `   Why it matters: ${plain(q.why, CLEAR_LIMITS.why)}`,
      `   If nobody minds: ${plain(q.otherwise, CLEAR_LIMITS.otherwise)}`,
    ]),
    REPLY_LINE,
    IMPLEMENTER_SIGNATURE,
  ].join('\n\n');
}

const GAVE_UP =
  'I asked three times and this is still not clear enough to build. A person should take it from here.';

/** The comment that leaves an item to a person after the last round. */
export const renderGaveUp = (): string =>
  `${GAVE_UP}\n\n${IMPLEMENTER_SIGNATURE}`;

/** The first line of the comment of a build that is stuck, by which it is known again. */
const STUCK = 'I could not finish this, so a person should take a look.';

const RESULT_LIMITS = { got: 300, reason: 600, tried: 600, question: 300 };

/**
 * The comment of a build that is stuck. What an agent wrote goes in as plain text only. It has no `REPLY_LINE`, so it
 * is no question that the bot waits for: a reply starts nothing by itself.
 */
export function renderStuck(o: {
  /** How far it got, in Shellie's words. */
  got: string;
  reason: string;
  tried: string | null;
  question: string | null;
}): string {
  const { got, reason, tried, question } = RESULT_LIMITS;
  return [
    STUCK,
    `**How far it got:** ${plain(o.got, got)}`,
    `**What stopped it:** ${plain(o.reason, reason)}`,
    ...(o.tried ? [`**What it tried:** ${plain(o.tried, tried)}`] : []),
    ...(o.question
      ? [`**What would help to know:** ${plain(o.question, question)}`]
      : []),
    `The work so far is in a Shellie task on the computer this comment came from. There is no pull request.${
      o.question
        ? ' A reply here starts nothing by itself: Try again, on that computer, reads it.'
        : ''
    }`,
    IMPLEMENTER_SIGNATURE,
  ].join('\n\n');
}

/** Whether a comment is one of a build that is stuck. */
export function isStuckComment(text: string): boolean {
  const lines = ownLines(text);
  return lines[0] === STUCK && lines.at(-1) === IMPLEMENTER_SIGNATURE;
}

/**
 * What people wrote since the bot last said that it is stuck, each as plain lines, for Try again (`Build.replies`).
 * None when it never said so. `comments` come oldest first.
 */
export function repliesAfterStuck(comments: { text: string }[]): string[] {
  const at = comments.findLastIndex((c) => isStuckComment(c.text));
  if (at < 0) return [];
  return comments
    .slice(at + 1)
    .filter((c) => !isAnyBotComment(c.text))
    .map((c) => ownLines(c.text).join('\n'))
    .filter((text) => text !== '');
}

/** Whether the bot said that it gave up and no person wrote since. `comments` come oldest first. */
export function saidGaveUp(comments: { text: string }[]): boolean {
  const last = comments.findLast(
    (c) => !isAnyBotComment(c.text) || ownLines(c.text).at(-2) === GAVE_UP,
  );
  return last !== undefined && isAnyBotComment(last.text);
}
