import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import {
  componentId,
  type Known,
  type PageEnvironment,
  type PageFlow,
  type PageSystem,
} from '../../shared/systemMap';
import { dayKey } from '../../shared/time';
import { fileCache, mapAtOnce } from './fileCache';
import { absPath } from './paths';

/** A page under wiki/, as Shellie's checks and the index see it. */
export type WikiPage = {
  /** Repo-relative, forward slashes: `wiki/account.md`. */
  path: string;
  hasFrontmatter: boolean;
  title: string | null;
  summary: string | null;
  /** `last_updated` as written (a date or a timestamp), or null. */
  lastUpdated: string | null;
  /** The `sources` entries as written, or null when the field is absent or not a list of strings. */
  sources: string[] | null;
  /** `confidence` as written (high, medium, low expected), or null. */
  confidence: string | null;
  /** `verified` as written (a day a person checked the page), or null. */
  verified: string | null;
  /** Markdown link and image targets in the body, outside fenced code, as written (fragment included). */
  links: string[];
  /** The system map's lines of the header; null when the page has none of them. */
  system: PageSystem | null;
  /** The first `# ` heading of the body, or null. */
  heading: string | null;
  /** The first paragraph line of the body (not a heading, list, table, image or blank), or null. */
  firstLine: string | null;
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const known = (v: unknown): Known =>
  str(v)?.toLowerCase() === 'inferred' ? 'inferred' : 'read';
/** A name as text: a number is a name too (`name: 12`), anything else is not one. */
const text = (v: unknown): string | null =>
  typeof v === 'number' ? String(v) : str(v);

/**
 * The system map's lines of a header (`kind`, `part_of`, `flows`, `environments`, `known`), or null when it has
 * none. Agents write these, so it takes what it can of a loose form and names in `unread` what it could not: it
 * never throws.
 */
export function parseSystem(data: Record<string, unknown>): PageSystem | null {
  const has = (k: string) => data[k] !== undefined && data[k] !== null;
  if (!['kind', 'part_of', 'flows', 'environments'].some(has)) return null;
  const unread = new Set<string>();

  /** `x: value` or `x: { <key>: value, known: inferred }`. */
  const withKnown = (field: string, key: string) => {
    const v = data[field];
    if (!has(field)) return { value: null, known: 'read' as Known };
    if (isRecord(v)) {
      const value = str(v[key]) ?? str(v.value);
      if (!value) unread.add(field);
      return { value, known: known(v.known) };
    }
    const value = str(v);
    if (!value) unread.add(field);
    return { value, known: 'read' as Known };
  };
  const kind = withKnown('kind', 'value');
  const part = withKnown('part_of', 'page');

  const flows: PageFlow[] = [];
  if (has('flows')) {
    const list = data.flows;
    if (!Array.isArray(list)) unread.add('flows');
    else
      for (const f of list) {
        const to = isRecord(f) ? str(f.to) : str(f);
        if (!to) {
          unread.add('flows');
          continue;
        }
        const r = isRecord(f) ? f : {};
        flows.push({
          to: componentId(to),
          what: text(r.what),
          how: text(r.how),
          known: known(r.known),
          sources: stringList(r.sources) ?? [],
        });
      }
  }

  const environments: Record<string, PageEnvironment> = {};
  if (has('environments')) {
    const envs = data.environments;
    if (!isRecord(envs)) unread.add('environments');
    else
      for (const [key, v] of Object.entries(envs)) {
        const name = key.trim().toLowerCase();
        if (!name) continue;
        if (str(v)?.toLowerCase() === 'absent' || v === false)
          environments[name] = { absent: true };
        else if (isRecord(v))
          environments[name] = {
            absent: false,
            name: text(v.name),
            group: text(v.group),
            id: str(v.id),
            declared: text(v.declared),
            known: known(v.known),
          };
        else if (text(v))
          environments[name] = {
            absent: false,
            name: text(v),
            group: null,
            id: null,
            declared: null,
            known: 'read',
          };
        else unread.add('environments');
      }
  }

  return {
    kind: kind.value?.toLowerCase() ?? null,
    kindKnown: kind.known,
    partOf: part.value ? componentId(part.value) : null,
    partOfKnown: part.known,
    known: known(data.known),
    flows,
    environments,
    unread: [...unread],
  };
}

/** The frontmatter block and the body, tolerant: an unparsable block counts as absent. */
export function splitFrontmatter(text: string): {
  data: Record<string, unknown> | null;
  body: string;
} {
  const m = FRONTMATTER.exec(text);
  if (!m) return { data: null, body: text };
  try {
    const data: unknown = parse(m[1]);
    if (data && typeof data === 'object' && !Array.isArray(data))
      return {
        data: data as Record<string, unknown>,
        body: text.slice(m[0].length),
      };
  } catch {
    /* not YAML */
  }
  return { data: null, body: text.slice(m[0].length) };
}

/** A frontmatter field as a string that says something, or null. */
export const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

/**
 * A date or timestamp field as `yyyy-mm-dd…`. The yaml package parses a bare date to a Date at UTC midnight (its
 * UTC day is the day written) and a timestamp to an instant (its local day is the writer's day).
 */
const dateStr = (v: unknown): string | null => {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const bare =
      v.getUTCHours() === 0 &&
      v.getUTCMinutes() === 0 &&
      v.getUTCSeconds() === 0 &&
      v.getUTCMilliseconds() === 0;
    return bare ? v.toISOString().slice(0, 10) : dayKey(v);
  }
  if (typeof v === 'number') return String(v);
  const s = str(v);
  // A timestamp written as a string (the default yaml schema keeps dates as strings): the writer's local day.
  if (s && /^\d{4}-\d{2}-\d{2}[T ]\d/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return dayKey(d);
  }
  return s;
};

