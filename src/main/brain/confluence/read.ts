/**
 * Reads a Confluence space, or one page and everything under it, into what `writeWikiCopy` writes. All or nothing: a
 * page missing from the result is removed from the brain's copy, so anything that cannot be known for sure throws.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ConfluenceWiki } from '../../../shared/brain';
import { plural } from '../../../shared/text';
import { mapLimit, tick } from '../../async';
import { renameWithRetry } from '../../fsRetry';
import { VIEWABLE, imageExt } from '../convert/types';
import { absPath } from '../paths';
import { parseSourceFrontmatter } from '../sourceFile';
import {
  copyNames,
  PAGE_READS,
  picturePath,
  safeSegment,
  walk,
  type WikiPage,
  type WikiRead,
} from '../wikiCopy';
import {
  ConfluenceError,
  type Attachment,
  type ConfluenceClient,
  type Container,
  type Page,
  type ParentType,
} from './ConfluenceClient';
import { attachmentsIn, parseStorage, storageToMarkdown } from './convert';

/** Many copied pages can no longer be found: deleted for good, or the sign-in lost access. The person decides. */
export class PagesLostError extends Error {
  constructor(readonly lost: number) {
    super(`${plural(lost, 'page')} can no longer be seen with this sign-in`);
    this.name = 'PagesLostError';
  }
}

const REQUESTS = 8;
const DOWNLOADS = 3;
/** Losing more than this many pages, and more than this part of the copy, at once is worth a question. */
const LOST_PAGES = 10;
const LOST_PART = 1 / 5;
/** Characters of a title that go into a file name: deep pages must stay within Windows' path length. */
const NAME_LENGTH = 80;
/** Names Windows keeps for devices, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A page, or something that is not one but holds pages, such as a folder. */
type Item = Container & { type: ParentType; page: Page | null };

export async function readConfluence(opts: {
  client: ConfluenceClient;
  choice: ConfluenceWiki;
  /** `sources/wiki` of the brain, for the ids of the pages copied last time. */
  copyDir: string;
  /** Where downloaded pictures are kept, outside git. */
  pictureCache: string;
  /** The person said this many lost pages may go; more is a new question. */
  acceptLost?: number;
}): Promise<WikiRead> {
  const { client, choice } = opts;
  const pages = await listPages(client, choice);
  const before = await copiedIds(opts.copyDir, choice.siteUrl);
  if (pages.length === 0 && before.length > 0)
    throw new Error(
      'Confluence lists no pages for this space; the copied pages are left as they are',
    );
  if (choice.rootPageId && !pages.some((p) => p.id === choice.rootPageId))
    throw new Error('The chosen page is no longer in Confluence');

  const items = await withParents(client, pages);
  // First: it can stop the refresh, and asks far less than a restriction check of every page.
  await checkMissing(client, choice, before, items, opts.acceptLost ?? 0);
  const { kept, leftOut } = await choosePages(client, choice, items);

  const paths = pagePaths(kept, items, choice);
  return convertPages({ ...opts, pages, kept, leftOut, paths });
}

async function listPages(
  client: ConfluenceClient,
  choice: ConfluenceWiki,
): Promise<Page[]> {
  try {
    return await client.pages(choice.spaceId);
  } catch (e) {
    if (e instanceof ConfluenceError && e.kind === 'not-found')
      throw new Error(
        'The chosen space can no longer be seen with this sign-in',
      );
    throw e;
  }
}

/** The ids of this site's pages in the brain's copy. */
async function copiedIds(copyDir: string, siteUrl: string): Promise<string[]> {
  const ids = await mapLimit(await walk(copyDir), PAGE_READS, async (rel) => {
    const text = await fs.readFile(absPath(copyDir, rel), 'utf8');
    const url = parseSourceFrontmatter(text)?.source_url ?? '';
    return url.startsWith(`${siteUrl}/wiki/`)
      ? /\/pages\/(\d+)/.exec(url)?.[1]
      : undefined;
  });
  return ids.filter((id) => id !== undefined);
}

