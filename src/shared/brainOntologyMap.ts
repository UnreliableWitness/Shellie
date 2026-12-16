/** What the Ontology tab draws: the brain's kinds, the relations between them, and the answers to the modules' questions. */
export type OntologyKind = {
  name: string;
  kind: 'page' | 'record';
  /** The module that declares it, or `proposal` for a candidate that is not declared yet. */
  module: string;
  /** True for every module but `core`. */
  own: boolean;
  proposed: boolean;
  description: string;
  /** The module's icon name for it, null when it gives none; an unknown name draws as none. */
  icon: string | null;
  /** Instances in the brain: pages for a page kind, items for a record kind. */
  count: number;
  /** Pages that hold them. */
  pages: number;
  /** Instances with at least one issue of their own. */
  missing: number;
  /** The pages that hold them; `issues` says in sentences what does not fit on that page, for this kind. */
  inside: {
    page: string;
    title: string;
    count: number;
    missing: number;
    issues?: string[];
  }[];
  /** Up to 3 plain sentences of what is missing for this kind. */
  issues: string[];
  /** Quotes from pages; only a proposal candidate has any. */
  examples: { page: string; text: string }[];
  sameAs: string | null;
  /** The kind as its block of sentences. */
  sentences: string;
  /** Whether the brain has any of it, or a relation or question names it. */
  used: boolean;
};

/** The ontology as the Ontology tab's text. */
export type OntologyText = {
  /** The brain's own module as sentences; empty without one. */
  own: string;
  /** `ontology/<name>.yaml`: where the own module is, or would be written. */
  ownFile: string;
  /** Every other module as sentences, to read. */
  builtIn: string;
  /** The own module's file as it is; empty without one. */
  yaml: string;
  /** False when the own file holds something the sentences cannot say: it is then edited as the file. */
  sayable: boolean;
  version: number;
};

export type OntologyLine = {
  name: string;
  from: string;
  to: string;
  proposed: boolean;
};

export type OntologyQuestion = {
  text: string;
  /** Kind names to light on the map. */
  kinds: string[];
  /** Relation names to light on the map. */
  lines: string[];
  /** The question's rule: instances that miss `about`, or that nothing points at by `about`. */
  rule: 'missing' | 'incoming';
  /** The field or relation the rule is about. */
  about: string;
  total: number;
  failing: number;
};

export type OntologyMap = {
  kinds: OntologyKind[];
  /** Every relation as one sentence; `own` for those of the brain's own module. */
  relations?: { name: string; sentence: string; own: boolean }[];
  lines: OntologyLine[];
  questions: OntologyQuestion[];
  /** The waiting proposal: `id` is a hash of its file (what Accept names), `at` when the agent wrote it. */
  proposal: { id: string; at: string; pagesRead: number } | null;
  /** Core page kinds with no instance and no line: not drawn. */
  hiddenCoreKinds: string[];
  /** Why the proposal file there cannot be used (one sentence); null when there is none or it is fine. */
  proposalInvalid: string | null;
  /**
   * Tagging the pages against the brain's own module: whether it runs, until when it waits after a failed batch, who
   * runs it, the wiki pages offered so far of all of them (the wiki's index left out), and the pages it was unsure
   * about. Null without a module of its own.
   */
  backfill: {
    /**
     * A batch is queued or running on this machine; or, on a member's machine of a shared brain, the record says a
     * back-fill runs and no wait is recorded.
     */
    running: boolean;
    /** After a failed batch: until when Shellie waits before it tries again (ISO); null when it does not wait. */
    waitingUntil: string | null;
    offered: number;
    total: number;
    unsure: { page: string; reason: string }[];
  } | null;
  /** Whether Take back can put back the latest accepted ontology. */
  canTakeBack: boolean;
  /** Shellie's own proposals failed too often: it proposes nothing by itself until a person asks (Propose again). */
  proposeGaveUp: boolean;
  /** A proposal was made for this brain before (whatever became of it). */
  proposedBefore: boolean;
  /** This machine runs the brain's automatic work (a local brain, or the keeper of a shared one): it proposes and tags. */
  keptHere: boolean;
  /** On a member's machine: the name of the person whose Shellie keeps the brain, when known. */
  keeper: string | null;
};

/**
 * What the Brain screen shows outside the Ontology tab (the tab's mark, Health), read without the pages: whether a
 * usable proposal waits, why one cannot be used, whether Take back can run, and the back-fill's state with the pages
 * it was unsure about (null without a module of the brain's own).
 */
export type OntologyStatus = {
  proposalWaits: boolean;
  proposalInvalid: string | null;
  canTakeBack: boolean;
  backfill: {
    running: boolean;
    waitingUntil: string | null;
    unsure: { page: string; reason: string }[];
  } | null;
  /** As the map's. */
  proposeGaveUp: boolean;
};
