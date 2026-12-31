import { blocksOf, type BotPage, type BotRead } from '../../../shared/bots';
import {
  buildKey,
  buildMark,
  buildMarks,
  buildOfKey,
  FIX_LIMITS,
  FIX_PROTECTED_WORDS,
  type FixResult,
  fixText,
} from '../../../shared/botFix';
import {
  jobKey,
  type BotBuild,
  type BotFound,
} from '../../../shared/botTracker';
import { clip, oneLine } from '../../../shared/text';
import type { BuildsPart, MarksPart } from '../../trackers/Tracker';
import { PageSettingsUnread } from '../../services/effectiveConfig';
import { TrackerTeamUnread } from '../../trackers/TrackerError';
import { marksIn } from '../marks';
import { asFailure } from '../pr/prepare';
import {
  ItemFailure,
  runBot,
  SetupFailure,
  setupReason,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
} from '../run/driver';
import { buildLock } from './lock';
import {
  BRANCH_MOVED,
  NoFix,
  type Collected,
  type FixFolder,
  type FixStep,
} from './prepare';
import { fixPrompt } from './prompt';
import { obj } from '../report';

/**
 * A run of a bot that starts on a failed build: once per build, across computers.
 *
 *   look     the project's failed builds since the bot's date, of a pull request or of a repository's main branch,
 *            in a repository this computer has a clone of, that are still the newest of their pipeline there and
 *            have no mark of the bot
 *   claim    the mark: a git ref in the build's repository that can be made only once (`buildMark`)
 *   run      an agent in a worktree at the commit the build ran on, with the failed steps' logs; it may edit there
 *   collect  Shellie puts back what a fix may not change and makes one commit of the rest, kept in the clone
 *   wait     the fix waits on this computer for its colleague: push, open a pull request, or discard (`act.ts`)
 *
 * A build is tried once: its own failure keeps the mark. This computer's own reasons give it back (`lock.ts`).
 * The run itself is the driver's (`run/driver.ts`).
 */
const BUILDS_LOOKED = 30;

export type FixDeps = RunDeps & {
  tracker: {
    builds: Pick<
      BuildsPart,
      | 'failedBuilds'
      | 'isNewestBuild'
      | 'failedBuildSteps'
      | 'buildLog'
      | 'pipelineFile'
    >;
    marks: Pick<MarksPart, 'createRef' | 'deleteRef' | 'refsUnder'>;
  };
  /** The colleague's clone of a repository of the project, by its Azure DevOps name; null when there is none. */
  clone: (repo: string) => Promise<string | null>;
  /** The main branch of a clone. */
  mainBranch: (repoPath: string) => Promise<string>;
  prepare: (o: {
    build: BotBuild;
    steps: FixStep[];
    repoPath: string;
    reads: readonly BotRead[];
    signal: AbortSignal;
  }) => Promise<FixFolder>;
  collect: (o: {
    folder: FixFolder;
    repoPath: string;
    runId: string;
    base: string;
    subject: string;
    body: string;
    pipelineFile: string | null;
  }) => Promise<Collected>;
  /** The colleague whose computer this is. */
  person: string;
  /**
   * The identity ids of the project's team members (cached for the session); throws when they cannot be read. A
   * pull request's author controls the code and the log the agent reads: only a member's pull request is fixed.
   */
  members: () => Promise<Set<string>>;
};

/** Why a failed-build bot leaves every pull request's build alone on this computer for now. */
export const MEMBERS_UNREAD =
  'the team’s members could not be read (or there are none), so builds of pull requests are left alone';

/**
 * Why pull requests' builds are left alone, given what reading the team gave: the tracker's own reason when it named
 * one (`TrackerTeamUnread`, GitHub without push access), else `MEMBERS_UNREAD`.
 */
export const membersNote = (e: unknown): string =>
  e instanceof TrackerTeamUnread ? e.message : MEMBERS_UNREAD;

/** What a look found, and why it left some of the work alone when that is worth saying. */
export type Looked = {
  found: BotFound[];
  note?: string;
};

