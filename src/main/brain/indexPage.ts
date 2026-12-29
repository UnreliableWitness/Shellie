import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  environmentSlug,
} from '../../shared/brainAzure';
import {
  isShelliePageType,
  SHELLIE_PAGE_TYPES,
  type ShelliePageType,
} from '../../shared/brain';
import { SERVICE_TYPE, SYSTEM_TYPE } from '../../shared/shelliePages';
import { clip, compareNames, plural } from '../../shared/text';
import { isWayPage } from '../../shared/ways';
import { writeAtomic } from '../fsRetry';
import { readAzureConfig } from './azure/config';
import { parseOverview } from './azure/render';
import { readPages, type WikiPage } from './pages';

const SUMMARY_LENGTH = 160;
/** Top-level pages in this order of file-name prefix; the rest after, by name. */
const TYPE_ORDER = [
  'subject-',
  'account',
  'scope-',
  'component-',
  'glossary',
  'decision-',
  'meeting-',
];
/** Dated names (`decision-2026-11-04-…`, `2026-w45`) list newest first within their prefix. */
const DATED = /^(?:[a-z]+-)?\d{4}-/;
const datePrefix = (name: string) => name.replace(/\d{4}-.*$/, '');

/**
 * One line of plain text: links and images reduced to their text (a page-relative link would be broken at the
 * root), brackets and backslashes dropped so the line cannot break the index's own link.
 */
