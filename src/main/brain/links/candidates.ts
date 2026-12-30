/**
 * Connecting pages to the parts: which pages a pass asks about, in which batches, and what it is about to cost. Files
 * only, no git, no model.
 */
import type { PageLinksFile, PageLinksView } from '../../../shared/pageLinks';
import {
  isShelliePage,
  REPOSITORY_PAGE_PATH,
  REPOSITORY_TYPE,
} from '../../../shared/shelliePages';
import { isWayPage } from '../../../shared/ways';
import { pageType } from '../browse';
import { mapAtOnce } from '../fileCache';
import { pageSummaryOrEmpty, pageTitle } from '../indexPage';
import {
  listPageFiles,
  readPageFile,
  type PageFile,
  type WikiPage,
} from '../pages';
import { canNoteRepositories } from './frontMatter';

/** How much of a page's text the agent is given. */
export const MAX_PAGE_CHARS = 6000;
/** What one batch holds at most. */
export const BATCH = { maxChars: 24_000, maxPages: 12 } as const;

/** A repository page as the agent is given it. */
export type LinkRepository = {
  page: string;
  name: string;
  line: string;
  role: string | null;
};
/** A page a pass would ask about: its path, title and how many characters of it the agent reads. */
export type LinkCandidate = { page: string; title: string; chars: number };
/** A wiki page as the pass reads it. */
type LinkPageText = {
  parsed: WikiPage;
  /** The whole file. */
  text: string;
  /** The text below the front matter. */
  body: string;
};
export type LinkPages = {
  repositories: LinkRepository[];
  pages: Map<string, LinkPageText>;
};

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
/** The text below the front matter (the whole text when it has none, or one that does not close). */
const bodyOf = (text: string): string => text.replace(FRONTMATTER, '');

const ROLES = new Set(['work', 'reference', 'sample']);
/** A repository page by its type AND its path, as the front page reads them. */
export const isRepositoryPage = (p: Pick<WikiPage, 'path' | 'type'>) =>
  p.type === REPOSITORY_TYPE && REPOSITORY_PAGE_PATH.test(p.path);

/** The same page as long as its file did not change: Home asks for its links every time the brain changes. */
const linkPages = new WeakMap<PageFile, LinkPageText>();

const linkPageOf = (file: PageFile): LinkPageText => {
  const had = linkPages.get(file);
  if (had) return had;
  const { page, text } = file;
  const made = { parsed: page, text, body: bodyOf(text) };
  linkPages.set(file, made);
  return made;
};

/** Every wiki page with its text, and the repository pages, sorted by path. */
export async function readLinkPages(dir: string): Promise<LinkPages> {
  const files = await listPageFiles(dir);
  const read = await mapAtOnce(files, (rel) => {
    return readPageFile(dir, rel)
      .then(linkPageOf)
      .catch(() => null);
  });
  const pages = new Map<string, LinkPageText>();
  for (const p of read
    .filter((x): x is LinkPageText => x !== null)
    .sort((a, b) => (a.parsed.path < b.parsed.path ? -1 : 1)))
    pages.set(p.parsed.path, p);
  const repositories = [...pages.values()]
    .filter((p) => isRepositoryPage(p.parsed))
    .map(({ parsed: p }): LinkRepository => ({
      page: p.path,
      name: pageTitle(p),
      line: pageSummaryOrEmpty(p),
      role: ROLES.has(String(p.data?.role)) ? String(p.data?.role) : null,
    }));
  return { repositories, pages };
}

/** Whether the page's front matter names a repository already (a string or a list, any value). */
const hasRelation = (p: WikiPage): boolean => {
  const v = p.data?.livesInRepository;
  if (typeof v === 'string') return v.trim() !== '';
  return Array.isArray(v) && v.some((x) => typeof x === 'string' && x.trim());
};

/**
 * The pages a pass asks about: not a repository page or the project page, not a way of working, a digest or the
 * glossary, no relation yet, not answered by an earlier pass, not every repository removed or said no to, and front
 * matter Shellie can write the relation into (a page without it would never be answered).
 */