const DAY_MS = 24 * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const sameDay = (a: string, ms: number) =>
  a.slice(0, 10) === iso(ms).slice(0, 10);
const refOf = (b: BotBuild) =>
  b.prId === null ? `refs/heads/${b.branch}` : `refs/pull/${b.prId}/merge`;

/** The fixes this computer made today for a branch: what stops a bot from fixing its own fixes in a loop. */
const fixedToday = (
  d: Pick<FixDeps, 'store' | 'now'>,
  project: string,
  b: Pick<BotBuild, 'repo' | 'branch'>,
) =>
  d.store
    .runs(project)
    .filter(
      (r) =>
        r.fix?.commit &&
        r.fix.repo === b.repo &&
        r.fix.branch === b.branch &&
        sameDay(r.startedAt, d.now()),
    );

/** The builds the bot should run on now, oldest first. */
export async function lookBuilds(
  d: Pick<
    FixDeps,
    'tracker' | 'clone' | 'mainBranch' | 'store' | 'now' | 'members'
  >,
  o: {
    project: string;
    place: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`jobKey` of a `buildKey`) this computer leaves for now. */
    skip: string[];
  },
): Promise<Looked> {
  const failed = (await d.tracker.builds.failedBuilds(o.place, o.bot.since))
    .slice(0, BUILDS_LOOKED)
    .reverse();
  const out: BotFound[] = [];
  // Read once a look, and only when a pull request's build is there. Unreadable: no pull request's build is taken.
  let team: Set<string> | null | undefined;
  let unread: unknown = null;
  const members = async (): Promise<Set<string> | null> => {
    if (team === undefined)
      team = teamIds(
        await d.members().catch((e: unknown) => {
          unread = e;
          return null;
        }),
      );
    return team;
  };
  const notes: string[] = [];
  const clones = new Map<string, { path: string; main: string } | null>();
  const marks = marksIn(d.tracker.marks, o.place, buildMarks(o.bot.id));
  for (const b of failed) {
    // Build ids are the place's on every tracker (a GitHub run's id is GitHub's): no repository in the key.
    if (o.skip.includes(jobKey({ repo: null, itemId: buildKey(b.id) })))
      continue;
    if (!clones.has(b.repo)) {
      const path = await d.clone(b.repo);
      try {
        clones.set(
          b.repo,
          path ? { path, main: await d.mainBranch(path) } : null,
        );
      } catch (e) {
        // Its main branch is not known: its builds are left alone, and the look says why.
        if (!(e instanceof PageSettingsUnread)) throw e;
        clones.set(b.repo, null);
        notes.push(e.message);
      }
    }
    const clone = clones.get(b.repo);
    // Left for a colleague's computer that has the repository.
    if (!clone) continue;
    // A pull request's build, or the main branch's: no other branch has someone waiting for a fix.
    if (b.prId === null && b.branch !== clone.main) continue;
    // Only the team's own pull requests: someone else's controls the code and the log the agent would read. Left
    // alone without a word to Azure DevOps.
    if (b.prId !== null && notTheTeams(b, await members())) continue;
    if (fixedToday(d, o.project, b).length >= FIX_LIMITS.perBranchPerDay)
      continue;
    if (await marks.has(b.repoId, buildMark(o.bot.id, b.id))) continue;
    // A newer build of the pipeline there says more than this one.
    if (
      !(await d.tracker.builds.isNewestBuild(o.place, {
        pipelineId: b.pipelineId,
        ref: refOf(b),
        buildId: b.id,
      }))
    )
      continue;
    out.push({ itemId: buildKey(b.id), takeOver: false });
  }
  if (team === null) notes.unshift(membersNote(unread));
  return notes.length > 0
    ? { found: out, note: notes.join(' ') }
    : { found: out };
}

/** Whether a real run would leave this build alone: a pull request's build by someone outside the project's teams. */
export function notTheTeams(
  b: Pick<BotBuild, 'prId' | 'prAuthorId'>,
  team: Set<string> | null,
): boolean {
  const ids = teamIds(team);
  return (
    b.prId !== null &&
    (ids === null ||
      b.prAuthorId === null ||
      !ids.has(b.prAuthorId.toLowerCase()))
  );
}