const stringList = (v: unknown): string[] | null => {
  if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
  if (!Array.isArray(v)) return null;
  return v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim());
};

/** The lines of a body outside fenced code blocks. */
export function outsideFences(text: string): string[] {
  const out: string[] = [];
  // A block closes only with its own marker: same character, at least as long, nothing after it.
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (m) {
      if (fence === null) {
        fence = m[1];
        continue;
      }
      if (
        m[1][0] === fence[0] &&
        m[1].length >= fence.length &&
        m[2].trim() === ''
      ) {
        fence = null;
        continue;
      }
    }
    if (fence === null) out.push(line);
  }
  return out;
}

const LINK =
  /!?\[[^\]]*\]\(\s*(?:<([^>]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))(?:\s+("[^"]*"|'[^']*'))?\s*\)/g;

/** Link and image targets of markdown text (outside fences), as written. Inline code is left out. */
export function linkTargets(text: string): string[] {
  const out: string[] = [];
  for (const line of outsideFences(text)) {
    const plain = line.replace(/`[^`]*`/g, '');
    for (const m of plain.matchAll(LINK)) {
      const target = (m[1] ?? m[2] ?? '').trim();
      if (target) out.push(target);
    }
  }
  return out;
}

export function parsePage(relPath: string, text: string): WikiPage {
  const { data, body } = splitFrontmatter(text);
  const lines = outsideFences(body);
  const heading =
    lines
      .find((l) => l.startsWith('# '))
      ?.slice(2)
      .trim() ?? null;
  const firstLine =
    lines
      .find(
        (l) =>
          l.trim() !== '' &&
          !/^(#|[-*+] |\d+\. |\||!\[|---|>|<)/.test(l.trim()),
      )
      ?.trim() ?? null;
  return {
    path: relPath,
    hasFrontmatter: data !== null,
    title: str(data?.title),
    summary: str(data?.summary),
    lastUpdated: dateStr(data?.last_updated),
    sources: data ? stringList(data.sources) : null,
    // A number (`confidence: 3`) is kept as text so the check can say it is not high, medium or low.
    confidence:
      typeof data?.confidence === 'number'
        ? String(data.confidence)
        : str(data?.confidence),
    verified: dateStr(data?.verified),
    system: data ? parseSystem(data) : null,
    links: linkTargets(body),
    heading,
    firstLine,
  };
}

/** Each page as last parsed, by its file. */
const parsedPages = fileCache<WikiPage>();

/** Every `wiki/**\/*.md` file, relative to wiki/, in walk order; nothing is read. A missing wiki/ is an empty list. */
export async function listPageFiles(brainDir: string): Promise<string[]> {
  const root = path.join(brainDir, 'wiki');
  const found: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(absPath(root, rel), {
        withFileTypes: true,
      });
    } catch (e) {
      // No wiki folder yet is an empty brain; one that cannot be read is a failure the window shows as such.
      if (rel === '' && (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(next);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md'))
        found.push(next);
    }
  };
  await walk('');
  return found;
}

/** Every `wiki/**\/*.md` page, sorted by path. A missing wiki/ is an empty list. A page that did not change since the last read is not read again. */
export async function readPages(brainDir: string): Promise<WikiPage[]> {
  const root = path.join(brainDir, 'wiki');
  const found = await listPageFiles(brainDir);
  const out = await mapAtOnce(found, async (next) => {
    const page = await parsedPages.read(absPath(root, next), (text) =>
      parsePage(`wiki/${next}`, text),
    );
    // A copy: callers may change what they are given.
    return { ...page, links: [...page.links] };
  });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
