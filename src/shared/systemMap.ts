/**
 * The system map: a brain's components, nested, and the flows between them. The facts live in the headers of the
 * `component-*` wiki pages; the map is assembled from them and is never a second copy to keep.
 */

/** The kinds the map draws with their own shape; any other word is allowed and drawn plain. */
export const SYSTEM_KINDS = [
  'system',
  'website',
  'api',
  'function',
  'container-app',
  'app-service',
  'mobile-app',
  'desktop-app',
  'virtual-machine',
  'kubernetes',
  'container-registry',
  'job',
  'workflow',
  'gateway',
  'cdn',
  'ai',
  'database',
  'sql-database',
  'document-database',
  'table-storage',
  'data-warehouse',
  'storage',
  'blob-storage',
  'file-share',
  'ftp',
  'queue',
  'topic',
  'event-stream',
  'cache',
  'search',
  'data-pipeline',
  'key-vault',
  'identity',
  'firewall',
  'configuration',
  'network',
  'monitoring',
  'logging',
  'notification',
  'cms',
  'erp',
  'crm',
  'email',
  'chat',
  'payment',
  'device',
  'external',
  'person',
] as const;

/** Stated somewhere (a source, the code, Azure), or deduced by an agent: an inferred fact is drawn dashed. */
export type Known = 'read' | 'inferred';

/** A flow as its page writes it: it leaves from the page it is on. */
export type PageFlow = {
  /** The component it goes to, as a component id. */
  to: string;
  what: string | null;
  how: string | null;
  known: Known;
  sources: string[];
};

/** A component in one environment: known not to exist there, or what it is called there. */
export type PageEnvironment =
  | { absent: true }
  | {
      absent: false;
      name: string | null;
      /** The resource group or its like. */
      group: string | null;
      id: string | null;
      /** The name the project declared, kept when the real one differs. */
      declared: string | null;
      known: Known;
    };

/** The map lines of one page's header. */
export type PageSystem = {
  kind: string | null;
  kindKnown: Known;
  /** The parent, as a component id. */
  partOf: string | null;
  partOfKnown: Known;
  /** Whether the component itself was read of or only inferred. */
  known: Known;
  flows: PageFlow[];
  /** By environment name, lower case. */
  environments: Record<string, PageEnvironment>;
  /** The fields that were there and could not be read (in part or whole). */
  unread: string[];
};

/** `component-website`, from `wiki/component-website.md`, `component-website.md`, `component-website` or `Component-Website`. */
export function componentId(ref: string): string {
  return ref
    .trim()
    .replace(/\\/g, '/')
    .replace(/^.*\//, '')
    .replace(/\.md$/i, '')
    .toLowerCase();
}

/** One part of the system: a `component-*` page, with what its header says. */
export type SystemComponent = {
  /** The page's name without folder and `.md`: `component-website`. */
  id: string;
  /** The page, repo-relative. */
  page: string;
  title: string;
  summary: string;
  kind: string | null;
  known: Known;
  parent: string | null;
  /** Ids, by title. */
  children: string[];
  /** 0 at the top. */
  depth: number;
  /** The sources the page cites, repo-relative. */
  sources: string[];
  environments: Record<string, PageEnvironment>;
  /** What is wrong with its map lines, as the end of a sentence that starts with its name. */
  problems: string[];
};

export type SystemFlow = {
  id: string;
  from: string;
  to: string;
  what: string | null;
  how: string | null;
  known: Known;
  sources: string[];
};

export type SystemMap = {
  /** The parts of the system, by title. */
  components: SystemComponent[];
  /** How many component pages are not parts: they say nothing of the system (features, requirements). */
  others: number;
  flows: SystemFlow[];
  /** The environments the pages name, in the order people think of them. */
  environments: string[];
  /** The ids of the components at the top, by title. */
  roots: string[];
};

const joined = (a: string | null, b: string | null) =>
  a && b ? (a.split(', ').includes(b) ? a : `${a}, ${b}`) : (a ?? b);

/**
 * The flows to draw when only `visible` components are shown: each end lifted to its nearest visible ancestor,
 * flows between the same pair merged (what they carry joined, inferred only if all are), and those that stay inside
 * one visible component, or have an end that is not under any, dropped.
 */
export function visibleFlows(
  map: SystemMap,
  visible: ReadonlySet<string>,
): SystemFlow[] {
  const parent = new Map(map.components.map((c) => [c.id, c.parent]));
  const lifted = new Map<string, string | null>();
  const lift = (id: string): string | null => {
    const had = lifted.get(id);
    if (had !== undefined) return had;
    let at: string | null = id;
    // Parents make no loop (the assembler cut them), and the depth bounds the walk all the same.
    for (let i = 0; at && !visible.has(at) && i < 1000; i++)
      at = parent.get(at) ?? null;
    const found = at && visible.has(at) ? at : null;
    lifted.set(id, found);
    return found;
  };
  const merged = new Map<string, SystemFlow>();
  for (const f of map.flows) {
    const from = lift(f.from);
    const to = lift(f.to);
    if (!from || !to || from === to) continue;
    const id = `${from}>${to}`;
    const m = merged.get(id);
    if (!m) merged.set(id, { ...f, id, from, to, sources: [...f.sources] });
    else {
      m.what = joined(m.what, f.what);
      m.how = joined(m.how, f.how);
      if (f.known === 'read') m.known = 'read';
      for (const s of f.sources) if (!m.sources.includes(s)) m.sources.push(s);
    }
  }
  return [...merged.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
