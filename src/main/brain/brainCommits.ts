/**
 * The subjects of the commits Shellie makes in a brain, in one place: the merge of a shared brain reads them back to
 * tell job output (run again after a clash) from person-free commits and outside edits.
 */
import {
  BRAIN_JOB_KINDS,
  SOURCE_JOB_KINDS,
  type BrainJob,
  type BrainJobKind,
} from '../../shared/brain';

export const CREATED_MESSAGE = 'Brain created';
export const INDEX_MESSAGE = 'Brain: index';
export const SCRUB_MESSAGE = 'Brain: scrub';
export const VERIFIED_PREFIX = 'Brain: verified ';
export const MERGE_MESSAGE = 'Brain: merge from colleagues';
/** Shellie's empty commit that closes losses of a clash: its body has a `Redone: <commit>` line for each. */
export const REDONE_MESSAGE = 'Brain: redone after a clash';
export const SHARED_FACTS_MESSAGE = 'Brain: shared facts';
export const KEEPER_MESSAGE = 'Brain: keeper';
/**
 * Edits a person made outside a job, committed before a job or a scrub touches them. Not 'Brain:', so Health keeps
 * listing them.
 */
export const OUTSIDE_EDIT_MESSAGE = 'Edited outside a capture';
export const JOIN_MESSAGE = 'Brain: joined';
export const SHARE_MESSAGE = 'Brain: shared';
export const LEAVE_MESSAGE = 'Brain: left';
/** A read of Azure changed files under `sources/azure/`. */
export const AZURE_MESSAGE = 'Brain: Azure read';
/** The environments a brain reads from Azure were chosen or changed (`brain/azure.json`). */
export const AZURE_CONFIG_MESSAGE = 'Brain: Azure environments';
/** A person said which repositories the running services come from. */
export const SERVICES_ANSWERED_MESSAGE = 'Brain: repositories of the services';
/** The subject prefix of a commit Shellie makes when the owner adds a dream's proposals to the brain. */
export const DREAM_PREFIX = 'Brain: dream: ';
export const SQUASH_MESSAGE = 'Brain: changes since the last send';
/** A person changed a bot's page (`bots/<id>.md`); the id follows. */
export const BOT_COMMIT_PREFIX = 'Brain: bot ';
/** A person removed a bot's page: `Brain: bot <id> removed`. An id has no spaces, so no other bot commit reads so. */
export const botRemovedMessage = (id: string): string =>
  `${BOT_COMMIT_PREFIX}${id} removed`;
/** A computer started or stopped taking bot work (`brain/bots.json`). Housekeeping: not shown in History. */
export const BOT_RUNNERS_MESSAGE = 'Brain: bot runners';
/** The Brain keeper noted a pull request it read, a proposal or an answer (`brain/keeper.json`). Housekeeping: not shown in History. */
export const BOT_KEEPER_MESSAGE = 'Brain: bot keeper record';
/**
 * A person accepted a Brain keeper's proposal: its page changed. Reads as a bot commit, as it always did, so what was
 * accepted before History told it apart is told too.
 */
export const keeperAcceptedMessage = (page: string, itemId: number): string =>
  `${BOT_COMMIT_PREFIX}keeper, ${page} from #${itemId}`;
/** A person declined one: the keeper's record alone. Not a bot commit, which an older Shellie would misread. */
export const keeperDeclinedMessage = (page: string, itemId: number): string =>
  `${KEEPER_MESSAGE} declined, ${page} from #${itemId}`;
/** The answer a commit's subject tells of; null for any other. */
export function keeperAnswerSubject(
  subject: string,
): { accepted: boolean; page: string; itemId: string } | null {
  const m = /^Brain: (bot keeper|keeper declined), (.+) from #(\d+)$/.exec(
    subject,
  );
  return m && { accepted: m[1] === 'bot keeper', page: m[2], itemId: m[3] };
}

/**
 * A person saved the project and repository pages from the Project view (Shellie's own code, no agent). Not a job's
 * work on a page: it does not count towards an ontology proposal. History: "described the project".
 */
