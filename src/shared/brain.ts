import type { Instead } from './secondModel';
import { z } from 'zod';
import { dayLimit, type DayLimit } from './dayLimit';
import { AzureReadResultSchema } from './brainAzure';
import { SHELLIE_PAGE_TYPES, type RELATIONS } from './shelliePages';
import type { BrainJobReason } from './brainJobReason';
import { isUnknownTab, TerminalDefSchema } from './types';

/** Usage and terminals for a brain are attributed to this pseudo task id. */
const BRAIN_TASK_PREFIX = 'brain:';
export const brainTaskId = (brainId: string) =>
  `${BRAIN_TASK_PREFIX}${brainId}`;
export const brainIdOf = (taskId: string | undefined): string | null =>
  taskId?.startsWith(BRAIN_TASK_PREFIX)
    ? taskId.slice(BRAIN_TASK_PREFIX.length)
    : null;

const BrainModelSchema = z.enum(['haiku', 'sonnet', 'opus']);
export type BrainModel = z.infer<typeof BrainModelSchema>;
export const isBrainModel = (model: string): model is BrainModel =>
  BrainModelSchema.safeParse(model).success;

export const BrainAgentSchema = z.enum(['claude', 'opencode', 'codex']);
export type BrainAgent = z.infer<typeof BrainAgentSchema>;
export const BRAIN_AGENT_LABELS: Record<BrainAgent, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex',
};

/**
 * An agent this Shellie does not know must not make the whole file count as damaged: it is set aside in `newerAgent`,
 * and taken back by a Shellie that knows it.
 */
function setAsideNewerAgent(options: unknown): unknown {
  if (typeof options !== 'object' || options === null) return options;
  const { agent, newerAgent, ...rest } = options as Record<string, unknown>;
  const known = (a: unknown) => BrainAgentSchema.safeParse(a).success;
  if (typeof agent === 'string' && !known(agent))
    return { ...rest, newerAgent: agent };
  if (known(newerAgent)) return { ...rest, agent: newerAgent };
  return options;
}

const BrainOptionsShape = z.object({
  contextInTaskMd: z.boolean().default(true),
  addDirForClaude: z.boolean().default(true),
  syncAfterRefresh: z.boolean().default(false),
  weeklyDigest: z.boolean().default(false),
  /** Long reads are written and brought up to date in the background, a few a day (skills v10). */
  writeLongReads: z.boolean().default(false),
  /** Missing page headers, broken links and stale pages are fixed in the background (skills v11). */
  tidyByItself: z.boolean().default(true),
  /** What was learned about ways of working goes into the brain without a yes, where nothing of a person changes (`ways/byItself.ts`). */
  waysByItself: z.boolean().default(true),
  /** Shellie proposes the brain's own ontology module from its pages, and additions later (skills v18). Not the back-fill of an accepted one. */
  proposeOntology: z.boolean().default(true),
  /** Its long reads, letters and what they cite go to the person's phone reading site, encrypted (src/main/reader). */
  sendToPhone: z.boolean().default(false),
  dailyTokenCap: z.number().int().positive().default(500_000),
  /** The daily limit in euros, when it was typed in euros: it goes before `dailyTokenCap`. */
  dailyEurCap: z.number().positive().nullable().optional(),
  /** Unused since 2026-11-26 (the brain terminal never opens by itself; the Brain tab is in a task's row instead). Kept so stored brains still parse. */
  openBrainTerminalOnStart: z.boolean().default(false),
  model: BrainModelSchema.default('sonnet'),
  /** The coding agent that runs the brain's jobs. */
  agent: BrainAgentSchema.default('claude'),
  /**
   * The agent the file named that only a newer Shellie knows. While it is set, `agent` reads Claude Code and the
   * brain's jobs wait; picking a model removes it.
   */
  newerAgent: z.string().optional(),
  /** OpenCode's `provider/model` for the brain's jobs; null uses OpenCode's own default. */
  opencodeModel: z.string().nullable().default(null),
  /** Codex's own name of the model for the brain's jobs; without one, the first that Codex lists. */
  codexModel: z.string().optional(),
  /** A model of its own for a kind of work (`BrainWork`), as agent and model in one string (`shared/brainWork.ts`). */
  workModels: z.record(z.string(), z.string()).optional(),
  /** Agent and model in one string, for the work it starts by itself while a budget holds the first; absent: that waits. */
  secondModel: z.string().optional(),
});
export const BrainOptionsSchema = z.preprocess(
  setAsideNewerAgent,
  BrainOptionsShape,
);
export type BrainOptions = z.infer<typeof BrainOptionsSchema>;
/** What Shellie starts by itself stops at this share of the brain's day: the rest is for what a person asks. */
export const OWN_WORK_SHARE = 0.8;
export const brainLimitOf = (
  o: Pick<BrainOptions, 'dailyTokenCap' | 'dailyEurCap'>,
): DayLimit => dayLimit(o.dailyTokenCap, o.dailyEurCap);
/** The options that change for this limit. */
export const brainLimitPatch = (l: DayLimit): Partial<BrainOptions> =>
  l.kind === 'eur'
    ? { dailyEurCap: l.perDay }
    : { dailyTokenCap: l.perDay, dailyEurCap: null };

/**
 * `provider/model` (slashes allowed after the provider: `openrouter/vendor/model`) with no spaces or shell characters:
 * a typed model reaches OpenCode's command line as `-m`.
 */
const OPENCODE_MODEL = /^[\w.-]+\/[\w.:/-]+$/;
export const isOpencodeModel = (model: string): boolean =>
  OPENCODE_MODEL.test(model);
/** The model to pass as `-m`: null (OpenCode's default) when it is unset or not a valid `provider/model`. */
export const opencodeModelArg = (model: string | null): string | null =>
  model !== null && isOpencodeModel(model) ? model : null;

