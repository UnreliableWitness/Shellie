/** What a figure of tokens says, to the nearest hundred (to the nearest thousand over ten thousand). */
export const aboutTokens = (tokens: number): string => {
  const step = tokens >= 10_000 ? 1000 : 100;
  return `About ${Math.max(step, Math.round(tokens / step) * step).toLocaleString('en-US')} tokens`;
};

const SHARES: [number, string][] = [
  [1 / 10, 'a tenth'],
  [1 / 5, 'a fifth'],
  [1 / 4, 'a quarter'],
  [1 / 3, 'a third'],
  [1 / 2, 'half'],
];

/** How much of the day's limit a figure of tokens is, in plain words. */
export function shareOfLimit(tokens: number, cap: number): string {
  const r = tokens / cap;
  if (r > 1) return "more than today's limit";
  if (r < 0.07) return "a small part of today's limit";
  if (r > 0.75) return "most of today's limit";
  const [, words] = SHARES.reduce((best, s) =>
    Math.abs(s[0] - r) < Math.abs(best[0] - r) ? s : best,
  );
  return `${words} of today's limit`;
}