/** The listed pages with every parent above them that can be looked up. */
async function withParents(
  client: ConfluenceClient,
  pages: Page[],
): Promise<Map<string, Item>> {
  const items = new Map<string, Item>(
    pages.map((page) => [page.id, { ...page, type: 'page', page }]),
  );
  const asked = new Set<string>();
  for (;;) {
    const unknown = new Map<string, Exclude<ParentType, 'other'>>();
    for (const { parentId, parentType } of items.values()) {
      if (!parentId || items.has(parentId) || asked.has(parentId)) continue;
      if (parentType && parentType !== 'other')
        unknown.set(parentId, parentType);
    }
    if (unknown.size === 0) return items;
    const found = await mapLimit(
      [...unknown],
      REQUESTS,
      async ([id, type]): Promise<Item | null> => {
        asked.add(id);
        try {
          const c = await client.container(type, id);
          return { ...c, id, type, page: null };
        } catch (e) {
          if (e instanceof ConfluenceError && e.kind === 'not-found')
            return null;
          throw e;
        }
      },
    );
    for (const item of found) if (item) items.set(item.id, item);
  }
}

/** An item and what is above it, nearest first; `whole` is false when a parent cannot be seen. */
function lineage(
  id: string,
  items: Map<string, Item>,
): { line: Item[]; whole: boolean } {
  const line: Item[] = [];
  const seen = new Set<string>();
  for (let at: string | null = id; at;) {
    const item = items.get(at);
    if (!item || seen.has(at)) return { line, whole: false };
    seen.add(at);
    line.push(item);
    at = item.parentId;
  }
  return { line, whole: true };
}

/** The pages in the chosen part that everybody in the space may view, and how many others it has. */
async function choosePages(
  client: ConfluenceClient,
  { rootPageId }: ConfluenceWiki,
  items: Map<string, Item>,
): Promise<{ kept: Page[]; leftOut: number }> {
  const chosen: { page: Page; line: Item[]; whole: boolean }[] = [];
  const toCheck = new Map<string, Item>();
  for (const { id, page } of items.values()) {
    if (!page) continue;
    const { line, whole } = lineage(id, items);
    if (rootPageId && !line.some((i) => i.id === rootPageId)) continue;
    chosen.push({ page, line, whole });
    for (const i of line) toCheck.set(i.id, i);
  }
  const closed = new Set<string>();
  await mapLimit([...toCheck.values()], REQUESTS, async ({ type, id }) => {
    if (await client.restricted(type, id)) closed.add(id);
  });
  const open = chosen.filter(
    ({ line, whole }) => whole && !line.some((i) => closed.has(i.id)),
  );
  if (rootPageId && !open.some(({ page }) => page.id === rootPageId))
    throw new Error(
      'The chosen page, or a page above it, is restricted in Confluence, so it cannot be copied',
    );
  return {
    kept: open.map(({ page }) => page),
    leftOut: chosen.length - open.length,
  };
}

/**
 * Looks up every copied page that is not listed any more. Throws when one is still there, as the list was then not
 * whole, or when so many cannot be found that the sign-in may have lost access.
 */
async function checkMissing(
  client: ConfluenceClient,
  { spaceId }: ConfluenceWiki,
  before: string[],
  items: Map<string, Item>,
  accept: number,
): Promise<void> {
  const missing = before.filter((id) => !items.has(id));
  const states = await mapLimit(missing, REQUESTS, (id) =>
    client.pageState(id),
  );
  if (states.some((s) => s?.status === 'current' && s.spaceId === spaceId))
    throw new Error(
      'Confluence listed only part of the space; the copied pages are left as they are',
    );
  const lost = states.filter((s) => s === null).length;
  if (lost > accept && lost > LOST_PAGES && lost > before.length * LOST_PART)
    throw new PagesLostError(lost);
}