export const BrainWikiSchema = z.object({
  wikiId: z.string(),
  wikiName: z.string(),
  type: z.enum(['projectWiki', 'codeWiki']),
  repositoryId: z.string(),
  gitUrl: z.string(),
  version: z.string(),
  mappedPath: z.string(),
  /** '/' for the wiki root, else the page path as the pages API gives it ('/Customers/Acme/Second brain'). */
  rootPath: z.string(),
});
export type BrainWiki = z.infer<typeof BrainWikiSchema>;

/** A Confluence space a brain follows, or one page of it with everything under it. */
export const ConfluenceWikiSchema = z.object({
  kind: z.literal('confluence'),
  siteUrl: z.string().regex(/^https:\/\/[a-z0-9-]+\.atlassian\.net$/),
  spaceId: z.string(),
  spaceKey: z.string(),
  spaceName: z.string(),
  /** Null: the whole space. */
  rootPageId: z.string().nullable(),
  rootTitle: z.string().nullable(),
});
export type ConfluenceWiki = z.infer<typeof ConfluenceWikiSchema>;
export const WikiChoiceSchema = z.union([
  ConfluenceWikiSchema,
  BrainWikiSchema,
]);
export type WikiChoice = z.infer<typeof WikiChoiceSchema>;

/**
 * How git signs in to a `repo` home when not as the machine's git does by itself: as an account of the GitHub CLI
 * (its token is asked from `gh` each time), with a token typed for this brain (kept encrypted in main), or with
 * the machine's GitHub sign-in made inside Shellie (`user` is for display: the machine has one such sign-in).
 */
const BrainRepoSignInSchema = z.union([
  z.object({ kind: z.literal('gh'), user: z.string() }),
  z.object({ kind: z.literal('shellie'), user: z.string() }),
  z.object({ kind: z.literal('token') }),
]);
export type BrainRepoSignIn = z.infer<typeof BrainRepoSignInSchema>;

/** Where a shared brain lives and how it is doing; null on a brain that is not shared. Re-exported by brainShare. */
export const BrainSharingSchema = z.object({
  /**
   * `repo`: a git repo the person made themselves on any host (GitHub, …), named by its address; no `repositoryId`.
   * `folder`: a OneDrive-synced Teams channel folder (no git remote: `remoteUrl` and `repositoryId` are empty).
   * `customer`: with the project the brain is for. In a GitHub project (`sharedOnGithub`) there is no
   * `repositoryId`, and `homeProject` is the repo's name.
   */
  home: z.enum(['customer', 'company', 'repo', 'folder']),
  remoteUrl: z.string(),
  repositoryId: z.string(),
  homeOrganizationUrl: z.string(),
  homeProject: z.string(),
  /**
   * A `repo` home's sign-in. Null: git as it is on the machine, which opened the repo at the share or the join. Absent
   * (from before that was recorded): a GitHub project's token for the repo's owner when there is one, else the same.
   */
  signIn: BrainRepoSignInSchema.nullable().optional(),
  /**
   * With `unauthorized` on a brain signed in through Shellie's GitHub sign-in: whether GitHub no longer takes that
   * sign-in (true: the person signs in again) or still does (false: the account lost the repo). Absent: not known.
   */
  signInEnded: z.boolean().optional(),
  joinedAt: z.string(),
  lastPullAt: z.string().nullable(),
  lastPushAt: z.string().nullable(),
  status: z.enum([
    'ok',
    'pending',
    'held',
    'unreachable',
    'unauthorized',
    'noOneDrive',
    'noFolder',
    'newer',
  ]),
  heldFile: z.string().nullable(),
  /**
   * Why a push is held: a possible secret in `heldFile`, a scan that could not run (`unchecked`), or on a `folder` home
   * the removal of a secret that did not finish (`scrub`).
   */
  heldReason: z.enum(['secret', 'unchecked', 'scrub']).nullable().optional(),
  /** Commits not yet on the server (`origin/main..HEAD`). Filled in when a view is built; never stored. */
  ahead: z.number().int().optional(),
  /** Only on a `folder` home. */
  folder: z
    .object({
      /** 'Shellie brain - X': absolute, on this machine. */
      path: z.string(),
      /** brain.json's id. */
      id: z.string(),
      installDir: z.string(),
      waiting: z
        .array(z.object({ from: z.string(), since: z.string() }))
        .default([]),
      dirtySince: z.string().nullable().default(null),
      dirtyFile: z.string().nullable().default(null),
      missing: z.number().int().default(0),
      wholeError: z.string().nullable().default(null),
      /** Since when syncs fail; a sync that gets through clears it. */
      failedSince: z.string().nullable().default(null),
      /** Losses closed without a redo. */
      left: z.number().int().default(0),
      /** Whether OneDrive synced the folder when it was chosen; the person can have taken one it does not. */
      synced: z.boolean().default(true),
    })
    .optional(),
});
export type BrainSharing = z.infer<typeof BrainSharingSchema>;

