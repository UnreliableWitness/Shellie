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
