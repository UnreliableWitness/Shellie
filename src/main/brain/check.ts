import path from 'node:path';
import type { BrainFinding, BrainSourceRow } from '../../shared/brain';
import { isAzureFile } from '../../shared/brainAzure';
import { isWaysRecord } from '../../shared/ways';
import { dayKey } from '../../shared/time';
import { pathExists } from '../fsRetry';
import type { OntologyCheck } from './ontology/validate';
import { mapAtOnce } from './fileCache';
import { linkTargets, type WikiPage } from './pages';
import { absPath } from './paths';

/** The finding kinds Shellie computes itself; `/lint` owns the others. */
export const SHELLIE_FINDING_KINDS: ReadonlySet<BrainFinding['kind']> = new Set(
  ['broken-link', 'stale', 'uncaptured', 'frontmatter', 'picture', 'ontology'],
);

const isUrl = (target: string) => /^[a-z][a-z0-9+.-]*:/i.test(target);

/** A link target as a repo-relative path (forward slashes, no fragment, decoded), or null when it is not a local path. */
export function localTarget(fromPage: string, target: string): string | null {
  // Backslashes are separators on the release target: normalise them before the `..` check.
  const t = target.trim().replace(/\\/g, '/');
  if (!t || t.startsWith('#') || isUrl(t)) return null;
  let p = t.split('#')[0].split('?')[0];
  // Asked for every link of a brain, at every look: most have nothing to decode.
  if (p.includes('%'))
    try {
      p = decodeURIComponent(p);
    } catch {
      /* keep as written */
    }
  if (!p) return null;
  const from = path.posix.dirname(fromPage.replace(/\\/g, '/'));
  const joined = p.startsWith('/')
    ? path.posix.normalize(p.slice(1))
    : path.posix.normalize(path.posix.join(from, p));
  return joined.replace(/\/+$/, '');
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/;
const CONFIDENCE = new Set(['high', 'medium', 'low']);
/** The local day of a timestamp: `last_updated` is the writer's local day, `ingested_at` a UTC instant. */
export function localDay(iso: string): string {
  // A bare date is already a day, not an instant.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return dayKey(d);
}

/** A page's links as repo-relative paths (`localTarget`), in order; null for one that is no local path. */
export const linkedPaths = (page: WikiPage): (string | null)[] =>
  page.links.map((l) => localTarget(page.path, l));

/**
 * The sources a page cites: its `sources` frontmatter entries and its links into sources/, repo-relative. `linked`: the
 * page's `linkedPaths` when the caller has them.
 */
export function citedSources(
  page: WikiPage,
  linked: readonly (string | null)[] = linkedPaths(page),
): string[] {
  const out = new Set<string>();
  for (const s of page.sources ?? []) {
    // A `sources/…` entry is root-relative; anything else relative to the page.
    const rel = localTarget(
      s.startsWith('sources/') ? 'index.md' : page.path,
      s,
    );
    if (rel?.startsWith('sources/')) out.add(rel);
  }
  for (const rel of linked) {
    if (rel?.startsWith('sources/') && rel.endsWith('.md')) out.add(rel);
  }
  return [...out];
}

type CheckInput = {
  brainDir: string;
  pages: WikiPage[];
  sources: BrainSourceRow[];
  /** index.md's text, or null when the file is missing. */
  indexMd: string | null;
  /** Sources with a capture queued or running: not uncaptured, a job is on it. */
  inFlight?: string[];
  /** What the brain's ontology found: each issue becomes a finding of kind `ontology`. */
  ontology?: OntologyCheck;
};

/**
 * What a program can find exactly: broken links, pages older than a source they cite, uncaptured sources and
 * frontmatter gaps. Contradictions and scope changes stay with /lint.
 */
export async function checkBrain(
  { brainDir, pages, sources, indexMd, inFlight = [], ontology }: CheckInput,
  now: Date = new Date(),
): Promise<BrainFinding[]> {
  const at = now.toISOString();
  const out: BrainFinding[] = [];
  const add = (kind: BrainFinding['kind'], page: string, detail: string) =>
    out.push({ kind, page, detail, at });
  // The pages and sources were just found there: most links lead to one, and need no look at the disk.
  const exists = new Map<string, Promise<boolean>>(
    [...pages, ...sources].map((f) => [f.path, Promise.resolve(true)]),
  );
  const has = (rel: string) => {
    let p = exists.get(rel);
    if (!p) {
      p = pathExists(absPath(brainDir, rel));
      exists.set(rel, p);
    }
    return p;
  };

  const linksOf: { page: string; targets: string[] }[] = pages.map((p) => ({
    page: p.path,
    targets: p.links,
  }));
  if (indexMd !== null)
    linksOf.unshift({ page: 'index.md', targets: linkTargets(indexMd) });
  const local = linksOf.map(({ page, targets }) => ({
    page,
    links: targets.map((t) => ({ t, rel: localTarget(page, t) })),
  }));
  const outside = (rel: string) => rel === '..' || rel.startsWith('../');
  // Looked up a few at a time before the check goes through them in order: a big brain links thousands.
  await mapAtOnce(
    [
      ...new Set(
        local.flatMap((l) =>
          l.links.flatMap(({ rel }) => (rel && !outside(rel) ? [rel] : [])),
        ),
      ),
    ],
    has,
  );
  for (const { page, links } of local) {
    const seen = new Set<string>();
    for (const { t, rel } of links) {
      if (!rel || seen.has(rel)) continue;
      seen.add(rel);
      // Never look outside the brain folder.
      if (outside(rel))
        add('broken-link', page, `${t} points outside the brain`);
      else if (!(await has(rel)))
        add('broken-link', page, `${t} does not exist`);
    }
  }

  const ingested = new Map(sources.map((s) => [s.path, s.ingestedAt]));
  for (const p of pages) {
    if (!p.hasFrontmatter) {
      add('frontmatter', p.path, 'no frontmatter');
      continue;
    }
    const missing: string[] = [];
    if (!p.title) missing.push('title');
    if (!p.summary) missing.push('summary');
    // An empty list is an answer: the page rests on no source (a tidy writes it for such a page).
    if (p.sources === null && !p.path.startsWith('wiki/digests/'))
      missing.push('sources');
    if (missing.length)
      add('frontmatter', p.path, `missing ${missing.join(', ')}`);
    if (p.confidence && !CONFIDENCE.has(p.confidence))
      add(
        'frontmatter',
        p.path,
        `confidence is not high, medium or low: ${p.confidence}`,
      );
    if (p.verified && !DAY.test(p.verified))
      add(
        'frontmatter',
        p.path,
        `verified is not a date (yyyy-mm-dd): ${p.verified}`,
      );
    if (!p.lastUpdated) continue;
    if (!DAY.test(p.lastUpdated)) {
      add(
        'frontmatter',
        p.path,
        `last_updated is not a date (yyyy-mm-dd): ${p.lastUpdated}`,
      );
      continue;
    }
    const updated = p.lastUpdated.slice(0, 10);
    // A person who verified the page after the source arrived has seen it against that source.
    const verified =
      p.verified && DAY.test(p.verified) ? p.verified.slice(0, 10) : '';
    for (const s of citedSources(p)) {
      const when = ingested.get(s);
      if (!when) continue;
      const ingestedDay = localDay(when);
      if (ingestedDay > updated && ingestedDay > verified)
        add(
          'stale',
          p.path,
          `updated ${updated}, cites ${s} ingested ${ingestedDay}`,
        );
    }
  }

  const busy = new Set(inFlight);
  for (const s of sources)
    // The wiki mirror, the Azure files and the record of ways are Shellie's own: never captured.
    if (
      !s.captured &&
      !busy.has(s.path) &&
      !s.path.startsWith('sources/wiki/') &&
      !isAzureFile(s.path) &&
      !isWaysRecord(s.path)
    )
      add('uncaptured', s.path, 'not captured yet');

  for (const i of ontology?.issues ?? [])
    add('ontology', i.page, i.record ? `${i.record}: ${i.detail}` : i.detail);

  return out;
}
