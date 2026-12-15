/** What the System map draws, read from the files the Azure read wrote (`sources/azure/<environment>/*.md`). */

/** One line of a resource's or part's table: `Ingress` and `external, port 8080`. */
export type SystemFact = { label: string; text: string };

/** Something inside a resource that Azure listed: a container, a queue, a database, an API, and so on. */
export type SystemPart = {
  kind: string;
  name: string;
  facts: SystemFact[];
  parts: SystemPart[];
};

export type SystemResource = {
  /** '<environment folder>/<file name without .md>' */
  key: string;
  /** Brain-relative: 'sources/azure/<folder>/<file>.md' */
  file: string;
  id: string;
  name: string;
  /** The ARM type, lowercased. */
  type: string;
  group: string;
  location: string;
  /** The file's table rows, in order, `May` rows included. */
  facts: SystemFact[];
  parts: SystemPart[];
  /** Part kinds whose list Azure cut ('queue', 'API', ...). */
  moreNotListed: string[];
};

/** A link between two resources of one environment (`from` and `to` are resource keys). */
export type SystemLine = {
  kind: 'may' | 'runs-in' | 'points-at';
  from: string;
  to: string;
  text: string;
};

export type SystemEnvironment = {
  slug: string;
  name: string;
  readOn: string | null;
  notRefreshed: boolean;
  subscription: string;
  /** The sorted distinct resource groups of the resources, plus the overview's. */
  groups: string[];
  resources: SystemResource[];
  lines: SystemLine[];
  notReadable: string[];
  failed: string[];
};

export type SystemMap = {
  environments: SystemEnvironment[];
  /** Lowercased resource name -> page paths, newest `lastUpdated` first. */
  pagesByResource: Record<string, string[]>;
  /** Page path -> resource names as Azure spells them, sorted. */
  resourcesByPage: Record<string, string[]>;
};

/** Names too generic to say anything about a page: never matched. */
export const COMMON_NAMES: readonly string[] = [
  'default',
  'shared',
  'backend',
  'storage',
  'website',
  'service',
  'gateway',
  'database',
  'primary',
  'production',
  'staging',
];

/** Shorter names are too likely to be part of other words. */
const MIN_NAME_LENGTH = 6;

/** A character that can be part of a resource name: a letter, a digit, `-` or `_`. */
const inName = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}_-]/u.test(ch);

/** Whether `lower` holds `name` with no name character on either side (the text's edge counts as none). */
function holdsName(lower: string, name: string): boolean {
  for (
    let from = lower.indexOf(name);
    from >= 0;
    from = lower.indexOf(name, from + 1)
  ) {
    const end = from + name.length;
    if (!inName(lower[from - 1]) && !inName(lower[end])) return true;
  }
  return false;
}

/**
 * Which wiki pages name which resources, by the resource's name as Azure spells it (case ignored, whole name only).
 * Names under 6 characters and common words never match. Pages are listed newest `lastUpdated` first, undated last,
 * then by path.
 */
export function matchPages(
  names: string[],
  pages: { path: string; text: string; lastUpdated: string | null }[],
): Pick<SystemMap, 'pagesByResource' | 'resourcesByPage'> {
  // Lowercased name -> the spelling Azure gave it first.
  const spelled = new Map<string, string>();
  for (const n of names) {
    const key = n.toLowerCase();
    if (
      key.length >= MIN_NAME_LENGTH &&
      !COMMON_NAMES.includes(key) &&
      !spelled.has(key)
    )
      spelled.set(key, n);
  }

  const hits = new Map<string, typeof pages>();
  const resourcesByPage: Record<string, string[]> = {};
  for (const page of pages) {
    const lower = page.text.toLowerCase();
    const found: string[] = [];
    for (const [key, name] of spelled) {
      if (!holdsName(lower, key)) continue;
      found.push(name);
      hits.set(key, [...(hits.get(key) ?? []), page]);
    }
    if (found.length > 0)
      resourcesByPage[page.path] = found.sort((a, b) => (a < b ? -1 : 1));
  }

  const newestFirst = (
    a: (typeof pages)[number],
    b: (typeof pages)[number],
  ) => {
    if (a.lastUpdated !== b.lastUpdated) {
      if (a.lastUpdated === null) return 1;
      if (b.lastUpdated === null) return -1;
      return a.lastUpdated < b.lastUpdated ? 1 : -1;
    }
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  };
  const pagesByResource: Record<string, string[]> = {};
  for (const [key, found] of hits)
    pagesByResource[key] = found.sort(newestFirst).map((p) => p.path);
  return { pagesByResource, resourcesByPage };
}
