/**
 * The `ways` job's hooks: what a piece of work showed of how it goes well. The agent is given a masked digest of the
 * work's sessions and the ways already known, has no tools at all (Claude Code) or every permission denied (OpenCode),
 * and answers with JSON. Shellie checks each way against what the person typed. That a way the brain has was seen again
 * goes into it at once; a new way and a change of one wait for a person's look, a finished task's too. Modelled on the
 * `link` job (`links/linkHooks.ts`).
 *
 * Of work that was given ways it also asks which of their steps were followed, and keeps that in the brain (`keepUse`):
 * page paths and step numbers, nothing of the session. From skills 26 on it also keeps which were given, when none was
 * followed too. Of a bot's work that is all it asks before skills 27.
 *
 * From skills 27 on it also asks which route the agent took unasked (`own`), of a bot's work too. What it finds is held on
 * this computer until the work ended good (`ends.ts`), and only then waits for a look; so it is asked only of work whose
 * end can be asked, and not when a person said not to learn from it. A pinned way is never changed by it, a bot's rests on
 * local work alone (`localWork.ts`), and none repeats the work item's words.
 *
 * Of work whose reviewers asked for a change it is run once more, on their comments alone (`only: 'review'`): what they
 * asked becomes a way that waits for a look. The comments are fetched when the job is prepared.
 *
 * Once a week it looks at all ways of the brain together (`only: 'reflect'`, `reflect.ts`): ways that say the same and a
 * `when` that could be sharper are proposed, and wait for a look too. That job commits nothing.
 *
 * What a person left out of the look before is told to the first two, from skills 26 on, and not proposed again.
 *
 * The person's and the reviewers' words stay out of the brain, the queue, the job's result, errors and logs. Shellie
 * writes only new pages and its own record (`keepLearned`), so a page somebody changes during a run is no reason to refuse it, and after a
 * stopped or failed run nothing is put back (`BrainJobRunner` calls no `discard` for this job).
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import {
  givenInFull,
  isLive,
  isWayPath,
  joinUsed,
  whenOf,
  withoutHidden,
  type WayPageRow,
  type WayRow,
  type WaysView,
  type WayUse,
  type Against,
} from '../../../shared/ways';
import { errorMessage } from '../../../shared/errors';
import { LESSON_LIMITS } from '../../../shared/lessons';
import { oneLine, plural } from '../../../shared/text';
import type { Taught, TaughtHold } from '../../../shared/taught';
import type { TelemetryProps } from '../../../shared/telemetry';
import { dayKey } from '../../../shared/time';
import type { LeakMatcher } from '../../secrets/LeakMatcher';
import type { GitClient } from '../../services/GitClient';
import type { Telemetry } from '../../telemetry/AppInsightsClient';
import { safeEvent } from '../../telemetry/helpers';
import {
  MIN_TYPED,
  maskFor,
  workDigest,
  type DigestLine,
  type WorkTurn,
} from '../../sessions/workDigest';
import { opencodeConfigFiles, opencodeRulePatterns } from '../ask';
import { withBrainGit } from '../gitMutex';
import type { BrainJobRunner, JobPrompt, JobRights } from '../jobs';
import { linkOpencodePermission } from '../links/linkHooks';
import { answerJson } from '../project/relate';
import { findSecrets } from '../../secrets/findSecrets';
import { TEXT_MAX } from '../../trackers/changeAsked';
import type { WorkComments } from './ends';
import { knownWays, type KnownWay } from './knownWays';
import { givenSeen } from './momentFiles';
import { madeFrom } from './ruleFiles';
import { ruleHash, shownRules, type RepoRules } from './shownRules';
import { lessonsAnswer } from '../lessons/lessonsAnswer';
import type { LessonStore } from '../lessons/LessonStore';
import {
  REFLECT_TITLE,
  reflectAnswer,
  reflectPrompt,
  reflectWork,
  weekOf,
} from './reflect';
import {
  findingsAnswer,
  shownFindings,
  type AskedFinding,
  type ShownFindings,
} from './findings';
import {
  countLive,
  keepLearned,
  keepUse,
  liveIntoOf,
  readUse,
  readWayPages,
  readWaysAndRecords,
  wayPageState,
  type LearnedWork,
} from './store';
import {
  againstOf,
  fieldsOf,
  noneDropped,
  reviewAnswer,
  usedAnswer,
  waysAnswer,
  waysPrompt,
  type Dropped,
  type DropReason,
  type LearnedWay,
  type RulesShown,
  type UsedWay,
} from './waysAnswer';
import {
  besideSettled,
  isPairOf,
  stagedKey,
  workBy,
  type ReviewWork,
  type Watched,
  type WaysQueue,
  type WorkBy,
  type WorkToLearn,
} from './WaysQueue';

/** What is asked of a work's end (`Watched`), without since when. */
const watchable = (w: WorkToLearn): Omit<Watched, 'since'> => ({
  brainId: w.brainId,
  work: w.work,
  taskId: w.taskId ?? null,
  buildId: w.buildId ?? null,
});

type Runner = Pick<BrainJobRunner, 'jobs' | 'enqueue' | 'stopJob' | 'held'>;

const GONE = 'There is nothing left to learn from in this work.';
const TOO_SHORT =
  'The sessions of this work are gone, or too short to learn from.';
const NO_COMMENTS = 'No comment on this work led to a change.';
const NOT_READ = 'What the reviewers wrote could not be read now.';
const TOO_FEW = 'There are fewer than two ways to look at.';
const NOTHING_NEW = 'Nothing new to propose.';
const NONE_GIVEN = 'The ways this work was given are no longer in the brain.';

/**
 * Why an answer was refused. As the relate pass's (`projectRelations.ts`), without its "Run it again": nobody starts
 * this job by hand.
 */
export const WAYS_NO_ANSWER =
  "The agent's answer could not be read. Nothing was kept.";
const secretSentence = (kind: string) =>
  `The agent's answer held something that looks like a ${kind}, so nothing of it was kept or shown.`;
/** Why nothing was kept when writing it failed: git's own words can name the agent's. */
const NOT_KEPT = 'What this work showed could not be saved.';
const NOT_PROPOSED = 'What the weekly look proposed could not be saved.';
/** Failures that say nothing of the work and cost no tokens: they do not count against it. */
const NOT_THE_WORK: ReadonlySet<BrainJob['reason']> = new Set([
  'not-signed-in',
  'not-installed',
  'out-of-usage',
  'model-not-offered',
] as const);

type PausedBy = WaysView['training']['reason'];
const pausedBy = (reason: BrainJob['reason']): PausedBy =>
  reason === 'not-signed-in'
    ? 'sign-in'
    : reason === 'out-of-usage'
      ? 'usage'
      : 'other';

/** What a `brain.ways` event tells: its action and counts, 0 for what the action does not have. */
export const waysProps = (
  action: string,
  n: Partial<
    Record<'work' | 'ways' | 'changes' | 'dropped' | 'fromReviews', number>
  > = {},
): TelemetryProps => ({
  action,
  work: 0,
  ways: 0,
  changes: 0,
  dropped: 0,
  fromReviews: 0,
  ...n,
});

