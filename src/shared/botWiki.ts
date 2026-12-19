/**
 * What a bot that starts on a merged pull request hands back, and what Shellie writes in the project's wiki from
 * it: one change to one page, or one new page. The model's words go in as the page's text; Shellie decides where.
 */
export const WIKI_LIMITS = {
  /** The pages laid down for the agent, and the most of one page's text. */
  pages: 150,
  pageChars: 40_000,
  /** The passage a change takes out, and what a change puts in (a passage, an addition, a new page). */
  find: 6000,
  text: 20_000,
  why: 600,
  /** How far back the merged pull requests to try a bot on go, in days. */
  tryDays: 60,
} as const;

/**
 * The mark a bot leaves on a merged pull request it took: a git ref in the pull request's repository, made once.
 * A status on a completed pull request cannot be taken away again (`tools/ado/wiki-facts-check.mjs`), a ref can.
 */
export const mergedMark = (botId: string, prId: number): string =>
  `refs/shellie/bots/${botId}/pr-${prId}`;
export const mergedMarks = (botId: string): string =>
  `shellie/bots/${botId}/pr-`;
/** The bot and pull request of a `mergedMark`, with or without `refs/`; null for any other name. */
export function parseMergedMark(
  ref: string,
): { botId: string; prId: number } | null {
  const m = /^(?:refs\/)?shellie\/bots\/([a-z][a-z0-9-]*)\/pr-(\d+)$/.exec(ref);
  return m ? { botId: m[1], prId: Number(m[2]) } : null;
}

/** One change to the wiki, as the bot proposed it and Shellie checked it. */
export type WikiChange = {
  /** The page's path in the wiki (`/Setup/Local run`). */
  page: string;
  /** `replace`: a passage for another. `append`: a passage at the page's end. `new`: a page that is not there. */
  kind: 'replace' | 'append' | 'new';
  /** The passage taken out, to the letter; null unless `replace`. */
  find: string | null;
  /** What goes in its place, at the end, or is the new page's text. */
  text: string;
  /** Why, in a sentence or two: what the pull request changed that the page did not say. */
  why: string;
};

/** A run's wiki result as a row carries it: without the passages. */
export type WikiRowResult = Omit<WikiResult, 'change'> & {
  change: Pick<WikiChange, 'page' | 'kind' | 'why'> | null;
};

/** What a run on a merged pull request was about and came to, as the run keeps it. */
export type WikiResult = {
  pr: { id: number; repo: string; url: string };
  wiki: { id: string; name: string };
  /** Null: the bot found nothing in the wiki to change. */
  change: WikiChange | null;
  /** Where the page is in the tracker, once it was saved. */
  url: string | null;
};

const norm = (s: string) => s.replaceAll('\r\n', '\n');

/** How often `find` is in `text`. */
const times = (text: string, find: string): number => {
  let n = 0;
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + 1))
    n += 1;
  return n;
};

/**
 * A page's text with the change made. `content` null: the wiki has no page there. A passage must be on the page
 * exactly once: found twice, Shellie could not know which one was meant.
 */
export function applyWikiChange(
  content: string | null,
  c: Pick<WikiChange, 'kind' | 'find' | 'text'>,
): { ok: true; content: string } | { ok: false; why: string } {
  const text = norm(c.text).trim();
  if (text === '') return { ok: false, why: 'the new text is empty' };
  if (c.kind === 'new')
    return content === null
      ? { ok: true, content: `${text}\n` }
      : { ok: false, why: 'the wiki already has a page there' };
  if (content === null) return { ok: false, why: 'the wiki has no such page' };
  const page = norm(content);
  if (c.kind === 'append')
    return { ok: true, content: `${page.trimEnd()}\n\n${text}\n` };
  const find = norm(c.find ?? '').trim();
  if (find === '') return { ok: false, why: 'it names no passage to replace' };
  const n = times(page, find);
  if (n === 0)
    return { ok: false, why: 'the passage it replaces is not on the page' };
  if (n > 1)
    return {
      ok: false,
      why: 'the passage it replaces is on the page more than once',
    };
  if (find === text) return { ok: false, why: 'it changes nothing' };
  return { ok: true, content: page.replace(find, () => text) };
}

/** A wiki path as Azure DevOps has it: one leading slash, no empty parts, none at the end. */
export const wikiPath = (raw: string): string | null => {
  const parts = raw
    .replaceAll('\\', '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (parts.length === 0 || parts.length > 12) return null;
  // What Azure DevOps does not take in a page's name, and what would climb out of a folder.
  if (
    parts.some(
      (p) => p === '.' || p === '..' || /[#?*<>|":]/.test(p) || p.length > 200,
    )
  )
    return null;
  return `/${parts.join('/')}`;
};

/** What a run came to, in a few words. */
export const wikiSaid = (
  change: Pick<WikiChange, 'kind' | 'page'> | null,
): string =>
  change === null
    ? 'Nothing to change in the wiki'
    : change.kind === 'new'
      ? `A new wiki page: ${change.page}`
      : `A change to the wiki page ${change.page}`;

/** What the page's history says about a save. */
export const wikiSaveComment = (o: {
  bot: string;
  prId: number;
  person: string;
}): string =>
  `${o.bot} (Shellie bot) for pull request ${o.prId}, run on ${o.person}'s computer`;