/**
 * The member ids as compared: in lower case (Azure DevOps writes the same id in either case). A list that is read
 * but empty is no list: nobody's pull request can be the team's, and it says the same as one that cannot be read.
 */
function teamIds(team: Set<string> | null): Set<string> | null {
  if (team === null || team.size === 0) return null;
  return new Set([...team].map((id) => id.toLowerCase()));
}

/** A build by its key. A try may be on one from before the bot was added: the window is the try list's. */
const find = async (
  d: Pick<FixDeps, 'tracker' | 'now'>,
  o: Pick<BotJob, 'place' | 'itemId'> & { bot: Pick<BotPage, 'since'> },
): Promise<BotBuild | null> =>
  (
    await d.tracker.builds.failedBuilds(
      o.place,
      iso(
        Math.min(
          Date.parse(o.bot.since),
          d.now() - FIX_LIMITS.tryDays * DAY_MS,
        ),
      ),
    )
  ).find((b) => b.id === buildOfKey(o.itemId)) ?? null;

/** Whether an object a model said is a fix's report. */
const isFixReport = (r: Record<string, unknown>): boolean =>
  typeof r.why === 'string' || r.nothing === true;

const fixOf = (b: BotBuild, more: Partial<FixResult> = {}): FixResult => ({
  buildId: b.id,
  buildNumber: b.number,
  pipeline: b.pipeline,
  repo: b.repo,
  repoId: b.repoId,
  branch: b.branch,
  prId: b.prId,
  url: b.url,
  step: '',
  why: '',
  base: b.commit,
  commit: null,
  files: [],
  left: [],
  diff: '',
  state: null,
  ...more,
});

const FILES_SAID = 10;
/** The files in a sentence, at most `FILES_SAID` of them. */
const filesSaid = (files: string[]): string =>
  files
    .slice(0, FILES_SAID)
    .map((f) => clip(oneLine(f), 200))
    .join(', ') +
  (files.length > FILES_SAID ? ` and ${files.length - FILES_SAID} more` : '');

type Made = { fix: FixResult; notes: string[] };
type Folder = FixFolder & { repoPath: string; steps: FixStep[] };