export const BrainSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  connectionId: z.string().min(1),
  project: z.string().min(1),
  /** The project's own id, the same for everybody who has this brain; one made or joined before 2027 may have none. */
  projectId: z.string().min(1).optional().catch(undefined),
  path: z.string().min(1),
  wiki: BrainWikiSchema.nullable().default(null),
  /**
   * The Confluence wiki it follows instead; at most one of the two is set. A field of its own, as an older Shellie
   * cannot read `brains.json` at all when `wiki` has a shape it does not know.
   */
  confluence: ConfluenceWikiSchema.nullable().default(null).catch(null),
  sharing: BrainSharingSchema.nullable().default(null),
  templatesVersion: z.number().int().default(0),
  options: BrainOptionsSchema.prefault({}),
  /** A tab of an agent only a newer Shellie knows is left out. */
  terminal: z
    .preprocess(
      (t) => (isUnknownTab(t) ? null : t),
      TerminalDefSchema.nullable(),
    )
    .default(null),
  createdAt: z.string(),
  lastRefreshAt: z.string().nullable().default(null),
  lastDigestAt: z.string().nullable().default(null),
  /**
   * When its ways of working were last looked at together (the weekly look), on this computer: what that proposes waits
   * here only, so it is not one of the facts a shared brain's computers share.
   */
  lastReflectAt: z.string().nullable().default(null),
  /** Kept but quiet: out of the nav, no task gets it, no scheduled work, no jobs. Settings lists it for Restore. */
  archived: z.boolean().default(false),
  /**
   * The one-time pass over sources added before picture coverage (templates v6): when it started, how many sources it
   * queued and which (fixed at its first run), the sources whose job finished, failed runs per source, and when it was
   * over. Null until it starts.
   */
  picturePass: z
    .object({
      startedAt: z.string(),
      total: z.number().int(),
      sources: z.array(z.string()).default([]),
      done: z.array(z.string()),
      failures: z.record(z.string(), z.number().int()).default({}),
      finishedAt: z.string().nullable(),
    })
    .nullable()
    .default(null),
  /** The pass that writes the brain's book: how many runs it has had. Null until it starts. */
  bookPass: z.object({ attempts: z.number().int() }).nullable().default(null),
  /**
   * Long reads written by themselves (`writeLongReads`): failed runs per target with the day of the last one, and
   * how many were started on `day` (days are local `yyyy-mm-dd`). Null until the first one.
   */
  readsPass: z
    .object({
      failures: z
        .record(
          z.string(),
          z.object({ count: z.number().int(), day: z.string() }),
        )
        .default({}),
      day: z.string().nullable().default(null),
      started: z.number().int().default(0),
    })
    .nullable()
    .default(null),
  /**
   * The last read of the brain's Azure environments on this computer (lists of names cut at 50), for the Azure
   * section and the daily read. Machine-local like the other pass records: never in the brain. A stopped read is not
   * kept. Null until the first read, and when a stored one does not read.
   */
  azureLast: AzureReadResultSchema.nullable().default(null).catch(null),
  /** Its project was made from a repository, and the pages that say so are not written yet (GitHub was out of reach). */
  ownPagesWait: z.literal(true).optional().catch(undefined),
});
export type Brain = z.infer<typeof BrainSchema>;

/** Whether a brain's skills are at least of version `v`. */
const from =
  (v: number) =>
  (brain: Pick<Brain, 'templatesVersion'>): boolean =>
    brain.templatesVersion >= v;

/** The skills version that cites and marks pictures: pictures jobs, Re-evaluate and the one-time pass need it. */
const PICTURES_TEMPLATES = 6;
/** Whether the brain's skills can re-evaluate pictures (templates v6 or later). */
export const picturesReady = from(PICTURES_TEMPLATES);

/** The skills version that has the OpenCode commands: a brain on OpenCode needs it. */
export const OPENCODE_TEMPLATES = 7;
/** Whether the brain's skills include the OpenCode commands (templates v7 or later). */
export const opencodeReady = from(OPENCODE_TEMPLATES);
const SKILLS_FIT: Record<
  BrainAgent,
  (brain: Pick<Brain, 'templatesVersion'>) => boolean
> = {
  claude: () => true,
  opencode: opencodeReady,
  // It is given the skills as text, as Claude Code is.
  codex: () => true,
};
/**
 * Whether the brain's jobs can run on its agent: not on one only a newer Shellie knows; Claude Code and Codex
 * always, OpenCode from templates v7.
 */
export const agentReady = (
  brain: Pick<Brain, 'options' | 'templatesVersion'>,
) => !brain.options.newerAgent && SKILLS_FIT[brain.options.agent](brain);
/** Why a brain with `newerAgent` waits. */
export const NEWER_AGENT_WORDS =
  'This brain runs on an agent that this Shellie does not know. Update Shellie, or choose another model.';
/** What a brain with `newerAgent` is said to run on. */
export const UNKNOWN_AGENT = 'an unknown agent';
/** The brain's own model for its agent, by the agent's own name for it; null: the agent's default. */
export function brainModel({
  options: o,
}: Pick<Brain, 'options'>): string | null {
  switch (o.agent) {
    case 'claude':
      return o.model;
    case 'opencode':
      return o.opencodeModel;
    case 'codex':
      return o.codexModel ?? null;
  }
}

