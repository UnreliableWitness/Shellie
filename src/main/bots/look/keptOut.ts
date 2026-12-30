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

const runAt = (ws: { word: string }[], i: number) =>
  ws
    .slice(i, i + COPIED)
    .map((w) => w.word)
    .join(' ');

/** Every run of `COPIED` words of a text: what `cutOut` finds copied parts by. */
export function runsOf(text: string): string[] {
  const words = wordsOf(text);
  const out: string[] = [];
  for (let i = 0; i + COPIED <= words.length; i++) out.push(runAt(words, i));
  return out;
}

/** The text without the parts whose words are among `runs`. */
export function cutOut(text: string, runs: ReadonlySet<string>): string {
  const mine = wordsOf(text);
  let out = '';
  let at = 0;
  for (let i = 0; i + COPIED <= mine.length;) {
    if (!runs.has(runAt(mine, i))) {
      i++;
      continue;
    }
    let last = i + COPIED - 1;
    while (last + 1 < mine.length && runs.has(runAt(mine, last + 2 - COPIED)))
      last++;
    out += `${text.slice(at, mine[i].from)}…`;
    at = mine[last].to;
    i = last + 1;
  }
  return out + text.slice(at);
}

/** A text that leaves this computer, without the parts that were copied out of what was seen in the log. */
export const withoutCopied = (
  text: string,
  seen: string | null | undefined,
): string => (seen ? cutOut(text, new Set(runsOf(seen))) : text);
