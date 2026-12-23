import { describe, expect, it } from 'vitest';
import { outputLines, OUTPUT_KEPT } from './outputLines';

const shown = (...chunks: string[]) => {
  const out = outputLines();
  for (const c of chunks) out.write(c);
  return out.lines();
};

describe('what a command printed, as a terminal would show it', () => {
  it.each<[string, string[], string[]]>([
    ['lines of Windows', ['a\r\nb\r\n'], ['a', 'b']],
    ['a line end over two chunks', ['a\r', '\nb'], ['a', 'b']],
    ['a line without its end', ['a\nb'], ['a', 'b']],
    [
      'colours',
      ['\x1b[32m✓\x1b[39m basket \x1b[2m(3)\x1b[22m\n'],
      ['✓ basket (3)'],
    ],
    ['a colour over two chunks', ['a\x1b[3', '2mb\n'], ['ab']],
    ['a title over two chunks', ['\x1b]0;np', 'm ci\x07done\n'], ['done']],
    [
      'a bar that writes over its line',
      ['[#   ] 10%\r[##  ] 50%\r', '[####] 100%\nadded 3\n'],
      ['[####] 100%', 'added 3'],
    ],
    ['a shorter state over a longer one', ['loading\r\x1b[Kok\n'], ['ok']],
    ['a shorter state that clears nothing', ['abcdef\rXY\n'], ['XYcdef']],
    ['a line that is cleared whole', ['wait\x1b[2K\x1b[1Gready\n'], ['ready']],
    ['a backspace of a spinner', ['work |\b/\b-\n'], ['work -']],
    [
      'lines that are written again higher up',
      ['one 1%\ntwo 1%\n', '\x1b[2A\x1b[2Kone 9%\n\x1b[2Ktwo 9%\n'],
      ['one 9%', 'two 9%'],
    ],
    [
      'the rest of the screen taken away',
      ['a\nb\nc\n\x1b[2A\x1b[Jd\n'],
      ['a', 'd'],
    ],
    ['a step to the right', ['a\x1b[3Cb\n'], ['a   b']],
    ['empty lines at the end', ['a\n\n\n'], ['a']],
  ])('%s', (_what, chunks, lines) => {
    expect(shown(...chunks)).toEqual(lines);
  });

  it('keeps the last lines only, and of a line without an end its start', () => {
    const out = outputLines();
    for (let i = 0; i < OUTPUT_KEPT * 3; i++) out.write(`line ${i}\n`);
    expect(out.lines().length).toBeLessThanOrEqual(OUTPUT_KEPT);
    expect(out.lines().at(-1)).toBe(`line ${OUTPUT_KEPT * 3 - 1}`);
    out.write('x'.repeat(1_000_000));
    expect(out.lines().at(-1)!.length).toBeLessThan(10_000);
  });

  it('places what a Windows console draws on the screen it has', () => {
    const out = outputLines(3);
    out.write('1\r\n2\r\n3\r\n4\r\n5');
    // The screen shows 3 to 5.
    out.write('\x1b[1;1Hthree\x1b[3;1Hfive');
    expect(out.lines()).toEqual(['1', '2', 'three', '4', 'five']);
  });

  it('takes a sequence that never ends for what it is not', () => {
    expect(shown(`\x1b]0;${'x'.repeat(9000)}`, '\na\n').at(-1)).toBe('a');
  });
});