/** The skills version that has the book skill: the book needs it. */
export const BOOK_TEMPLATES = 8;
/** Whether the brain's skills can write the book (templates v8 or later). */
export const bookReady = from(BOOK_TEMPLATES);
/** The skills version that writes whole conflicts and has `/settle`: the Settle view's actions need it. */
export const SETTLE_TEMPLATES = 9;
/** Whether the brain's skills can settle conflicts (templates v9 or later). */
export const settleReady = from(SETTLE_TEMPLATES);
/** The skills version that has `/write`: long reads and letters need it. */
export const WRITE_TEMPLATES = 10;
/** Whether the brain's skills can write long reads (templates v10 or later). */
export const writeReady = from(WRITE_TEMPLATES);
/** The skills version that has `/tidy`: Shellie fixing a brain's small problems by itself needs it. */
export const TIDY_TEMPLATES = 11;
/** Whether the brain's skills can tidy (templates v11 or later). */
export const tidyReady = from(TIDY_TEMPLATES);
/** The skills version that knows `sources/azure/`: older skills fold the Azure files into wiki pages on `/sync`. */
const AZURE_TEMPLATES = 17;
/** Whether the brain may read Azure (templates v17 or later). */
export const azureReady = from(AZURE_TEMPLATES);
/** The skills version that follows `ontology/*.yaml`: older skills write pages without knowing the modules. */
export const ONTOLOGY_TEMPLATES = 18;
/** Whether the brain's skills follow the ontology (templates v18 or later). */
export const ontologyReady = from(ONTOLOGY_TEMPLATES);
/** The skills version that ships `ontology/shellie-project.yaml`: older brains have no project or repository kinds. */
export const PROJECT_TEMPLATES = 20;
/** Whether the brain has Shellie's project module (templates v20 or later): the project and its repositories need it. */
export const projectReady = from(PROJECT_TEMPLATES);
/** The skills version that has `/link`: connecting pages to the parts (their repository pages) needs it. */
const LINK_TEMPLATES = 21;
/** Whether the brain's skills can connect pages to the parts (templates v21 or later). */
export const linkReady = from(LINK_TEMPLATES);
/** The skills version that knows mails: only the newest message is said by its sender (v22). */
const MAIL_TEMPLATES = 22;
/** Whether the brain's skills capture mails as they should (templates v22 or later). */
export const mailReady = from(MAIL_TEMPLATES);
/** The skills version that knows ways of working: `ontology/shellie-ways.yaml` and `/ways` (v23). */
export const WAYS_TEMPLATES = 23;
/** Whether the brain's skills know ways of working (templates v23 or later). */
export const waysReady = from(WAYS_TEMPLATES);
/** The skills version whose `/ways` also says which steps of the given ways were followed (v24). */
export const USES_TEMPLATES = 24;
/** Whether the brain's skills say how the given ways were used (templates v24 or later). */
export const usesReady = from(USES_TEMPLATES);
/** The skills version whose `/ways` also learns from what reviewers asked on a pull request, and looks at all ways (v25). */
export const REVIEW_TEMPLATES = 25;
/** Whether the brain's skills learn ways from a review and look at all ways once a week (templates v25 or later). */
export const reviewReady = from(REVIEW_TEMPLATES);
/** The skills version that ships `ontology/shellie-running.yaml` and says how to read what runs (v33). */
export const RUNNING_TEMPLATES = 33;
/** Whether the brain has pages for what runs (templates v33 or later): reading an environment's traffic needs it. */
export const runningReady = from(RUNNING_TEMPLATES);
/** The skills version that has `/steps`: the steps above what runs in the live view (v36). */
const DESIGN_TEMPLATES = 36;
/** Whether the brain's skills can design the live view (templates v36 or later). */
export const designReady = from(DESIGN_TEMPLATES);
/** The skills version from which every app, database and the like that Azure lists has a page, seen in a log or not (v35). */
const RESOURCE_PAGE_TEMPLATES = 35;
/** Whether those pages are written: a colleague's older Shellie would take them out again. */
export const resourcePagesReady = from(RESOURCE_PAGE_TEMPLATES);
/** The skills version from which work that was given ways always leaves a use, with what it cost (v26). */
export const SIGNALS_TEMPLATES = 26;
/** Whether the brain keeps what was given and what the work cost (templates v26 or later). */
export const signalsReady = from(SIGNALS_TEMPLATES);
/** The skills version whose `/ways` also gives a route the agent took unasked, a bot's too (v27). */
export const OWN_TEMPLATES = 27;
/** Whether the brain's skills learn from an agent's own route (templates v27 or later). */
export const ownReady = from(OWN_TEMPLATES);
/** The skills version whose `/ways` also says what a session taught, for a person's yes (v28). */
export const LESSONS_TEMPLATES = 28;
/** Whether one look at a session gives lessons too (templates v28 or later). */
export const lessonsReady = from(LESSONS_TEMPLATES);
/** The skills version whose `/ways` also says at which moment of the work a way helps (v29). */
const MOMENTS_TEMPLATES = 29;
/** Whether the brain's skills know the moments of the work (templates v29 or later). */
export const momentsReady = from(MOMENTS_TEMPLATES);
/** From this version on the weekly look also reads what Shellie's own reviewer sent back. */
const FINDINGS_TEMPLATES = 30;
export const findingsReady = from(FINDINGS_TEMPLATES);
/** From this version on a look back is shown the rules of the repositories, and says which way one says already. */
const RULES_TEMPLATES = 32;
export const rulesReady = from(RULES_TEMPLATES);
/** The job that makes a brain's first book: a sync in the background lane, run with the `book` argument. */
export const isBookJob = (j: Pick<BrainJob, 'kind' | 'background'>) =>
  j.kind === 'sync' && j.background;

/** OpenCode session titles of the brain's headless jobs start with this, so the terminal never takes one for its own. */
export const BRAIN_JOB_TITLE = 'Shellie brain job';

/** A question for the brain's read-only ask skill: the `/ask` command on Claude Code and Codex (Shellie hands the skill over as text), plain text on OpenCode (a `/` message is not reliably run there). */
export function askPrompt(agent: BrainAgent, q: string): string {
  switch (agent) {
    case 'claude':
    case 'codex':
      return `/ask ${q}`;
    case 'opencode':
      return `Load the ask skill and answer from this brain, reading only: ${q}`;
  }
}

export const BrainsFileSchema = z.object({
  brains: z.array(BrainSchema).default([]),
});
export type BrainsFile = z.infer<typeof BrainsFileSchema>;

