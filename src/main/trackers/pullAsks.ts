import type { PullAskedFor } from './Tracker';

/** Who pushed to a repository this recently may still do so, where that cannot be asked. */
export const PUSHED_WITHIN_MS = 90 * 24 * 60 * 60_000;

/**
 * Those of `people` who may push, each asked once. A read that fails fails this one too: the caller looks again later,
 * rather than take somebody's words for nothing.
 */
export async function whoMayPush(
  people: string[],
  may: (id: string) => Promise<boolean>,
): Promise<Set<string>> {
  const all = [...new Set(people)].filter(Boolean);
  const answers = await Promise.all(all.map(may));
  return new Set(all.filter((_, i) => answers[i]));
}

type Said = { id: string; at: string; text: string; byBot: boolean };

/** What people ask in these threads, oldest first, each with what was said before it. `said`: only who may push. */
export function askedIn(
  threads: (Pick<PullAskedFor, 'thread' | 'file' | 'line'> & {
    said: Said[];
  })[],
): PullAskedFor[] {
  return threads
    .flatMap(({ said, ...at }) => {
      const worded = said
        .map((s) => ({ ...s, text: s.text.trim() }))
        .filter((s) => s.text)
        .sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
      return worded.flatMap((s, i) =>
        s.byBot
          ? []
          : [
              {
                id: s.id,
                at: s.at,
                text: s.text,
                ...at,
                earlier: worded.slice(0, i).map((e) => e.text),
              },
            ],
      );
    })
    .sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
}