export const PROJECT_PAGES_MESSAGE = 'Brain: project pages';
/**
 * A `/relate` job's commit: the suggestions for the project's repositories (`brain/project-relations.json`). Not a
 * job subject `parseJobSubject` reads back: it is never run again after a clash. Housekeeping: not shown in History.
 */
export const RELATIONS_SUGGESTED_MESSAGE = 'Brain: project relations suggested';
/** A person dismissed suggestions for the project's repositories, or the last of them was used. Housekeeping. */
export const RELATIONS_DISMISSED_MESSAGE = 'Brain: project relations dismissed';

/**
 * Connecting pages to the parts: Shellie's and a person's commits. `Brain: …` like all of Shellie's, so Health and
 * /sync never take them for hand edits; none is a job subject `parseJobSubject` reads back (`links` is no job kind,
 * and `link` takes no argument), so a clash never queues a link job again: a batch's input lives only in its job.
 */
/** A `link` job's batch: the parts noted on its pages and the record (`jobSubject` of a link job). */
export const LINKS_NOTED_MESSAGE = 'Brain: links noted';
/** A pass was asked for: its record in `brain/page-links.json`. */
export const LINKS_ASKED_MESSAGE = 'Brain: links asked';
/** A pass stopped or failed, or one a quit left running was closed: the record alone, no person's text. */
export const LINKS_ENDED_MESSAGE = 'Brain: links ended';
/** Undo: the values a pass added taken out of its pages. */
export const LINKS_TAKEN_BACK_MESSAGE = 'Brain: links taken back';
/** A person removed one page's link to a repository page. */
export const LINK_REMOVED_MESSAGE = 'Brain: link removed';
/** A person answered one of the questions Shellie was unsure about. */
export const LINK_ANSWERED_MESSAGE = 'Brain: link answered';

/**
 * Who decided, from a mail: Shellie's own commit of `brain/mail-decisions.json` after a mail's capture, from the
 * capture's closing line. `Brain: …` so Health and /sync never take it for a hand edit; not a job subject
 * `parseJobSubject` reads back (`mail` is no job kind), so a clash never runs anything again. Housekeeping: not shown
 * in History.
 */
export const MAIL_DECISIONS_MESSAGE = 'Brain: mail decisions noted';

/**
 * A mail's attachments noted: after they went in, the mail's front matter names what became of each, and the mail's
 * own file is added when all of them went in. `Brain: …` so Health and /sync never take it for a hand edit; not a job
 * subject `parseJobSubject` reads back (`mail` is no job kind), so a clash never runs anything again. Not person-free:
 * like `Brain: add source …`, a clash keeps it as an outside edit. Housekeeping: not shown in History.
 */
export const MAIL_ATTACHMENTS_MESSAGE = 'Brain: mail attachments noted';

/**
 * Ways of working (`wiki/way-*.md`, `sources/ways/`, `sources/way-uses/`). None is a job subject `parseJobSubject` reads back, so a clash
 * never runs a session's reading again. Where a way was seen or used is person-free; what a person set, changed or let in is
 * not: it must not be lost in a clash.
 */
/** Shellie kept where ways the brain has were seen (`jobSubject` of a ways job). */
export const WAYS_LEARNED_MESSAGE = 'Brain: ways learned';
/** Shellie kept in which work ways were followed, or how that work ended. */
export const WAYS_USED_MESSAGE = 'Brain: ways used';
/** A person pinned or removed a way, or took that back. */
export const WAY_SET_MESSAGE = 'Brain: way set';
/** A person changed a way's words. */
export const WAY_CHANGED_MESSAGE = 'Brain: way changed';
/** A person let new ways in at the look, with where they were seen. */
export const WAY_ADDED_MESSAGE = 'Brain: way added';

/** A person kept a design of the live view, or took it off (`brain/live-view.json`). */
export const LIVE_STEPS_KEPT_MESSAGE = 'Brain: live view kept';
export const LIVE_STEPS_OFF_MESSAGE = 'Brain: live view off';

/** A person let in something a task taught (`wiki/lesson-*.md`). Not person-free: a clash must not lose it. */
export const LESSON_KEPT_MESSAGE = 'Brain: lesson kept';
/** A person said that a finding of the Security auditor is fine (`wiki/decision-*.md`). Not person-free either. */
export const DECISION_KEPT_MESSAGE = 'Brain: decision kept';