/** A path as a link writes it: `#` would start a fragment, and `%` an escape. */
const inLink = (to: string): string =>
  to.replaceAll('%', '%25').replaceAll('#', '%23');

/** A title as one file or folder name. */
const nameOf = (title: string): string =>
  safeSegment(
    [...safeSegment(title)].slice(0, NAME_LENGTH).join('').replace(/^\./, '_'),
  );

/** Whether a title needs its page's id next to it, whatever its neighbours are called. */
const needsId = (title: string): boolean =>
  [...title].length > NAME_LENGTH ||
  RESERVED.test(title) ||
  /\.md$/i.test(title);

/** The path of each kept page's file in the copy. Alike names in one folder all get their id. */
function pagePaths(
  kept: Page[],
  items: Map<string, Item>,
  { rootPageId }: ConfluenceWiki,
): Map<string, string[]> {
  const lines = new Map<string, Item[]>();
  /** Folder, then name in small letters, then the ids that want it. */
  const wanted = new Map<string, Set<string>>();
  const keyOf = (i: Item, isTop: boolean) =>
    `${isTop ? '' : i.parentId}/${nameOf(i.title).normalize('NFC').toLowerCase()}`;
  const isTop = (i: Item) => i.id === rootPageId || !i.parentId;
  for (const { id } of kept) {
    const { line } = lineage(id, items);
    const top = line.findIndex(isTop);
    const down = line.slice(0, top + 1).reverse();
    lines.set(id, down);
    for (const i of down) {
      const key = keyOf(i, isTop(i));
      wanted.set(key, (wanted.get(key) ?? new Set()).add(i.id));
    }
  }
  const segment = (i: Item) =>
    needsId(i.title) || wanted.get(keyOf(i, isTop(i)))!.size > 1
      ? `${nameOf(i.title)} (${i.id})`
      : nameOf(i.title);
  // Here already, and not only when they are written: the links between pages are made of these.
  const files = copyNames(
    [...lines.values()].map((down) => `${down.map(segment).join('/')}.md`),
  );
  return new Map([...lines.keys()].map((id, i) => [id, files[i]!.split('/')]));
}

/** A file name for each attachment, different on every computer; it starts with the page's id. */
function pictureNames(
  pageId: string,
  attachments: Attachment[],
): Map<string, string> {
  const used = new Set<string>();
  const names = new Map<string, string>();
  for (const a of attachments) {
    const ext = path.extname(a.title);
    const base = nameOf(path.basename(a.title, ext));
    let name = `${pageId}-${base}${safeSegment(ext)}`;
    if (used.has(name.toLowerCase()))
      name = `${pageId}-${base}-${a.id}${safeSegment(ext)}`;
    used.add(name.toLowerCase());
    names.set(a.title, name);
  }
  return names;
}

