import { parse } from 'yaml';
import { splitFrontmatter } from '../pages';

const KEY = 'livesInRepository';
// As `splitFrontmatter` reads a page: a page that starts with a byte order mark has no front matter, so it is never
// changed here (its bytes stay as they are).
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const KEY_LINE = new RegExp(`^${KEY}\\s*:`);

/** A relation target as `browse.ts` reads it: trimmed, no #anchor, no leading ./ . */
const target = (raw: string) =>
  raw.trim().replace(/#.*$/, '').trim().replace(/^\.\//, '');

/** A value as plain YAML in a flow list, quoted only when it would not read back the same. */
const scalar = (v: string) =>
  /^[\w./-]+$/.test(v) && !/^(?:-|\.)$/.test(v) ? v : JSON.stringify(v);

/**
 * The front matter's lines, its end of line, and where the key's lines are (start, count), or null when unreadable.
 * `data`: the front matter as `splitFrontmatter` read it already (null: unreadable), so it is not parsed again.
 */
function locate(
  text: string,
  data?: Record<string, unknown> | null,
): {
  m: RegExpExecArray;
  lines: string[];
  eol: string;
  at: number;
  count: number;
  values: string[];
} | null {
  const m = FRONTMATTER.exec(text);
  if (!m) return null;
  // A block with nothing in it is readable: the key can be added to it again.
  if (
    m[1].trim() !== '' &&
    (data === undefined ? splitFrontmatter(text).data : data) === null
  )
    return null;
  const eol = text.startsWith('---\r\n') ? '\r\n' : '\n';
  const lines = m[1].split(/\r?\n/);
  const at = lines.findIndex((l) => KEY_LINE.test(l));
  if (at < 0) return { m, lines, eol, at, count: 0, values: [] };
  let count = 1;
  // The lines that belong to the key: indented ones and a list at column 0.
  while (
    at + count < lines.length &&
    /^(?:\s+\S|-(?:\s|$))/.test(lines[at + count])
  )
    count++;
  let value: unknown;
  try {
    value = (
      parse(lines.slice(at, at + count).join('\n')) as Record<string, unknown>
    )[KEY];
  } catch {
    return null;
  }
  if (value === null || value === undefined)
    return { m, lines, eol, at, count, values: [] };
  const list = Array.isArray(value) ? value : [value];
  if (!list.every((v) => typeof v === 'string')) return null;
  return { m, lines, eol, at, count, values: list as string[] };
}

/** The text with the key's lines replaced by `values` (the key dropped when none are left). */
function rebuild(
  text: string,
  s: NonNullable<ReturnType<typeof locate>>,
  values: string[],
): string {
  const lines = [...s.lines];
  const line = values.length
    ? [`${KEY}: [${values.map(scalar).join(', ')}]`]
    : [];
  if (s.at < 0) lines.push(...line);
  else lines.splice(s.at, s.count, ...line);
  const open = s.eol === '\r\n' ? 5 : 4;
  return (
    text.slice(0, open) + lines.join(s.eol) + text.slice(open + s.m[1].length)
  );
}

/**
 * Whether Shellie can write `livesInRepository` into the page (`addRepositories` would not give null), from the front
 * matter `parsePage` read already (`WikiPage.data`).
 */
export const canNoteRepositories = (
  text: string,
  data: Record<string, unknown> | null,
): boolean => locate(text, data) !== null;

/**
 * The page with `repos` added to `livesInRepository`, only that key's lines changed (a string or a block list becomes
 * one flow list that keeps what was there). Null when the page has no readable front matter.
 */
export function addRepositories(text: string, repos: string[]): string | null {
  const s = locate(text);
  if (!s) return null;
  const have = new Set(s.values.map(target));
  const add: string[] = [];
  for (const r of repos) {
    if (have.has(target(r))) continue;
    have.add(target(r));
    add.push(r);
  }
  if (!add.length) return text;
  return rebuild(text, s, [...s.values, ...add]);
}

/**
 * The page without `repo` in `livesInRepository`; the key goes when it was the last. Null when the page has no
 * readable front matter; the text as it was when the value is not there.
 */
export function removeRepository(text: string, repo: string): string | null {
  const s = locate(text);
  if (!s) return null;
  const left = s.values.filter((v) => target(v) !== target(repo));
  if (left.length === s.values.length) return text;
  return rebuild(text, s, left);
}
