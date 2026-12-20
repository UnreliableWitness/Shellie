/**
 * `brain/project-relations.json`: what the agent pass "Work out how these repositories relate" suggests for the
 * project's repositories, for a person to use or dismiss on the Project view's cards. Repositories are named by their
 * identity (`remoteIdentity`), never by page path. Shared by main (the job's check, the save, the merge) and the window.
 */
import { z } from 'zod';
import { NEED_RANGE, NEED_TOOL, RELATIONS } from './projectPages';

/** The run log's count that marks a relate job's run, so what the last pass cost can be found again. */
export const RELATE_RUN_COUNT = 'relatePasses';

/**
 * Why a relate pass's answer was refused: fixed sentences that never repeat what the agent wrote or name a key or a
 * path. The Project view shows only these; any other failure as `RELATE_DID_NOT_FINISH`.
 */
export const NO_ANSWER = "The agent's answer could not be read. Run it again.";
export const BRAIN_CHANGED =
  'A page of the brain changed during the pass. Run it again.';
export const FOLDER_CHANGED =
  'A repository folder changed during the pass, so its answer was not kept. Run it again.';
/** Why an answer that holds a secret is refused: the kind only (Shellie's own words), never the value. */
export const secretSentence = (kind: string) =>
  `The agent's answer held something that looks like a ${kind}, so nothing of it was kept or shown. Run it again.`;
const SECRET_SENTENCE =
  /^The agent's answer held something that looks like an? [A-Za-z0-9 ]+, so nothing of it was kept or shown\. Run it again\.$/;
/** What the Project view says for a pass that failed in any other way (the detail stays in Activity). */
export const RELATE_DID_NOT_FINISH = 'The pass did not finish. Run it again.';

/** The sentence the Project view shows for a failed pass's error: one of the fixed refusals, else the generic one. */
export const relateFailureWords = (error: string): string =>
  [NO_ANSWER, BRAIN_CHANGED, FOLDER_CHANGED].includes(error) ||
  SECRET_SENTENCE.test(error)
    ? error
    : RELATE_DID_NOT_FINISH;

/** The one file the pass may write. */
export const RELATIONS_FILE = 'brain/project-relations.json';

/** Characters a suggestion never holds: control characters, bidi overrides and zero-width marks. */
export const HIDDEN_CHARS =
  /[\p{Cc}\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;
/** At most this many characters in a reason. */
export const MAX_REASON = 300;
/** At most this many characters in the line on what a repository is for. */
export const MAX_SUMMARY = 200;

/** One line of plain text: trimmed, never a hidden character. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !HIDDEN_CHARS.test(s), 'holds a hidden character');
const reason = line(MAX_REASON);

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
    .strictObject({ value: line(MAX_SUMMARY), reason })
    .nullable()
    .default(null),
  needs: z
    .array(
      z.strictObject({
        tool: line(40).regex(NEED_TOOL),
        range: line(40)
          .regex(NEED_RANGE)
          .refine((r) => !looksLikeCommand(r), 'looks like a command'),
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
  /**
   * When Shellie wrote it (its own clock, ISO). It names the pass: a dismissal or a save names the pass it acted on.
   * A clash on sync is settled by the commits' times, never by this.
   */
  at: z.iso.datetime(),
  repositories: z.array(SuggestionSchema).max(100),
});
export type RelationsFile = z.infer<typeof RelationsFileSchema>;
export type RepositorySuggestion = RelationsFile['repositories'][number];

/**
 * Whether a need's version range reads like a command rather than a range: an option (` -x`), or a word that is not a
 * version's pre-release label (`>=1.0.0-beta.2` is a range; `rm -rf x` is not).
 */
export function looksLikeCommand(range: string): boolean {
  if (/(^|\s)-/.test(range)) return true;
  const withoutLabels = range.replace(/\d-[0-9A-Za-z.]+/g, '0');
  return /[A-Za-z]{2,}/.test(withoutLabels);
}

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
