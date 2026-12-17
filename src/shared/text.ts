/** Small text helpers shared by main and the renderer. */

const english = new Intl.Collator('en').compare;

/**
 * Orders names the same on every computer: by 'en' rules whatever language the computer is set to, then by code
 * unit, so two names the rules call equal (two spellings of "ö") never fall back to the order they were found in.
 * A merge writes files in this order, and every machine must write the same bytes.
 */
export const compareNames = (a: string, b: string): number =>
  english(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** "1 file", "2 files"; pass `many` for an irregular plural. */
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

/** `s` cut to at most `max` characters, ending in "…" when it was longer. */
export const clip = (s: string, max: number): string =>
  s.length <= max
    ? s
    : `${s.slice(0, max - 1).trimEnd()}${String.fromCharCode(0x2026)}`;

/** `s` on one line: every run of whitespace (line breaks included) one space, trimmed. */
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** An amount in euros with two decimals, such as "€1.50"; rounds half up. */
export const eur = (n: number): string =>
  `${String.fromCharCode(0x20ac)}${(Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2)}`;