export const oneLine = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/[[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export function pageTitle(p: WikiPage): string {
  return (
    oneLine(p.title ?? p.heading ?? '') || path.posix.basename(p.path, '.md')
  );
}

/** A page's summary (or first line) as one line, cut; '' when it has none. The Brain tab and an agent's brief use it. */
export function pageSummaryOrEmpty(p: WikiPage): string {
  const s = oneLine(p.summary ?? p.firstLine ?? '');
  return s ? clip(s, SUMMARY_LENGTH) : '';
}

export function pageSummary(p: WikiPage): string {
  return pageSummaryOrEmpty(p) || '(no summary)';
}

/** The page path as a link destination: `#`, `?`, `%`, `<` and `>` encoded, angle brackets around spaces or parens. */
export function linkPath(p: string): string {
  const enc = p.replace(/[%#?<>]/g, (c) => encodeURIComponent(c));
  return /[\s()]/.test(enc) ? `<${enc}>` : enc;
}

const rank = (name: string) => {
  const i = TYPE_ORDER.findIndex((t) => name.startsWith(t));
  return i < 0 ? TYPE_ORDER.length : i;
};

/** How pages of one folder are listed: by type prefix, dated names newest first, then by name. */
export function pageOrder(a: WikiPage, b: WikiPage): number {
  const an = path.posix.basename(a.path);
  const bn = path.posix.basename(b.path);
  const r = rank(an) - rank(bn);
  if (r !== 0) return r;
  if (DATED.test(an) && DATED.test(bn) && datePrefix(an) === datePrefix(bn))
    return compareNames(bn, an);
  return compareNames(an, bn);
}

const line = (p: WikiPage) =>
  `- [${pageTitle(p)}](${linkPath(p.path)}): ${pageSummary(p)}`;

/** Where an old index's own listing starts: a list item, a heading, a table row, or any line linking into wiki/. */
const LISTING = /^\s*(?:[-*+]\s|\d+[.)]\s|#|\|)|\]\(<?wiki\//;

/**
 * The title line and the intro of an existing index.md: everything between the first `# ` heading and the first
 * list item, heading, table or link into wiki/. Nothing else of the old file is kept.
 */
export function indexIntro(existing: string | null): {
  title: string | null;
  intro: string[];
} {
  if (existing === null) return { title: null, intro: [] };
  const lines = existing.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith('# '));
  if (at < 0) return { title: null, intro: [] };
  const intro: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (LISTING.test(l)) break;
    if (l.trim() === '(no pages yet)') continue;
    intro.push(l);
  }
  while (intro.length && intro[intro.length - 1].trim() === '') intro.pop();
  while (intro.length && intro[0].trim() === '') intro.shift();
  return { title: lines[at].replace(/^# /, '').trim(), intro };
}

/** The heading of index.md's list of Shellie's own pages: the project page, then the repository pages. */
const PROJECT_INDEX_HEADING =
  '## Project and repositories (changed by a person, through Shellie)';

/** The heading of index.md's list of what runs: the services, then the systems they use. */
export const RUNNING_INDEX_HEADING =
  '## What runs (measured by Application Insights, not written by anyone)';

/** The heading of index.md's list of Azure environments; a task's context looks for it. */
export const AZURE_INDEX_HEADING =
  '## Azure (read from Azure, not written by anyone)';

/** An environment Shellie read from Azure, as index.md lists it: `overview` is its overview's path in the brain. */
type AzureEntry = {
  name: string;
  overview: string;
  resources: number;
  /** The overview says its last read could not refresh it. */
  notRefreshed: boolean;
  /** Still in `brain/azure.json`: read again. A folder left from a removed or renamed environment is not. */
  live: boolean;
};

const azureLine = (e: AzureEntry) =>
  `- [${oneLine(e.name) || path.posix.basename(path.posix.dirname(e.overview))}](${linkPath(e.overview)}): ${
    e.live
      ? `${plural(e.resources, 'resource')}${e.notRefreshed ? ', not refreshed' : ''}`
      : 'no longer read'
  }`;

/**
 * index.md from the pages' frontmatter: top-level pages, then one section per subfolder, then Shellie's own pages (by
 * their `type:`, wherever they are), what runs, then the Azure environments when the brain has any. Ways of working are not listed:
 * an agent gets the ones that fit its work, never one a person removed.
 */
export function renderIndex(
  title: string,
  intro: string[],
  brainPages: WikiPage[],
  azure: AzureEntry[] = [],
): string {
  const out = [`# ${title}`, ''];
  if (intro.length) out.push(...intro, '');
  const allPages = brainPages.filter((p) => !isWayPage(p));
  const isRunning = (p: WikiPage) =>
    p.type === SERVICE_TYPE || p.type === SYSTEM_TYPE;
  const running = allPages.filter(isRunning);
  const shellie = allPages.filter(
    (p) => isShelliePageType(p.type) && !isRunning(p),
  );
  const pages = allPages.filter((p) => !isShelliePageType(p.type));
  const top = pages.filter((p) => !p.path.slice('wiki/'.length).includes('/'));
  const folders = new Map<string, WikiPage[]>();
  for (const p of pages) {
    const rel = p.path.slice('wiki/'.length);
    const i = rel.indexOf('/');
    if (i < 0) continue;
    const folder = rel.slice(0, i);
    const list = folders.get(folder);
    if (list) list.push(p);
    else folders.set(folder, [p]);
  }
  if (!top.length && !folders.size && !shellie.length && !running.length)
    out.push('(no pages yet)', '');
  if (top.length) out.push(...top.sort(pageOrder).map(line), '');
  for (const folder of [...folders.keys()].sort()) {
    out.push(`## ${folder}`, '');
    out.push(...folders.get(folder)!.sort(pageOrder).map(line), '');
  }
  if (shellie.length)
    out.push(
      PROJECT_INDEX_HEADING,
      '',
      ...shellie
        .sort(
          (a, b) =>
            SHELLIE_PAGE_TYPES.indexOf(a.type as ShelliePageType) -
              SHELLIE_PAGE_TYPES.indexOf(b.type as ShelliePageType) ||
            pageOrder(a, b),
        )
        .map(line),
      '',
    );
  if (running.length)
    out.push(
      RUNNING_INDEX_HEADING,
      '',
      ...running
        .sort((a, b) =>
          a.type === b.type
            ? pageOrder(a, b)
            : a.type === SERVICE_TYPE
              ? -1
              : 1,
        )
        .map(line),
      '',
    );
  if (azure.length)
    out.push(AZURE_INDEX_HEADING, '', ...azure.map(azureLine), '');
  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

/**
 * The environments under sources/azure/ whose overview.md Shellie wrote, by folder name; live when `brain/azure.json`
 * still has an environment for the folder.
 */
async function azureEntries(brainDir: string): Promise<AzureEntry[]> {
  const root = path.join(brainDir, AZURE_DIR);
  const dirs = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  if (!dirs.length) return [];
  const chosen = new Set(
    (await readAzureConfig(brainDir)).environments.map((e) =>
      environmentSlug(e.name),
    ),
  );
  const out: AzureEntry[] = [];
  for (const d of dirs
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()) {
    const text = await fs
      .readFile(path.join(root, d, AZURE_OVERVIEW), 'utf8')
      .catch(() => null);
    const parsed = text === null ? null : parseOverview(text);
    if (parsed)
      out.push({
        name: parsed.name,
        overview: `${AZURE_DIR}/${d}/${AZURE_OVERVIEW}`,
        resources: parsed.resources,
        notRefreshed: parsed.notRefreshed,
        live: chosen.has(d),
      });
  }
  return out;
}

/**
 * Rewrites index.md from the pages (and the Azure environments) when the result differs from the file; true when it
 * wrote. A brain without a wiki/ folder is left alone.
 */
export async function rebuildIndex(
  brainDir: string,
  brainName: string,
): Promise<boolean> {
  const hasWiki = await fs.stat(path.join(brainDir, 'wiki')).then(
    (s) => s.isDirectory(),
    () => false,
  );
  if (!hasWiki) return false;
  const file = path.join(brainDir, 'index.md');
  const existing = await fs.readFile(file, 'utf8').catch(() => null);
  const { title, intro } = indexIntro(existing);
  const [pages, azure] = await Promise.all([
    readPages(brainDir),
    azureEntries(brainDir),
  ]);
  const next = renderIndex(title ?? `${brainName} brain`, intro, pages, azure);
  if (existing !== null && existing.replace(/\r\n/g, '\n') === next)
    return false;
  // Unique per write: two rebuilds at once (a Health read and a job start) must not share a temp file.
  await writeAtomic(file, next, `.${randomUUID()}.tmp`);
  return true;
}
