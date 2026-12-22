import { describe, expect, it } from 'vitest';
import {
  ANSWER_QUIET_MS,
  answerState,
  IMPLEMENTER_SIGNATURE,
  isAnyBotComment,
  isQuestion,
  MAX_ROUNDS,
  REPLY_LINE,
} from './botImplement';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const QUESTION = `Which list should it sort?\n\n${REPLY_LINE}\n\n${IMPLEMENTER_SIGNATURE}`;
const HTML_QUESTION = `<div><p>Which list should it sort?</p><p>${REPLY_LINE}</p><p>${IMPLEMENTER_SIGNATURE}</p></div>`;
const GAVE_UP = `A person should take it.\n\n${IMPLEMENTER_SIGNATURE}`;
const TRIAGE = '**Size S, risk low.** A list.\n\nTriage, by Shellie';
// A reply with the bot's comment quoted under it, as markdown and as Azure DevOps HTML.
const quoted = (text: string) =>
  text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');
const QUOTING = `The second list.\n\n${quoted(QUESTION)}`;
const HTML_QUOTING = `<div>The second list.</div><blockquote>${HTML_QUESTION}</blockquote>`;
const NESTED = `The second list.\n\n   > > ${IMPLEMENTER_SIGNATURE}`;
const HTML_NESTED = `<p>The second list.</p><BLOCKQUOTE style="x">\n<blockquote><p>Before</p></blockquote>\n<p>${REPLY_LINE}</p><p>${IMPLEMENTER_SIGNATURE}</p></blockquote>`;
const c = (minutes: number, text: string) => ({
  createdDate: ago(minutes),
  text,
});

it('has the limits of the spec', () => {
  expect(IMPLEMENTER_SIGNATURE).toBe('Implementer, by Shellie');
  expect(REPLY_LINE).toBe('Reply here and I will look again.');
  expect(ANSWER_QUIET_MS).toBe(5 * 60_000);
  expect(MAX_ROUNDS).toBe(3);
});

describe('isAnyBotComment', () => {
  it.each([
    [QUESTION, true],
    [HTML_QUESTION, true],
    [TRIAGE, true],
    ['Fine.\n\nScope guard, by Shellie · ran on the computer of An', true],
    ['<p>Fine.</p><p><em>Scope guard, by Shellie</em></p>', true],
    ['The second list.', false],
    ['What is this Implementer, by Shellie thing?', false],
    [`> ${IMPLEMENTER_SIGNATURE}\n\nThe second list.`, false],
    ['', false],
    [QUOTING, false],
    [HTML_QUOTING, false],
    [NESTED, false],
    [HTML_NESTED, false],
    [`The second list.\n\n${quoted(TRIAGE)}`, false],
    ['No.\n> Scope guard, by Shellie · ran on the computer of An', false],
    [quoted(QUESTION), false],
    [`<blockquote>${HTML_QUESTION}</blockquote>`, false],
    // A quote does not take a bot's own signature away either.
    [`${quoted('Please do')}\n\n${IMPLEMENTER_SIGNATURE}`, true],
  ])('%j: %s', (text, expected) => {
    expect(isAnyBotComment(text)).toBe(expected);
  });
});

describe('isQuestion', () => {
  it.each([
    [QUESTION, true],
    [HTML_QUESTION, true],
    [QUESTION.replaceAll('\n\n', '\r\n'), true],
    [GAVE_UP, false],
    [TRIAGE, false],
    [`${REPLY_LINE}\n\nTriage, by Shellie`, false],
    [`${QUESTION}\n\nThe second one.`, false],
    [QUOTING, false],
    [HTML_QUOTING, false],
    [HTML_NESTED, false],
    [quoted(QUESTION), false],
    [`${QUESTION}\n\n> Please do`, true],
    [`${HTML_QUESTION}<blockquote>Please do</blockquote>`, true],
  ])('%j: %s', (text, expected) => {
    expect(isQuestion(text)).toBe(expected);
  });
});

describe('answerState', () => {
  it.each([
    ['no comments', [], 0, 'none'],
    ['talk without a question', [c(60, 'Please do')], 0, 'none'],
    ['a question nobody answered', [c(60, QUESTION)], 1, 'waiting'],
    [
      'a comment from before the question',
      [c(90, 'Please do'), c(60, QUESTION)],
      1,
      'waiting',
    ],
    [
      'a reply 4 minutes old',
      [c(60, QUESTION), c(4, 'The second')],
      1,
      'settling',
    ],
    [
      'a reply 5 minutes old',
      [c(60, QUESTION), c(5, 'The second')],
      1,
      'answered',
    ],
    [
      'a second reply that is still fresh',
      [c(60, QUESTION), c(30, 'The second'), c(1, 'No, the first')],
      1,
      'settling',
    ],
    [
      'another bot after the question',
      [c(60, QUESTION), c(30, TRIAGE)],
      1,
      'waiting',
    ],
    [
      'another bot after the answer',
      [c(60, QUESTION), c(30, 'The second'), c(1, TRIAGE)],
      1,
      'answered',
    ],
    [
      'a second question after the answer',
      [c(60, QUESTION), c(30, 'The second'), c(20, QUESTION)],
      2,
      'waiting',
    ],
    [
      'Azure DevOps HTML',
      [c(60, HTML_QUESTION), c(30, '<div>The second</div>')],
      1,
      'answered',
    ],
    [
      'comments in any order',
      [c(30, 'The second'), c(60, QUESTION)],
      1,
      'answered',
    ],
    [
      'a reply that quotes the question below it',
      [c(60, QUESTION), c(30, QUOTING)],
      1,
      'answered',
    ],
    [
      'the same in Azure DevOps HTML',
      [c(60, HTML_QUESTION), c(30, HTML_QUOTING)],
      1,
      'answered',
    ],
    [
      'a question without a date, and a reply after it',
      [{ createdDate: '', text: QUESTION }, c(30, 'The second')],
      1,
      'answered',
    ],
    [
      'a question without a date, and talk from before it',
      [c(90, 'Please do'), { createdDate: 'soon', text: QUESTION }],
      1,
      'waiting',
    ],
    [
      'a second question without a date',
      [
        c(90, QUESTION),
        c(60, 'The second'),
        { createdDate: '', text: QUESTION },
      ],
      2,
      'waiting',
    ],
  ])('%s', (_name, comments, rounds, state) => {
    expect(answerState(comments, NOW)).toEqual({ rounds, state });
  });
});