/** The bot's path through the driver. A fix has no post: it waits for its colleague on this computer (`act.ts`). */
function fixPath(
  d: FixDeps,
  o: Pick<BotJob, 'place' | 'bot'>,
): BotPath<BotBuild, Folder, Made> {
  return {
    find: (at) => find(d, { ...at, bot: o.bot }),
    gone: 'That failed build is not among the newest any more',
    lock: buildLock({
      tracker: d.tracker,
      place: o.place,
      botId: o.bot.id,
    }),
    about: (b) => ({
      title: `${b.pipeline} ${b.number} on ${b.branch}`,
      record: { fix: fixOf(b) },
    }),
    // The logs and the worktree.
    async prepare(b, job) {
      const repoPath = await d.clone(b.repo);
      if (!repoPath)
        throw new SetupFailure(
          `This computer has no clone of ${b.repo}, the build’s repository`,
        );
      const failed = await d.tracker.builds.failedBuildSteps(job.place, b.id);
      if (failed.length === 0)
        throw new ItemFailure('The build names no step that failed');
      const steps: FixStep[] = [];
      for (const s of failed.slice(0, 3))
        steps.push({
          name: s.name,
          issues: s.issues,
          lines:
            s.logId === null
              ? []
              : await d.tracker.builds.buildLog(job.place, b.id, s.logId),
        });
      // The same step failing again on a branch this computer already fixed today is not fixed twice.
      const again = fixedToday(d, job.project, b).find(
        (r) => r.fix?.step === steps[0].name,
      );
      if (again)
        return {
          made: {
            fix: fixOf(b, {
              step: steps[0].name,
              why: `${steps[0].name} failed again after today’s fix for this branch; it is left for a person.`,
            }),
            notes: [],
          },
        };
      try {
        const folder = await d.prepare({
          build: b,
          steps,
          repoPath,
          reads: blocksOf(job.bot).reads,
          signal: job.signal,
        });
        return { folder: { ...folder, repoPath, steps } };
      } catch (e) {
        if (e instanceof Error && e.message === BRANCH_MOVED)
          return {
            made: {
              fix: fixOf(b, { step: steps[0].name, why: `${BRANCH_MOVED}.` }),
              notes: [],
            },
          };
        throw asFailure(e);
      }
    },
    prompt: (folder, b, job) =>
      fixPrompt({
        name: job.bot.name,
        job: job.bot.job,
        reads: blocksOf(job.bot).reads,
        out: folder.out,
        logs: folder.logs,
        merge: b.prId !== null,
        cut: folder.cut,
        brain: folder.brain,
      }),
    isReport: isFixReport,
    edit: true,
    // The report, then the commit. Nothing reaches Azure DevOps.
    async decide(written, folder, b, job, runId) {
      const report = obj(written);
      const why =
        report && typeof report.why === 'string'
          ? fixText(report.why, FIX_LIMITS.why)
          : '';
      if (!report || why === '')
        throw new ItemFailure('The bot handed back no report');
      const named = typeof report.step === 'string' ? report.step.trim() : '';
      const step = fixText(
        folder.steps.find((s) => s.name === named)?.name ??
          folder.steps[0].name,
        FIX_LIMITS.step,
      );
      // Without it Shellie cannot tell whether the fix edits the check itself.
      const pipelineFile = await d.tracker.builds
        .pipelineFile(job.place, b.pipelineId)
        .catch((e: unknown) => {
          // The request limit, the sign-in or the network: a setup failure, never the build's.
          if (setupReason(e) !== null) throw e;
          throw new ItemFailure(
            'The pipeline’s own file could not be looked up',
          );
        });
      let got: Collected;
      try {
        got = await d.collect({
          folder,
          repoPath: folder.repoPath,
          runId,
          base: b.commit,
          subject: `Fix build ${b.number}: ${step}`,
          body: `${why}\n\nMade by ${fixText(job.bot.name, 80)}, a Shellie bot, from the log of build ${b.number}. Shellie did not build or test this fix; the next build will.`,
          pipelineFile,
        });
      } catch (e) {
        if (!(e instanceof NoFix)) throw e;
        // Which files, and what the bot says is wrong: a person takes it from there.
        throw new ItemFailure(
          e.files.length === 0
            ? e.message
            : `${e.message}. It changed ${filesSaid(e.files)}. Its reason: ${why}`,
        );
      }
      const files = got.left.filter(
        (p) => !got.links.includes(p) && !got.moved.includes(p),
      );
      return {
        fix: fixOf(b, {
          step,
          why,
          commit: got.commit,
          files: got.files,
          left: got.left,
          diff: got.diff,
          state: got.commit === null ? null : 'waiting',
        }),
        notes: [
          ...(files.length > 0
            ? [
                `Left as they were: ${files.join(', ')} (a fix may not change ${FIX_PROTECTED_WORDS})`,
              ]
            : []),
          ...(got.moved.length > 0
            ? [
                `Links it changed were put back: ${got.moved.join(', ')} (a fix changes the file a link leads to, never the link)`,
              ]
            : []),
          ...(got.links.length > 0
            ? [
                `Links it made were removed: ${got.links.join(', ')} (a fix may not hold one)`,
              ]
            : []),
        ],
      };
    },
    record: (made) => ({
      fix: made.fix,
      custom: { nothing: made.fix.commit === null, tags: [] },
    }),
  };
}

export const fixItem = (d: FixDeps, o: BotJob): Promise<BotResult> =>
  runBot(d, fixPath(d, o), o);

/** Runs the bot on any failed build without the mark: the fix it makes waits like any other. */
export const tryFix = (d: FixDeps, o: BotJob): Promise<BotResult> =>
  tryBot(d, fixPath(d, o), o);
