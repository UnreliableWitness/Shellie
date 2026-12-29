import { describe, expect, it } from 'vitest';
import { lineMarks, linesOf } from './marks';

const marks = (text: string) => {
  const m = lineMarks(linesOf(text));
  return Array.from({ length: m.length / 4 }, (_, i) => [
    m[i * 4],
    m[i * 4 + 1],
    m[i * 4 + 2],
  ]);
};

describe('lineMarks', () => {
  it('tells indent, length and kind, a tab as four', () => {
    expect(
      marks("import a from 'a';\r\n\tcall();\n\nexport function f() {\n"),
    ).toEqual([
      [0, 18, 2],
      [4, 7, 0],
      [0, 0, 0],
      [0, 21, 4],
    ]);
  });

  it('follows a block comment over its lines', () => {
    expect(marks('/* a\n b\n*/\nx = 1;').map((l) => l[2])).toEqual([
      1, 1, 1, 0,
    ]);
  });

  it('is another for another text of the same shape', () => {
    expect(lineMarks(['a = 10;'])).not.toEqual(lineMarks(['a = 20;']));
  });

  it('keeps a very long or very deep line inside a byte and the page', () => {
    expect(marks('a'.repeat(5000))[0]).toEqual([0, 100, 0]);
    const [indent, length] = marks(`${' '.repeat(300)}a`)[0]!;
    expect(indent).toBe(99);
    expect(length).toBe(1);
  });
});
