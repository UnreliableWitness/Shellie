/**
 * A build of the Implementer: the record of one work item it builds, from the task it makes to the pull request.
 * It is kept on this computer (`BuildStore`) and written after every step, so a build goes on after a restart.
 */

import { LookedSchema } from './botLook';
import { AskedSchema, changeAsked, openAsked, type Ask } from './botAsked';
import { z } from 'zod';
import type { ImplementResult } from './botImplement';
import { BOT_AGENTS } from './bots';
import { plural } from './text';
import { PullRequestRefSchema } from './types';

/** Rounds of building in one go, whatever caused them; after the last the build is stuck. */
export const MAX_BUILD_ROUNDS = 3;

/** How much of what an agent or a command says is kept: the number of parts, and the characters of each text. */
export const BUILD_LIMITS = {
  did: 400,
  proof: 300,
  command: 200,
  commands: 20,
  /** What the builder ran and what it saw, each; and how many of those. */
  saw: 400,
  evidence: 12,
  cause: 1200,
  /** A part of the plan or of the route, and how many. */
  part: 300,
  parts: 12,
  leftOut: 10,
  unchecked: 300,
  uncheckeds: 10,
  summary: 2000,
  /** What a person decided, as the builder writes it down. */
  direction: 600,
  /** What they wrote when they handed it back; and how many of their commits and of their files are kept. */
  note: 2000,
  steered: 20,
  reason: 600,
  tried: 600,
  question: 300,
  answer: 500,
  answers: 40,
  finding: 500,
  findings: 20,
  place: 300,
  places: 5,
  leftAlone: 100,
  /** The end of what a test command printed. */
  output: 4000,
  /** Failing tests kept by name, and the characters of each. With more, none are: part of them compares wrongly. */
  failing: 500,
  failingName: 400,
  /** Files, tests and repositories named in one sentence. */
  files: 20,
  /** Files kept that are not committed. */
  uncommitted: 1000,
  /** Places kept where the code broke. */
  breaks: 200,
} as const;

const count = z.number().int().nonnegative();

/**
 * Files that are not the builder's: uncommitted before it began, or written by the tests as Shellie ran them. `file`
 * and `content` as `check.ts` makes them; `content` is null for a file git does not track.
 */
const OwnFilesSchema = z
  .array(z.object({ file: z.string(), content: z.string().nullable() }))
  .default([]);
export type OwnFile = z.infer<typeof OwnFilesSchema>[number];

const TestOutcomeSchema = z.object({
  /** The repository's name, as in `Build.repositories`. */
  repo: z.string(),
  /** The repository's id: a name can change, and two can have the same. */
  repoId: z.string().nullable().default(null),
  /** The commit the worktree was at. */
  commit: z.string().nullable().default(null),
  /** Null when the repository has no known test command. */
  command: z.string().nullable(),
  /**
   * `not-run`: it was not allowed here, or no test ran since a program is missing (`exitCode` is there then);
   * `output` says why.
   * `timed-out`: it was ended at the time limit.
   */
  result: z.enum(['passed', 'failed', 'timed-out', 'no-command', 'not-run']),
  /** What the command ended with; null when it did not end by itself. */
  exitCode: z.number().int().nullable().default(null),
  /** How many tests passed and failed; null when the output does not tell. */
  passed: count.nullable(),
  failed: count.nullable(),
  /** The tests that failed, by name, each as often as it failed; null when the output does not tell them all. */
  failing: z.array(z.string()).nullable().default(null),
  /**
   * What broke outside the tests, as code that does not compile: file, code and words, without the line, and as often
   * as it has places.
   */
  breaks: z.array(z.string()).default([]),
  /** For `not-run`: only a person can put it right here, by accepting the commands or installing a program. */
  person: z.boolean().default(false),
  /** The end of what the command printed. */
  output: z.string(),
});
/** What the test command of one repository came to. */
export type TestOutcome = z.infer<typeof TestOutcomeSchema>;

