import { z } from 'zod';

/** Front matter keys Shellie owns; a module never declares them and no record list may use one. */
export const OWNED_KEYS = [
  'title',
  'summary',
  'sources',
  'last_updated',
  'confidence',
  'verified',
  'type',
] as const;

/** The modules that ship with Shellie, in the order they are read: before any module of the brain's own. */
export const SHELLIE_MODULES = [
  'core',
  'shellie-project',
  'shellie-ways',
  'shellie-running',
] as const;

/** Whether a module name is one of Shellie's: nobody edits those, and a brain never has one as its own. */
export const isShellieModule = (name: string): boolean =>
  (SHELLIE_MODULES as readonly string[]).includes(name);

const EndpointWord = z.enum(['page', 'record', 'any']);

/** The words a relation's end may be instead of a list of types: every page, record or type, or free text. */
export const RELATION_WORDS: ReadonlySet<string> = new Set([
  'page',
  'record',
  'any',
  'text',
]);

const FieldSchema = z.strictObject({
  required: z.boolean().optional(),
  values: z.array(z.string()).optional(),
});

const TypeSchema = z.strictObject({
  kind: z.enum(['page', 'record']),
  description: z.string(),
  /** The icon its card shows on the Ontology tab: one of Shellie's icon names; any other name gets its family's. */
  icon: z.string().optional(),
  file: z.string().optional(),
  list: z.string().optional(),
  in: z.array(z.string()).optional(),
  fields: z.record(z.string(), FieldSchema).optional(),
  required: z.array(z.string()).optional(),
  incoming: z.array(z.string()).optional(),
});

const RelationSchema = z.strictObject({
  from: z.union([z.array(z.string()), EndpointWord]),
  to: z.union([z.array(z.string()), EndpointWord, z.literal('text')]),
  cardinality: z.enum(['one', 'many']).optional(),
});

/** What a module adds to a kind another module describes: fields, and relations it must have or be the end of. */
const ExtendSchema = z.strictObject({
  fields: z.record(z.string(), FieldSchema).optional(),
  required: z.array(z.string()).optional(),
  incoming: z.array(z.string()).optional(),
});

/** A question a module asks of the brain: instances of `type` that miss a relation, or are not the target of one. */
export const QuestionRuleSchema = z.union([
  z.strictObject({ type: z.string(), missing: z.string() }),
  z.strictObject({ type: z.string(), incoming: z.string() }),
]);
export type QuestionRule = z.infer<typeof QuestionRuleSchema>;

/** One `ontology/<name>.yaml` file. */
export const ModuleSchema = z.strictObject({
  module: z.string().min(1),
  version: z.number().int().min(1),
  types: z.record(z.string(), TypeSchema).default({}),
  relations: z.record(z.string(), RelationSchema).default({}),
  /** Additions to kinds of other modules, by kind. Only additions: nothing a kind has is taken away or changed. */
  extend: z.record(z.string(), ExtendSchema).optional(),
  questions: z
    .array(z.strictObject({ text: z.string(), rule: QuestionRuleSchema }))
    .optional(),
});
export type OntologyModule = z.infer<typeof ModuleSchema>;

export type OntologyType = z.infer<typeof TypeSchema> & {
  name: string;
  module: string;
  /** The modules that added to it with `extend`; absent when none did. */
  extendedBy?: string[];
};
export type OntologyRelation = z.infer<typeof RelationSchema> & {
  name: string;
  module: string;
};

/** Every module of a brain merged: a name is defined in exactly one module. */
export type Ontology = {
  modules: { name: string; version: number; file: string }[];
  types: Record<string, OntologyType>;
  relations: Record<string, OntologyRelation>;
  questions: { text: string; rule: QuestionRule; module: string }[];
};

const ProposalExample = z.object({ page: z.string(), text: z.string() });

/** A relation end the agent wrote as one name instead of a list of one: read as the list (the word `text` stays). */
const asList = (v: unknown) =>
  typeof v === 'string' && v !== 'text' ? [v] : v;

/** A proposal is agent output: a key it adds that no module knows is dropped, not a failure (a module itself stays strict). */
const ProposalField = z.object({
  required: z.boolean().optional(),
  values: z.array(z.string()).optional(),
});

