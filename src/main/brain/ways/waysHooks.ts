/**
 * The `ways` job's hooks: what a piece of work showed of how it goes well. The agent is given a masked digest of the
 * work's sessions and the ways already known, has no tools at all (Claude Code) or every permission denied (OpenCode),
 * and answers with JSON. Shellie checks each way against what the person typed. That a way the brain has was seen again
 * goes into it at once; a new way and a change of one wait for a person's look, a finished task's too. Modelled on the
 * `link` job (`links/linkHooks.ts`).
 *
 * Of work that was given ways it also asks which of their steps were followed, and keeps that in the brain (`keepUse`):
 * page paths and step numbers, nothing of the session. Of a bot's work that is all it asks: a bot teaches no way.
 *
 * The person's words stay out of the brain, the queue, the job's result, errors and logs. Shellie writes only new pages
 * and its own record (`keepLearned`), so a page somebody changes during a run is no reason to refuse it, and after a
 * stopped or failed run nothing is put back (`BrainJobRunner` calls no `discard` for this job).
 */
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import {
  isWayPath,
  withoutHidden,
  type WayRow,
  type WaysView,
  type WayUse,
} from '../../../shared/ways';
import { plural } from '../../../shared/text';
import { dayKey } from '../../../shared/time';
import type { LeakMatcher } from '../../secrets/LeakMatcher';
import type { GitClient } from '../../services/GitClient';
import {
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
import { findSecrets } from '../secrets';
import { keepLearned, keepUse, readUse, readWays, wayPageState } from './store';
import {
  asPlainWords,
  usedAnswer,
  waysAnswer,
  type LearnedWay,
  type UsedWay,
} from './waysAnswer';
import {
  stagedKey,
  workBy,
  type Watched,
  type WaysQueue,
  type WorkBy,
  type WorkToLearn,
} from './WaysQueue';

type Runner = Pick<BrainJobRunner, 'jobs' | 'enqueue' | 'stopJob'>;

const GONE = 'There is nothing left to learn from in this work.';
const TOO_SHORT =
  'The sessions of this work are gone, or too short to learn from.';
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

const InputSchema = z.object({
  work: z.string().min(1),
  by: z.enum(['person', 'bot']).default('person'),
});
type WorkName = z.infer<typeof InputSchema>;
const ENDED: ReadonlySet<BrainJob['status']> = new Set([
  'done',
  'failed',
  'stopped',
] as const);
const inputOf = (w: WorkToLearn): string =>
  JSON.stringify({ work: w.work, ...(w.by === 'bot' ? { by: w.by } : {}) });
/** The work a `ways` job is about; null when its input cannot be read. */
function workOf(job: Pick<BrainJob, 'input'>): WorkName | null {
  try {
    return InputSchema.safeParse(JSON.parse(job.input ?? '')).data ?? null;
  } catch {
    return null;
  }
}

/** What came of an answer: `used` ways it was given, `again` ways the brain has, and `look` that wait for a person. */
const sentence = (used: number, again: number, look: number): string =>
  [
    ...(used
      ? [
          `${used} of the ways it was given ${used === 1 ? 'was' : 'were'} followed.`,
        ]
      : []),
    ...(again ? [`${plural(again, 'way')} seen again.`] : []),
    ...(look
      ? [
          `${look} ${look === 1 ? 'waits' : 'wait'} for your look on the Ways of working tab.`,
        ]
      : []),
  ].join(' ') || 'Nothing to learn from this task.';

/** A page of the brain, or a way that still waits for a look. */
type KnownWay = Pick<WayRow, 'when' | 'steps' | 'ends'>;

/** A prepared run: the work as it was read, and what its answer is checked against. */
type Before = {
  jobId: string;
  work: WorkToLearn;
  /** The work's title, masked: it goes into the brain. */
  title: string;
  /** The ways the agent was given, by what it names them with. */
  known: Map<string, KnownWay>;
  /** The ways the work was given that are still there: how many steps each had then, and as the agent was shown it. */
  given: Map<string, { then: number; shown: number }>;
  /** The digest's lines, as the agent was given them. */
  lines: DigestLine[];
  rights: JobRights;
};

export function createWaysHooks(d: {
  git: Pick<GitClient, 'run'>;
  brainDir: (brainId: string) => string;
  runner: () => Runner;
  queue: WaysQueue;
  /** The turns of the work's sessions, those that can no longer be found left out. */
  turns: (w: WorkToLearn) => Promise<WorkTurn[][]>;
  /** The stored secrets of these repositories; null when there are none. */
  matcher: (repoIds: string[]) => LeakMatcher | null;
  /** Whether the brain's skills say which steps of given ways were followed (`usesReady`). */
  usesReady: (brainId: string) => boolean;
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

  const idsOf = (w: WorkToLearn) => w.sessions.map((s) => s.id);
  const changed = (brainId: string) => {
    try {
      d.changed?.(brainId);
    } catch (e) {
      console.error('[brain] ways changed', e);
    }
  };

  /**
   * Keeps which of the given ways were followed; gives how many, and what to watch when the work has no end yet. By
   * step only when the way has as many steps as when it was given: else the numbers are of other steps. One that is
   * gone or was removed meanwhile is left out. With the brain's git held.
   */
  const keepUsed = async (
    b: Before,
    used: UsedWay[],
    install: string,
  ): Promise<{ followed: number; watch: Watched | null }> => {
    if (!used.length) return { followed: 0, watch: null };
    const dir = d.brainDir(b.work.brainId);
    const rows = new Map((await readWays(dir)).map((w) => [w.page, w]));
    const ways: WayUse['ways'] = [];
    for (const { page, steps } of used) {
      const row = rows.get(page);
      const state = row?.state ?? (await wayPageState(dir, page));
      if (state === 'gone' || state === 'removed') continue;
      const { then, shown } = b.given.get(page) ?? {};
      const fits = then === shown && then === row?.steps.length;
      ways.push(
        then !== undefined && fits
          ? { page, steps, of: then }
          : { page, steps: [], of: 0 },
      );
    }
    if (!ways.length) return { followed: 0, watch: null };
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
    });
    // An end it had before was carried over. Work queued by an older Shellie names nothing to ask.
    const isOpen =
      (taskId !== null || buildId !== null) &&
      (await readUse(dir, work, install))?.end === null;
    return {
      followed: ways.length,
      watch: isOpen ? { brainId, work, taskId, buildId, since: at } : null,
    };
  };

  /**
   * Keeps what a piece of work showed: which given ways it followed and one more sighting of a way the brain has go in
   * at once, anything with words of its own waits for a person's look. Marks the work read, and says in one sentence
   * what came of it. With the brain's git held, so ways are not accepted halfway.
   */
  const keep = (
    b: Before,
    ways: LearnedWay[],
    used: UsedWay[],
  ): Promise<string> => {
    const { brainId, work } = b.work;
    const dir = d.brainDir(brainId);
    return withBrainGit(dir, async () => {
      const install = await d.installId();
      const waiting = new Set(
        d.queue
          .staged(brainId)
          .flatMap((s) => s.ways.map((w) => stagedKey(w.id))),
      );
      const again = new Map<string, LearnedWay>();
      const look: LearnedWay[] = [];
      for (const w of ways) {
        if (w.known === null || waiting.has(w.known)) {
          look.push(w);
          continue;
        }
        // One that waited when the job began may have become a page meanwhile; one a person left out stays out.
        const page = d.queue.becamePage(w.known) ?? w.known;
        const state = await wayPageState(dir, page);
        if (state === 'gone' || state === 'removed') continue;
        // Nothing can be kept of a page that cannot be read now: that it was seen again waits too.
        if (w.steps.length || state === 'unreadable')
          look.push({ ...w, known: page });
        else again.set(page, { ...w, known: page });
      }
      const at = now();
      const of = {
        work,
        title: b.title,
        // It may have been finished while the training read it.
        from: pendingWork(brainId, b.work)?.from ?? b.work.from,
      };
      if (again.size)
        await keepLearned(d.git, dir, {
          ...of,
          install,
          today: dayKey(at),
          at: at.toISOString(),
          ways: [...again.values()],
        });
      const { followed, watch } = await keepUsed(b, used, install);
      if (look.length)
        await d.queue.stageDone(
          brainId,
          { ...of, ways: look },
          idsOf(b.work),
          watch,
        );
      // What there was to keep is in the brain: work that stays in the queue is only read once more.
      else
        await d.queue
          .done(brainId, work, idsOf(b.work), workBy(b.work), watch)
          .catch((e: unknown) => console.error('[brain] ways queue', e));
      return sentence(followed, again.size, look.length);
    });
  };

  const isSame = (
    a: Pick<WorkToLearn, 'work' | 'by'>,
    b: Pick<WorkToLearn, 'work' | 'by'> | null,
  ): boolean => b !== null && a.work === b.work && workBy(a) === workBy(b);
  const pendingWork = (
    brainId: string,
    name: Pick<WorkToLearn, 'work' | 'by'> | null,
  ) => d.queue.pending(brainId).find((w) => isSame(w, name));

  /** The jobs of this work that have not ended. One the daily budget paused goes on by itself. */
  const jobsOf = (brainId: string, work: string, by: WorkBy = 'person') =>
    d
      .runner()
      .jobs(brainId)
      .filter(
        (j) =>
          j.kind === 'ways' &&
          !ENDED.has(j.status) &&
          isSame({ work, by }, workOf(j)),
      );
  /** Queues the job for work in the queue, unless one that has not begun waits for it already. */
  const enqueue = (w: WorkToLearn): void => {
    if (
      jobsOf(w.brainId, w.work, workBy(w)).every((j) => j.status === 'running')
    )
      d.runner().enqueue(w.brainId, 'ways', null, {
        input: inputOf(w),
        background: true,
      });
  };
  const trainingWork = (brainId: string) =>
    d.queue.pending(brainId).filter((w) => w.from === 'training');
  /** Brain id -> why the last job of its training failed since it was started. */
  const lastFailure = new Map<string, PausedBy>();

  return {
    /** Reads a ways job's sessions now (they are never kept) and prepares its rights; returns the prompt. */
    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'ways') return undefined;
      await d.queue.load();
      const work = pendingWork(job.brainId, workOf(job));
      if (!work) return { skip: GONE };
      const dir = d.brainDir(job.brainId);
      const mask = maskFor(d.matcher(work.repoIds));
      const bot = work.by === 'bot';
      const skip = async (why: string) => {
        await d.queue.done(work.brainId, work.work, idsOf(work), workBy(work));
        return { skip: why };
      };
      const digest = workDigest(work.title, await d.turns(work), mask, { bot });
      if (digest === null) return skip(TOO_SHORT);
      const title = mask(work.title);
      const own = await opencodeRulePatterns(configs(dir));
      // Before the pages: one accepted in between is given as both, never as neither.
      const waiting = d.queue.staged(job.brainId).flatMap((s) => s.ways);
      const pages = new Map(
        (await readWays(dir))
          .filter((w) => w.state !== 'removed')
          .map((w) => [w.page, w] as const),
      );
      // As the pages are now: what the brain no longer has cannot be asked about.
      const givenNow = (
        d.usesReady(job.brainId) ? (work.given ?? []) : []
      ).flatMap(({ page, steps: then }) => {
        const row = pages.get(page);
        return row ? [{ row, then }] : [];
      });
      if (bot && !givenNow.length) return skip(NONE_GIVEN);
      const all = new Map<string, KnownWay>([
        ...pages,
        // Not one that only says another was seen again, nor a change of a page that is gone: that is never looked at.
        ...waiting
          .filter(
            (w) => w.steps.length && (w.known === null || pages.has(w.known)),
          )
          .map((w) => [stagedKey(w.id), w] as const),
      ]);
      const known: typeof all = bot ? new Map() : all;
      before.set(job.brainId, {
        jobId: job.id,
        work,
        title,
        known,
        given: new Map(
          givenNow.map(({ row, then }) => [
            row.page,
            { then, shown: row.steps.length },
          ]),
        ),
        lines: digest.lines,
        rights: {
          // As a link job: no tools at all. On the brain's own model: what is a habit takes judgement.
          claudeTools: '',
          claudeFlags: [],
          opencodePermission: linkOpencodePermission(own),
        },
      });
      return `/ways ${JSON.stringify(
        {
          work: { title },
          known: [...known].map(([page, w]) => ({
            page,
            when: withoutHidden(w.when),
            steps: w.steps.map((s) => ({
              do: withoutHidden(s.do),
              needs: withoutHidden(s.needs),
            })),
          })),
          ...(givenNow.length
            ? {
                given: givenNow.map(({ row }) => ({
                  page: row.page,
                  when: withoutHidden(row.when),
                  steps: row.steps.map((s, i) => ({
                    n: i + 1,
                    do: withoutHidden(s.do),
                    needs: withoutHidden(s.needs),
                  })),
                })),
              }
            : {}),
          ...(bot ? { only: 'used' } : {}),
          session: digest.text,
        },
        (_key, v: unknown) => (typeof v === 'string' ? asPlainWords(v) : v),
      )}`;
    },

    /** The rights of a prepared ways job: no tools. Undefined for any other job. */
    rights: (job: BrainJob): JobRights | undefined =>
      job.kind === 'ways' ? prepared(job)?.rights : undefined,

    /**
     * Instead of the runner's commit: checks the answer, keeps its ways and what was followed, and takes the work out
     * of the queue. A throw fails the job, and the work is tried once more (`afterJob`).
     */
    commit: async (job: BrainJob): Promise<void> => {
      // It quotes the person: out of the job before anything else can show it.
      const answer = job.result;
      job.result = null;
      const b = prepared(job);
      if (!b) throw new Error('This job was not prepared.');
      // The whole answer first: nothing of one that holds a secret is read further, kept or shown.
      const secret = findSecrets(answer ?? '')[0];
      if (secret) throw new Error(secretSentence(secret.kind));
      const raw = answerJson(answer);
      const { lines } = b;
      const given = new Map([...b.given].map(([page, g]) => [page, g.shown]));
      let read: { ways: LearnedWay[]; used: UsedWay[] } | null;
      if (b.work.by === 'bot') {
        // Ways it names all the same are not even read.
        const used = usedAnswer(raw, { given, lines });
        read = used && { ways: [], used };
      } else
        read = waysAnswer(raw, {
          known: new Map(
            [...b.known].map(([key, w]) => [
              key,
              isWayPath(key) ? w.steps : null,
            ]),
          ),
          lines,
          given,
        });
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
      try {
        job.result = await keep(b, ways, read.used);
      } catch (e) {
        console.error('[brain] ways could not be kept', e);
        throw new Error(NOT_KEPT, { cause: e });
      }
      changed(job.brainId);
    },

    /**
     * Forgets the job; a failure counts against its work, which is given up after the second. A stop does not. The
     * training tries its work again after the rest, so it comes to its end without a restart.
     */
    afterJob: (job: BrainJob): void => {
      if (job.kind !== 'ways') return;
      if (prepared(job)) before.delete(job.brainId);
      const work = workOf(job);
      if (job.status !== 'failed' || work === null) return;
      if (pendingWork(job.brainId, work)?.from === 'training')
        lastFailure.set(job.brainId, pausedBy(job.reason));
      // Not tried again by itself: it would fail as fast. The training may be paused now.
      if (NOT_THE_WORK.has(job.reason)) changed(job.brainId);
      else
        d.queue
          .failed(job.brainId, work.work, work.by)
          .then(() => {
            const w = pendingWork(job.brainId, work);
            if (w?.from === 'training') enqueue(w);
            else changed(job.brainId);
          })
          .catch((e: unknown) => console.error('[brain] ways queue', e));
    },

    /** Learns from a piece of work: puts it in the queue, then queues its job. */
    learn: async (w: WorkToLearn): Promise<void> => {
      await d.queue.add(w);
      enqueue(w);
    },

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

    /** Whether work of the training waits and none of it has a job, and why the last one failed; null when not so. */
    paused: (brainId: string): { reason: PausedBy } | null => {
      const works = trainingWork(brainId);
      return works.length && works.every((w) => !jobsOf(brainId, w.work).length)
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

    /** Queues a job for all work an earlier run of Shellie left waiting; once the queue's file is read. */
    resume: (): void => {
      for (const w of d.queue.pending())
        if (d.canRun?.(w.brainId) ?? true) enqueue(w);
    },
  };
}