const CheckOutcomeSchema = z.object({
  repo: z.string(),
  /**
   * `committed`: the branch has a change of its own. `clean`: nothing is uncommitted. `branch`: the worktree is on the
   * task's branch. `nested-git`: the worktree is the repository's own, without another repository in it. `tests`: the
   * test command.
   */
  what: z.enum(['committed', 'clean', 'branch', 'nested-git', 'tests']),
  /**
   * Only `failed` starts another round. `as-before`: tests that were red the same way before the change, or that
   * cannot be told from it (`compared`). `skipped`: it could not be checked, as without a test command.
   */
  state: z.enum(['ok', 'failed', 'as-before', 'skipped']),
  /**
   * It could not be checked for a reason of this computer: the build waits, and the round is not to blame.
   * `test.person` tells whether it waits for a person, as for commands that need a yes.
   */
  computer: z.boolean().default(false),
  /** For `tests` that are red: they were red before the change too, whether in the same way (`as-before`) or not. */
  redBefore: z.boolean().default(false),
  /** With `redBefore`: the failing tests of both runs were known and compared. False: nobody can tell if it is the same. */
  compared: z.boolean().default(false),
  /**
   * For `clean`: every file that is not committed, by its path inside the repository as git has it, also in new
   * folders and submodules. Whose they are is for `uncommitted` to say.
   */
  files: z.array(z.string()).default([]),
  /** How many more there are than `files` holds. */
  moreFiles: count.default(0),
  /** The folders those are in, all of them; an empty text is the repository's own. */
  moreFolders: z.array(z.string()).default([]),
  /** For `tests`: what they wrote and left, so that a later round is not blamed for it. */
  wrote: OwnFilesSchema,
  /** What was found, in plain words. */
  says: z.string(),
  /** There for `tests`. */
  test: TestOutcomeSchema.nullable(),
});
/** One thing Shellie checked for itself after a round, in one repository. */
export type CheckOutcome = z.infer<typeof CheckOutcomeSchema>;

/** Files the builder found changed or uncommitted that it did not make: a person's, which it does not touch. */
const LeftAloneSchema = z
  .array(
    z.object({
      /** Null when the builder did not say which repository. */
      repo: z.string().nullable(),
      file: z.string(),
    }),
  )
  .default([]);

/** Something the builder ran or opened, and what it saw there: its own words, not checked. */
const EvidenceSchema = z.object({ ran: z.string(), saw: z.string() });
export type Evidence = z.infer<typeof EvidenceSchema>;

/** A way of working the builder was given, as the pages name it: the way can change or go after the build. */
const BuildIdeaSchema = z.object({
  /** Its page in the brain. */
  page: z.string(),
  when: z.string(),
  /** `rule`: pinned. `worked`: proven here. `try`: worth trying. */
  as: z.enum(['rule', 'worked', 'try']),
  /** How often work that followed it ended, and ended well, when the build began. */
  ended: count.default(0),
  good: count.default(0),
  /** It stands in the file of a moment, not in the brief: a report names it by its page. */
  inFile: z.literal(true).optional(),
});
export type BuildIdea = z.infer<typeof BuildIdeaSchema>;

/** A part of the plan. `idea`: the page of the idea it came from; null for the builder's own way. */
const PlanPartSchema = z.object({
  do: z.string(),
  idea: z.string().nullable(),
});
export type PlanPart = z.infer<typeof PlanPartSchema>;

/** A part of the route it took. `instead`: which idea it left for it and why, in its words. */
const RoutePartSchema = z.object({
  did: z.string(),
  idea: z.string().nullable(),
  instead: z.string().nullable(),
});
export type RoutePart = z.infer<typeof RoutePartSchema>;

/** A step of a rule on this project that the builder did not walk. */
const LeftOutSchema = z.object({
  /** The page of the pinned way. */
  idea: z.string(),
  step: count,
  why: z.string(),
});
export type LeftOut = z.infer<typeof LeftOutSchema>;

const BuildReportSchema = z.discriminatedUnion('result', [
  z.object({
    result: z.literal('done'),
    /** One for each of `Build.criteria`, in that order; `criterion` counts from 1. */
    criteria: z.array(
      z.object({ criterion: count, did: z.string(), proof: z.string() }),
    ),
    /** The commands it ran to prove it. */
    commands: z.array(z.string()),
    /** What it ran and saw that shows the change works; empty in a report from before it was asked. */
    evidence: z.array(EvidenceSchema).default([]),
    route: z.array(RoutePartSchema).default([]),
    leftOut: z.array(LeftOutSchema).default([]),
    unchecked: z.array(z.string()),
    /** The pull request's "what changed and why"; may have more than one line. */
    summary: z.string(),
    /** The findings of earlier reviews it did not follow, by `Finding.id`, with the reason. */
    answers: z.array(z.object({ finding: z.string(), reason: z.string() })),
    /** What it says to each comment on its pull request, counted from 1 (`Asked.asks`). */
    asked: z.array(z.object({ ask: count, says: z.string() })).default([]),
    leftAlone: LeftAloneSchema,
  }),
  z.object({
    result: z.literal('stuck'),
    reason: z.string(),
    tried: z.string().nullable(),
    /** The question whose answer would help; null when no answer would. */
    question: z.string().nullable(),
    leftAlone: LeftAloneSchema,
  }),
]);
/** What the builder says of a round, after Shellie read it: its claims, not yet checked. */
export type BuildReport = z.infer<typeof BuildReportSchema>;