/** The commits of the brain's ontology jobs and of Shellie's ontology record start with this. */
export const ONTOLOGY_PREFIX = 'Brain: ontology ';
/** A `/ontology propose` job's commit: the proposal file and the record. */
export const ONTOLOGY_PROPOSAL_MESSAGE = `${ONTOLOGY_PREFIX}proposal`;
/** Shellie's own commit of `brain/ontology.json` alone. Housekeeping: not shown in History. */
export const ONTOLOGY_RECORD_MESSAGE = `${ONTOLOGY_PREFIX}record`;
/** A person accepted the proposal: the brain's own module written, the proposal removed, the record. */
export const ONTOLOGY_ACCEPTED_MESSAGE = `${ONTOLOGY_PREFIX}accepted`;
/** A person dismissed the proposal: it is removed and the record stamped. */
export const ONTOLOGY_DISMISSED_MESSAGE = `${ONTOLOGY_PREFIX}dismissed`;
/** A person asked for another proposal: the waiting one is removed before the job runs. */
export const ONTOLOGY_ASKED_AGAIN_MESSAGE = `${ONTOLOGY_PREFIX}asked again`;
/** A person's own change to the brain's module, saved on the Ontology tab. */
export const ONTOLOGY_EDITED_MESSAGE = `${ONTOLOGY_PREFIX}edited`;
/** The latest accept and the back-fill after it put back (Take back). */
export const ONTOLOGY_TAKEN_BACK_MESSAGE = `${ONTOLOGY_PREFIX}taken back`;
/** A `/ontology apply` job's commit, by how many pages it was given. */
export const ontologyApplyMessage = (pages: number) =>
  `${ONTOLOGY_PREFIX}apply (${pages} ${pages === 1 ? 'page' : 'pages'})`;

/** Whether the subject is an `/ontology apply` job's commit. */
export const isOntologyApply = (subject: string) =>
  subject.startsWith(`${ONTOLOGY_PREFIX}apply (`);

/** The pages an apply job's input lists (a JSON array of paths); null when it is not one. */
export function listedPages(input: string | undefined): string[] | null {
  try {
    const v: unknown = JSON.parse(input ?? '');
    return Array.isArray(v) && v.every((x) => typeof x === 'string')
      ? (v as string[])
      : null;
  } catch {
    return null;
  }
}

/** A job named by its commit subject: its kind, source, and a write's target or a settle's conflict id (`target`). */
export type JobRef = {
  kind: BrainJobKind;
  source: string | null;
  /** A write job's target, or a settle job's conflict id (`BrainJob.conflict`). */
  target: string | null;
};

/** A write's target or a settle's conflict id, as a JobRef's `target`; null for every other kind. */
export const jobTarget = (
  j: Pick<BrainJob, 'kind' | 'target' | 'conflict'>,
): string | null =>
  j.kind === 'write'
    ? (j.target ?? null)
    : j.kind === 'settle'
      ? (j.conflict ?? null)
      : null;

/** What a job's commit subject names after its kind: a write's target, a settle's conflict id, another job's source. */
const jobArg = (
  j: Pick<BrainJob, 'kind' | 'source' | 'target' | 'conflict'>,
): string | null =>
  j.kind === 'write' || j.kind === 'settle' ? jobTarget(j) : j.source;

/** The options that queue a job with a JobRef's `target` again: a write's `target`, a settle's `conflict`. */
export const jobTargetOpts = (
  kind: BrainJobKind,
  target: string | null,
): { target?: string; conflict?: string } =>
  !target
    ? {}
    : kind === 'write'
      ? { target }
      : kind === 'settle'
        ? { conflict: target }
        : {};

/**
 * `Brain: <kind>[ <source, target or conflict id>]`; parseJobSubject reads it back. An ontology job's is its own
 * (`Brain: ontology proposal`, `Brain: ontology apply (<n> pages)`, one page `(1 page)`), and a relate job's
 * (`RELATIONS_SUGGESTED_MESSAGE`), a link job's (`LINKS_NOTED_MESSAGE`) and a ways job's (`WAYS_LEARNED_MESSAGE`):
 * never run again after a clash.
 */
