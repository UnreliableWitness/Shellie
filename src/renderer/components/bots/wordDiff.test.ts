import { describe, expect, it } from 'vitest';
import { wordDiff } from './wordDiff';

const join = (parts: ReturnType<typeof wordDiff>, ...kinds: string[]) =>
  parts
    .filter((p) => kinds.includes(p.kind))
    .map((p) => p.text)
    .join('');

describe('what changed between two passages', () => {
  it('keeps what both have and marks what goes and what comes', () => {
    const d = wordDiff(
      'Reordering copies every line of the past order.',
      'Reordering copies only the orderable lines of the past order.',
    );
    expect(d[0]).toEqual({ text: 'Reordering copies ', kind: 'same' });
    expect(d.at(-1)?.kind).toBe('same');
    expect(d.at(-1)?.text.trim()).toBe('of the past order.');
    expect(d.some((p) => p.kind === 'gone' && p.text.includes('every'))).toBe(
      true,
    );
    expect(
      d.some((p) => p.kind === 'new' && p.text.includes('orderable')),
    ).toBe(true);
  });

  it('a rewritten stretch reads as one going and one coming, not word by word', () => {
    expect(
      wordDiff(
        'Reordering copies every line of the past order into a new one.',
        'Reordering copies only the lines that can still be ordered into a new one.',
      ),
    ).toEqual([
      { text: 'Reordering copies ', kind: 'same' },
      { text: 'every line of the past order', kind: 'gone' },
      { text: 'only the lines that can still be ordered', kind: 'new' },
      { text: ' into a new one.', kind: 'same' },
    ]);
  });

  it('gives back both passages exactly, whatever the spacing', () => {
    const before = 'One  two\n\nthree four.';
    const after = 'One two\nfive   four. Six';
    const d = wordDiff(before, after);
    expect(join(d, 'same', 'gone')).toBe(before);
    expect(join(d, 'same', 'new')).toBe(after);
  });

  it('an addition after a kept sentence is one new stretch', () => {
    expect(wordDiff('Kept.', 'Kept. And more words.')).toEqual([
      { text: 'Kept.', kind: 'same' },
      { text: ' And more words.', kind: 'new' },
    ]);
  });

  it('nothing before is all new; the same twice is all the same', () => {
    expect(wordDiff('', '# New page')).toEqual([
      { text: '# New page', kind: 'new' },
    ]);
    expect(wordDiff('a b', 'a b')).toEqual([{ text: 'a b', kind: 'same' }]);
  });

  it('very long passages are shown whole', () => {
    const long = 'word '.repeat(1600);
    expect(wordDiff(long, 'short')).toEqual([
      { text: long, kind: 'gone' },
      { text: 'short', kind: 'new' },
    ]);
  });
});