/**
 * `brain/ontology-proposal.json`: what Shellie found in the pages and suggests as the brain's own module. Lenient where
 * a key is optional in meaning: a missing `sameAs` is null, missing `pages` and `questions` are empty, `examples`
 * past the third are cut, and a relation end given as one name is a list of one. A proposal is never thrown away
 * for those.
 */
export const OntologyProposalSchema = z.object({
  format: z.literal(1),
  at: z.string(),
  pagesRead: z.number().int(),
  questions: z
    .array(z.object({ text: z.string(), rule: QuestionRuleSchema.nullable() }))
    .default([]),
  candidates: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(['page', 'record']),
      description: z.string(),
      icon: z.string().optional(),
      list: z.string().optional(),
      in: z.array(z.string()).optional(),
      fields: z.record(z.string(), ProposalField).optional(),
      required: z.array(z.string()).optional(),
      incoming: z.array(z.string()).optional(),
      count: z.number().int(),
      pages: z.array(z.string()).default([]),
      examples: z
        .array(ProposalExample)
        .default([])
        .transform((e) => e.slice(0, 3)),
      sameAs: z.string().nullable().default(null),
    }),
  ),
  relations: z.array(
    z.object({
      name: z.string(),
      from: z.preprocess(asList, z.array(z.string())),
      to: z.preprocess(
        asList,
        z.union([z.array(z.string()), z.literal('text')]),
      ),
      /** Absent means `many`, as in a module. */
      cardinality: z.enum(['one', 'many']).optional(),
      count: z.number().int(),
    }),
  ),
});
export type OntologyProposal = z.infer<typeof OntologyProposalSchema>;

/** `brain/ontology.json`: Shellie's own record of proposals and of the pages `/ontology apply` was unsure about. */
export const OntologyRecordSchema = z.object({
  format: z.literal(1),
  lastProposalAt: z.string().nullable(),
  pagesAtLastProposal: z.number().int(),
  dismissedAt: z.string().nullable(),
  /** Pages already offered to `/ontology apply`. */
  offered: z.array(z.string()),
  unsure: z.array(z.object({ page: z.string(), reason: z.string() })),
  /** A back-fill of the module is under way: the keeper's Shellie offers the pages left (an older record: none). */
  backfill: z.boolean().default(false),
  /** Pages of an apply batch that failed: each is offered again alone. */
  failed: z.array(z.string()).default([]),
  /** When the last ontology job failed or was stopped: none starts by itself for a day after. */
  failedAt: z.string().nullable().default(null),
  /**
   * When the lists above were last started afresh (an accept or a take back): on a merge the later side's lists win
   * (an older record: null, the earliest).
   */
  acceptedAt: z.string().nullable().default(null),
  /**
   * Proposals Shellie started by itself that failed in a row; from `PROPOSE_GIVE_UP` it proposes nothing by itself
   * until a person asks (Propose again). Back to 0 on a good proposal or a person's Propose again (an older record: 0).
   */
  proposeFailures: z.number().int().min(0).default(0),
});
export type OntologyRecord = z.infer<typeof OntologyRecordSchema>;

/** A brain gets its first proposal from this many wiki pages. */
export const FIRST_AT = 20;

/** After a failed ontology job, none starts by itself for this long. */
export const ONTOLOGY_RETRY_MS = 24 * 3600 * 1000;

/**
 * Until when the back-fill waits after a failed batch (the record's `failedAt` and a day), as an ISO time; null when
 * no back-fill runs, nothing failed, or the day is over.
 */
export function backfillWaitsUntil(
  r: Pick<OntologyRecord, 'backfill' | 'failedAt'>,
  now: number,
): string | null {
  if (!r.backfill || r.failedAt === null) return null;
  const until = Date.parse(r.failedAt) + ONTOLOGY_RETRY_MS;
  return Number.isFinite(until) && now < until
    ? new Date(until).toISOString()
    : null;
}

/** After this many of its own proposals failed in a row, Shellie proposes nothing by itself until a person asks. */
export const PROPOSE_GIVE_UP = 2;

/** Whether Shellie gave up proposing by itself (`PROPOSE_GIVE_UP` failures in a row). */
export const proposeGaveUp = (
  r: Pick<OntologyRecord, 'proposeFailures'> | null,
) => (r?.proposeFailures ?? 0) >= PROPOSE_GIVE_UP;
