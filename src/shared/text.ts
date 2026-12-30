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

/** The same, cut at the end of a word; in the middle of one only when that word alone is too long. */
export const clipWords = (s: string, max: number): string => {
  if (s.length <= max) return s;
  // One more than fits: a word that ends right there is whole.
  const whole = s.slice(0, max).replace(/\s+\S*$/, '');
  return whole.length < max && whole.trim() !== ''
    ? `${whole}${String.fromCharCode(0x2026)}`
    : clip(s, max);
};

/** `s` on one line: every run of whitespace (line breaks included) one space, trimmed. */
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** An amount in euros with two decimals, such as "€1.50"; rounds half up. */
export const eur = (n: number): string =>
  `${String.fromCharCode(0x20ac)}${(Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2)}`;

/** A name as a file's or folder's: lower case words joined by dashes, without its extension, at most 60 characters. */
export function slugify(name: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const slug = base
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('-');
  return slug.slice(0, 60).replace(/-+$/, '');
}

/** Words as a list in a sentence: `a`, `a and b`, `a, b and c`. */
export const andList = (xs: readonly string[]): string =>
  xs.length < 2
    ? xs.join('')
    : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

/** The same with "or": `a`, `a or b`, `a, b or c`. */
export const orList = (xs: readonly string[]): string =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`;

/** 5000000 as "5 000 000". */
export const spacedNumber = (n: number): string =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** An amount to a millionth: what sums of small costs are kept at. */
export const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Whether two names are the same when upper and lower case do not count. */
export const sameName = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

/** `s` with its first letter upper case. */
export const capital = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

/** `s` for in a regular expression, where it stands for itself. */
export const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
