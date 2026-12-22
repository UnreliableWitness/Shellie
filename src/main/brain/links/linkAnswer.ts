/**
 * The `link` agent's answer as Shellie keeps it: `{"links":[{page,repository,reason,quote}],"unsure":[{page,
 * repository,reason}]}`, each entry judged on its own. An entry about a page outside the batch, a repository page that
 * is not one of this brain's (the project page included), a quote that is not on the page, or a pair a person removed
 * is dropped; the rest is kept.
 */
import { HIDDEN_CHARS } from '../../../shared/projectRelations';
import { MAX_LINK_TEXT } from '../../../shared/pageLinks';

export type KeptLink = {
  page: string;
  repository: string;
  reason: string;
  quote: string;
};
export type KeptUnsure = { page: string; repository: string; reason: string };
export type LinkAnswer = {
  links: KeptLink[];
  unsure: KeptUnsure[];
  /** Entries left out: counted for telemetry, never named. */
  dropped: number;
};

/** A quote this short could be on any page: it proves nothing. */
export const MIN_QUOTE = 12;
/** At most this many entries of each list are read. */
const MAX_ENTRIES = 200;

const hidden = new RegExp(HIDDEN_CHARS.source, 'gu');
/** One plain line: hidden characters out, whitespace runs one space, cut at `MAX_LINK_TEXT`; '' for a non-string. */
export const plainLine = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .replace(hidden, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_LINK_TEXT)
        .trim()
    : '';
/** Text as a quote is compared: hidden characters and whitespace runs one space, case ignored. */
const folded = (s: string) =>
  s.replace(hidden, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const str = (v: unknown): string | null =>
  typeof v === 'string' ? v.trim() : null;

/**
 * The answer's links and questions that hold. `pages`: the batch's pages with the text below their front matter;
 * `repositories`: this brain's repository pages; `removed`: the pairs a person removed or said no to. Null when the
 * answer is not the form's object at all.
 */
export function linkAnswer(
  raw: unknown,
  batch: {
    pages: ReadonlyMap<string, string>;
    repositories: ReadonlySet<string>;
    removed: Readonly<Record<string, readonly string[]>>;
  },
): LinkAnswer | null {
  const top = obj(raw);
  if (!top) return null;
  if (!Array.isArray(top.links) && !Array.isArray(top.unsure)) return null;
  const texts = new Map<string, string>();
  const textOf = (page: string) => {
    let t = texts.get(page);
    if (t === undefined)
      texts.set(page, (t = folded(batch.pages.get(page) ?? '')));
    return t;
  };
  let dropped = 0;
  const seen = new Set<string>();
  /** The pair when both ends hold and a person never took it out; null otherwise. */
  const pair = (e: Record<string, unknown>) => {
    const page = str(e.page);
    const repository = str(e.repository);
    if (
      !page ||
      !repository ||
      !batch.pages.has(page) ||
      !batch.repositories.has(repository) ||
      page === repository ||
      (batch.removed[page] ?? []).includes(repository)
    )
      return null;
    return { page, repository, key: `${page}\0${repository}` };
  };
  const links: KeptLink[] = [];
  for (const raw of (Array.isArray(top.links) ? top.links : []).slice(
    0,
    MAX_ENTRIES,
  )) {
    const e = obj(raw);
    const p = e && pair(e);
    const reason = e ? plainLine(e.reason) : '';
    const quote = e ? plainLine(e.quote) : '';
    if (
      !p ||
      seen.has(p.key) ||
      !reason ||
      quote.length < MIN_QUOTE ||
      !textOf(p.page).includes(folded(quote))
    ) {
      dropped++;
      continue;
    }
    seen.add(p.key);
    links.push({ page: p.page, repository: p.repository, reason, quote });
  }
  const unsure: KeptUnsure[] = [];
  for (const raw of (Array.isArray(top.unsure) ? top.unsure : []).slice(
    0,
    MAX_ENTRIES,
  )) {
    const e = obj(raw);
    const p = e && pair(e);
    const reason = e ? plainLine(e.reason) : '';
    if (!p || seen.has(p.key) || !reason) {
      dropped++;
      continue;
    }
    seen.add(p.key);
    unsure.push({ page: p.page, repository: p.repository, reason });
  }
  return { links, unsure, dropped };
}
