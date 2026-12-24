import type { BotPrVersion } from '../../shared/botTracker';

/**
 * Whether a push came after one of the times something was asked on a pull request. The versions are read only when
 * something was asked; when that read fails, so does this: the caller asks again later rather than take a guess.
 */
export async function pushedAfter(
  askedAt: string[],
  versions: () => Promise<BotPrVersion[]>,
): Promise<boolean> {
  const times = askedAt.map((t) => Date.parse(t)).filter((t) => !isNaN(t));
  if (times.length === 0) return false;
  const first = times.reduce((a, b) => Math.min(a, b));
  return (await versions()).some((v) => Date.parse(v.createdAt) > first);
}