const InputSchema = z.object({
  /** For `reflect` the week it is of (`reflectWork`). */
  work: z.string().min(1),
  by: z.enum(['person', 'bot']).default('person'),
  /** The job reads what the work's reviewers wrote, not its sessions; or it looks at all ways of the brain. */
  only: z.enum(['review', 'reflect']).optional(),
});
type WorkName = z.infer<typeof InputSchema>;
const ENDED: ReadonlySet<BrainJob['status']> = new Set([
  'done',
  'failed',
  'stopped',
] as const);
/** What a `ways` job is about; null when its input cannot be read. */
function inputNow(job: Pick<BrainJob, 'input'>): WorkName | null {
  try {
    return InputSchema.safeParse(JSON.parse(job.input ?? '')).data ?? null;
  } catch {
    return null;
  }
}
/** The work whose sessions a `ways` job reads; null for a job that reads a review, or looks at the ways. */
const workOf = (job: Pick<BrainJob, 'input'>): WorkName | null => {
  const about = inputNow(job);
  return about?.only ? null : about;
};
/** The key of the work whose `review` a `ways` job reads, or the week of its `reflect`; null for a job of another kind. */
const keyOf = (
  job: Pick<BrainJob, 'input'>,
  only: NonNullable<WorkName['only']>,
): string | null => {
  const about = inputNow(job);
  return about?.only === only ? about.work : null;
};

/**
 * What came of an answer: `used` ways it was given, `again` ways the brain has, `look` that wait for a person, and `own`
 * routes of the agent that are held.
 */
const sentence = (
  used: number,
  again: number,
  look: number,
  own = 0,
  byItself = false,
): string =>
  [
    ...(used
      ? [
          `${used} of the ways it was given ${used === 1 ? 'was' : 'were'} followed.`,
        ]
      : []),
    ...(again ? [`${plural(again, 'way')} seen again.`] : []),
    ...(look
      ? [
          byItself
            ? foundLine(look)
            : `${look} ${look === 1 ? 'waits' : 'wait'} for your look on the Dreams tab.`,
        ]
      : []),
    ...(own
      ? [
          `${own} of the agent's own ${own === 1 ? 'is' : 'are'} kept aside until the work is accepted.`,
        ]
      : []),
  ].join(' ') || 'Nothing to learn from this task.';

/** What waits when Shellie puts most of it in by itself. */
const foundLine = (n: number): string =>
  `${n} found to keep. Shellie puts ${n === 1 ? 'it' : 'them'} in the brain, or asks on the Dreams tab.`;

/** What every prepared run has. */
type Run = { jobId: string; rights: JobRights };
/** A run on a piece of work: what its answer is checked against. */
type Prepared = Run & {
  /** The work's title, masked: it goes into the brain. */
  title: string;
  /** The ways the agent was given, by what it names them with. */
  known: Map<string, KnownWay>;
  /** Those of them it was only told the name of. */
  unshown: ReadonlySet<string>;
  /** The lines of the digest or the comments, as the agent was given them. */
  lines: DigestLine[];
  /** The rules it was shown of the work's repositories. */
  rules: RulesShown;
};
/** A run on a piece of work's sessions, as the work was read. */
type SessionRun = Prepared & {
  mode: 'session';
  work: WorkToLearn;
  /** The ways the work was given that are still there: how many steps each had then, and as the agent was shown it. */
  given: Map<string, { had: number; shown: number }>;
  /** The agent was asked for its own routes too. */
  own: boolean;
  /** It was asked what the session taught too: what those may not repeat, and the repositories it was given. */
  onlyLessons: boolean;
  lessons: { known: string[]; repositories: ReadonlySet<string> } | null;
  /**
   * What none of those may repeat: the work item, and what was typed or asked by Shellie, uncut; null when the item's
   * text is not known, and none is taken. In memory only.
   */
  about: string[] | null;
};
/** A run on what its reviewers wrote. */
type ReviewRun = Prepared & { mode: 'review'; work: ReviewWork };
/** The weekly look, with the ways as the agent was shown them, by page. */
type ReflectRun = Run & {
  mode: 'reflect';
  work: string;
  shown: Map<string, WayRow>;
  /** What Shellie's own reviewer asked, as the agent was shown it. */
  asked: ShownFindings | null;
  /** The rules it was shown beside the ways, all of them, and their hash; null for none. */
  rules: { byId: RulesShown['byId']; all: RepoRules[]; hash: string } | null;
};
type Before = SessionRun | ReviewRun | ReflectRun;
/** What was kept of an answer: the sentence of it, how many ways wait for a look, and how many were seen again. */
type Kept = { said: string; staged: number; seenAgain: number };

/** Where a look back that is not done is. */
type NotDone = OmitBrain<Exclude<Taught, { state: 'done' }>>;
type OmitBrain<T> = T extends unknown ? Omit<T, 'brainId'> : never;

/** What a read needs to ask for lessons, and to keep them. */
export type LessonsOf = {
  store: Pick<LessonStore, 'load' | 'leftOut' | 'waiting' | 'add'>;
  ask: (w: WorkToLearn) => Promise<{
    known: string[];
    repositories: { name: string; page: string }[];
  } | null>;
};

/** A way by its words. */
const wayHash = (w: Pick<WayRow, 'page' | 'when' | 'steps'>): string =>
  ruleHash(JSON.stringify([w.page, w.when, w.steps]));
const NO_RULES = { text: {}, rules: null };