async function convertPages({
  client,
  choice,
  pictureCache,
  pages,
  kept,
  leftOut,
  paths,
}: {
  client: ConfluenceClient;
  choice: ConfluenceWiki;
  pictureCache: string;
  pages: Page[];
  kept: Page[];
  leftOut: number;
  paths: Map<string, string[]>;
}): Promise<WikiRead> {
  const { siteUrl, spaceKey } = choice;
  const urlOf = (id: string) =>
    `${siteUrl}/wiki/spaces/${encodeURIComponent(spaceKey)}/pages/${id}`;
  const idOf = new Map(pages.map((p) => [p.title, p.id]));
  const linkFrom =
    (from: string[]) =>
    (title: string, space: string | null): string => {
      const here = space === null || space === spaceKey;
      const id = here ? idOf.get(title) : undefined;
      if (!id)
        return `${siteUrl}/wiki/display/${encodeURIComponent(space ?? spaceKey)}/${encodeURIComponent(title)}`;
      const to = paths.get(id);
      return to
        ? inLink(path.posix.relative(from.slice(0, -1).join('/'), to.join('/')))
        : urlOf(id);
    };

  const warnings: string[] = [];
  const wanted = new Set<string>();
  const unviewable = new Set<string>();
  const downloads = new Map<string, Attachment>();
  const converted = await mapLimit(kept, REQUESTS, async (page) => {
    // Converting takes the main thread: let the app do something between two pages.
    await tick();
    const unreadable = () => {
      warnings.push(`${page.title} could not be read and is only linked`);
      return `[Open this page in Confluence](${urlOf(page.id)})`;
    };
    let body: ReturnType<typeof parseStorage>;
    let names: string[];
    try {
      body = parseStorage(page.body);
      names = attachmentsIn(body);
    } catch {
      return unreadable();
    }
    const file = paths.get(page.id)!;
    // Outside the try: a request that fails fails the refresh.
    const attached = names.length ? await client.attachments(page.id) : [];
    const byTitle = new Map(attached.map((a) => [a.title, a]));
    const local = pictureNames(page.id, attached);
    const links = new Map<string, string>();
    const pictures = new Map<string, Attachment | undefined>();
    const others: string[] = [];
    for (const name of names) {
      if (!VIEWABLE.has(imageExt(name))) {
        others.push(name);
        continue;
      }
      // One that is not attached (any more) has no file: the writer then says it is missing.
      const copy = local.get(name) ?? `${page.id}-${nameOf(name)}`;
      const attachment = byTitle.get(name);
      pictures.set(copy, attachment);
      if (attachment)
        links.set(name, inLink(picturePath(copy, file.length - 1)));
    }
    let text: string;
    try {
      text = storageToMarkdown(body, {
        pageUrl: urlOf(page.id),
        linkTo: linkFrom(file),
        attachment: (name) =>
          links.get(name) ??
          `${siteUrl}/wiki/download/attachments/${page.id}/${encodeURIComponent(name)}`,
      });
    } catch {
      return unreadable();
    }
    for (const name of others) unviewable.add(name);
    for (const [copy, attachment] of pictures) {
      wanted.add(copy);
      if (attachment) downloads.set(copy, attachment);
    }
    return text;
  });
  return {
    pages: kept.map((page, i): WikiPage => ({
      path: paths.get(page.id)!,
      title: page.title,
      label: page.title,
      sourceUrl: urlOf(page.id),
      text: `${converted[i]}\n`,
    })),
    wanted,
    unviewable,
    picture: await fetchPictures(client, pictureCache, downloads),
    warnings: warnings.sort(),
    leftOut,
  };
}

/** Downloads what the cache does not have yet and drops what no page shows any more. */
async function fetchPictures(
  client: ConfluenceClient,
  cache: string,
  downloads: Map<string, Attachment>,
): Promise<WikiRead['picture']> {
  const fileOf = (a: Attachment) => `${encodeURIComponent(a.id)}-v${a.version}`;
  const present = new Set(await fs.readdir(cache).catch((): string[] => []));
  const needed = new Map(
    [...downloads.values()].map((a) => [fileOf(a), a] as const),
  );
  await fs.mkdir(cache, { recursive: true });
  await mapLimit(
    [...needed].filter(([file]) => !present.has(file)),
    DOWNLOADS,
    async ([file, attachment]) => {
      let data: Buffer;
      try {
        data = await client.download(attachment);
      } catch {
        // The page is still worth having; the writer says the picture is missing.
        return;
      }
      const target = path.join(cache, file);
      await fs.writeFile(`${target}.tmp`, data);
      await renameWithRetry(`${target}.tmp`, target);
    },
  );
  for (const file of present)
    if (!needed.has(file)) await fs.rm(path.join(cache, file), { force: true });
  return async (name) => {
    const a = downloads.get(name);
    return a
      ? fs.readFile(path.join(cache, fileOf(a))).catch(() => null)
      : null;
  };
}
