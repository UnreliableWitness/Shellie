import { describe, expect, it } from 'vitest';
import { hasHidden, visibleParts } from './visibleText';

const flat = (s: string) =>
  visibleParts(s)
    .map((p) => p.text)
    .join('');

describe('visibleParts', () => {
  it('leaves an ordinary command as one part, whole', () => {
    const long = `echo ${'x'.repeat(5000)}`;
    expect(visibleParts(long)).toEqual([{ text: long, mark: false }]);
    expect(hasHidden(long)).toBe(false);
  });

  it('keeps the line breaks and marks where each line ends', () => {
    expect(visibleParts('a\nb')).toEqual([
      { text: 'a', mark: false },
      { text: '↵', mark: true },
      { text: '\nb', mark: false },
    ]);
    // A line break is shown, not hidden.
    expect(hasHidden('a\nb')).toBe(false);
  });

  it.each([
    ['\u202E', '<U+202E>'],
    ['\u2066', '<U+2066>'],
    ['\u200B', '<U+200B>'],
    ['\u00A0', '<U+00A0>'],
    ['\u3164', '<U+3164>'],
    ['\u2800', '<U+2800>'],
    ['\u2028', '<U+2028>'],
    ['\r', '<U+000D>'],
    ['\t', '<U+0009>'],
    ['\u001b', '<U+001B>'],
    ['\u{E0041}', '<U+E0041>'],
    ['\uD800', '<U+D800>'],
  ])('shows a character that cannot be seen (%j) by its number', (c, shown) => {
    expect(flat(`rm${c}x`)).toBe(`rm${shown}x`);
    expect(hasHidden(`rm${c}x`)).toBe(true);
  });
});
