export type DiffPart = { text: string; kind: 'same' | 'gone' | 'new' };

/** Past this many words a side is shown whole: the table of a word-by-word comparison would grow too large. */
const MAX_WORDS = 1500;

const words = (s: string): string[] => s.split(/(\s+)/).filter((w) => w !== '');

/**
 * What changed between two passages, word by word, in reading order: the words both have, the ones that go and the
 * ones that come. Neighbours of one kind are joined, so a changed sentence reads as one stretch.
 */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = words(before);
  const b = words(after);
  const out: DiffPart[] = [];
  const push = (text: string, kind: DiffPart['kind']) => {
    const last = out.at(-1);
    if (last?.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) {
    if (before) push(before, 'gone');
    if (after) push(after, 'new');
    return out;
  }
  // The longest run of words both keep, from the end, so the walk below goes forward.
  const w = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      lcs[i * w + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push(a[i], 'same');
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
      push(a[i], 'gone');
      i += 1;
    } else {
      push(b[j], 'new');
      j += 1;
    }
  }
  for (; i < a.length; i += 1) push(a[i], 'gone');
  for (; j < b.length; j += 1) push(b[j], 'new');
  return out;
}