export const SourceTypeSchema = z.enum([
  'sow',
  'deck',
  'doc',
  'transcript',
  'note',
  'mail',
  'task',
  'wiki-page',
  /** Shellie's own note of what a dream found; never added by a person. */
  'dream',
]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

/**
 * A finding on a page: Shellie finds `broken-link`, `stale`, `uncaptured`, `frontmatter` and `picture` (on a source)
 * itself on every Health read; `/lint` writes `contradiction` and `scope-change` into state. `orphan` is a kind older lints wrote.
 */
export const BrainFindingSchema = z.object({
  kind: z.enum([
    'contradiction',
    'orphan',
    'broken-link',
    'stale',
    'uncaptured',
    'scope-change',
    'frontmatter',
    'picture',
    'ontology',
  ]),
  page: z.string(),
  /** How the page is titled on screen when not by its file name: one of Shellie's own pages, by its title. */
  title: z.string().optional(),
  detail: z.string(),
  /** What the finding is about, for the UI to act on (never its words): pictures that never reached the agent. */
  code: z.enum(['pictures-dropped']).optional(),
  at: z.string(),
  /** A contradiction or scope change as `/lint` (skills v9) writes it, kept as written: `conflictOf` reads it. */
  conflict: z.unknown().optional(),
});
export type BrainFinding = z.infer<typeof BrainFindingSchema>;

/** The findings a person settles in the Settle view; Shellie's own kinds have their own buttons. */
export const CONFLICT_KINDS: ReadonlySet<BrainFinding['kind']> = new Set([
  'contradiction',
  'scope-change',
]);
export type ConflictKind = 'contradiction' | 'scope-change';

/** The findings a tidy fixes without anyone: what Shellie's own check names exactly and an agent can repair. */
export const TIDY_KINDS: ReadonlySet<BrainFinding['kind']> = new Set([
  'frontmatter',
  'broken-link',
  'stale',
]);
/** One finding across checks (its time changes on every check): what brain/tidy.json keys its attempts by. */
export const findingKey = (
  f: Pick<BrainFinding, 'kind' | 'page' | 'detail'>,
): string => `${f.kind}\u0001${f.page}\u0001${f.detail}`;

export const ConflictClaimSchema = z.object({
  page: z.string().min(1),
  quote: z.string(),
  source: z.string().nullable().default(null),
  date: z.string().nullable().default(null),
});
export type ConflictClaim = z.infer<typeof ConflictClaimSchema>;

/** Two claims that disagree, as one question: for a scope change, `a` is the agreed scope and `b` the new source. */
const ConflictSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  claims: z.object({ a: ConflictClaimSchema, b: ConflictClaimSchema }),
  suggestion: z
    .object({
      pick: z.enum(['a', 'b', 'both', 'neither']).nullable().default(null),
      reason: z.string().default(''),
    })
    .nullable()
    .default(null),
  /** The decision page a newer source disagrees with again: shown as open despite that settle. */
  reopens: z.string().nullable().default(null),
});
export type Conflict = z.infer<typeof ConflictSchema>;

/** The finding's conflict when lint wrote a whole one; null for an older or malformed finding. */
export function conflictOf(f: BrainFinding): Conflict | null {
  const r = ConflictSchema.safeParse(f.conflict);
  return r.success ? r.data : null;
}

/** The finding's conflict id, or for an older finding its kind, page and words. */
export const conflictIdOf = (f: BrainFinding): string =>
  conflictOf(f)?.id ?? `${f.kind}:${f.page}:${f.detail}`;

/** What the person chose: a/b/both/neither for a contradiction, accept/keep for a scope change, write for an older finding. */
const SettleChoiceSchema = z.enum([
  'a',
  'b',
  'both',
  'neither',
  'accept',
  'keep',
  'write',
]);
export type SettleChoice = z.infer<typeof SettleChoiceSchema>;

/** Everything the `/settle` skill needs, kept until the settle is done so it can run again. */
export const SettleDecisionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['contradiction', 'scope-change']),
  page: z.string(),
  question: z.string(),
  detail: z.string(),
  claims: z
    .object({ a: ConflictClaimSchema, b: ConflictClaimSchema })
    .nullable(),
  choice: SettleChoiceSchema,
  /** How both fit, or what is true (both, neither, write). */
  text: z.string().nullable(),
  why: z.string().nullable(),
  /** The source holding someone's answer, when the conflict was parked and answered. */
  answer: z.string().nullable(),
});
export type SettleDecision = z.infer<typeof SettleDecisionSchema>;

/** An open or parked conflict for the Settle view; `conflict` is null for an older finding (detail only). */
export type BrainConflictRow = {
  id: string;
  kind: ConflictKind;
  page: string;
  detail: string;
  at: string;
  conflict: Conflict | null;
  /** Someone's reply to the question asked, kept as a source for the settle to read. */
  answer?: { path: string; text: string } | null;
  /** Who found it: lint (the default), or a dream that raised it. */
  by?: 'lint' | 'dream';
};
export type ParkedConflictRow = BrainConflictRow & {
  question: string;
  parkedAt: string;
};
type SettledConflictRow = {
  id: string;
  question: string;
  choice: SettleChoice;
  text: string | null;
  at: string;
  status: 'pending' | 'done' | 'failed';
  /** The decision page the settle wrote, once done. */
  page: string | null;
  /** A failed settle's words from an older record (or for an older Shellie); `failure` is worded in the window. */
  error: string | null;
  /** Why a failed settle failed; `elsewhere` when another computer ran it. */
  failure?: {
    reason: BrainJobReason;
    agent: BrainAgent;
    failedIn?: 'start' | 'agent' | 'output';
    elsewhere: boolean;
  };
};
/** `answers`: the answer sources of pending or failed settles, which count as in flight rather than uncaptured. */
export type BrainConflicts = {
  open: BrainConflictRow[];
  parked: ParkedConflictRow[];
  settled: SettledConflictRow[];
  answers: string[];
};

