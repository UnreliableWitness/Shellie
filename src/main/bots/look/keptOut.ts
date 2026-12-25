import type { WorkTurn } from '../../sessions/workDigest';

/** The head of the part of the builder's prompt with what was seen in the log. */
export const SEEN_HEAD = '## What the log of the running app shows';
// The text in it is in a fence, which it cannot close itself (`block` in `buildPrompts.ts`).
const PART = new RegExp(
  `${SEEN_HEAD}[\\s\\S]*?(?:\`{4}text\\n[\\s\\S]*?(?:\\n\`{4}|$)|$)`,
  'g',
);

/** The turns of a builder without that part: what a log says is nothing for the brain to learn from. */
export const withoutSeen = (turns: WorkTurn[]): WorkTurn[] =>
  turns.map((t) =>
    t.text.includes(SEEN_HEAD) ? { ...t, text: t.text.replace(PART, '') } : t,
  );

/** So many words in a row that are the same were copied, not said again. */
const COPIED = 8;
const wordsOf = (text: string) =>
  [...text.matchAll(/[\p{L}\p{N}_]+/gu)].map((m) => ({
    word: m[0].toLowerCase(),
    from: m.index,
    to: m.index + m[0].length,
  }));

/** A text that leaves this computer, without the parts that were copied out of what was seen in the log. */
export function withoutCopied(
  text: string,
  seen: string | null | undefined,
): string {
  if (!seen) return text;
  const key = (ws: { word: string }[], i: number) =>
    ws
      .slice(i, i + COPIED)
      .map((w) => w.word)
      .join(' ');
  const theirs = wordsOf(seen);
  const runs = new Set<string>();
  for (let i = 0; i + COPIED <= theirs.length; i++) runs.add(key(theirs, i));
  const mine = wordsOf(text);
  let out = '';
  let at = 0;
  for (let i = 0; i + COPIED <= mine.length;) {
    if (!runs.has(key(mine, i))) {
      i++;
      continue;
    }
    let last = i + COPIED - 1;
    while (last + 1 < mine.length && runs.has(key(mine, last + 2 - COPIED)))
      last++;
    out += `${text.slice(at, mine[i].from)}…`;
    at = mine[last].to;
    i = last + 1;
  }
  return out + text.slice(at);
}
