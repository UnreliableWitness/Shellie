import type { BotPrVersion } from '../../shared/botTracker';

/**
 * Those of `asked`, things asked on a pull request at a time, that a push came after. The versions are read only when
 * something was asked; when that read fails, so does this: the caller asks again later rather than take a guess.
 */
export async function followedByPush<T extends { at: string }>(
  asked: T[],
  versions: () => Promise<BotPrVersion[]>,
): Promise<T[]> {
  return (await withPush(asked, versions)).map((a) => a.asked);
}

/** Those of `asked` that a push came after, each with the time of the first one. */
async function withPush<T extends { at: string }>(
  asked: T[],
  versions: () => Promise<BotPrVersion[]>,
): Promise<{ asked: T; push: number }[]> {
  if (asked.every((a) => isNaN(Date.parse(a.at)))) return [];
  const pushed = (await versions())
    .map((v) => Date.parse(v.createdAt))
    .sort((a, b) => a - b);
  return asked.flatMap((a) => {
    const push = pushed.find((t) => t > Date.parse(a.at));
    return push === undefined ? [] : [{ asked: a, push }];
  });
}

/** How many times a change was asked and then pushed: all that was asked before the same push is one round. */
export async function askedRounds(
  asked: { at: string }[],
  versions: () => Promise<BotPrVersion[]>,
): Promise<number> {
  return new Set((await withPush(asked, versions)).map((a) => a.push)).size;
}

/**
 * For a failed read of the rounds. When a request for changes `stands`, how the pull request ended is certain without
 * them, so they are null, not known; else the caller asks again later.
 */
export const unlessStands =
  (stands: boolean) =>
  (e: unknown): null => {
    if (stands) return null;
    throw e;
  };

/**
 * The most comments given with their text, of a pull request and of all a work's pull requests together, and the most of
 * each.
 */
export const COMMENTS_MAX = 30;
export const TEXT_MAX = 1000;

/**
 * The comments as `PullsPart.reviewed` gives them: of `said`, those with words that led to a change, which of a
 * merged pull request are the ones a push followed or that still `stands` at the merge, and of one closed without
 * merging all of them. Oldest first.
 * The text is private: never log it.
 */
export async function reviewedOf(
  said: { at: string; text: string; file: string | null; stands?: boolean }[],
  merged: boolean,
  versions: () => Promise<BotPrVersion[]>,
): Promise<{ text: string; file: string | null }[]> {
  const worded = said
    .map((c) => ({ ...c, text: c.text.trim() }))
    .filter((c) => c.text);
  let led = worded;
  if (merged) {
    const pushed = new Set(
      await followedByPush(
        worded.filter((c) => !c.stands),
        versions,
      ),
    );
    led = worded.filter((c) => c.stands || pushed.has(c));
  }
  return led
    .sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))
    .slice(0, COMMENTS_MAX)
    .map((c) => ({ text: c.text.slice(0, TEXT_MAX), file: c.file }));
}