export const BrainStateSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  lastSyncCommit: z.string().nullable().default(null),
  lastLintAt: z.string().nullable().default(null),
  captured: z
    .record(
      z.string(),
      z.object({ at: z.string(), sessionId: z.string().nullable() }),
    )
    .default({}),
  findings: z.array(BrainFindingSchema).default([]),
});
export type BrainState = z.infer<typeof BrainStateSchema>;

/** `capture`, `retract`, `lessons` and `pictures` take a source path; the others run on the whole brain. */
export const BRAIN_JOB_KINDS = [
  'capture',
  'sync',
  'lint',
  'digest',
  'retract',
  'lessons',
  'pictures',
  /** A conflict the person settled: runs `/settle` with the decision kept in brain/conflicts.json. */
  'settle',
  /** A long read written or brought up to date: runs `/write` on the job's `target`. */
  'write',
  /** Shellie's own fixable findings repaired: runs `/tidy` with the findings as its input. */
  'tidy',
  /** The brain's own ontology proposed (`/ontology propose`) or applied to listed pages (`/ontology apply`). */
  'ontology',
  /**
   * How the project's repositories relate, suggested on a person's word (`/relate`, the repositories as its input):
   * writes `brain/project-relations.json` and nothing else.
   */
  'relate',
  /**
   * Which repository each page is about, on a person's word (`/link`, the repositories and a batch of page texts over
   * stdin): the agent has no tools and answers with JSON; Shellie writes only `livesInRepository` itself.
   */
  'link',
  /**
   * Which ways of working a session shows (`/ways`, the work, the known ways and a digest over stdin): the agent has
   * no tools and answers with JSON; Shellie writes the way pages and `sources/ways/` itself.
   */
  'ways',
  /**
   * The steps of what the project's app does, for its live view (`/steps`, what runs over stdin): the agent has no
   * tools and answers with JSON, which waits outside the brain until a person keeps it. `input`: what they asked for.
   */
  'steps',
] as const;
export type BrainJobKind = (typeof BRAIN_JOB_KINDS)[number];
export const SOURCE_JOB_KINDS: ReadonlySet<BrainJobKind> = new Set([
  'capture',
  'retract',
  'lessons',
  'pictures',
]);
export type BrainJob = {
  id: string;
  brainId: string;
  kind: BrainJobKind;
  source: string | null;
  /** `stopped`: by the person (Stop), which is not a failure; nothing it did was kept. */
  status: 'queued' | 'running' | 'done' | 'failed' | 'paused' | 'stopped';
  startedAt: string | null;
  endedAt: string | null;
  sessionId: string | null;
  result: string | null;
  error: string | null;
  /** Runs only when no other job is queued (the one-time pass over earlier sources). */
  background: boolean;
  /** The agent that runs this job, taken from the brain when it is queued and again when it starts. */
  agent: BrainAgent;
  /** The model this one job runs on (a capture added with Capture with); null is the brain's. One for the other agent is ignored. */
  model: string | null;
  /** A settle job's conflict id. */
  conflict?: string;
  /**
   * What a write job writes (`writeTarget`): a chapter, a topic, or the long read it brings up to date. An ontology
   * job's mode: `propose` or `apply`.
   */
  target?: string;
  /**
   * An ontology job's argument after its mode, a JSON array: the pages to tag (`apply`), the questions (`propose`). A
   * relate job's argument: the repositories (`RelateInput`).
   */
  input?: string;
  /** How many times the job ran again because its output clashed with a colleague's change (shared brains). */
  replays: number;
  /** Why it was queued, when the run log needs to know: `refresh`, a sync after a wiki refresh (its wiki channel). */
  cause?: 'refresh';
  /**
   * True when a person's own action queued it (Run now, adding a source, Tidy, Write, Settle, Remove, Share); absent
   * when Shellie queued it by itself. Not the background lane: a job of either lane can be either.
   */
  byHand?: boolean;
  /**
   * Where a failed job failed: `start` before its agent ran (the brain's folder, the pull and the commit of outside
   * edits, the job's own preparation), `agent` in the agent's run (its process, the time limit, its result), `output`
   * while its output was kept (the commit and a job's own checks of it). Absent on any other job.
   */
  failedIn?: 'start' | 'agent' | 'output';
  /** Why a failed job failed, set by main (`brainJobReason`); the window shows its words, never the raw error. */
  reason?: BrainJobReason;
  /**
   * What a queued job waits for besides its turn: a monthly budget that is used up (`budget`), or tomorrow, as today's
   * share of that budget is used (`today`) or the rest of today's limit is kept for the person (`limit`), or its agent's plan that is at its limit (`plan`).
   */
  waitsFor?: 'budget' | 'today' | 'limit' | 'plan';
  /** It runs on the brain's second model `by` (agent and model in one string): why. */
  instead?: Instead & { by: string };
  /** The model it ran on, as its agent names it; none while OpenCode chose. */
  ranOn?: string;
};

/** Whether the path is a long read (`reads/<name>.md`), not a letter. No backslash: on Windows it is a separator. */
export const isLongRead = (p: string) => /^reads\/[^/\\]+\.md$/.test(p);
/** Whether the path is a letter about a long read (`reads/letters/<name>.md`). */
export const isLetter = (p: string) => /^reads\/letters\/[^/\\]+\.md$/.test(p);
/** A topic for a long read is one line a person typed. */
export const MAX_TOPIC = 200;
/** What a `write` job is for: a long read on a chapter of the book, on a topic, or an existing one brought up to date. */
export type WriteTarget =
  | { chapter: string }
  | { topic: string }
  | { update: string };
