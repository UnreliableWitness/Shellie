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
  'database',
  'storage',
  'queue',
  'cache',
  'key-vault',
  'monitoring',
  'cms',
  'erp',
  'identity',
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