const FindingSchema = z.object({
  /** Unique within the build, so an answer always names one finding. */
  id: z.string(),
  kind: z.enum(['must-fix', 'note']),
  /** The criterion that is not met, counted from 1; null for a finding about the code. */
  criterion: count.nullable(),
  /** Where it is: null for a criterion that is not met. */
  repo: z.string().nullable(),
  file: z.string().nullable(),
  line: count.nullable(),
  /** What goes wrong, and when. */
  says: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

const ReviewReportSchema = z.object({
  /** One for each of `Build.criteria`, in that order; `criterion` counts from 1. */
  criteria: z.array(
    z.object({
      criterion: count,
      met: z.boolean(),
      says: z.string().nullable(),
      /**
       * Where it is shown, as the reviewer named it. Shellie does not look whether it is so, so a page must not say
       * that it was checked.
       */
      shows: z.array(
        z.object({
          repo: z.string(),
          file: z.string(),
          line: count.nullable(),
        }),
      ),
      /** The reviewer named no line that shows it: its words are all there is, and a page says so. */
      noLines: z.boolean(),
    }),
  ),
  /** What must be fixed first. A criterion that is not met is one of these too. */
  findings: z.array(FindingSchema),
  /** The findings left out: outside the change, or too many. Of notes also those without a place or words. */
  dropped: z.object({ mustFix: count, notes: count }),
  /** The question that only a person can answer, when the reviewer saw one. */
  question: z.string().optional(),
});
/** What a review came to, after Shellie checked it against the change. */
export type ReviewReport = z.infer<typeof ReviewReportSchema>;

const BuildRoundSchema = z.object({
  /** The builder's session: kept as soon as it is known, to go on in it after a stop. */
  session: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  /** All tokens of the round so far, building and reviewing, in every run of it. */
  tokens: count,
  /** Their price; null when it is not known. */
  eur: z.number().nullable(),
  /** What of those the reviewers used, and its price. */
  reviewTokens: count.default(0),
  reviewEur: z.number().nullable().default(0),
  /** The largest context the agent had in each part of the round: the input of one request, without its helpers. */
  peaks: z
    .object({
      understand: count.optional(),
      build: count.optional(),
      tidy: count.optional(),
      review: count.optional(),
    })
    .optional(),
  report: BuildReportSchema.nullable(),
  /** Why the builder's last report was not taken. It is asked once more; a second one uses the round up. */
  refused: z.string().nullable().default(null),
  /** The round ended without a report: two were not taken, or its time was over. */
  usedUp: z.enum(['refused', 'time']).nullable().default(null),
  /**
   * How long the builder worked on it: the time of a round is for all its calls. One that failed does not count.
   */
  workedMs: z.number().nonnegative().default(0),
  /** How long it looked for the cause in this round, before it built; that has a limit of its own. */
  understandMs: z.number().nonnegative().optional(),
  /** The same for the reviewers. It is told, and limits nothing. */
  reviewMs: z.number().nonnegative().default(0),
  /** When the agent call that is not in those two yet began; it says nothing while no step of the build runs. */
  callAt: z.string().nullable().default(null),
  /** How often in a row a call that went on in `session` failed. */
  failedResumes: count.default(0),
  /** Something moved after a good check: `checks` no longer hold, and what they find next is not the builder's. */
  recheck: z.boolean().default(false),
  /** How long Shellie's own check of it took, with the tests. */
  checkMs: z.number().nonnegative().optional(),
  checks: z.array(CheckOutcomeSchema),
  review: ReviewReportSchema.nullable(),
  reviewSession: z.string().nullable(),
  /** Why the first review was not taken, while a second reviewer is asked. */
  reviewRefused: z.string().nullable().default(null),
  /**
   * What the processes of the last agent call have in their environment. Known before the first of them is there, so
   * that those a crash of Shellie left running can be ended.
   */
  mark: z.string().optional(),
  /** When agents worked on it while the build cost nothing (`isUnbilled`), in epoch ms: hours, once it does. */
  stretches: z.array(z.tuple([z.number(), z.number()])).optional(),
});
export type BuildRound = z.infer<typeof BuildRoundSchema>;
/** The parts of a round whose context is measured. */
export type PeakPart = keyof NonNullable<BuildRound['peaks']>;

const TidyLeftSchema = z.object({
  repoId: z.string(),
  /** The commit and the branch the worktree is at; an empty text is no branch. */
  head: z.string(),
  branch: z.string(),
  /** The last commit of the task's branch. */
  tip: z.string(),
  /** What is not committed, but for what is known to be somebody else's; null for one that cannot be compared. */
  files: z.array(
    z.object({ file: z.string(), content: z.string().nullable() }),
  ),
});
/** What the agent that tidied up left in one repository: whatever differs from it later is a person's. */
export type TidyLeft = z.infer<typeof TidyLeftSchema>;

const TidySchema = z.object({
  /** The round it is in, counted from 1 over all rounds: the first whose check passed. */
  round: count,
  /** `working`: the agent. `check`: Shellie's own check of it. `back`: to what was checked before. */
  at: z.enum(['working', 'check', 'back', 'over']),
  /** What it came to; known from `back` on. All but the first two go back. Null and `over`: a hand back cut it off. */
  came: z
    .enum(['tidied', 'nothing', 'tests', 'check', 'time', 'limit', 'failed'])
    .nullable(),
  /** A call of the agent began: another one goes on in half-done work. */
  begun: z.boolean(),
  /** How long the agent worked on it, over all its calls. */
  workedMs: z.number().nonnegative(),
  left: z.array(TidyLeftSchema).nullable(),
  /** A person may have worked in the task in between: nothing is put back. */
  shared: z.boolean(),
  /** Why it was not put back, in words; null while that is not so. */
  stayed: z.string().nullable(),
  /** Nothing but the tidying up came in between then: the round that puts it right is not one of the three. */
  free: z.boolean(),
  /** The files it changed, for `tidied`. */
  files: count,
  /** All that going back takes away, per repository, as a ref in git. There before anything is put back. */
  aside: z.array(
    z.object({
      repo: z.string(),
      repoId: z.string(),
      ref: z.string(),
      commit: z.string(),
      /** The files it has that differ from what was checked, and those that were not there any more. */
      files: z.array(z.string()),
      gone: z.array(z.string()),
      more: count,
      /** How many of all of these were not committed. */
      loose: count,
    }),
  ),
});
/** The one time the agent goes over its own change, after the first good check and before its review. */
export type Tidy = z.infer<typeof TidySchema>;

const UnderstandingSchema = z.object({
  /** `working`: also while the build is stuck on it, for it goes on there. */
  at: z.enum(['working', 'over']),
  /** Null while it goes on. `time`, `refused`: it came to nothing, and the build went on without. */
  came: z.enum(['understood', 'time', 'refused']).nullable(),
  /** The round it was over in, counted from 1 over all rounds: that round builds in the same session. */
  round: count,
  /** Why its last report was not taken; it is asked once more. */
  refused: z.string().nullable(),
  /** What causes the bug, or how it is today and where the change belongs. */
  cause: z.string().nullable(),
  saw: z.array(EvidenceSchema),
  plan: z.array(PlanPartSchema),
});
/** What the builder found before it built. */
export type Understanding = z.infer<typeof UnderstandingSchema>;

const WaitsForSchema = z
  .enum(['limit', 'computer', 'person', 'paused', 'restart'])
  .nullable();

const SteerSchema = z.object({
  from: z.string(),
  /** Null while the person has the build. */
  until: z.string().nullable(),
  /** What the build was before, for when nothing happened. */
  was: z.object({
    state: z.enum(['waiting', 'stuck', 'ready']),
    waitsFor: WaitsForSchema,
    reason: z.string().nullable(),
  }),
  /** The task as it was at the take over; null when that cannot be told. */
  left: z.array(TidyLeftSchema).nullable(),
  /**
   * The terminals that were opened for it, the last one last. `own`: with a conversation of its own, as the bot had none
   * to go on in. By their id: OpenCode does not say which conversation it began.
   */
  tabs: z
    .array(z.object({ id: z.string(), own: z.boolean() }))
    .optional()
    .catch(undefined),
  /** What the person wrote when they handed it back, in their own words. */
  note: z.string().nullable(),
  /** What the person committed, as "repo: subject", and the files they changed, as "repo/path"; not all of many. */
  commits: z.array(z.string()),
  files: z.array(z.string()),
  /** The code changed while they had it. */
  changed: z.boolean(),
  /** The builder was asked for the direction and that is over, or it need not be asked. */
  told: z.boolean(),
  /**
   * Why its last report of the direction was not taken; it is asked once more. With `told`: why there is no direction,
   * and no new plan either.
   */
  refused: z.string().nullable(),
  /** How long it was asked for that, over all its calls; it has a limit. */
  askedMs: z.number().nonnegative().optional().catch(undefined),
  /** What the person decided, as the builder wrote it down; null when that is nothing, or not known. */
  direction: z.string().nullable(),
});
/** One time a person took the build over for a while. */
export type Steer = z.infer<typeof SteerSchema>;

export const BuildSchema = z.object({
  id: z.string(),
  /** The project it belongs to, by the same key as the bot's runs (`BotStore`). */
  project: z.string(),
  /** The bot's id. */
  bot: z.string(),
  /** The run that found the item clear. */
  runId: z.string(),
  /** A `BotTarget`, with what a page shows of it. */
  item: z.object({
    repo: z.string().nullable(),
    itemId: z.number().int(),
    type: z.string(),
    title: z.string(),
    url: z.string().nullable(),
  }),
  agent: z.enum(BOT_AGENTS),
  model: z.string(),
  /** Nothing is written to the tracker and nothing is pushed until a person says so. */
  practising: z.boolean(),
  /** A person started the bot on the item (`BotWish`): it waits for less, and is not the practice build of the day. */
  person: z.literal(true).optional(),
  /**
   * It practised, a person made it real, and nothing of it is used yet: it costs the customer nothing until a pull
   * request is open or a person takes it over.
   */
  unbilled: z.boolean().optional(),
  taskId: z.string().nullable(),
  /** The step it is at, or goes on with. */
  step: z.enum(['task', 'build', 'review', 'pull-request']),
  /**
   * `running` and `waiting` hold the lane. `ready`: a person can open the pull request. `failed`: this computer could
   * not do it, which says nothing of the item.
   */
  state: z.enum([
    'running',
    'waiting',
    'ready',
    'stuck',
    'opened',
    'taken-over',
    'let-go',
    'failed',
  ]),
  /** `person`: only a person can put it right, or must look why it fails time after time. `goOn` is their word. */
  waitsFor: WaitsForSchema,
  /** Why it waits, failed or was let go, in plain words. Why it is stuck is in `stuck`. */
  reason: z.string().nullable().default(null),
  /** Who had the item when it was checked; with anybody else on it since, it is no longer the bot's. */
  assignedTo: z.string().nullable().default(null),
  /** When the item last changed before the build took it, by the tracker's clock: what came later is of this build. */
  itemAt: z.string().optional(),
  /** The marks of the check that were on the item when the build took it: they go back on when it gives it back. */
  marks: z.array(z.string()).default([]),
  /** The item's tags as the bot last read them, right before the build took it. */
  itemTags: z.array(z.string()).optional(),
  /** The task's setup ended well. */
  setUp: z.boolean().default(false),
  /** How long was waited for that setup so far: it has a limit (`SETUP_MAX_MS`). */
  setupMs: z.number().nonnegative().optional(),
  /** How long the tests before the change took, in all repositories. */
  beforeMs: z.number().nonnegative().optional(),
  /** The work item was started for this build; never while practising. */
  started: z.boolean().default(false),
  /** How often in a row this step was stopped by a limit that was unused when it began. */
  fullLimits: count.default(0),
  /** The failures in a row at this step, and when the first was; null when the last try went well. */
  failures: z.object({ count, since: z.string() }).nullable().default(null),
  /** What "done" means, as the check found it; the order is fixed, for the reports count in it. */
  criteria: z.array(
    z.object({ text: z.string(), from: z.string() }),
  ) satisfies z.ZodType<ImplementResult['criteria']>,
  /** The repositories to change, the task's home first. */
  repositories: z.array(z.string()),
  approach: z.string().nullable(),
  /** The ways of working its task was given that the builder is to say it used or not; the order names them. */
  ideas: z.array(BuildIdeaSchema).optional().catch(undefined),
  /**
   * Absent before it begins, and in a build from before there was such a step. An older Shellie keeps it and builds
   * without it.
   */
  understanding: UnderstandingSchema.optional().catch(undefined),
  /** What it saw in the log of the running app, before that; absent when it did not look. */
  looked: LookedSchema.optional().catch(undefined),
  /** The tests on the untouched worktree. */
  baseline: z.array(TestOutcomeSchema),
  /** What was in the worktrees before the builder began, so that it is not taken for the builder's. */
  before: z
    .array(
      z.object({
        repoId: z.string(),
        /** The repositories inside the repository, as paths. */
        nested: z.array(z.string()),
        /** The files git was told to look past (`skip-worktree`, `assume-unchanged`). */
        marked: z.array(z.string()),
        /** The files that were not committed, also those the first run of the tests left. */
        wrote: OwnFilesSchema,
      }),
    )
    .default([]),
  /** Oldest first. Try again adds to them, so there can be more than `MAX_BUILD_ROUNDS`. */
  rounds: z.array(BuildRoundSchema),
  /** How many of the rounds are from before the last Try again. */
  roundsBefore: count.default(0),
  /** What people answered on the item before the last Try again. */
  replies: z.array(z.string()).default([]),
  stuck: z
    .object({ reason: z.string(), question: z.string().nullable() })
    .nullable(),
  pulls: z.array(PullRequestRefSchema),
  /**
   * With `taken-over`: it was ready when a person finished its task, so they used what it made. Absent when they took
   * it over themselves, or finished one that was not ready.
   */
  usedReady: z.literal(true).optional(),
  /** A person discards its task, or did: kept before the task goes, for what is then still to be said on the item. */
  discarded: z.boolean().optional(),
  /**
   * The setup its task runs, as a fingerprint of the home repository's settings on this computer: with another one, a
   * setup that failed is worth another try.
   */
  setupMark: z.string().optional(),
  /** What the processes of the last run of the tests have in their environment, as `BuildRound.mark` for an agent. */
  testMark: z.string().optional(),
  /**
   * Absent when it was not asked for, or not reached yet. An older Shellie keeps it and goes on without it: it checks
   * what is there again and reviews that. One that cannot be read must not cost the build.
   */
  tidy: TidySchema.optional().catch(undefined),
  /** Since when it stands still because the bot is off, gone or paused; absent while it goes on. */
  pausedAt: z.string().optional(),
  /** The build is over and its item free; its task still has to go, if there is nothing in it (`removeEmpty`). */
  taskLeaves: z.boolean().optional(),
  /** The addresses of those of `pulls` that were there already, and were only linked. */
  linkedPulls: z.array(z.string()).default([]),
  /** The bot opened its pull requests by itself, or tried to: once, whatever came of it. Else a person pressed. */
  byItself: z.literal(true).optional(),
  /** What was asked on its pull requests, a round at a time, oldest first. One that cannot be read costs only itself. */
  asked: z.array(AskedSchema).optional().catch(undefined),
  /**
   * The times a person took it over for a while, oldest first. An older Shellie keeps them, and shows a build that a
   * person has as it stands in `state`.
   */
  steers: z.array(SteerSchema).optional().catch(undefined),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Build = z.infer<typeof BuildSchema>;
export type BuildState = Build['state'];

/** The tidying up that goes on in the build, or waits; null when none does. */
export const openTidy = (
  b: Pick<Build, 'tidy' | 'rounds' | 'step'>,
): Tidy | null =>
  b.tidy &&
  b.tidy.at !== 'over' &&
  b.step === 'review' &&
  b.tidy.round === b.rounds.length &&
  !b.rounds.at(-1)?.review
    ? b.tidy
    : null;

/** Whether the builder still looks for the cause, or got stuck on that; nothing is built yet. */
export const isUnderstanding = (b: Pick<Build, 'understanding'>): boolean =>
  b.understanding?.at === 'working';

/** How many rounds this try may have. */
export const roundsOf = (b: Pick<Build, 'tidy' | 'roundsBefore'>): number =>
  MAX_BUILD_ROUNDS + (b.tidy?.free && b.tidy.round > b.roundsBefore ? 1 : 0);

/** What the tidying up came to, for the log and the page. */
export function tidyWords(t: Pick<Tidy, 'came' | 'files' | 'stayed'>): string {
  const back = t.stayed
    ? `${t.stayed}, so nothing was put back and Shellie checks again`
    : 'back to the version before';
  switch (t.came) {
    case 'tidied':
      return `Tidied up: ${plural(t.files, 'file')} changed`;
    case 'tests':
      return `Tidying up broke the tests: ${back}`;
    case 'check':
      return `Tidying up did not pass the check: ${back}`;
    case 'time':
      return `Tidying up took too long: ${back}`;
    case 'limit':
      return `Tidying up stopped at a limit: ${back}`;
    case 'failed':
      return `Tidying up did not work: ${back}`;
    case 'nothing':
      return 'Tidied up: nothing to change';
    case null:
      return 'Tidying up was stopped before it was done';
  }
}

/** Whether the build keeps the next one from starting: one at a time on a computer. */
export const holdsLane = (b: Pick<Build, 'state'>): boolean =>
  b.state === 'running' || b.state === 'waiting';

/** Whether the build is over for good: a person or the pull request took it on, and it never changes state again. */
export const isEnded = (b: Pick<Build, 'state'>): boolean =>
  b.state === 'opened' || b.state === 'taken-over' || b.state === 'let-go';

/** Whether what the build uses costs a customer nothing, for as long as nothing of it is used. */
export const isUnbilled = (
  b: Pick<Build, 'practising' | 'unbilled'>,
): boolean => b.practising || b.unbilled === true;

/** Whether something is still to be done with the build, by the bot or by a person. */
export const isOpenBuild = (b: Pick<Build, 'state'>): boolean =>
  holdsLane(b) || b.state === 'ready' || b.state === 'stuck';

/**
 * A stopped build as it starts again after a person's Try again: three new rounds in the same task, with what was
 * answered on the item. One that never got past making its task makes a new one: the old one was removed.
 */
export const again = (b: Build, replies: string[]): Build => ({
  ...b,
  ...(b.step === 'task'
    ? { taskId: null, setUp: false, started: false, setupMs: undefined }
    : { step: 'build' }),
  state: 'running',
  taskLeaves: undefined,
  waitsFor: null,
  reason: null,
  stuck: null,
  endedAt: null,
  fullLimits: 0,
  failures: null,
  roundsBefore: b.rounds.length,
  replies,
});

/** A build whose pull requests are open as it goes on with what was asked there: new rounds in the same task. */
export const withAsked = (b: Build, asks: Ask[], at: string): Build => ({
  ...again(b, []),
  step: 'build',
  asked: [
    ...(b.asked ?? []),
    { at, asks, end: null, reason: null, tries: 0, seen: false, taken: false },
  ],
});

type WithSteers = Pick<Build, 'steers'>;

/** The time that goes on now: a person has the build, and the bot does nothing with it. Null when nobody has it. */
export const personHas = (b: WithSteers): Steer | null =>
  b.steers?.find((s) => s.until === null) ?? null;

/**
 * The times that are over and that the builder was not told of to the end, oldest first. More than one when a person
 * took it over again before it wrote down what they decided.
 */
export const directionsOwed = (b: WithSteers): Steer[] =>
  (b.steers ?? []).filter((s) => s.until !== null && !s.told);

/**
 * The time whose direction the builder still has to write down; null for none. The last of `directionsOwed`: it is
 * asked once for all of them, as it cannot tell in which of them something was said.
 */
export const owesDirection = (b: WithSteers): Steer | null =>
  directionsOwed(b).at(-1) ?? null;

/** The time of which asking for the direction was over with the save from `was` to `now`; null when that was not so. */
export function directionOver(was: WithSteers, now: WithSteers): Steer | null {
  const asked = owesDirection(was);
  const then = asked && now.steers?.[was.steers?.indexOf(asked) ?? -1];
  return then?.told ? then : null;
}

/** The times that are over and in which the person steered it: they decided, wrote or changed something. */
export const steersOf = (b: WithSteers): Steer[] =>
  (b.steers ?? []).filter(
    (s) =>
      s.until !== null &&
      (s.direction !== null || s.note !== null || s.changed),
  );

/**
 * Whether the bot was given the build back to go on with (`handedBack`), whatever it wrote down of it. One given back as
 * it was, kept or let go was never asked for a direction (`steerOver`).
 */
export const isHandedBack = (
  s: Pick<Steer, 'until' | 'told' | 'askedMs'>,
): boolean => s.until !== null && (!s.told || s.askedMs !== undefined);

/** The build without a person who has it: `change` is what is known of that time now. */
const steerEnded = (b: Build, at: string, change: Partial<Steer>): Build =>
  personHas(b)
    ? {
        ...b,
        steers: b.steers?.map((s) =>
          s.until === null ? { ...s, ...change, until: at } : s,
        ),
      }
    : b;

/** A build a person had, as it ends or stays with them: there is no builder to ask what they decided. */
export const steerOver = (b: Build, at: string): Build =>
  steerEnded(b, at, { told: true });

/**
 * A build as a person hands it back: new rounds in the same task, as after Try again, that begin with what they decided.
 * A tidying up that was under way is over and came to nothing: whether it was put back is not known. What was kept in
 * git before that stays named, for a person to get back. What was asked on its pull request is tried afresh too: that an
 * earlier change could not be pushed says nothing of this one.
 */
export function handedBack(
  b: Build,
  s: Pick<Steer, 'note' | 'commits' | 'files' | 'changed'>,
  at: string,
): Build {
  // With its step first: `again` would make a new task for one that was still at that.
  const next = again({ ...steerEnded(b, at, s), step: 'build' }, []);
  return {
    ...next,
    rounds: b.rounds.map((r) => ({ ...r, endedAt: r.endedAt ?? at })),
    ...(b.asked &&
      openAsked(b) && {
        asked: changeAsked(b.asked, { reason: null, tries: 0 }),
      }),
    ...(b.tidy &&
      b.tidy.at !== 'over' && {
        tidy: { ...b.tidy, at: 'over', came: null },
      }),
  };
}

/** A build as a person hands it back when nothing was said or changed: as if nobody took it over. */
export function backAsWas(b: Build, at: string): Build {
  const has = personHas(b);
  return has ? { ...steerOver(b, at), ...has.was } : b;
}

/** A waiting build after a person said to go on: what failed before no longer counts. It is to be advanced then. */
export const goOn = (b: Build): Build => ({ ...b, failures: null });

/** What of a review asks for another round. */
export const mustFix = (r: Pick<ReviewReport, 'findings'>): Finding[] =>
  r.findings.filter((f) => f.kind === 'must-fix');

/**
 * What of Shellie's own check asks for another round. A failed `clean` is one also when the files are a person's:
 * ask `uncommitted` first.
 */
export const failedChecks = (r: Pick<BuildRound, 'checks'>): CheckOutcome[] =>
  r.checks.filter((c) => c.state === 'failed');

/** A path to compare by: macOS and git may write one letter in two ways, and a folder with or without a slash. */
const fileKey = (file: string): string =>
  file.normalize('NFC').replace(/\/+$/, '');

/**
 * Whose files a round left uncommitted: none, the builder's (one or more), or only files the builder found and left
 * alone, which are a person's. A folder the builder named stands for all in it, also for the files past those kept. A
 * file it named without a repository counts when only one repository has it uncommitted.
 */
export function uncommitted(
  r: Pick<BuildRound, 'checks' | 'report'>,
): 'none' | 'builder' | 'left-alone' {
  const left = r.report?.leftAlone ?? [];
  const checks = r.checks.filter(
    (c) => c.what === 'clean' && c.state === 'failed',
  );
  if (checks.length === 0) return 'none';
  const covers = (named: string, f: string): boolean => {
    const [t, file] = [fileKey(named), fileKey(f)];
    return file === t || file.startsWith(`${t}/`);
  };
  const isIn = (l: (typeof left)[number], c: CheckOutcome): boolean =>
    l.repo === null
      ? checks.every((x) => x === c || !x.files.some((f) => covers(l.file, f)))
      : l.repo === c.repo;
  const persons = checks.every((c) => {
    const theirs = left.filter((l) => isIn(l, c));
    return (
      (c.moreFiles === 0 || c.moreFolders.length > 0) &&
      c.files.length > 0 &&
      [...c.files, ...c.moreFolders].every((f) =>
        theirs.some((l) => covers(l.file, f)),
      )
    );
  });
  return persons ? 'left-alone' : 'builder';
}

/** The checks this computer could not do. While there is one, the build waits for the computer. */
export const uncheckedHere = (r: Pick<BuildRound, 'checks'>): CheckOutcome[] =>
  r.checks.filter((c) => c.computer);

/**
 * The findings the builder answered instead of following, each with its latest answer. An answer to no earlier finding
 * is left out.
 */
export function answeredFindings(
  rounds: Pick<BuildRound, 'report' | 'review'>[],
): { finding: Finding; reason: string }[] {
  const found = new Map<string, Finding>();
  const answered = new Map<string, { finding: Finding; reason: string }>();
  for (const { report, review } of rounds) {
    // The report first: a round is built before it is reviewed.
    if (report?.result === 'done')
      for (const { finding: id, reason } of report.answers) {
        const finding = found.get(id);
        if (finding) answered.set(id, { finding, reason });
      }
    for (const f of review?.findings ?? []) found.set(f.id, f);
  }
  return [...answered.values()];
}