/** A target as a job carries it: `chapter:<title>`, `topic:<text>`, or the long read's path for an update. */
export const writeTarget = (t: WriteTarget): string =>
  'chapter' in t
    ? `chapter:${t.chapter}`
    : 'topic' in t
      ? `topic:${t.topic}`
      : t.update;
/** The target a job carries, or null when it is none of the three. */
export function parseWriteTarget(target: string): WriteTarget | null {
  if (target.startsWith('chapter:')) return { chapter: target.slice(8) };
  if (target.startsWith('topic:')) return { topic: target.slice(6) };
  return isLongRead(target) ? { update: target } : null;
}

/** A long read as the Read view lists it. */
export type BrainReadRow = {
  path: string;
  title: string;
  summary: string;
  /** The book chapter it is the long read of, as the book titles it now; null for a topic or a chapter that is gone. */
  chapter: string | null;
  /** What the person asked for, for a read on a topic. */
  topic: string | null;
  /** The day it was written or last brought up to date, as written. */
  written: string | null;
  minutes: number;
  /** A hash of the file: a reader's mark is for this text. */
  hash: string;
  /** Pages changed, gone or new since it was written; empty when it is up to date. */
  stale: string[];
};
/** A letter about what changed in a long read. */
export type BrainLetterRow = {
  path: string;
  title: string;
  /** The long read it is about. */
  read: string;
  written: string | null;
  minutes: number;
  hash: string;
};
export type BrainReads = { reads: BrainReadRow[]; letters: BrainLetterRow[] };
export type PictureStatus =
  | 'described'
  | 'skipped'
  | 'missing'
  | 'dropped'
  | 'accepted';
/** One picture of a source and what became of it: a stored file, or a drop the converter could not deliver. */
export type PictureRow = {
  /** Repo-relative picture file; null for a drop (no file). */
  path: string | null;
  /** 'Slide 4', 'Page 3', 'Slide layouts and master', 'Picture 2', 'Wiki attachment'. */
  label: string;
  /** From the source's `![alt](path)`, null when none. */
  alt: string | null;
  status: PictureStatus;
  /** Wiki pages citing it (described). */
  pages: string[];
  /** Skip reason, or drop reason. */
  reason: string | null;
  /** Drops only. */
  fix: string | null;
  /** Drops only, the key used to accept it. */
  where: string | null;
};
export type PictureCounts = {
  total: number;
  described: number;
  skipped: number;
  missing: number;
  dropped: number;
  accepted: number;
  /** PDF images too small to extract: counted, never a row. */
  tiny: number;
};
export type SourcePictures = {
  source: string;
  counts: PictureCounts;
  rows: PictureRow[];
};

/** How many wiki pages and sources a brain has (`brain:counts`). */
export type BrainCounts = { pages: number; sources: number };

export type BrainSourceRow = {
  path: string;
  type: SourceType;
  ingestedAt: string;
  captured: boolean;
  original: string | null;
  /** What the file holds, in one line; null for wiki pages and older sources. */
  contents: string | null;
  /** What the person who added it said about it, or null. */
  note: string | null;
  /** A mail's sender as written in it (`Name <address>`), and its subject; absent for other sources. */
  from?: string;
  subject?: string;
  /** An attachment's mail: the path of the mail's source. */
  attachedTo?: string;
};
export type BrainHealth = {
  state: BrainState | null;
  stateError: string | null;
  /** Shellie's own findings (computed now), then the lint's from state (`contradiction`, `scope-change`). */
  findings: BrainFinding[];
  /** Where the pages and modules do not fit the ontology (kind `ontology`): report only, apart from `findings`. */
  ontology: BrainFinding[];
  /** Pages under wiki/. */
  pages: number;
  uncaptured: number;
  mirrorPages: number;
  outsideEdits: string[];
  queuePaused: 'cap' | null;
  /** Why queued jobs wait for the user (an OpenCode brain on skills older than v7); null when they run. */
  queueHeld: string | null;
  costEurToday: number;
  tokensToday: number;
  /** Some of today's use has no price, so `costEurToday` is too low. */
  unpricedToday?: true;
  /** The pictures of all sources, summed (accepted drops and tiny images are not gaps). */
  pictures: PictureCounts;
  tidy: BrainTidy;
};
/** The findings a tidy takes care of, apart from `findings` (what a person acts on). */
export type BrainTidy = {
  /** Waiting for a tidy, or being fixed by the one that runs. */
  fixable: BrainFinding[];
  /**
   * Left as they are: two tidies did not fix them, the person took their fix back, or they are on a way of working,
   * which no job may change.
   */
  setAside: BrainFinding[];
  /** The newest tidy of the last day that was not taken back; null when there is none. */
  last: { commit: string; at: string } | null;
};
/** `health` (git, the ledger and the sources read) only from `brain:get`; null from the lists and the other channels. */
export type BrainView = Brain & {
  health: BrainHealth | null;
  jobs: BrainJob[];
  /** A shared brain's keeper and members, from its `brain/origin.json` and `members.json`; null for a local brain. */
  keeper: BrainKeeper | null;
  /** A brain whose skills are newer than this Shellie knows (a colleague's update, or an older Shellie installed again): its jobs wait. */
  newerShellie: boolean;
  /** Who is signed in on this computer to the Confluence site it follows; null: nobody, or it follows none. */
  confluenceEmail: string | null;
  /** When that sign-in was given: what an earlier refresh said of the sign-in no longer holds. */
  confluenceSignedInAt: string | null;
};

/** Who keeps a shared brain (`me`: this install) and the members who could take it over (the keeper left out). */
export type BrainKeeper = {
  installId: string;
  name: string;
  me: boolean;
  members: { installId: string; name: string }[];
};

export {
  isShelliePageType,
  SHELLIE_PAGE_TYPES,
  type ShelliePageType,
} from './shelliePages';