export function candidatesOf(
  read: LinkPages,
  record: Pick<PageLinksFile, 'answered' | 'removed'>,
): LinkCandidate[] {
  const answered = new Set(record.answered);
  const repos = read.repositories.map((r) => r.page);
  const out: LinkCandidate[] = [];
  for (const { parsed: p, text, body } of read.pages.values()) {
    if (isShelliePage(p) || isWayPage(p)) continue;
    const kind = pageType(p.path, p.type);
    if (kind === 'digest' || kind === 'glossary') continue;
    if (hasRelation(p) || answered.has(p.path)) continue;
    const removed = new Set(record.removed[p.path] ?? []);
    if (repos.length && repos.every((r) => removed.has(r))) continue;
    if (!canNoteRepositories(text, p.data)) continue;
    out.push({
      page: p.path,
      title: pageTitle(p),
      chars: Math.min(body.length, MAX_PAGE_CHARS),
    });
  }
  return out;
}

/** The pass's pages: `candidatesOf` the brain as it is now. */
export async function linkCandidates(
  dir: string,
  record: Pick<PageLinksFile, 'answered' | 'removed'>,
): Promise<LinkCandidate[]> {
  return candidatesOf(await readLinkPages(dir), record);
}

/** The pages in batches, in order: a batch ends before it would pass `maxChars` characters or `maxPages` pages. */
export function linkBatches(
  pages: readonly LinkCandidate[],
  o: { maxChars: number; maxPages: number } = BATCH,
): string[][] {
  const out: string[][] = [];
  let batch: string[] = [];
  let chars = 0;
  for (const p of pages) {
    if (
      batch.length &&
      (batch.length >= o.maxPages || chars + p.chars > o.maxChars)
    ) {
      out.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(p.page);
    chars += p.chars;
  }
  if (batch.length) out.push(batch);
  return out;
}

/**
 * About how many tokens the pass takes: 8,000 a batch (the skill and Claude Code's own), the pages' characters ÷ 2.5,
 * and 400 a page (its answer and the JSON around it). Measured on a 38-page sample brain on Haiku (2026-12-22):
 * 57,922 tokens in 4 batches for 20.6k characters.
 */
export function linkEstimate(
  pages: readonly LinkCandidate[],
  batches: readonly string[][],
): { tokens: number } {
  const chars = pages.reduce((n, p) => n + p.chars, 0);
  return {
    tokens: Math.round(
      batches.length * 8000 + chars / 2.5 + pages.length * 400,
    ),
  };
}

/** Pages waiting since the last pass that bring the offer back. */
const WAITING_AGAIN = 10;

/**
 * "Connect your pages to the parts", or null: the first time with one repository page and one page to ask about;
 * after a pass, when a repository page was added since it, or at least 10 pages wait, or it stopped, failed or was
 * taken back with pages of it left. `euros`: the tokens' price.
 */
export function linkOffer(
  read: { repositories: LinkRepository[]; candidates: LinkCandidate[] },
  record: Pick<PageLinksFile, 'passes'>,
  euros: (tokens: number) => number | null,
): PageLinksView['offer'] {
  const { repositories, candidates } = read;
  if (!repositories.length || !candidates.length) return null;
  const last = record.passes.at(-1);
  // A pass that stopped or failed before it was done, or was taken back (Undo): the pages it left or gave back are
  // offered again, however few.
  const left =
    !!last &&
    (last.ended === 'stopped' || last.ended === 'failed' || last.undone) &&
    candidates.some((c) => last.pages.includes(c.page));
  if (last && !left) {
    const before = new Set(last.repositories);
    const added = repositories.some((r) => !before.has(r.page));
    if (!added && candidates.length < WAITING_AGAIN) return null;
  }
  const { tokens } = linkEstimate(candidates, linkBatches(candidates));
  return {
    pages: candidates.length,
    repositories: repositories.length,
    tokens,
    euros: euros(tokens),
  };
}