export const jobSubject = (
  j: Pick<BrainJob, 'kind' | 'source' | 'target' | 'conflict' | 'input'>,
): string => {
  if (j.kind === 'ontology')
    return j.target === 'apply'
      ? ontologyApplyMessage(listedPages(j.input)?.length ?? 0)
      : ONTOLOGY_PROPOSAL_MESSAGE;
  if (j.kind === 'relate') return RELATIONS_SUGGESTED_MESSAGE;
  if (j.kind === 'link') return LINKS_NOTED_MESSAGE;
  if (j.kind === 'ways') return WAYS_LEARNED_MESSAGE;
  const arg = jobArg(j);
  return `Brain: ${j.kind}${arg ? ` ${arg}` : ''}`;
};

const JOB_KINDS: ReadonlySet<string> = new Set(BRAIN_JOB_KINDS);

/**
 * The job a commit subject came from (`jobSubject`), or null for any other commit: an outside edit, `Brain: index`,
 * `Brain: settle conflict` (the Settle view's own commit).
 */
export function parseJobSubject(subject: string): JobRef | null {
  const m = /^Brain: ([a-z]+)(?: (.+))?$/.exec(subject.trim());
  if (!m || !JOB_KINDS.has(m[1])) return null;
  const kind = m[1] as BrainJobKind;
  const rest = m[2] ?? null;
  if (rest === null) return { kind, source: null, target: null };
  if (kind === 'write') return { kind, source: null, target: rest };
  if (kind === 'settle')
    return rest === 'conflict' ? null : { kind, source: null, target: rest };
  if (SOURCE_JOB_KINDS.has(kind) && rest.startsWith('sources/'))
    return { kind, source: rest, target: null };
  return null;
}

/** A tidy's pages put back as they were before it (Take back). */
export const TIDY_TAKEN_BACK_MESSAGE = 'Brain: tidy taken back';

/**
 * Shellie commits with no person's text in them (the index, a verified stamp, merges, the share files): a clash on
 * their page loses nothing. Any other commit that is not a job's counts as an outside edit, the fold
 * (SQUASH_MESSAGE) and SCRUB_MESSAGE included.
 */
const PERSON_FREE: ReadonlySet<string> = new Set([
  // Shellie's own restore, not a hand edit: a clash on sync makes no note source of it.
  TIDY_TAKEN_BACK_MESSAGE,
  CREATED_MESSAGE,
  INDEX_MESSAGE,
  // Connecting pages to the parts: front matter values and Shellie's record, no person's text. A lost Remove or No
  // comes back on the page; the record's merge keeps the removal, so no pass links the pair again.
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINK_ANSWERED_MESSAGE,
  // Who decided, from a mail: Shellie's record, merged by its own rule.
  MAIL_DECISIONS_MESSAGE,
  MERGE_MESSAGE,
  REDONE_MESSAGE,
  SHARED_FACTS_MESSAGE,
  KEEPER_MESSAGE,
  JOIN_MESSAGE,
  SHARE_MESSAGE,
  // Read from Azure, and the choice of what to read: no person's text in either.
  AZURE_MESSAGE,
  AZURE_CONFIG_MESSAGE,
  // Which repository a service comes from: a choice from a list, merged by its page's own rule.
  SERVICES_ANSWERED_MESSAGE,
  // Names and an order an agent gave, merged by its own rule.
  LIVE_STEPS_KEPT_MESSAGE,
  LIVE_STEPS_OFF_MESSAGE,
  // Where ways were seen and used: Shellie's own record, no page.
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
]);
export const isPersonFree = (subject: string) =>
  PERSON_FREE.has(subject.trim()) ||
  // A proposal, the record, and pages' front matter tagged for what they already say: a clash loses no one's text.
  // A person's edit of the module is their text, like any other change of theirs.
  (subject.startsWith(ONTOLOGY_PREFIX) &&
    subject.trim() !== ONTOLOGY_EDITED_MESSAGE) ||
  subject.startsWith(VERIFIED_PREFIX) ||
  subject.startsWith(DREAM_PREFIX);
