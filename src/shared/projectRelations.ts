/**
 * `brain/project-relations.json`: what the agent pass "Work out how these repositories relate" suggests for the
 * project's repositories, for a person to use or dismiss on the Project view's cards. Repositories are named by their
 * identity (`remoteIdentity`), never by page path. Shared by main (the job's check, the save, the merge) and the window.
 */
import { z } from 'zod';
import { NEED_RANGE, NEED_TOOL, RELATIONS } from './projectPages';

/** The run log's count that marks a relate job's run, so what the last pass cost can be found again. */
export const RELATE_RUN_COUNT = 'relatePasses';

/** The one file the pass may write. */
export const RELATIONS_FILE = 'brain/project-relations.json';

const reason = z.string().trim().min(1).max(300);

const SuggestionSchema = z.strictObject({
  repository: z.string().min(1).max(300),
  /** False when the repository was not on the computer that ran the pass: its folder was not read. */
  read: z.boolean(),
  /** Only for a repository with no role yet. */
  role: z
    .strictObject({
      value: z.enum(['work', 'reference', 'sample']),
      reason,
    })
    .nullable()
    .default(null),
  summary: z
    .strictObject({ value: z.string().trim().min(1).max(200), reason })
    .nullable()
    .default(null),
  needs: z
    .array(
      z.strictObject({
        tool: z.string().trim().max(40).regex(NEED_TOOL),
        range: z.string().trim().min(1).max(40).regex(NEED_RANGE),
        reason,
      }),
    )
    .max(20)
    .default([]),
  relations: z
    .array(
      z.strictObject({
        relation: z.enum(RELATIONS),
        repository: z.string().min(1).max(300),
        reason,
      }),
    )
    .max(40)
    .default([]),
});

export const RelationsFileSchema = z.strictObject({
  format: z.literal(1),
  /** When the pass wrote it (Shellie's clock): the newer file wins a clash on sync. */
  at: z.string().refine((s) => Number.isFinite(Date.parse(s)), 'not a time'),
  repositories: z.array(SuggestionSchema).max(100),
});
export type RelationsFile = z.infer<typeof RelationsFileSchema>;
export type RepositorySuggestion = RelationsFile['repositories'][number];

/** Whether an entry suggests anything a card can take. */
export const suggestsSomething = (s: RepositorySuggestion): boolean =>
  s.role !== null ||
  s.summary !== null ||
  s.needs.length > 0 ||
  s.relations.length > 0;

/** What the Project view gets of the pass: the waiting suggestions and what the last pass on this brain cost here. */
export type RelateStatus = {
  /** The suggestions waiting; null when there are none. */
  suggestions: RelationsFile | null;
  /**
   * What the last finished pass on this brain cost, from this computer's cost ledger; null when there is no figure
   * (no pass yet, or the ledger has no priced record of it).
   */
  lastPass: { tokens: number; costEur: number } | null;
};

/** What a person did with suggestions when saving a card: the file they came from (`at`) and the repositories used. */
export type SuggestionsUsed = { at: string; used: string[] };