/** Whether a brain is one of a connection's project that takes work (not archived). */
export const isProjectBrain = (
  b: Pick<Brain, 'connectionId' | 'project' | 'archived'>,
  connectionId: string,
  project: string,
): boolean =>
  b.connectionId === connectionId && b.project === project && !b.archived;

/**
 * The brain of a connection's project: the first brain of that connection and project that is not archived. The one
 * rule for which brain a task (`BrainStore.forProject`), the New task screen, Settings › project and the project
 * report use.
 */
export function projectBrainOf<
  B extends Pick<Brain, 'connectionId' | 'project' | 'archived'>,
>(
  brains: readonly B[],
  connectionId: string | null,
  project: string | null | undefined,
): B | null {
  if (!connectionId || !project) return null;
  return brains.find((b) => isProjectBrain(b, connectionId, project)) ?? null;
}

/** What Shellie answers when anything but a person in the Project view would change one of Shellie's pages. */
export const SHELLIE_PAGES_REFUSAL =
  "This page is Shellie's own. The project and its repositories are changed in the Project view; the services come from Azure.";

/** What Shellie answers when a bot or a dream would change or add the page of a way of working. */
export const WAYS_REFUSAL =
  'Ways of working are changed on the Ways of working tab.';

/** What Shellie answers when a bot or a dream would change or add a page with the name of a file that tells an agent what to do. */
export const PAGE_NAME_REFUSAL =
  'A page cannot be named claude, agents or context. Use a longer name, such as claude-code.';

/** Page types by file name (Shellie's own kinds by `type:`), in the order the front page shows them. */
export const BRAIN_PAGE_TYPES = [
  'shellieProject',
  'shellieRepository',
  'subject',
  'account',
  'scope',
  'component',
  'shellieService',
  'shellieSystem',
  'glossary',
  'decision',
  'meeting',
  'lesson',
  'way',
  'digest',
  'other',
] as const;
export type BrainPageType = (typeof BRAIN_PAGE_TYPES)[number];

/** Page types that stay at the back of the book, outside its chapters. */
export const BACK_OF_BOOK_TYPES: ReadonlySet<BrainPageType> = new Set([
  ...SHELLIE_PAGE_TYPES,
  'decision',
  'meeting',
  'digest',
  'lesson',
  'way',
  'glossary',
]);

/** A chapter of the brain's book: a title, a short summary, an intro and the wiki pages it orders. */
export type BrainChapter = {
  title: string;
  summary: string;
  intro: string;
  pages: string[];
};
/** `brain/book.json`: the wiki pages ordered into chapters. */
export type BrainBook = { chapters: BrainChapter[] };

/** A wiki page as the front page and the task tab show it, from its frontmatter and links. */
export type BrainPageRow = {
  path: string;
  title: string;
  /** '' when the page has neither a summary nor a first line. */
  summary: string;
  type: BrainPageType;
  /** `last_updated` as written, or null. */
  lastUpdated: string | null;
  confidence: 'high' | 'medium' | 'low' | null;
  /** The day a person checked the page, or null. */
  verified: string | null;
  changedSinceVerified: boolean;
  /** Sources the page cites, repo-relative. */
  sources: string[];
  /** Pages whose links point here, repo-relative. */
  linkedFrom: string[];
  /** Picture files the page links or embeds, repo-relative, in document order, each once. */
  pictures: string[];
  /** Repository pages this page says it lives in, repo-relative, as written, only pages that exist; [] for a repository page. */
  repositories: string[];
  /** A repository page's role and relations to other repository pages; null for any other page. */
  repository: {
    role: 'work' | 'reference' | 'sample' | null;
    relations: { kind: RepositoryRelation; to: string }[];
  } | null;
};

/** The key of one relation between repository pages. */
type RepositoryRelation = (typeof RELATIONS)[number];

/** One line of a page or source matching a search. */
export type BrainSearchHit = {
  path: string;
  kind: 'page' | 'source';
  title: string;
  /** 1-based line in the file. */
  line: number;
  /** The matching line, cut around the match. */
  text: string;
  /** The slug of the nearest heading above the line, as the viewer ids it, or null. */
  anchor: string | null;
};

/** A wiki of an Azure DevOps project (REST `_apis/wiki/wikis`). */
export type AdoWiki = {
  id: string;
  name: string;
  type: 'projectWiki' | 'codeWiki';
  repositoryId: string;
  version: string;
  mappedPath: string;
  gitUrl: string;
};

export type AdoWikiPage = {
  path: string;
  gitItemPath: string;
};

export type AddSourceResult =
  | {
      ok: true;
      path: string;
      /** Pictures stored beside the source for Claude to look at. */
      images: number;
      /** Pictures left out of the source (for example an EMF with no rasterizer), recorded for the person to fix. */
      dropped: number;
      warnings: string[];
      /** What the source holds, in one line. */
      contents: string;
    }
  | {
      ok: false;
      reason: 'unsupported' | 'duplicate' | 'needs-ocr' | 'secret' | 'error';
      message: string;
      /** A duplicate: the path of the source already in the brain. */
      existing?: string;
    };

export type RefreshResult =
  | {
      ok: true;
      added: number;
      changed: number;
      removed: number;
      pages: number;
      /** Picture files of the mirror added, changed or removed. */
      attachments: number;
      warnings?: string[];
      /** Confluence only: pages not copied because only some people may view them. */
      leftOut?: number;
    }
  | { ok: false; message: string };

/**
 * How long a /sync may run. It reads every source captured since the last one into the wiki: the first over a whole
 * Azure DevOps wiki ran past the 10 minutes other jobs get, and was cut off each time (2026-12-03). An hour, as a guard.
 */
export const SYNC_TIMEOUT_MS = 3_600_000;
