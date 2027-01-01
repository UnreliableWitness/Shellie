import fsp from 'node:fs/promises';
import path from 'node:path';
import { WIKI_LIMITS } from '../../../shared/botWiki';
import { copyNames } from '../../brain/wikiCopy';
import type { BotWikiPage } from '../../../shared/botTracker';

/** A page as the run read it: what a change is checked against, and the ETag its save names. */
type WikiRead = Pick<BotWikiPage, 'content' | 'etag'>;

/** What of the wiki is in a run's folder. */
export type WikiFolder = {
  /** The pages laid down, by their path in the wiki. */
  pages: Map<string, WikiRead>;
  /** Every page path of the wiki, also of the pages that were not laid down. */
  paths: string[];
  notes: string[];
};

/** A page's file under `wiki/`: its path with what a file name cannot hold taken out. */
const wikiFile = (pagePath: string): string =>
  `${pagePath
    .split('/')
    .filter((p) => p !== '')
    // oxlint-disable-next-line no-control-regex -- a file name cannot hold control characters: taking them out is the point
    .map((p) => p.replace(/[\\:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_'))
    .join('/')}.md`;

/**
 * Lays the wiki down for the agent:
 *
 *   <work>/wiki.md        every page of the wiki by its path, and the file its text is in
 *   <work>/wiki/**.md     the pages' texts, a file each
 *
 * One request for the tree and one per page: a page's text is handed out only page by page. A wiki with
 * more pages than a bot reads keeps its first ones (the wiki's own order), and the list names them all.
 */
export async function placeWiki(
  d: {
    paths: () => Promise<string[]>;
    page: (path: string) => Promise<BotWikiPage | null>;
  },
  o: { work: string; wikiName: string; signal?: AbortSignal },
): Promise<WikiFolder> {
  const dir = path.join(o.work, 'wiki');
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true });
  const paths = await d.paths();
  const read = paths.slice(0, WIKI_LIMITS.pages);
  const pages = new Map<string, WikiRead>();
  const notes: string[] = [];
  const BATCH = 6;
  for (let i = 0; i < read.length; i += BATCH) {
    if (o.signal?.aborted) throw new Error('stopped');
    const got = await Promise.all(
      read.slice(i, i + BATCH).map((p) => d.page(p)),
    );
    for (const page of got)
      if (page)
        pages.set(page.path, { content: page.content, etag: page.etag });
  }
  const rows: string[] = [];
  let cut = 0;
  const files = copyNames(paths.map(wikiFile));
  for (const [i, p] of paths.entries()) {
    const page = pages.get(p);
    if (!page) {
      rows.push(`- \`${p}\` (not laid down)`);
      continue;
    }
    const file = files[i]!;
    const long = page.content.length > WIKI_LIMITS.pageChars;
    if (long) cut += 1;
    await fsp.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fsp.writeFile(
      path.join(dir, file),
      long
        ? `${page.content.slice(0, WIKI_LIMITS.pageChars)}\n[cut here: the page is longer]\n`
        : page.content,
    );
    rows.push(
      `- \`${p}\`: \`wiki/${file}\`${long ? ' (cut: the page is longer)' : ''}`,
    );
  }
  await fsp.writeFile(
    path.join(o.work, 'wiki.md'),
    `# The wiki ${o.wikiName}\n\nEvery page by its path in the wiki, and the file its text is in.\n\n${rows.join('\n') || '(the wiki has no pages yet)'}\n`,
  );
  if (paths.length > read.length)
    notes.push(
      `The wiki has ${paths.length} pages; the first ${read.length} were read`,
    );
  if (cut > 0)
    notes.push(
      `${cut} ${cut === 1 ? 'page was' : 'pages were'} too long to read whole`,
    );
  return { pages, paths, notes };
}
