import { describe, expect, it } from 'vitest';
import { LESSON_LIMITS } from '../../../shared/lessons';
import { lessonsAnswer } from './lessonsAnswer';

const LINES = [
  {
    n: 1,
    who: 'Developer' as const,
    text: 'The tax office wants the tax rounded on every single line first.',
  },
  { n: 2, who: 'Claude' as const, text: 'It stops with `spawn npm ENOENT`.' },
];
const lesson = (over: Record<string, unknown> = {}) => ({
  title: 'Tax is rounded per line',
  rule: 'Round the tax of each line before adding up.',
  happened: 'Totals were a cent off.',
  cause: 'It was rounded once.',
  fix: 'Each line is rounded.',
  repository: null,
  lines: [1],
  ...over,
});
const read = (
  lessons: unknown,
  o: { known?: string[]; leftOut?: string[] } = {},
) =>
  lessonsAnswer(
    { lessons },
    {
      lines: LINES,
      repositories: new Set(['wiki/shellie-repo-shop.md']),
      known: [],
      leftOut: [],
      ...o,
    },
  );

describe('lessonsAnswer', () => {
  it('keeps a lesson that rests on a line, without its line numbers', () => {
    const { lines: _lines, ...kept } = lesson();
    expect(read([lesson()])).toEqual({ lessons: [kept], dropped: 0 });
  });

  it.each([
    ['no line', { lines: [] }],
    ['a line that was not there', { lines: [9] }],
    ['no rule', { rule: ' ' }],
    ['no title', { title: null }],
    [
      "a person's sentence as its rule",
      {
        rule: 'Note: the tax office wants the tax rounded on every single line.',
      },
    ],
  ])('drops one with %s', (_name, over) => {
    expect(read([lesson(over)])).toEqual({ lessons: [], dropped: 1 });
  });

  it("empties only the part that repeats a person's sentence", () => {
    const [kept] = read([
      lesson({
        cause:
          'The tax office wants the tax rounded on every single line first.',
      }),
    ]).lessons;
    expect(kept).toMatchObject({ cause: '', fix: 'Each line is rounded.' });
  });

  it('drops what the brain has, what was left out and a repeat, whatever the capitals', () => {
    expect(
      read([lesson()], { known: ['tax is ROUNDED, per line'] }).dropped,
    ).toBe(1);
    expect(
      read([lesson()], { leftOut: ['Tax is rounded per line.'] }).dropped,
    ).toBe(1);
    expect(read([lesson(), lesson()]).lessons).toHaveLength(1);
  });

  it('takes a repository only when it was given', () => {
    const of = (repository: string) =>
      read([lesson({ repository })]).lessons[0].repository;
    expect(of('wiki/shellie-repo-shop.md')).toBe('wiki/shellie-repo-shop.md');
    expect(of('wiki/shellie-repo-other.md')).toBeNull();
  });

  it('holds so many at most, and reads any nonsense as none', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      lesson({ title: `T${i}` }),
    );
    expect(read(many).lessons).toHaveLength(LESSON_LIMITS.found);
    for (const x of [undefined, null, 'x', [null, 3, 'x']])
      expect(read(x).lessons).toEqual([]);
  });
});
