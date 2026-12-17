import {
  WIKI_LIMITS,
  wikiPath,
  type WikiChange,
} from '../../../shared/botWiki';

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== ''
    ? v.replaceAll('\r\n', '\n').trim()
    : null;

/** Whether an object a model said is a wiki bot's report. */
export const isWikiReport = (r: Record<string, unknown>): boolean =>
  r.nothing === true || 'page' in r;

/**
 * Checks what a wiki bot's agent handed back, as far as it can be without the wiki: a page's path, exactly one of
 * the three kinds of change, and Shellie's limits. Whether it fits the page is `applyWikiChange`'s.
 */
export function checkWikiReport(
  raw: unknown,
):
  | { nothing: true }
  | { nothing: false; change: WikiChange }
  | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  if (r.nothing === true) return { nothing: true };
  const page = typeof r.page === 'string' ? wikiPath(r.page) : null;
  if (!page) return { failed: 'no page of the wiki' };
  const why = text(r.why);
  if (!why) return { failed: 'no reason for the change' };
  const find = text(r.find);
  const replace = text(r.replace);
  const append = text(r.append);
  const content = text(r.content);
  const kinds = [
    find !== null || replace !== null,
    append !== null,
    r.new === true || content !== null,
  ].filter(Boolean).length;
  if (kinds !== 1) return { failed: 'not exactly one change' };
  let change: Pick<WikiChange, 'kind' | 'find' | 'text'>;
  if (append !== null) change = { kind: 'append', find: null, text: append };
  else if (r.new === true || content !== null) {
    if (r.new !== true || content === null)
      return { failed: 'a new page without its text' };
    change = { kind: 'new', find: null, text: content };
  } else {
    if (find === null || replace === null)
      return { failed: 'a passage to replace without what replaces it' };
    if (find.length > WIKI_LIMITS.find)
      return { failed: 'too long a passage to replace' };
    change = { kind: 'replace', find, text: replace };
  }
  if (change.text.length > WIKI_LIMITS.text)
    return { failed: 'too long a text' };
  return {
    nothing: false,
    change: { ...change, page, why: why.slice(0, WIKI_LIMITS.why) },
  };
}