export function createWaysHooks(d: {
  git: Pick<GitClient, 'run'>;
  brainDir: (brainId: string) => string;
  runner: () => Runner;
  queue: WaysQueue;
  /** The turns of the work's sessions, those that can no longer be found left out. */
  turns: (w: WorkToLearn) => Promise<WorkTurn[][]>;
  /**
   * What the brief of the work's task has of its work item, '' for a task without one; null when it cannot be told, as
   * the brief goes with its worktree.
   */
  itemText: (w: WorkToLearn) => Promise<string | null>;
  /** The stored secrets of these repositories; null when there are none. */
  matcher: (repoIds: string[]) => LeakMatcher | null;
  /** Whether the brain's skills say which steps of given ways were followed (`usesReady`). */
  usesReady: (brainId: string) => boolean;
  /**
   * Whether the brain keeps what work was given, also when it followed nothing, and its skills know what a way's figures
   * say (`signalsReady`); absent: not so.
   */
  signalsReady?: (brainId: string) => boolean;
  /** Whether the brain's skills give a route the agent took unasked (`ownReady`); absent: not so. */
  ownReady?: (brainId: string) => boolean;
  /**
   * What Shellie's own reviewer sent back in the builds of the brain's project (`findingsOf`), the newest first, for the
   * weekly look; none for a brain whose skills do not know them (`findingsReady`).
   */
  findings?: (brainId: string) => {
    findings: AskedFinding[];
    /** The project's repositories: their secrets are taken out. */
    repoIds: string[];
  };
  /** Whether what is found goes in without a yes where it can (`BrainOptions.waysByItself`); absent: not so. */
  byItself?: (brainId: string) => boolean;
  /** Whether the brain's skills say at which moment a way helps (`momentsReady`); absent: not so. */
  momentsReady?: (brainId: string) => boolean;
  /**
   * The rules these repositories, null: all of the brain's project, have for their agents, on their main branch
   * (`rulesAt`); none for a brain whose skills
   * do not know them (`rulesReady`); absent: none.
   */
  rules?: (brainId: string, repoIds: string[] | null) => Promise<RepoRules[]>;
  /**
   * What the work taught, found in the same read (`lessons/`): the titles the brain has, the repositories' pages, and
   * where they wait for a yes. Null for a brain whose skills do not know them; absent: none is asked for.
   */
  lessons?: LessonsOf;
  /** What the reviewers of the work wrote (`workComments`); throws when a tracker does. */
  comments: (w: ReviewWork) => Promise<WorkComments>;
  /** Whether a review may be read for this brain now, or its ways looked at (it is there, awake, and its skills know it). */
  canReview: (brainId: string) => boolean;
  /** Whether this computer has the brain, also one that is archived. */
  knows: (brainId: string) => boolean;
  /** Keeps on the brain's record when its weekly look was queued (`Brain.lastReflectAt`). */
  reflectedAt?: (brainId: string, at: Date) => Promise<unknown>;
  event?: Telemetry['event'];
  installId: () => Promise<string>;
  now?: () => Date;
  /** Something was kept, in the brain or for a look: main broadcasts `brain:changed`. */
  changed?: (brainId: string) => void;
  /** Whether a brain's waiting work may go on at launch (it is there, awake, and its skills know the job). */
  canRun?: (brainId: string) => boolean;
  /** The OpenCode configs whose rule patterns a run's rules name (`opencodeConfigFiles`); tests give none. */
  opencodeConfigs?: (brainDir: string) => string[];
}) {
  const now = d.now ?? (() => new Date());
  const configs = d.opencodeConfigs ?? ((dir) => opencodeConfigFiles(dir));
  // Per brain: it runs one job at a time.
  const before = new Map<string, Before>();
  const prepared = (job: BrainJob): Before | undefined => {
    const b = before.get(job.brainId);
    return b?.jobId === job.id ? b : undefined;
  };

  /**
   * The work item's text of work that waits, read when it was queued: Finish takes the worktree away before the job
   * runs. In memory alone, never in the queue's file. Null when it was not there then.
   */
  const itemTexts = new Map<string, string[] | null>();
  const itemKey = (w: Pick<WorkToLearn, 'brainId' | 'work' | 'by'>) =>
    JSON.stringify([w.brainId, w.work, workBy(w)]);
  const readItem = async (w: WorkToLearn): Promise<string | null> => {
    try {
      return await d.itemText(w);
    } catch (e) {
      console.error('[brain] a work item was not read', errorMessage(e));
      return null;
    }
  };
  /** The texts kept for the work; after a restart what its brief says now, null when that is gone. */
  const itemOf = async (w: WorkToLearn): Promise<string[] | null> => {
    const had = itemTexts.get(itemKey(w));
    if (had) return had;
    const text = had === null ? null : await readItem(w);
    return text === null ? null : [text];
  };

  const idsOf = (w: WorkToLearn) => w.sessions.map((s) => s.id);
  const changed = (brainId: string) => {
    try {
      d.changed?.(brainId);
    } catch (e) {
      console.error('[brain] ways changed', e);
    }
  };

  /** Tells what the answer of a finished job held (`kept` and what was dropped) and what came of it: counts alone. */
  const tellJob = (
    brainId: string,
    mode: Before['mode'],
    kept: number,
    dropped: Dropped,
    { staged, seenAgain }: Omit<Kept, 'said'>,
    own = 0,
    lessons = 0,
  ): void => {
    if (!d.signalsReady?.(brainId)) return;
    const held = Object.values(dropped).reduce((sum, n) => sum + n, kept);
    safeEvent(() =>
      d.event?.(
        'brain.ways.job',
        { mode },
        { held, ...dropped, staged, seenAgain, own, lessons },
      ),
    );
  };

  /**
   * Keeps which of the given ways were followed; gives how many, and what to watch when the work has no end yet. By
   * step only when the way has as many steps as when it was given: else the numbers are of other steps. One that is
   * gone or was removed meanwhile is left out; one merged into another counts for that one, without steps: they were
   * not its own. A brain that `signalsReady` also keeps the ways given in full, and so a use when none was followed;
   * a task that does not say which those were keeps its use as before. `looked` is false when none of them could be asked about. With the brain's git held.
   */
  const keepUsed = async (
    b: SessionRun,
    used: UsedWay[],
    install: string,
  ): Promise<{ followed: number; watch: Watched | null }> => {
    const signals = d.signalsReady?.(b.work.brainId) ?? false;
    const full = signals ? givenInFull(b.work.given) : [];
    if (!used.length && !full.length) return { followed: 0, watch: null };
    const dir = d.brainDir(b.work.brainId);
    const all = used.length ? await readWayPages(dir) : [];
    const rows = new Map(all.map((w) => [w.page, w]));
    let ways: WayUse['ways'] = [];
    for (const { page, steps } of used) {
      const row = rows.get(page);
      if (row?.into) {
        ways = joinUsed(ways, [{ page: row.into, steps: [], of: 0 }]);
        continue;
      }
      const state = row ? row.state : await wayPageState(dir, page);
      if (state === 'gone' || state === 'removed') continue;
      const { had, shown } = b.given.get(page) ?? {};
      const fits = had === shown && had === row?.steps.length;
      ways = joinUsed(ways, [
        had !== undefined && fits
          ? { page, steps, of: had }
          : { page, steps: [], of: 0 },
      ]);
    }
    if (!ways.length && !full.length) return { followed: 0, watch: null };
    const { brainId, work, taskId = null, buildId = null } = b.work;
    const at = now().toISOString();
    await keepUse(d.git, dir, {
      format: 1,
      work,
      title: b.title,
      at,
      install,
      by: workBy(b.work),
      ways,
      end: null,
      endAt: null,
      ...(full.length ? { given: full, looked: b.given.size > 0 } : {}),
    });
    // One that had its end stays as it was. Work queued by an older Shellie names nothing to ask.
    const isOpen =
      (taskId !== null || buildId !== null) &&
      (await readUse(dir, work, install))?.end === null;
    return {
      followed: ways.length,
      watch: isOpen ? { brainId, work, taskId, buildId, since: at } : null,
    };
  };

  /**
   * Keeps one more sighting of each way the brain has at once; returns how many, and what waits for a person's look:
   * anything with words of its own. With the brain's git held.
   */
  const keepSeen = async (
    brainId: string,
    of: Pick<LearnedWork, 'work' | 'title' | 'from'>,
    ways: LearnedWay[],
    install: string,
  ): Promise<{ again: number; look: LearnedWay[] }> => {
    const dir = d.brainDir(brainId);
    const waiting = new Set(
      d.queue
        .staged(brainId)
        .flatMap((s) => s.ways.map((w) => stagedKey(w.id))),
    );
    const intoOf = liveIntoOf(dir);
    const again = new Map<string, LearnedWay>();
    const look: LearnedWay[] = [];
    const settled = d.queue.settledPairs(brainId);
    for (const found of ways) {
      const w = besideSettled(found, settled) ?? {
        // The rule was right: the change goes, and the way was only seen.
        known: found.known,
        when: '',
        steps: [],
        ends: '',
      };
      if (w.known === null || waiting.has(w.known)) {
        look.push(w);
        continue;
      }
      // One that waited when the job began may have become a page meanwhile; one a person left out stays out.
      const page = d.queue.becamePage(w.known) ?? w.known;
      const state = await wayPageState(dir, page);
      if (state === 'gone') continue;
      if (state === 'removed') {
        // Merged into another: that one was seen. New words were for the page that went, and are let go.
        const into = await intoOf(page);
        if (into !== null)
          again.set(into, { known: into, when: '', steps: [], ends: '' });
        continue;
      }
      // Nothing can be kept of a page that cannot be read now: that it was seen again waits too.
      if (w.steps.length || state === 'unreadable')
        look.push({ ...w, known: page });
      else again.set(page, { ...w, known: page });
    }
    const at = now();
    if (again.size)
      await keepLearned(d.git, dir, {
        ...of,
        install,
        today: dayKey(at),
        at: at.toISOString(),
        ways: [...again.values()],
      });
    return { again: again.size, look };
  };

  /** The agent's own routes that can be held: a change only of a page that is there as it was given. */
  const ownToHold = async (
    { work }: SessionRun,
    ways: LearnedWay[],
  ): Promise<LearnedWay[]> => {
    if (!ways.length || !d.queue.mayHold(watchable(work))) return [];
    const dir = d.brainDir(work.brainId);
    const out: LearnedWay[] = [];
    for (const w of ways) {
      const state = w.known === null ? null : await wayPageState(dir, w.known);
      if (state !== 'gone' && state !== 'removed') out.push(w);
    }
    return out;
  };

  /**
   * Keeps what a piece of work showed: which given ways it followed and one more sighting of a way the brain has go in
   * at once, anything with words of its own waits for a person's look, and what the agent did by itself for the end of the
   * work first. Marks the work read, and says in one sentence
   * what came of it. With the brain's git held, so ways are not accepted halfway.
   */
  const keep = (
    b: SessionRun,
    ways: LearnedWay[],
    used: UsedWay[],
  ): Promise<Kept> => {
    const { brainId, work } = b.work;
    return withBrainGit(d.brainDir(brainId), async () => {
      const install = await d.installId();
      const of = {
        work,
        title: b.title,
        // It may have been finished while the training read it.
        from: pendingWork(brainId, b.work)?.from ?? b.work.from,
      };
      const { again, look } = await keepSeen(
        brainId,
        of,
        ways.filter((w) => !w.own),
        install,
      );
      const { followed, watch: ofUse } = await keepUsed(b, used, install);
      const own = await ownToHold(
        b,
        ways.filter((w) => w.own),
      );
      // Work without a use, or whose use has an end, is watched for what is held of it alone.
      const watch =
        ofUse ??
        (own.length
          ? { ...watchable(b.work), since: now().toISOString() }
          : null);
      const hold = own.length
        ? { title: of.title, from: of.from, ways: own }
        : null;
      if (look.length)
        await d.queue.stageDone(
          brainId,
          { ...of, ways: look, taskId: b.work.taskId },
          idsOf(b.work),
          watch,
          hold,
        );
      else {
        const done = d.queue.done(
          brainId,
          work,
          idsOf(b.work),
          workBy(b.work),
          watch,
          hold,
          b.work.taskId,
        );
        // What there was to keep is in the brain: work that stays in the queue is only read once more. Not what is held.
        await (hold
          ? done
          : done.catch((e: unknown) => console.error('[brain] ways queue', e)));
      }
      return {
        said: sentence(
          followed,
          again,
          look.length,
          own.length,
          d.byItself?.(brainId),
        ),
        staged: look.length,
        seenAgain: again,
      };
    });
  };

  /** Keeps what a review showed, as `keep` does, and takes it out of the queue. */
  const keepReview = (b: ReviewRun, ways: LearnedWay[]): Promise<Kept> => {
    const { brainId, work } = b.work;
    return withBrainGit(d.brainDir(brainId), async () => {
      const of = { work, title: b.title, from: 'review' } as const;
      const install = await d.installId();
      const { again, look } = await keepSeen(brainId, of, ways, install);
      await d.queue.reviewDone(brainId, work, { title: b.title, ways: look });
      return {
        said: sentence(0, again, look.length, 0, d.byItself?.(brainId)),
        staged: look.length,
        seenAgain: again,
      };
    });
  };

  /**
   * Puts what the weekly look proposes aside for a person's look. What changed since the agent was shown it is not
   * proposed about. Null when the answer is not the form. With the brain's git held, so nothing is accepted meanwhile.
   */
  const keepReflect = (
    brainId: string,
    { work, shown, asked, rules }: ReflectRun,
    answer: string,
  ): Promise<string | null> =>
    withBrainGit(d.brainDir(brainId), async () => {
      const rows = (await readWayPages(d.brainDir(brainId))).filter((w) => {
        const was = shown.get(w.page);
        return (
          was && was.when === w.when && isDeepStrictEqual(was.steps, w.steps)
        );
      });
      const isAsked = askedPairs(brainId);
      const found = reflectAnswer(
        answer,
        rows,
        rules
          ? {
              byId: rules.byId,
              isSettled: (page, a) =>
                isAsked(page, a) ||
                // Made from the way itself: a dream brings that one in line.
                rules.all.some(
                  (r) =>
                    r.repoId === a.repoId &&
                    r.rules.some(
                      (f) =>
                        f.file === a.file &&
                        madeFrom(f.text).some((x) => x.page === page),
                    ),
                ),
            }
          : undefined,
      );
      if (!found) return null;
      const again = asked
        ? findingsAnswer(answerJson(answer), asked, d.queue.notWanted(brainId))
        : { ways: [], dropped: noneDropped() };
      for (const { way, works, keys } of again.ways)
        await d.queue.stageAsked(brainId, { way, works, keys });
      for (const why of Object.keys(found.dropped) as DropReason[])
        found.dropped[why] += again.dropped[why];
      const byPage = new Map(rows.map((w) => [w.page, w]));
      const proposed = await d.queue.stageReflect(brainId, {
        work,
        title: REFLECT_TITLE,
        ways: [
          ...found.merges.map(({ keep, drop }) => ({
            known: keep,
            when: byPage.get(keep)?.when ?? '',
            steps: [],
            ends: '',
            merge: { keep, drop },
          })),
          ...found.sharper.map(({ page, when }) => ({
            known: page,
            when,
            steps: byPage.get(page)?.steps ?? [],
            ends: byPage.get(page)?.ends ?? '',
          })),
          ...found.moments.map(({ page, moment }) => ({
            known: page,
            when: byPage.get(page)?.when ?? '',
            steps: [],
            ends: '',
            moment,
          })),
          ...found.clashes.map(({ page, against }) => ({
            known: page,
            when: byPage.get(page)?.when ?? '',
            steps: [],
            ends: '',
            against,
          })),
        ],
      });
      if (rules)
        await d.queue.lookedAtRules(
          brainId,
          rules.hash,
          [...shown.values()]
            .filter((w) => !found.moreClashes(w.page))
            .map(wayHash),
        );
      const added = proposed + again.ways.length;
      d.event?.('brain.ways', waysProps('reflect', { changes: added }));
      tellJob(
        brainId,
        'reflect',
        found.merges.length +
          found.sharper.length +
          found.moments.length +
          found.clashes.length +
          again.ways.length,
        found.dropped,
        { staged: added, seenAgain: 0 },
      );
      return added
        ? sentence(0, 0, added, 0, d.byItself?.(brainId))
        : NOTHING_NEW;
    });

  const isSame = (
    a: Pick<WorkToLearn, 'work' | 'by'>,
    b: Pick<WorkToLearn, 'work' | 'by'> | null,
  ): boolean => b !== null && a.work === b.work && workBy(a) === workBy(b);
  const pendingWork = (
    brainId: string,
    name: Pick<WorkToLearn, 'work' | 'by'> | null,
  ) => d.queue.pending(brainId).find((w) => isSame(w, name));

  /** The brain's `ways` jobs that have not ended. One the daily limit paused goes on by itself. */
  const liveJobs = (brainId: string) =>
    d
      .runner()
      .jobs(brainId)
      .filter((j) => j.kind === 'ways' && !ENDED.has(j.status));
  const queueJob = (
    brainId: string,
    input: z.input<typeof InputSchema>,
    /** A person started the training it is part of. */
    byHand = false,
  ) =>
    d.runner().enqueue(brainId, 'ways', null, {
      input: JSON.stringify(input),
      background: true,
      ...(byHand ? { byHand } : {}),
    });
  /** Those that read the sessions of this work. */
  const jobsOf = (brainId: string, work: string, by: WorkBy = 'person') =>
    liveJobs(brainId).filter((j) => isSame({ work, by }, workOf(j)));
  const queueWork = (w: WorkToLearn): void => {
    queueJob(
      w.brainId,
      {
        work: w.work,
        ...(w.by === 'bot' ? { by: w.by } : {}),
      },
      w.from === 'training',
    );
  };
  /** Queues the job for work in the queue, unless one that has not begun waits for it already. */
  const enqueue = (w: WorkToLearn): void => {
    if (
      jobsOf(w.brainId, w.work, workBy(w)).every((j) => j.status === 'running')
    )
      queueWork(w);
  };
  const trainingWork = (brainId: string) =>
    d.queue.pending(brainId).filter((w) => w.from === 'training');
  /** Brain id -> why the last job of its training failed since it was started. */
  const lastFailure = new Map<string, PausedBy>();
  /** Whether what an earlier run left still waits for the launch to settle (`resume`). */
  let isStarting = false;

  /**
   * The ways the brain has now, by page, and with them those that wait for a look: what an answer may name. `merged`:
   * the pages that count for another way now, which only work that was given one is asked about.
   */
  const waysNow = async (
    brainId: string,
  ): Promise<{
    pages: Map<string, WayPageRow>;
    merged: Map<string, WayPageRow>;
    all: Map<string, KnownWay>;
  }> => {
    // Before the pages: one accepted in between is given as both, never as neither. A weekly look proposes nothing but
    // another `when` of a page, which is given itself.
    const waiting = d.queue
      .staged(brainId)
      .flatMap((s) => (s.from === 'reflect' ? [] : s.ways));
    const rows = await readWayPages(d.brainDir(brainId));
    const byPage = (of: WayPageRow[]) => new Map(of.map((w) => [w.page, w]));
    const pages = byPage(rows.filter(isLive));
    const merged = byPage(rows.filter((w) => w.into !== null));
    const all = new Map<string, KnownWay>([
      ...pages,
      // Not one that only says another was seen again, nor a change of a page that is gone: that is never looked at.
      ...waiting
        .filter(
          (w) => w.steps.length && (w.known === null || pages.has(w.known)),
        )
        .map((w) => [stagedKey(w.id), w] as const),
    ]);
    return { pages, merged, all };
  };
  /**
   * Whether the agent is asked for its own routes in this work: only when its end can be asked, for until that is good
   * nothing of them is shown, and not when a person said not to learn from it.
   */
  const asksOwn = (work: WorkToLearn): boolean =>
    (d.ownReady?.(work.brainId) ?? false) &&
    (work.taskId !== undefined || work.buildId !== undefined) &&
    d.queue.mayHold(watchable(work));
  /** What a person left out of the look on this computer; none for skills that are not told what to do with it. */
  const notWantedOf = (brainId: string): string[] =>
    d.signalsReady?.(brainId) ? d.queue.notWanted(brainId) : [];
  /** Those as the agent is given them. In the prompt alone: no job, brain file or event has them. */
  const notWantedText = (brainId: string): { notWanted?: string[] } => {
    const lines = notWantedOf(brainId).map(
      (when) => `When ${whenOf(withoutHidden(when))}`,
    );
    return lines.length ? { notWanted: lines } : {};
  };
  /** As a link job: no tools at all. On the brain's own model: what is a habit takes judgement. */
  const noTools = async (brainId: string): Promise<JobRights> => ({
    claudeTools: '',
    claudeFlags: [],
    opencodePermission: linkOpencodePermission(
      await opencodeRulePatterns(configs(d.brainDir(brainId))),
    ),
  });

  /** None when they cannot be read: a look goes on without them. */
  const readRules = async (
    brainId: string,
    repoIds: string[] | null,
  ): Promise<RepoRules[]> => {
    try {
      return (await d.rules?.(brainId, repoIds)) ?? [];
    } catch (e) {
      console.error('[brain] rules were not read', errorMessage(e));
      return [];
    }
  };

  /** The rules of the work's repositories, as the agent is shown them and as its answer is checked. */
  const rulesOf = async (
    brainId: string,
    repoIds: string[],
    texts: string[],
    mask: (s: string) => string,
  ): Promise<{ text: object; rules: RulesShown }> => {
    const found = repoIds.length ? await readRules(brainId, repoIds) : [];
    const { text, byId } = shownRules(found, texts, mask);
    return { text, rules: { byId, repoIds } };
  };

  /** Reads what the work's reviewers wrote now, and prepares the run on it; the text is in memory only. */
  const reviewPrompt = async (
    job: BrainJob,
    key: string,
  ): Promise<JobPrompt> => {
    const { brainId } = job;
    const work = d.queue.reviews(brainId).find((r) => r.work === key);
    if (!work) return { skip: GONE };
    let found: WorkComments;
    try {
      found = await d.comments(work);
    } catch (e) {
      console.error(
        '[brain] the comments on a pull request could not be read:',
        errorMessage(e),
      );
      await d.queue.reviewUnread(brainId, key);
      return { skip: NOT_READ };
    }
    const mask = maskFor(d.matcher(found.repoIds));
    // A comment that was cut may end in half a secret, which no mask would know: its last word goes.
    const whole = (text: string) =>
      text.length < TEXT_MAX ? text : text.replace(/\S*$/, '');
    // Masked before it is put on one line, as a session's turns are.
    const lines = found.comments
      .flatMap(({ text, file }) => {
        const said = oneLine(mask(whole(text)));
        const on = file === null ? '' : oneLine(mask(file));
        return said ? [on ? `${said} (on ${on})` : said] : [];
      })
      .map((text, i): DigestLine => ({ n: i + 1, who: 'Reviewer', text }));
    if (!lines.length) {
      await d.queue.reviewDone(brainId, key);
      return { skip: NO_COMMENTS };
    }
    const title = mask(work.title);
    const { all: known } = await waysNow(brainId);
    const told = knownWays(known, [], () => [
      title,
      ...lines.map((l) => l.text),
    ]);
    const beside = await rulesOf(
      brainId,
      found.repoIds,
      [title, ...lines.map((l) => l.text)],
      mask,
    );
    before.set(brainId, {
      mode: 'review',
      rules: beside.rules,
      jobId: job.id,
      work,
      title,
      known,
      unshown: told.unshown,
      lines,
      rights: await noTools(brainId),
    });
    return waysPrompt({
      work: { title },
      ...told.text,
      ...beside.text,
      ...notWantedText(brainId),
      only: 'review',
      review: lines.map((l) => `[${l.n}] **${l.who}:** ${l.text}`).join('\n'),
    });
  };

  /** What Shellie's own reviewer asked in more than one work item, without what a way was proposed from before. */
  const askedNow = async (brainId: string): Promise<ShownFindings | null> => {
    await d.queue.load();
    const used = d.queue.usedFindings(brainId);
    const found = d.findings?.(brainId);
    if (!found) return null;
    return shownFindings(
      found.findings.filter((f) => !used.has(f.key)),
      maskFor(d.matcher(found.repoIds)),
    );
  };

  /** Whether a person was asked about this page and this rule: it was answered, or waits. */
  const askedPairs = (brainId: string) => {
    const settled = d.queue.settledPairs(brainId);
    const waiting = d.queue.staged(brainId).flatMap((s) => s.ways);
    return (page: string, a: Against): boolean =>
      settled.some(isPairOf(page, a)) ||
      waiting.some(
        (w) =>
          w.known === page &&
          !!w.against?.some((x) => isPairOf(page, a)({ ...x, page })),
      );
  };

  /**
   * The rules of the project's repositories for a weekly look, when it has a way that was not compared with them as they
   * both are now.
   */
  const rulesToLook = async (
    brainId: string,
    ways: readonly WayRow[],
  ): Promise<{ text: object; rules: ReflectRun['rules'] }> => {
    const all = await readRules(brainId, null);
    const live = ways.filter(isLive);
    const hash = ruleHash(
      JSON.stringify(
        all.flatMap((r) => r.rules.map((f) => [r.repoId, f.file, f.text])),
      ),
    );
    const looked = d.queue.rulesLooked(brainId, hash);
    if (!live.some((w) => !looked.has(wayHash(w)))) return NO_RULES;
    const { text, byId } = shownRules(
      all,
      live.flatMap((w) => [w.when, ...w.steps.map((s) => s.do)]),
      maskFor(d.matcher(all.map((r) => r.repoId))),
    );
    if (!byId.size) return NO_RULES;
    // What is asked or was answered takes no place of what was not.
    const isAsked = askedPairs(brainId);
    const asked = live.flatMap(({ page }) =>
      [...byId].flatMap(([id, rule]) =>
        isAsked(page, againstOf(rule, '')) ? [{ page, id }] : [],
      ),
    );
    return {
      text: { ...text, ...(asked.length ? { asked } : {}) },
      rules: { byId, all, hash },
    };
  };

  /** Prepares the weekly look at the brain's ways as they are now. */
  const lookPrompt = async (
    job: BrainJob,
    work: string,
  ): Promise<JobPrompt> => {
    const dir = d.brainDir(job.brainId);
    const { ways, uses } = await readWaysAndRecords(dir, now());
    const asked = await askedNow(job.brainId);
    const beside = await rulesToLook(job.brainId, ways);
    const look = reflectPrompt(
      ways,
      uses,
      weekOf(work),
      d.signalsReady?.(job.brainId),
      d.ownReady?.(job.brainId),
      d.momentsReady?.(job.brainId),
      asked || beside.rules
        ? {
            ...(asked
              ? { findings: asked.text, ...notWantedText(job.brainId) }
              : {}),
            ...beside.text,
          }
        : undefined,
    );
    if (look === null) return { skip: TOO_FEW };
    before.set(job.brainId, {
      mode: 'reflect',
      jobId: job.id,
      work,
      shown: new Map(look.shown.map((w) => [w.page, w])),
      asked,
      rules: beside.rules,
      rights: await noTools(job.brainId),
    });
    return look.prompt;
  };

  /** Reviews whose job failed or was stopped: not tried again before Shellie is started anew. */
  const resting = new Set<string>();
  const reviewKey = (brainId: string, work: string) => `${brainId} ${work}`;

  return {
    /** Reads a ways job's sessions or comments now (they are never kept) and prepares its rights; returns the prompt. */
    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'ways') return undefined;
      await d.queue.load();
      const review = keyOf(job, 'review');
      if (review !== null) return reviewPrompt(job, review);
      const week = keyOf(job, 'reflect');
      if (week !== null) return lookPrompt(job, week);
      const queued = pendingWork(job.brainId, workOf(job));
      if (!queued) return { skip: GONE };
      let work = queued;
      const mask = maskFor(d.matcher(work.repoIds));
      const bot = work.by === 'bot';
      const skip = async (why: string) => {
        await d.queue.done(
          work.brainId,
          work.work,
          idsOf(work),
          workBy(work),
          null,
          null,
          work.taskId,
        );
        return { skip: why };
      };
      const turns = await d.turns(work);
      if (work.given) work = { ...work, given: givenSeen(work.given, turns) };
      // Of what was just finished alone: the training goes through all past work, and nobody could answer all that.
      const asked =
        bot || work.from !== 'finish' || !d.lessons
          ? null
          : await d.lessons.ask(work).catch((e: unknown) => {
              console.error('[brain] lessons not asked for', errorMessage(e));
              return null;
            });
      const digest = await workDigest(work.title, turns, mask, {
        bot,
        // One question can have taught much; how somebody works only shows in more.
        ...(asked ? { typed: 1 } : {}),
      });
      if (digest === null) return skip(TOO_SHORT);
      /** Too little was typed in any of them to learn a way from. */
      const onlyLessons =
        asked !== null &&
        !turns.some(
          (t) => t.filter((x) => x.who === 'Developer').length >= MIN_TYPED,
        );
      const title = mask(work.title);
      const rights = await noTools(job.brainId);
      const { pages, merged, all } = await waysNow(job.brainId);
      // As the pages are now: what the brain no longer has cannot be asked about.
      const givenNow = (
        d.usesReady(job.brainId) ? (work.given ?? []) : []
      ).flatMap(({ page, steps: had }) => {
        const row = pages.get(page) ?? merged.get(page);
        return row ? [{ row, had }] : [];
      });
      const own = asksOwn(work);
      if (bot && !givenNow.length && !own) return skip(NONE_GIVEN);
      const known: typeof all = bot && !own ? new Map() : all;
      const given = givenNow.map(({ row }) => ({
        page: row.page,
        when: withoutHidden(row.when),
        steps: row.steps.map((s, i) => ({
          n: i + 1,
          do: withoutHidden(s.do),
          needs: withoutHidden(s.needs),
        })),
      }));
      const told = knownWays(known, given, () => [title, digest.text]);
      const item = own ? await itemOf(work) : [];
      // Only where a way can come of it.
      const beside = await rulesOf(
        job.brainId,
        (bot && !own) || onlyLessons ? [] : work.repoIds,
        [title, digest.text],
        mask,
      );
      if (asked) await d.lessons?.store.load();
      const leftOut = d.lessons?.store.leftOut(job.brainId) ?? [];
      const knownLessons = [
        ...(asked?.known ?? []),
        ...(d.lessons?.store.waiting(job.brainId) ?? []).map((l) => l.title),
      ];
      before.set(job.brainId, {
        mode: 'session',
        jobId: job.id,
        work,
        title,
        known,
        unshown: told.unshown,
        given: new Map(
          givenNow.map(({ row, had }) => [
            row.page,
            { had, shown: row.steps.length },
          ]),
        ),
        own,
        onlyLessons,
        lessons: asked && {
          known: knownLessons,
          repositories: new Set(asked.repositories.map((r) => r.page)),
        },
        about: item && [
          title,
          ...item,
          ...turns
            .flat()
            .flatMap((t) => (t.who === 'Developer' ? [t.text] : [])),
        ],
        lines: digest.lines,
        rules: beside.rules,
        rights,
      });
      return waysPrompt({
        work: { title },
        // Before the known ways, which point to them.
        ...(given.length ? { given } : {}),
        ...told.text,
        ...beside.text,
        // A bot's work teaches no way but its own route.
        ...(bot ? { only: 'used' } : {}),
        ...(onlyLessons ? { only: 'lessons' } : {}),
        ...(own ? { own } : {}),
        ...(asked
          ? {
              lessons: true,
              ...(asked.repositories.length
                ? { repositories: asked.repositories }
                : {}),
              ...(knownLessons.length
                ? { knownLessons: knownLessons.slice(-LESSON_LIMITS.known) }
                : {}),
              ...(leftOut.length ? { leftOutLessons: leftOut } : {}),
            }
          : {}),
        ...(bot && !own ? {} : notWantedText(job.brainId)),
        session: digest.text,
      });
    },

    /** The rights of a prepared ways job: no tools. Undefined for any other job. */
    rights: (job: BrainJob): JobRights | undefined =>
      job.kind === 'ways' ? prepared(job)?.rights : undefined,

    /**
     * Instead of the runner's commit: checks the answer, keeps its ways and what was followed, and takes the work out
     * of the queue. A throw fails the job, and the work is tried once more (`afterJob`).
     */
    commit: async (job: BrainJob): Promise<void> => {
      // It can quote a person: out of the job before anything else can show it.
      const answer = job.result;
      job.result = null;
      const b = prepared(job);
      if (!b) throw new Error('This job was not prepared.');
      // The whole answer first: nothing of one that holds a secret is read further, kept or shown.
      const secret = findSecrets(answer ?? '')[0];
      if (secret) throw new Error(secretSentence(secret.kind));
      if (b.mode === 'reflect') {
        const said = await keepReflect(job.brainId, b, answer ?? '').catch(
          (e: unknown) => {
            console.error('[brain] the weekly look could not be kept', e);
            throw new Error(NOT_PROPOSED, { cause: e });
          },
        );
        if (said === null) throw new Error(WAYS_NO_ANSWER);
        job.result = said;
        changed(job.brainId);
        return;
      }
      const raw = answerJson(answer);
      const { lines } = b;
      const known = new Map(
        [...b.known].map(([key, w]) => [
          key,
          // Of one whose steps it did not see nothing it proposes to change is taken.
          isWayPath(key) && !b.unshown.has(key) ? w.steps : null,
        ]),
      );
      // As it is now: a way left out while the job ran is not wanted either.
      const notWanted = notWantedOf(job.brainId);
      let read: {
        ways: LearnedWay[];
        used: UsedWay[];
        dropped: Dropped;
      } | null;
      if (b.mode === 'review') {
        const found = reviewAnswer(raw, {
          known,
          lines,
          notWanted,
          rules: b.rules,
        });
        read = found && { ...found, used: [] };
      } else {
        const given = new Map([...b.given].map(([page, g]) => [page, g.shown]));
        const { own, about } = b;
        // As they are now, as what is not wanted.
        const pinned = new Set(
          own
            ? (await readWayPages(d.brainDir(job.brainId))).flatMap((w) =>
                w.state === 'pinned' ? [w.page] : [],
              )
            : [],
        );
        const { rules } = b;
        const mine = { known, lines, notWanted, own, about, pinned, rules };
        if (b.work.by === 'bot') {
          // Of the ways it names only its own routes are read, and only when it was asked for them.
          const used = usedAnswer(raw, { given, lines });
          const found = own ? waysAnswer(raw, { ...mine, bot: true }) : null;
          const isRead = used ?? (given.size === 0 && found !== null);
          read = isRead
            ? {
                ways: found?.ways ?? [],
                used: used ?? [],
                dropped: found?.dropped ?? noneDropped(),
              }
            : null;
        } else
          read = waysAnswer(
            b.onlyLessons ? { ...fieldsOf(raw), ways: [] } : raw,
            { ...mine, given },
          );
      }
      if (!read) throw new Error(WAYS_NO_ANSWER);
      // What the answer does not say of a known way is as it was.
      const ways = read.ways.map((w): LearnedWay => {
        const had = w.known === null ? undefined : b.known.get(w.known);
        return {
          ...w,
          when: w.when || (had?.when ?? ''),
          ends: w.ends || (had?.ends ?? ''),
        };
      });
      let kept: Kept;
      let taught = 0;
      try {
        // Before the ways, which take the work out of the queue: one that is read again adds none twice.
        if (b.mode === 'session' && b.lessons && d.lessons) {
          const { store } = d.lessons;
          const ids = await store.add(
            job.brainId,
            { work: b.work.work, from: b.title, at: now().toISOString() },
            lessonsAnswer(raw, {
              lines,
              repositories: b.lessons.repositories,
              known: b.lessons.known,
              leftOut: store.leftOut(job.brainId),
            }).lessons,
          );
          taught = ids.length;
          const { taskId } = b.work;
          if (taught && taskId !== undefined)
            await d.queue.foundFacts(job.brainId, taskId, ids);
        }
        kept =
          b.mode === 'review'
            ? await keepReview(b, ways)
            : await keep(b, ways, read.used);
      } catch (e) {
        console.error('[brain] ways could not be kept', e);
        throw new Error(NOT_KEPT, { cause: e });
      }
      job.result = taught
        ? [
            `${plural(taught, 'thing')} to know ${taught === 1 ? 'waits' : 'wait'} for your look.`,
            ...(ways.length || read.used.length ? [kept.said] : []),
          ].join(' ')
        : kept.said;
      tellJob(
        job.brainId,
        b.mode,
        ways.length,
        read.dropped,
        kept,
        ways.filter((w) => w.own).length,
        taught,
      );
      changed(job.brainId);
    },

    /**
     * Forgets the job; a failure counts against its work, which is given up after the second. A stop does not. The
     * training tries its work again after the rest, so it comes to its end without a restart. A review is tried again
     * after one; a weekly look is not, the next one is next week's.
     */
    afterJob: (job: BrainJob): void => {
      if (job.kind !== 'ways') return;
      if (prepared(job)) before.delete(job.brainId);
      if (keyOf(job, 'reflect') !== null) return;
      const review = keyOf(job, 'review');
      if (review !== null) {
        if (job.status === 'done') return;
        resting.add(reviewKey(job.brainId, review));
        if (job.status === 'failed' && !NOT_THE_WORK.has(job.reason))
          d.queue
            .reviewFailed(job.brainId, review)
            .catch((e: unknown) => console.error('[brain] ways queue', e));
        return;
      }
      const work = workOf(job);
      if (work === null) return;
      const { brainId } = job;
      const forget = () => {
        if (!pendingWork(brainId, work))
          itemTexts.delete(itemKey({ brainId, ...work }));
      };
      forget();
      if (job.status !== 'failed') return;
      if (pendingWork(job.brainId, work)?.from === 'training')
        lastFailure.set(job.brainId, pausedBy(job.reason));
      // Not tried again by itself: it would fail as fast. The training may be paused now.
      if (NOT_THE_WORK.has(job.reason)) changed(job.brainId);
      else
        d.queue
          .failed(job.brainId, work.work, work.by)
          .then(() => {
            forget();
            const w = pendingWork(job.brainId, work);
            if (w?.from === 'training') enqueue(w);
            else changed(job.brainId);
          })
          .catch((e: unknown) => console.error('[brain] ways queue', e));
    },

    /** Learns from a piece of work: puts it in the queue, then queues its job. */
    learn: async (w: WorkToLearn): Promise<void> => {
      // First of all: what holds it may be taken away as soon as this returns.
      const text = await readItem(w);
      const key = itemKey(w);
      itemTexts.set(
        key,
        text === null ? null : [...(itemTexts.get(key) ?? []), text],
      );
      await d.queue.add(w);
      enqueue(w);
    },

    /**
     * Queues a job for every review that waits and has none; after each pass of the ends (`ends.ts`), so one whose
     * comments could not be fetched is tried again then. What waits for a brain that is gone is dropped.
     */
    startReviews: (): void => {
      d.queue
        .dropUnknown(d.knows)
        .catch((e: unknown) => console.error('[brain] ways queue', e));
      for (const { brainId, work } of d.queue.reviews()) {
        if (!d.knows(brainId)) continue;
        if (resting.has(reviewKey(brainId, work)) || !d.canReview(brainId))
          continue;
        if (liveJobs(brainId).some((j) => keyOf(j, 'review') === work))
          continue;
        queueJob(brainId, { work, only: 'review' });
      }
    },

    /**
     * Queues the weekly look, when the brain has two ways or more or Shellie's own reviewer asked something in two work items. That it was this week is kept first, also when there
     * is nothing to look at: when it cannot be, nothing is queued, so it never runs again on every check.
     */
    reflectPass: async (brainId: string): Promise<void> => {
      if (!d.canReview(brainId)) return;
      const live = await countLive(d.brainDir(brainId));
      const at = now();
      await d.reflectedAt?.(brainId, at);
      if (live < 2 && !(await askedNow(brainId))) return;
      queueJob(brainId, { work: reflectWork(at), only: 'reflect' });
    },
    /** Whether a weekly look of the brain waits, runs or is paused. */
    reflectRunning: (brainId: string): boolean =>
      liveJobs(brainId).some((j) => keyOf(j, 'reflect') !== null),

    /**
     * Learns from past work, in this order, but what `WaysQueue.unread` leaves out, after the training's work that
     * waits without a job; how much was queued.
     */
    train: async (brainId: string, works: WorkToLearn[]): Promise<number> => {
      const added = await d.queue.train(brainId, works);
      lastFailure.delete(brainId);
      const fresh = new Set(added.map((w) => w.work));
      // A job that still runs for new work is one that was stopped.
      const queued = trainingWork(brainId).filter(
        (w) => fresh.has(w.work) || !jobsOf(brainId, w.work).length,
      );
      for (const w of queued) enqueue(w);
      return queued.length;
    },

    /** Where the look back at a finished task is; null when it is done, or none was asked. */
    lookAt: (brainId: string, taskId: string): NotDone | null => {
      const works = d.queue
        .pending(brainId)
        .filter((w) => w.taskId === taskId && w.from === 'finish');
      if (!works.length)
        return d.queue.givenUp(brainId).some((w) => w.taskId === taskId)
          ? { state: 'failed' }
          : null;
      if (isStarting) return { state: 'looking' };
      const all = d.runner().jobs(brainId);
      // The newest first; one that ended may still tell why.
      const mine = all.filter(
        (j) => j.kind === 'ways' && works.some((w) => isSame(w, workOf(j))),
      );
      const live = mine.filter((j) => !ENDED.has(j.status));
      const job = live[0] ?? mine[0];
      const stopped = (why: TaughtHold): NotDone => ({
        state: 'stopped',
        why,
        agent: job?.agent ?? null,
      });
      if (!live.length) {
        const why = job?.status === 'failed' ? job.reason : undefined;
        return stopped(why && NOT_THE_WORK.has(why) ? why : null);
      }
      if (live.some((j) => j.status === 'running')) return { state: 'looking' };
      if (d.runner().held(brainId)) return stopped('held');
      // The day's limit pauses one job, and the rest wait behind it.
      if (all.some((j) => j.status === 'paused')) return stopped('limit');
      return live.every((j) => j.waitsFor)
        ? stopped(job.waitsFor ?? null)
        : { state: 'looking' };
    },

    /** Whether work of the training waits and none of it has a job, and why the last one failed; null when not so. */
    paused: (brainId: string): { reason: PausedBy } | null => {
      const works = trainingWork(brainId);
      return works.length &&
        !isStarting &&
        works.every((w) => !jobsOf(brainId, w.work).length)
        ? { reason: lastFailure.get(brainId) ?? null }
        : null;
    },

    /** Takes a folder given by hand back (`WaysQueue.takeBack`); a job that reads it stops, what is left gets a new one. */
    takeBack: async (brainId: string, folder: string): Promise<void> => {
      for (const work of await d.queue.takeBack(brainId, folder)) {
        for (const j of jobsOf(brainId, work))
          d.runner().stopJob(brainId, j.id);
        const left = pendingWork(brainId, { work });
        if (left) enqueue(left);
      }
    },

    /** Stops the training: its work that is not read yet, and the job that reads one; how much was left. */
    stopTraining: async (brainId: string): Promise<number> => {
      const gone = await d.queue.stopTraining(brainId);
      const runner = d.runner();
      for (const j of runner.jobs(brainId)) {
        const work = j.kind === 'ways' ? workOf(j) : null;
        if (
          gone.some((w) => isSame(w, work)) &&
          // Finished meanwhile: that job reads it for the brain.
          !pendingWork(brainId, work)
        )
          runner.stopJob(brainId, j.id);
      }
      return gone.length;
    },

    /**
     * Queues a job for all work an earlier run of Shellie left waiting, but what has one by then; once the queue's
     * file is read, and not before `quiet`: a job runs git and an agent. Until then such work is no paused training.
     */
    resume: async (quiet?: Promise<unknown>): Promise<void> => {
      if (quiet) {
        isStarting = true;
        try {
          await quiet;
        } finally {
          isStarting = false;
        }
      }
      const waiting = d.queue
        .pending()
        .filter((w) => d.canRun?.(w.brainId) ?? true);
      // Looked up once per brain: many works may wait.
      const keyOfWork = (w: Pick<WorkToLearn, 'work' | 'by'>) =>
        `${workBy(w)} ${w.work}`;
      const begun = new Map(
        [...new Set(waiting.map((w) => w.brainId))].map((brainId) => [
          brainId,
          new Set(
            liveJobs(brainId)
              .map(workOf)
              .flatMap((w) => (w ? [keyOfWork(w)] : [])),
          ),
        ]),
      );
      for (const w of waiting)
        if (!begun.get(w.brainId)?.has(keyOfWork(w))) queueWork(w);
    },
  };
}
